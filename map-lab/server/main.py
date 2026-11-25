import asyncio
import re
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse

from server.cache import AssetCache, TileCache
from server.config import STYLES_DIR, Config, load_config
from server.reader import PMTilesReader, UpstreamError

MAX_ZOOM = 30
ASSETS_UPSTREAM = "https://protomaps.github.io/basemaps-assets/"
STYLE_NAME = re.compile(r"[a-z0-9-]+")


def create_app(config: Config, styles_dir=STYLES_DIR) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        limiter = asyncio.Semaphore(config.upstream_concurrency)
        async with httpx.AsyncClient(
            headers={"User-Agent": config.user_agent},
            follow_redirects=True,
            timeout=30,
        ) as client:
            app.state.client = client
            app.state.limiter = limiter
            app.state.readers = {
                name: PMTilesReader(source.location, client, limiter)
                for name, source in config.sources.items()
            }
            yield

    app = FastAPI(lifespan=lifespan)
    cache = TileCache(config.cache_dir)
    assets = AssetCache(config.cache_dir / "assets")

    def source_or_404(name: str):
        source = config.sources.get(name)
        if source is None:
            raise HTTPException(404, f"unknown source {name!r}")
        return source

    @app.get("/tiles/{source}.json")
    async def tilejson(source: str, request: Request):
        source_or_404(source)
        reader: PMTilesReader = request.app.state.readers[source]
        try:
            header = await reader.header()
            metadata = await reader.metadata()
        except UpstreamError as exc:
            raise HTTPException(502, str(exc)) from exc
        tilejson = {
            "tilejson": "3.0.0",
            "tiles": [f"{request.base_url}tiles/{source}/{{z}}/{{x}}/{{y}}"],
            "minzoom": header["min_zoom"],
            "maxzoom": header["max_zoom"],
            "bounds": [
                header["min_lon_e7"] / 1e7,
                header["min_lat_e7"] / 1e7,
                header["max_lon_e7"] / 1e7,
                header["max_lat_e7"] / 1e7,
            ],
        }
        if "vector_layers" in metadata:
            tilejson["vector_layers"] = metadata["vector_layers"]
        return tilejson

    @app.get("/tiles/{source}/{z}/{x}/{y}")
    async def tile(source: str, z: int, x: int, y: int, request: Request):
        info = source_or_404(source)
        if not (0 <= z <= MAX_ZOOM and 0 <= x < 2**z and 0 <= y < 2**z):
            raise HTTPException(400, "invalid z/x/y")

        cached = cache.get(source, info.version, z, x, y)
        if cached is not None:
            found, state = cached.tile, "HIT"
        else:
            reader: PMTilesReader = request.app.state.readers[source]
            try:
                found = await reader.get_tile(z, x, y)
            except UpstreamError as exc:
                raise HTTPException(502, str(exc)) from exc
            cache.put(source, info.version, z, x, y, found)
            state = "MISS"

        headers = {"X-Cache": state}
        if found is None:
            return Response(status_code=204, headers=headers)
        if found.content_encoding:
            headers["Content-Encoding"] = found.content_encoding
        return Response(found.data, media_type=found.content_type, headers=headers)

    @app.get("/style/{name}")
    async def style(name: str):
        path = styles_dir / f"{name}.json"
        if not STYLE_NAME.fullmatch(name) or not path.is_file():
            raise HTTPException(404, f"unknown style {name!r}")
        return FileResponse(path, media_type="application/json")

    @app.get("/assets/{path:path}")
    async def asset(path: str, request: Request):
        if not path or any(part in ("", ".", "..") for part in path.split("/")):
            raise HTTPException(400, "invalid asset path")
        cached = assets.get(path)
        state = "HIT"
        if cached is None:
            state = "MISS"
            async with request.app.state.limiter:
                try:
                    response = await request.app.state.client.get(
                        ASSETS_UPSTREAM + path
                    )
                except httpx.HTTPError as exc:
                    raise HTTPException(502, f"upstream request failed: {exc!r}") from exc
            if response.status_code == 404:
                raise HTTPException(404, "no such asset")
            if response.status_code != 200:
                raise HTTPException(502, f"upstream answered {response.status_code}")
            cached = (response.content, response.headers.get("content-type", "application/octet-stream"))
            assets.put(path, *cached)
        return Response(cached[0], media_type=cached[1], headers={"X-Cache": state})

    return app


app = create_app(load_config())
