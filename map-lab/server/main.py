import asyncio
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Request, Response

from server.cache import TileCache
from server.config import Config, load_config
from server.reader import PMTilesReader, UpstreamError

MAX_ZOOM = 30


def create_app(config: Config) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        limiter = asyncio.Semaphore(config.upstream_concurrency)
        async with httpx.AsyncClient(
            headers={"User-Agent": config.user_agent},
            follow_redirects=True,
            timeout=30,
        ) as client:
            app.state.readers = {
                name: PMTilesReader(source.location, client, limiter)
                for name, source in config.sources.items()
            }
            yield

    app = FastAPI(lifespan=lifespan)
    cache = TileCache(config.cache_dir)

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

    return app


app = create_app(load_config())
