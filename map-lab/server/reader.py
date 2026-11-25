import asyncio
import gzip
import json
import zlib
from collections import OrderedDict
from dataclasses import dataclass

import httpx
from pmtiles.tile import (
    Compression,
    Entry,
    HeaderDict,
    MagicNumberNotFound,
    SpecVersionUnsupported,
    TileType,
    deserialize_directory,
    deserialize_header,
    find_tile,
    zxy_to_tileid,
)

HEADER_LENGTH = 127
# Header and root directory almost always fit in the first 16 KiB.
FIRST_READ = 16384
MAX_DIRECTORY_DEPTH = 4
LEAF_CACHE_SIZE = 64

CONTENT_TYPES = {
    TileType.MVT: "application/vnd.mapbox-vector-tile",
    TileType.PNG: "image/png",
    TileType.JPEG: "image/jpeg",
    TileType.WEBP: "image/webp",
    TileType.AVIF: "image/avif",
}
CONTENT_ENCODINGS = {
    Compression.GZIP: "gzip",
    Compression.BROTLI: "br",
    Compression.ZSTD: "zstd",
}


class UpstreamError(Exception):
    """The archive could not be read or is not a valid PMTiles file."""


@dataclass(frozen=True)
class Tile:
    data: bytes
    content_type: str
    content_encoding: str | None


class PMTilesReader:
    def __init__(
        self,
        location: str,
        client: httpx.AsyncClient,
        limiter: asyncio.Semaphore,
        etag: str | None = None,
    ):
        self._location = location
        self._remote = location.startswith(("http://", "https://"))
        self._client = client
        self._limiter = limiter
        self._etag = etag
        self._header: HeaderDict | None = None
        self._root: list[Entry] = []
        self._leaves: OrderedDict[tuple[int, int], list[Entry]] = OrderedDict()
        self._metadata: dict | None = None
        self._init_lock = asyncio.Lock()

    async def header(self) -> HeaderDict:
        if self._header is None:
            async with self._init_lock:
                if self._header is None:
                    await self._load_header_and_root()
        assert self._header is not None
        return self._header

    async def metadata(self) -> dict:
        if self._metadata is None:
            header = await self.header()
            raw = await self._read_exact(
                header["metadata_offset"], header["metadata_length"]
            )
            try:
                if header["internal_compression"] == Compression.GZIP:
                    raw = gzip.decompress(raw)
                self._metadata = json.loads(raw)
            except (OSError, zlib.error, ValueError) as exc:
                raise UpstreamError(f"bad metadata: {exc}") from exc
        return self._metadata

    async def get_tile(self, z: int, x: int, y: int) -> Tile | None:
        header = await self.header()
        if not header["min_zoom"] <= z <= header["max_zoom"]:
            return None
        tile_id = zxy_to_tileid(z, x, y)
        entries = self._root
        for _ in range(MAX_DIRECTORY_DEPTH):
            entry = find_tile(entries, tile_id)
            if entry is None:
                return None
            if entry.run_length > 0:
                data = await self._read_exact(
                    header["tile_data_offset"] + entry.offset, entry.length
                )
                return Tile(
                    data,
                    CONTENT_TYPES.get(header["tile_type"], "application/octet-stream"),
                    CONTENT_ENCODINGS.get(header["tile_compression"]),
                )
            entries = await self._leaf(
                header["leaf_directory_offset"] + entry.offset, entry.length
            )
        raise UpstreamError("directory nesting too deep")

    async def _load_header_and_root(self) -> None:
        first = await self._read(0, FIRST_READ)
        try:
            header = deserialize_header(first[:HEADER_LENGTH])
        except (MagicNumberNotFound, SpecVersionUnsupported, ValueError) as exc:
            raise UpstreamError(f"not a PMTiles v3 archive: {exc!r}") from exc
        end = header["root_offset"] + header["root_length"]
        if end <= len(first):
            root_bytes = first[header["root_offset"] : end]
        else:
            root_bytes = await self._read_exact(
                header["root_offset"], header["root_length"]
            )
        self._root = self._parse_directory(header, root_bytes)
        self._header = header

    async def _leaf(self, offset: int, length: int) -> list[Entry]:
        key = (offset, length)
        if key in self._leaves:
            self._leaves.move_to_end(key)
            return self._leaves[key]
        header = await self.header()
        entries = self._parse_directory(header, await self._read_exact(offset, length))
        self._leaves[key] = entries
        if len(self._leaves) > LEAF_CACHE_SIZE:
            self._leaves.popitem(last=False)
        return entries

    @staticmethod
    def _parse_directory(header: HeaderDict, raw: bytes) -> list[Entry]:
        # pmtiles' deserialize_directory only handles gzip, which is what
        # every archive in practice uses.
        if header["internal_compression"] != Compression.GZIP:
            raise UpstreamError("only gzip-compressed directories are supported")
        try:
            return deserialize_directory(raw)
        except (OSError, zlib.error, ValueError) as exc:
            raise UpstreamError(f"bad directory: {exc}") from exc

    async def _read_exact(self, offset: int, length: int) -> bytes:
        data = await self._read(offset, length)
        if len(data) != length:
            raise UpstreamError(f"short read at {offset}: {len(data)} of {length}")
        return data

    async def _read(self, offset: int, length: int) -> bytes:
        if not self._remote:
            return await asyncio.to_thread(self._read_file, offset, length)
        headers = {
            "Range": f"bytes={offset}-{offset + length - 1}",
            # Tile bytes must reach us exactly as stored.
            "Accept-Encoding": "identity",
        }
        if self._etag:
            headers["If-Match"] = self._etag
        async with self._limiter:
            try:
                response = await self._client.get(self._location, headers=headers)
            except httpx.HTTPError as exc:
                raise UpstreamError(f"upstream request failed: {exc!r}") from exc
        if self._etag and (
            response.status_code == 412 or response.headers.get("etag", self._etag) != self._etag
        ):
            raise UpstreamError(
                f"{self._location} has changed: expected ETag {self._etag}, "
                f"got {response.headers.get('etag', 'a precondition failure')}. "
                "Update the pinned version and ETag in config.toml."
            )
        if response.status_code != 206:
            raise UpstreamError(f"upstream answered {response.status_code}")
        return response.content

    def _read_file(self, offset: int, length: int) -> bytes:
        try:
            with open(self._location, "rb") as f:
                f.seek(offset)
                return f.read(length)
        except OSError as exc:
            raise UpstreamError(f"cannot read {self._location}: {exc}") from exc
