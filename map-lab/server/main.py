import asyncio
import contextlib
import json
import re
import time
from contextlib import asynccontextmanager

import httpx
from fastapi import Body, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse

from server.cache import AssetCache, TileCache, write_atomic
from server.config import Config, load_config
from server.live import Hub, create_live_router, watch_styles
from server.reader import PMTilesReader, UpstreamError
from server.xyz import XYZReader, relaxed_tls

MAX_ZOOM = 30
ASSETS_UPSTREAM = "https://protomaps.github.io/basemaps-assets/"
# Lets the browser keep tiles and assets across style edits, which make the map request them again.
CACHEABLE = {"Cache-Control": "public, max-age=3600"}
STYLE_NAME = re.compile(r"[a-z0-9-]+")


def create_app(config: Config) -> FastAPI:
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
            app.state.readers = {}
            async with contextlib.AsyncExitStack() as clients:
                for name, source in config.sources.items():
                    if "{z}" not in source.location:
                        app.state.readers[name] = PMTilesReader(source.location, client, limiter, source.etag)
                        continue
                    xyz_client = await clients.enter_async_context(
                        httpx.AsyncClient(
                            headers={"User-Agent": config.user_agent},
                            follow_redirects=True,
                            timeout=30,
                            verify=relaxed_tls() if source.relax_x509_strict else True,
                        )
                    )
                    app.state.readers[name] = XYZReader(source.location, xyz_client, limiter, source.maxzoom, source.blank)
                watchers = [
                    asyncio.create_task(watch_styles(config.styles_dir, hub)),
                    asyncio.create_task(watch_styles(overlays_dir, hub, event="overlays")),
                ]
                try:
                    yield
                finally:
                    for watcher in watchers:
                        watcher.cancel()

    hub = Hub()
    overlays_dir = config.overlays_dir or config.styles_dir.with_name("overlays")
    app = FastAPI(lifespan=lifespan)
    app.state.hub = hub
    app.include_router(create_live_router(config.live_dir, hub))
    cache = TileCache(config.cache_dir)
    assets = AssetCache(config.cache_dir / "assets")

    def with_hint(error: UpstreamError, info) -> str:
        return f"{error}. {info.hint}" if info.hint else str(error)

    def source_or_404(name: str):
        source = config.sources.get(name)
        if source is None:
            raise HTTPException(404, f"unknown source {name!r}")
        return source

    @app.get("/tiles/{source}.json")
    async def tilejson(source: str, request: Request):
        info = source_or_404(source)
        reader = request.app.state.readers[source]
        try:
            header = await reader.header()
            metadata = await reader.metadata()
        except UpstreamError as exc:
            raise HTTPException(502, with_hint(exc, info)) from exc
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
            reader = request.app.state.readers[source]
            try:
                found = await reader.get_tile(z, x, y)
            except UpstreamError as exc:
                raise HTTPException(502, with_hint(exc, info)) from exc
            cache.put(source, info.version, z, x, y, found)
            state = "MISS"

        headers = {"X-Cache": state, **CACHEABLE}
        if found is None:
            return Response(status_code=204, headers=headers)
        if found.content_encoding:
            headers["Content-Encoding"] = found.content_encoding
        return Response(found.data, media_type=found.content_type, headers=headers)

    def stamp() -> str:
        now = time.time()
        return time.strftime("%Y%m%dT%H%M%S", time.gmtime(now)) + f"{int(now * 1000) % 1000:03d}"

    def add_json_files(prefix: str, directory, history_dir):
        """Read, save (keeping the old file in the history) and undo for the `*.json` files of a directory."""

        def file_path(name: str):
            if not STYLE_NAME.fullmatch(name):
                raise HTTPException(404, f"unknown {prefix} {name!r}")
            return directory / f"{name}.json"

        def history_files(name: str):
            pattern = re.compile(re.escape(name) + r"-(\d{8}T\d{9})(?:-(\d+))?\.json")
            found = []
            for path in history_dir.glob(f"{name}-*.json"):
                match = pattern.fullmatch(path.name)
                if match:
                    found.append(((match[1], int(match[2] or 1)), path))
            return [path for _, path in sorted(found)]

        @app.get(f"/{prefix}")
        async def list_files():
            return sorted(p.stem for p in directory.glob("*.json"))

        @app.get(f"/{prefix}/{{name}}")
        async def get_file(name: str):
            path = file_path(name)
            if not path.is_file():
                raise HTTPException(404, f"unknown {prefix} {name!r}")
            return FileResponse(path, media_type="application/json")

        @app.put(f"/{prefix}/{{name}}", status_code=204)
        async def put_file(name: str, style: dict = Body(...)):
            path = file_path(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            if path.is_file():
                history_dir.mkdir(parents=True, exist_ok=True)
                target = history_dir / f"{name}-{stamp()}.json"
                counter = 1
                while target.exists():
                    counter += 1
                    target = history_dir / f"{name}-{stamp()}-{counter}.json"
                write_atomic(target, path.read_bytes())
            text = json.dumps(style, indent=2, ensure_ascii=False) + "\n"
            write_atomic(path, text.encode())

        @app.post(f"/{prefix}/{{name}}/undo", status_code=204)
        async def undo_file(name: str):
            path = file_path(name)
            files = history_files(name)
            if not files:
                raise HTTPException(409, f"nothing to undo for {name!r}")
            write_atomic(path, files[-1].read_bytes())
            files[-1].unlink()

    add_json_files("style", config.styles_dir, config.live_dir / "style-history")
    add_json_files("overlays", overlays_dir, config.live_dir / "overlays-history")
    add_json_files("scenes", config.live_dir / "scenes", config.live_dir / "scenes-history")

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
        return Response(cached[0], media_type=cached[1], headers={"X-Cache": state, **CACHEABLE})

    return app


app = create_app(load_config())
