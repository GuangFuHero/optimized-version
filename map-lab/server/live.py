import asyncio
import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from server.cache import write_atomic

MAX_STATE_BYTES = 2 * 1024 * 1024
MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DEVICE = re.compile(r"phone|desktop")
SNAPSHOT_STEM = re.compile(r"\d{8}T\d{6}Z-(?:phone|desktop|unknown)")
KEEPALIVE_SECONDS = 15


class View(BaseModel):
    zoom: float = Field(ge=0, le=22)
    latitude: float = Field(ge=-85, le=85)
    longitude: float = Field(ge=-180, le=180)
    bearing: float = Field(default=0, ge=-360, le=360)
    pitch: float = Field(default=0, ge=0, le=60)


class Hub:
    """Fans server-sent events out to every connected browser."""

    def __init__(self):
        self._subscribers: set[asyncio.Queue] = set()

    def subscribe(self) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue()
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue) -> None:
        self._subscribers.discard(queue)

    def broadcast(self, event: str, data: dict) -> int:
        for queue in self._subscribers:
            queue.put_nowait((event, data))
        return len(self._subscribers)


class StyleWatcher:
    """Reports which `*.json` files in a directory are new or changed since the last poll."""

    def __init__(self, directory: Path):
        self._directory = directory
        self._seen = self._scan()

    def _scan(self) -> dict[str, int]:
        return {p.stem: p.stat().st_mtime_ns for p in self._directory.glob("*.json")}

    def poll(self) -> list[str]:
        current = self._scan()
        changed = [name for name, mtime in current.items() if self._seen.get(name) != mtime]
        self._seen = current
        return changed


async def watch_styles(directory: Path, hub: Hub, interval: float = 1.0, event: str = "style") -> None:
    watcher = StyleWatcher(directory)
    while True:
        await asyncio.sleep(interval)
        for name in watcher.poll():
            hub.broadcast(event, {"name": name})


async def read_capped(request: Request, limit: int) -> bytes:
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise HTTPException(413, f"body is larger than {limit} bytes")
        chunks.append(chunk)
    return b"".join(chunks)


def create_live_router(live_dir: Path, hub: Hub) -> APIRouter:
    router = APIRouter(prefix="/live")
    snapshots = live_dir / "snapshots"

    @router.put("/state", status_code=204)
    async def put_state(request: Request):
        try:
            state = json.loads(await read_capped(request, MAX_STATE_BYTES))
        except ValueError as exc:
            raise HTTPException(400, "body is not JSON") from exc
        if not isinstance(state, dict):
            raise HTTPException(400, "state must be a JSON object")
        live_dir.mkdir(parents=True, exist_ok=True)
        write_atomic(live_dir / "state.json", (json.dumps(state, indent=2, ensure_ascii=False) + "\n").encode())

    @router.get("/state")
    async def get_state():
        path = live_dir / "state.json"
        if not path.is_file():
            raise HTTPException(404, "no browser has reported its state yet")
        return FileResponse(path, media_type="application/json")

    def snapshot_stem(name: str) -> str:
        if name == "latest":
            return name
        if not SNAPSHOT_STEM.fullmatch(name):
            raise HTTPException(404, f"unknown snapshot {name!r}")
        return name

    @router.get("/snapshots")
    async def list_snapshots(limit: int = Query(10, ge=1, le=200)):
        stems = sorted((p.stem for p in snapshots.glob("*.json") if SNAPSHOT_STEM.fullmatch(p.stem)), reverse=True)
        rows = []
        for stem in stems[:limit]:
            record = json.loads((snapshots / f"{stem}.json").read_text())
            rows.append(
                {
                    "id": stem,
                    "time": record["serverTime"],
                    "device": record["state"].get("device"),
                    "note": record["note"],
                }
            )
        return rows

    @router.get("/snapshots/{name}")
    async def get_snapshot(name: str):
        stem, dot, extension = name.rpartition(".")
        if not dot or extension not in ("png", "json"):
            raise HTTPException(404, "a snapshot is <id>.png or <id>.json")
        folder = live_dir if snapshot_stem(stem) == "latest" else snapshots
        path = folder / f"{stem}.{extension}"
        if not path.is_file():
            raise HTTPException(404, f"unknown snapshot {stem!r}")
        return FileResponse(path, media_type="image/png" if extension == "png" else "application/json")

    @router.post("/snapshot")
    async def post_snapshot(
        png: UploadFile = File(...), state: str = Form(...), note: str = Form("")
    ):
        data = await png.read(MAX_SNAPSHOT_BYTES + 1)
        if len(data) > MAX_SNAPSHOT_BYTES:
            raise HTTPException(413, f"image is larger than {MAX_SNAPSHOT_BYTES} bytes")
        if not data.startswith(PNG_SIGNATURE):
            raise HTTPException(400, "png is not a PNG image")
        try:
            parsed = json.loads(state)
        except ValueError as exc:
            raise HTTPException(400, "state is not JSON") from exc
        if not isinstance(parsed, dict):
            raise HTTPException(400, "state must be a JSON object")

        now = datetime.now(timezone.utc)
        device = parsed.get("device")
        stem = f"{now:%Y%m%dT%H%M%SZ}-{device if isinstance(device, str) and DEVICE.fullmatch(device) else 'unknown'}"
        record = {"state": parsed, "note": note, "serverTime": now.isoformat()}
        snapshots.mkdir(parents=True, exist_ok=True)
        meta = (json.dumps(record, indent=2, ensure_ascii=False) + "\n").encode()
        write_atomic(snapshots / f"{stem}.png", data)
        write_atomic(snapshots / f"{stem}.json", meta)
        shutil.copyfile(snapshots / f"{stem}.png", live_dir / "latest.png")
        shutil.copyfile(snapshots / f"{stem}.json", live_dir / "latest.json")
        return {"name": f"{stem}.png"}

    @router.put("/scene-ops")
    async def put_scene_ops(ops: list[dict]):
        return {"clients": hub.broadcast("scene", {"ops": ops})}

    @router.put("/goto")
    async def put_goto(view: View):
        return {"clients": hub.broadcast("goto", view.model_dump())}

    @router.get("/events")
    async def events(request: Request):
        queue = hub.subscribe()

        async def stream():
            try:
                yield ": connected\n\n"
                while not await request.is_disconnected():
                    try:
                        event, data = await asyncio.wait_for(queue.get(), KEEPALIVE_SECONDS)
                    except asyncio.TimeoutError:
                        yield ": keepalive\n\n"
                        continue
                    yield f"event: {event}\ndata: {json.dumps(data)}\n\n"
            finally:
                hub.unsubscribe(queue)

        return StreamingResponse(
            stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return router
