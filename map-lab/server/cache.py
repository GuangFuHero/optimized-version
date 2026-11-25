import json
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path

from server.reader import Tile


@dataclass(frozen=True)
class CachedTile:
    """A cache entry; `tile` is None when the archive is known to lack the tile."""

    tile: Tile | None


class TileCache:
    """Disk cache at <root>/<source>/<version>/<z>/<x>/<y>.

    The body is `<y>` and the headers to replay are in the `<y>.meta` sidecar,
    written last so that its presence marks a complete entry. A known-empty
    tile has only the sidecar.
    """

    def __init__(self, root: Path):
        self._root = root

    def path(self, source: str, version: str, z: int, x: int, y: int) -> Path:
        return self._root / source / version / str(z) / str(x) / str(y)

    def get(
        self, source: str, version: str, z: int, x: int, y: int
    ) -> CachedTile | None:
        body = self.path(source, version, z, x, y)
        try:
            meta = json.loads(body.with_name(body.name + ".meta").read_text())
            if meta.get("empty"):
                return CachedTile(None)
            return CachedTile(
                Tile(body.read_bytes(), meta["content_type"], meta["content_encoding"])
            )
        except FileNotFoundError:
            return None

    def put(
        self, source: str, version: str, z: int, x: int, y: int, tile: Tile | None
    ) -> None:
        body = self.path(source, version, z, x, y)
        body.parent.mkdir(parents=True, exist_ok=True)
        if tile is None:
            meta: dict = {"empty": True}
        else:
            _write_atomic(body, tile.data)
            meta = {
                "content_type": tile.content_type,
                "content_encoding": tile.content_encoding,
            }
        _write_atomic(body.with_name(body.name + ".meta"), json.dumps(meta).encode())


def _write_atomic(target: Path, data: bytes) -> None:
    fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=".tmp-")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, target)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


class AssetCache:
    """Disk cache for proxied static assets at <root>/<path>, with a `.meta` sidecar for the content type."""

    def __init__(self, root: Path):
        self._root = root

    def get(self, path: str) -> tuple[bytes, str] | None:
        body = self._root / path
        try:
            meta = json.loads(body.with_name(body.name + ".meta").read_text())
            return body.read_bytes(), meta["content_type"]
        except FileNotFoundError:
            return None

    def put(self, path: str, data: bytes, content_type: str) -> None:
        body = self._root / path
        body.parent.mkdir(parents=True, exist_ok=True)
        _write_atomic(body, data)
        meta = json.dumps({"content_type": content_type}).encode()
        _write_atomic(body.with_name(body.name + ".meta"), meta)
