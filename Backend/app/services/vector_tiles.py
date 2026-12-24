"""Vector, terrain and satellite tiles, cached per source version in the tile Redis.

Each source has a current version, found by asking upstream at most once a week. A tile is read from the
archive once per version and kept as a record pointing at a content-addressed blob.
"""

import asyncio
import hashlib
import logging
import re
import time
import zlib
from collections.abc import Callable
from dataclasses import dataclass

import duckdb
import httpx
from PIL import Image
from pmtiles.tile import (
    Compression,
    Entry,
    HeaderDict,
    MagicNumberNotFound,
    SpecVersionUnsupported,
    deserialize_directory,
    deserialize_header,
    find_tile,
    zxy_to_tileid,
)
from shapely.errors import ShapelyError
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import settings
from app.db.session import SessionLocal
from app.repositories.project_settings_repository import project_settings_repository
from app.services import contour_tiles, county_tiles
from app.services.address import NON_STRICT_SSL
from app.services.tile_proxy import (
    SOURCE_REGISTRY,
    SourceConfig,
    _try,
    resolve_tile_date,
    upstream_headers,
)

HEADER_LENGTH = 127
# The header and root directory almost always fit in the first 16 KiB of an archive.
FIRST_READ = 16384
MAX_DIRECTORY_DEPTH = 4
VERSION_CHECK_SECONDS = 7 * 86400
# No version check follows another attempt sooner than this, unless there is no version at all.
VERSION_RETRY_SECONDS = 3600
MAX_CONCURRENT_REQUESTS = 8
# Each county query reads with two threads, so four of them are about eight requests at once.
COUNTY_CONCURRENT_QUERIES = 4
UPSTREAM_TIMEOUT = 10.0
BOUNDS_REFRESH_SECONDS = 60
# A database that does not answer holds the tile requests no longer than this.
BOUNDS_READ_SECONDS = 3

logger = logging.getLogger(__name__)


class UpstreamError(Exception):
    """The archive or its version could not be read."""


class ArchiveGone(UpstreamError):
    """The archive of a version was deleted or replaced."""


class TileOutOfRange(Exception):
    """The requested tile does not exist in the archive's zoom range or grid; the message says why."""


def _newest_protomaps_build(response: httpx.Response) -> str:
    keys = [b["key"] for b in response.json() if re.fullmatch(r"\d{8}\.pmtiles", b["key"])]
    return max(keys).removesuffix(".pmtiles")


def _overture_latest_release(response: httpx.Response) -> str:
    latest = response.json()["latest"]
    if not (isinstance(latest, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}\.\d+", latest)):
        raise ValueError("not an Overture release")
    return latest


def _etag(response: httpx.Response) -> str:
    return response.headers["etag"]


@dataclass(frozen=True)
class Source:
    """Where a source's archive and its newest version are found."""

    archive_url: str  # `{version}` is replaced by the source's current version
    media_type: str
    encoding: str | None
    discovery_url: str
    discovery_method: str
    parse_version: Callable[[httpx.Response], str]
    max_zoom: int  # deeper requests are refused without asking upstream
    # True when the archive has no version in its name: the version is its ETag, which reads must match.
    etag_versioned: bool = False


SOURCES: dict[str, Source] = {
    "basemap": Source(
        archive_url="https://build.protomaps.com/{version}.pmtiles",
        media_type="application/vnd.mapbox-vector-tile",
        encoding="gzip",
        discovery_url="https://build-metadata.protomaps.dev/builds.json",
        discovery_method="GET",
        parse_version=_newest_protomaps_build,
        max_zoom=15,
    ),
    "buildings": Source(
        archive_url="https://overturemaps-extras-us-west-2.s3.amazonaws.com/tiles/{version}/buildings.pmtiles",
        media_type="application/vnd.mapbox-vector-tile",
        encoding="gzip",
        discovery_url="https://stac.overturemaps.org/",
        discovery_method="GET",
        parse_version=_overture_latest_release,
        max_zoom=14,
    ),
    "dem": Source(
        archive_url="https://download.mapterhorn.com/planet.pmtiles",
        media_type="image/webp",
        encoding=None,
        discovery_url="https://download.mapterhorn.com/planet.pmtiles",
        discovery_method="HEAD",
        parse_version=_etag,
        max_zoom=12,
        etag_versioned=True,
    ),
}

# Media type and content encoding each source sends; contours and counties are generated, not archived.
TILE_FORMATS = {name: (source.media_type, source.encoding) for name, source in SOURCES.items()} | {
    "contours": ("application/vnd.mapbox-vector-tile", "gzip"),
    "counties": ("application/vnd.mapbox-vector-tile", "gzip"),
}

MAX_ZOOMS = {name: source.max_zoom for name, source in SOURCES.items()} | {
    "contours": contour_tiles.MAX_ZOOM,
    "counties": county_tiles.MAX_ZOOM,
}

_LIMITERS = {name: asyncio.Semaphore(MAX_CONCURRENT_REQUESTS) for name in [*SOURCES, "nlsc", "nasa_gibs"]} | {
    "counties": asyncio.Semaphore(COUNTY_CONCURRENT_QUERIES)
}


def _check_tile_range(z: int, x: int, y: int, max_zoom: int | None) -> None:
    """Raise TileOutOfRange when z is above `max_zoom` or x/y are outside the grid of z."""
    if max_zoom is not None and z > max_zoom:
        raise TileOutOfRange(f"Zoom level z={z} is out of range (0-{max_zoom})")
    if not (0 <= x < 1 << z and 0 <= y < 1 << z):
        raise TileOutOfRange(f"Tile x={x}, y={y} is outside the grid at z={z}")


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=UPSTREAM_TIMEOUT, headers=upstream_headers())


async def _check_version(redis, name: str, source: Source, record: dict[str, str]) -> dict[str, str]:
    """Ask upstream for the newest version and store it; on any failure keep `record`, noting the attempt."""
    now = str(int(time.time()))
    headers = {}
    if record.get("etag"):
        headers["If-None-Match"] = record["etag"]
    if record.get("last_modified"):
        headers["If-Modified-Since"] = record["last_modified"]
    try:
        async with _LIMITERS[name], _client() as client:
            response = await client.request(source.discovery_method, source.discovery_url, headers=headers)
        if response.status_code == 304 and record.get("current"):
            updates = {"checked": now}
            version = record["current"]
        elif response.status_code == 200:
            version = source.parse_version(response)
            if not version:
                raise UpstreamError("no version in the response")
            updates = {
                "checked": now,
                "etag": response.headers.get("etag", ""),
                "last_modified": response.headers.get("last-modified", ""),
            }
        else:
            raise UpstreamError(f"upstream answered {response.status_code}")
    except (httpx.HTTPError, UpstreamError, ValueError, KeyError, TypeError):
        version, updates = record.get("current"), {}
        if not version:
            return record
    updates["tried"] = now
    if version != record.get("current"):
        updates["current"] = version
        if record.get("current"):
            updates["previous"] = record["current"]
    await _try(redis.hset(f"version:{name}", mapping=updates))
    return record | updates


async def _resolve_version(
    redis, name: str, source: Source, refresh: bool = False
) -> tuple[str | None, str | None]:
    """The source's current and previous versions, checking upstream first when the record is a week old.

    `refresh` checks without waiting for the week. No check follows another within an hour, unless there
    is no version at all.
    """
    raw = await _try(redis.hgetall(f"version:{name}"), {})
    record = {k.decode(): v.decode() for k, v in raw.items()}
    now = time.time()
    if not record.get("current") or (
        (refresh or now - int(record.get("checked", "0")) > VERSION_CHECK_SECONDS)
        and now - int(record.get("tried", "0")) > VERSION_RETRY_SECONDS
    ):
        record = await _check_version(redis, name, source, record)
    return record.get("current"), record.get("previous")


class _Archive:
    """One PMTiles archive at one version, whose header and directories are read upstream once."""

    def __init__(self, redis, name: str, source: Source, version: str, client: httpx.AsyncClient):
        self._redis = redis
        self._name = name
        self._client = client
        self._url = source.archive_url.format(version=version)
        self._etag = version if source.etag_versioned else None
        self._compression = Compression.GZIP if source.encoding == "gzip" else Compression.NONE
        self._index_key = f"index:{name}:{version}"

    async def _read(self, offset: int, length: int) -> bytes:
        headers = {
            "Range": f"bytes={offset}-{offset + length - 1}",
            # Tile bytes must reach us exactly as stored.
            "Accept-Encoding": "identity",
        }
        if self._etag:
            headers["If-Match"] = self._etag
        try:
            async with (
                _LIMITERS[self._name],
                self._client.stream("GET", self._url, headers=headers) as response,
            ):
                if response.status_code in (404, 412):
                    raise ArchiveGone(f"upstream answered {response.status_code}")
                if response.status_code != 206:
                    raise UpstreamError(f"upstream answered {response.status_code}")
                if self._etag and response.headers.get("etag", self._etag) != self._etag:
                    raise UpstreamError("the archive has changed since its version was read")
                return await response.aread()
        except httpx.HTTPError as exc:
            raise UpstreamError(f"upstream request failed: {exc!r}") from exc

    async def _read_exact(self, offset: int, length: int) -> bytes:
        data = await self._read(offset, length)
        if len(data) != length:
            raise UpstreamError(f"short read at {offset}: {len(data)} of {length}")
        return data

    @staticmethod
    def _parse_directory(header: HeaderDict, raw: bytes) -> list[Entry]:
        # pmtiles only decodes gzip directories, which is what the archives use.
        if header["internal_compression"] != Compression.GZIP:
            raise UpstreamError("only gzip-compressed directories are supported")
        try:
            return deserialize_directory(raw)
        except (OSError, EOFError, zlib.error, ValueError) as exc:
            raise UpstreamError(f"bad directory: {exc}") from exc

    async def header_and_root(self) -> tuple[HeaderDict, list[Entry]]:
        stored = await _try(self._redis.hmget(self._index_key, "header", "root"), [None, None])
        if stored[0] and stored[1]:
            header_bytes, root_bytes = stored
            header = deserialize_header(header_bytes)
            fresh = False
        else:
            fresh = True
            first = await self._read(0, FIRST_READ)
            header_bytes = first[:HEADER_LENGTH]
            try:
                header = deserialize_header(header_bytes)
            except (MagicNumberNotFound, SpecVersionUnsupported, ValueError, IndexError) as exc:
                raise UpstreamError(f"not a PMTiles v3 archive: {exc!r}") from exc
            end = header["root_offset"] + header["root_length"]
            if end <= len(first):
                root_bytes = first[header["root_offset"] : end]
            else:
                root_bytes = await self._read_exact(header["root_offset"], header["root_length"])
        if header["tile_compression"] != self._compression:
            raise UpstreamError("the archive's tile compression is not the one this source is served with")
        root = self._parse_directory(header, root_bytes)
        if fresh:
            await _try(
                self._redis.hset(self._index_key, mapping={"header": header_bytes, "root": root_bytes})
            )
        return header, root

    async def _leaf(self, header: HeaderDict, offset: int, length: int) -> list[Entry]:
        field = f"leaf:{offset}:{length}"
        raw = await _try(self._redis.hget(self._index_key, field))
        if raw is None:
            raw = await self._read_exact(offset, length)
            await _try(self._redis.hset(self._index_key, field, raw))
        return self._parse_directory(header, raw)

    async def tile(self, header: HeaderDict, root: list[Entry], z: int, x: int, y: int) -> bytes | None:
        """The tile's stored bytes, or None when the archive has no tile there."""
        if z < header["min_zoom"]:
            return None
        tile_id = zxy_to_tileid(z, x, y)
        entries = root
        for _ in range(MAX_DIRECTORY_DEPTH):
            entry = find_tile(entries, tile_id)
            if entry is None:
                return None
            if entry.run_length > 0:
                return await self._read_exact(header["tile_data_offset"] + entry.offset, entry.length)
            entries = await self._leaf(header, header["leaf_directory_offset"] + entry.offset, entry.length)
        raise UpstreamError("directory nesting too deep")


async def _cached(redis, name: str, version: str, z: int, x: int, y: int) -> bytes | None:
    """The stored tile (b"" for an empty one), or None when there is no record or its blob was evicted."""
    record = await _try(redis.hgetall(f"tile:{name}:{version}:{z}/{x}/{y}"), {})
    if b"sha" not in record:
        return None
    if not record[b"sha"]:
        return b""
    return await _try(redis.get(b"blob:" + record[b"sha"]))


async def _store(
    redis, name: str, version: str, z: int, x: int, y: int, data: bytes, extra: dict[str, str] | None = None
) -> None:
    sha = hashlib.sha256(data).hexdigest().encode() if data else b""
    if data:
        await _try(redis.set(b"blob:" + sha, data, nx=True))
    await _try(
        redis.hset(
            f"tile:{name}:{version}:{z}/{x}/{y}",
            mapping={"sha": sha, "fetched": str(int(time.time())), **(extra or {})},
        )
    )


async def _archive_tile(redis, name: str, version: str, z: int, x: int, y: int) -> bytes:
    """The tile from the cache, else read from its archive and stored; raises UpstreamError."""
    cached = await _cached(redis, name, version, z, x, y)
    if cached is not None:
        return cached
    async with _client() as client:
        archive = _Archive(redis, name, SOURCES[name], version, client)
        header, root = await archive.header_and_root()
        data = await archive.tile(header, root, z, x, y) or b""
    await _store(redis, name, version, z, x, y, data)
    return data


async def _under_newest_if_gone(redis, name: str, version: str, read: Callable):
    """`await read(version)`; when its archive is gone, once more with the newest version if there is one."""
    try:
        return await read(version)
    except ArchiveGone:
        newest, _ = await _resolve_version(redis, name, SOURCES[name], refresh=True)
        if newest in (None, version):
            raise
        return await read(newest)


async def _previous_tile(redis, name: str, previous: str | None, z: int, x: int, y: int) -> bytes:
    """The previous version's copy of the tile, or b"" when there is none."""
    return (await _cached(redis, name, previous, z, x, y) or b"") if previous else b""


async def _trace_contours(redis, version: str, z: int, x: int, y: int) -> bytes:
    """Trace and store a contour tile from the DEM tiles of `version`."""
    wanted = contour_tiles.dem_tiles(z, x, y)
    results = await asyncio.gather(
        *(_archive_tile(redis, "dem", version, contour_tiles.DEM_ZOOM, tx, ty) for tx, ty in wanted),
        return_exceptions=True,
    )
    for result in results:
        if isinstance(result, BaseException):
            raise result
    data = await asyncio.to_thread(
        contour_tiles.contour_tile, dict(zip(wanted, results, strict=True)), z, x, y
    )
    await _store(redis, "contours", version, z, x, y, data)
    return data


async def _contour_tile(redis, z: int, x: int, y: int) -> bytes:
    """A contour tile, traced from the DEM tiles of the current DEM version when it is not cached."""
    if z < contour_tiles.MIN_ZOOM:
        return b""
    version, previous = await _resolve_version(redis, "dem", SOURCES["dem"])
    if version is None:
        return b""
    cached = await _cached(redis, "contours", version, z, x, y)
    if cached is not None:
        return cached
    try:
        return await _under_newest_if_gone(
            redis, "dem", version, lambda current: _trace_contours(redis, current, z, x, y)
        )
    except (UpstreamError, OSError, Image.DecompressionBombError):  # the last two: a corrupt elevation tile
        return await _previous_tile(redis, "contours", previous, z, x, y)


async def _county_tile(redis, z: int, x: int, y: int) -> bytes:
    """A county tile for the current Overture release, queried from Overture's data when it is not cached."""
    if z < county_tiles.MIN_ZOOM:
        return b""
    version, previous = await _resolve_version(redis, "buildings", SOURCES["buildings"])
    if version is None:
        return b""
    cached = await _cached(redis, "counties", version, z, x, y)
    if cached is not None:
        return cached
    try:
        async with _LIMITERS["counties"]:
            data = await asyncio.to_thread(county_tiles.county_tile, version, z, x, y)
    except (duckdb.Error, ShapelyError):
        return await _previous_tile(redis, "counties", previous, z, x, y)
    await _store(redis, "counties", version, z, x, y, data)
    return data


# The box in use and when it was last read from the settings row (time.monotonic).
_map_bounds_cache: dict = {"box": None, "read": float("-inf")}
_map_bounds_lock = asyncio.Lock()


async def _map_bounds() -> tuple[float, float, float, float]:
    """The box the map serves: the settings row's bounds, else `MAP_BOUNDS`, re-read at most once a minute.

    Concurrent requests share one read, or keep the box in use while it refreshes. When the database fails
    or does not answer within `BOUNDS_READ_SECONDS`, the old box stays and the next try is a minute away.
    """
    cache = _map_bounds_cache

    def stale() -> bool:
        return time.monotonic() - cache["read"] >= BOUNDS_REFRESH_SECONDS

    if stale() and not (cache["box"] and _map_bounds_lock.locked()):
        async with _map_bounds_lock:
            if stale():
                try:
                    async with asyncio.timeout(BOUNDS_READ_SECONDS), SessionLocal() as db:
                        row = await project_settings_repository.get_singleton(db)
                except (SQLAlchemyError, OSError):
                    logger.warning("Could not read the map bounds; keeping the box in use", exc_info=True)
                else:
                    box = row and (
                        row.map_bounds_west,
                        row.map_bounds_south,
                        row.map_bounds_east,
                        row.map_bounds_north,
                    )
                    cache["box"] = box if box and None not in box else settings.MAP_BOUNDS
                cache["read"] = time.monotonic()
    return cache["box"] or settings.MAP_BOUNDS


async def _in_map_bounds(z: int, x: int, y: int) -> bool:
    """Whether tile z/x/y meets the map's bounds."""
    n = 2**z
    west, east = x / n * 360 - 180, (x + 1) / n * 360 - 180
    north, south = county_tiles.row_latitude(y, n), county_tiles.row_latitude(y + 1, n)
    w, s, e, t = await _map_bounds()
    return west < e and east > w and south < t and north > s


# The image types a satellite tile is stored and served as.
RASTER_TYPES = {"image/png", "image/jpeg", "image/webp"}

# The source-free satellite route serves NLSC's plain photo layer: the map draws its own roads and labels.
NLSC_PHOTO = SourceConfig(
    url_template="https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}",
    image_format="image/jpeg",
    strict_x509=False,
    max_zoom=19,
)
# Outside its coverage NLSC answers with one of these two flat dark-blue pictures.
NLSC_BLANK_PHOTOS = {"33914b1081d3c61e1a62ff4061c500bf", "c1e9b8591e5f53343e4afe77a862e205"}


def _is_blank_photo(response: httpx.Response) -> bool:
    """Whether NLSC's 200 answer is no picture: an empty body or one of its blank photos."""
    return (
        not response.content
        or hashlib.md5(response.content, usedforsecurity=False).hexdigest() in NLSC_BLANK_PHOTOS
    )


async def _satellite_response(name: str, config, url: str, headers: dict[str, str]) -> httpx.Response | None:
    """Upstream's answer for a satellite tile, or None when the request fails."""
    verify = True if config.strict_x509 else NON_STRICT_SSL
    try:
        async with _LIMITERS[name], httpx.AsyncClient(timeout=UPSTREAM_TIMEOUT, verify=verify) as client:
            return await client.get(url, headers=headers)
    except httpx.HTTPError:
        return None


def satellite_config(name: str) -> SourceConfig:
    """The config the source-free satellite route reads satellite source `name` with."""
    return NLSC_PHOTO if name == "nlsc" else SOURCE_REGISTRY[("satellite", name)]


async def _satellite_version(redis, name: str, config) -> str | None:
    """NLSC's layer name, or the tile date GIBS serves (only asking GIBS for it counts against the limit)."""
    if name == "nlsc":
        return "PHOTO2"
    return await resolve_tile_date(redis, name, config.dates_url, limiter=_LIMITERS[name])


# Renews a tile's record only while it still points at the blob that was revalidated.
RENEW_IF_UNCHANGED = """
if redis.call('hget', KEYS[1], 'sha') == ARGV[1] then
  redis.call('hset', KEYS[1], unpack(ARGV, 2))
end
"""


async def get_satellite_tile(redis, name: str, z: int, x: int, y: int) -> tuple[bytes, str | None]:  # noqa: C901
    """(bytes, content type) of a satellite tile from source `name`; empty is (b"", None).

    An expired tile is asked for again with its validators and kept if upstream fails.
    """
    config = satellite_config(name)
    _check_tile_range(z, x, y, config.max_zoom)
    if not await _in_map_bounds(z, x, y):
        return b"", None
    version = await _satellite_version(redis, name, config)
    if version is None:
        return b"", None
    key = f"tile:{name}:{version}:{z}/{x}/{y}"
    record = await _try(redis.hgetall(key), {})
    if record.get(b"sha") == b"" and time.time() < float(record.get(b"expires", b"0")):
        return b"", None
    copy = await _try(redis.get(b"blob:" + record[b"sha"])) if record.get(b"sha") else None
    content_type = record.get(b"content_type", b"").decode() or config.image_format
    if copy is not None and time.time() < float(record.get(b"expires", b"0")):
        return copy, content_type
    headers = upstream_headers()
    if copy is not None and record.get(b"etag"):
        headers["If-None-Match"] = record[b"etag"].decode()
    if copy is not None and record.get(b"last_modified"):
        headers["If-Modified-Since"] = record[b"last_modified"].decode()
    url = config.url_template.format(z=z, x=x, y=y, date=version)
    stale = (copy, content_type) if copy is not None else (b"", None)
    response = await _satellite_response(name, config, url, headers)
    if (
        response is None
        or response.status_code not in (200, 304)
        or (response.status_code == 304 and copy is None)
    ):
        return stale
    # A 304 keeps the validators it does not repeat; a 200 is new content, so only its own count.
    kept = record if response.status_code == 304 else {}
    validators = {
        "etag": response.headers.get("etag", kept.get(b"etag", b"").decode()),
        "last_modified": response.headers.get("last-modified", kept.get(b"last_modified", b"").decode()),
    }
    expires = {"expires": str(time.time() + config.cache_ttl)}
    if response.status_code == 304:
        renewed = [field for item in {**expires, **validators}.items() for field in item]
        await _try(redis.eval(RENEW_IF_UNCHANGED, 1, key, record[b"sha"], *renewed))
        return copy, content_type
    if name == "nlsc" and _is_blank_photo(response):
        await _store(redis, name, version, z, x, y, b"", expires)
        return b"", None
    if not response.content:
        return stale
    content_type = response.headers.get("content-type", config.image_format)
    if content_type.partition(";")[0].strip().lower() not in RASTER_TYPES:
        return stale
    await _store(
        redis,
        name,
        version,
        z,
        x,
        y,
        response.content,
        {"content_type": content_type, **expires, **validators},
    )
    return response.content, content_type


async def get_vector_tile(redis, name: str, z: int, x: int, y: int) -> bytes:
    """The tile's bytes, as archived or generated; b"" for an empty tile.

    Raises TileOutOfRange above the source's deepest zoom or outside the grid; when upstream fails, the
    previous version's copy is served.
    """
    _check_tile_range(z, x, y, MAX_ZOOMS[name])
    if not await _in_map_bounds(z, x, y):
        return b""
    if name == "contours":
        return await _contour_tile(redis, z, x, y)
    if name == "counties":
        return await _county_tile(redis, z, x, y)
    version, previous = await _resolve_version(redis, name, SOURCES[name])
    if version is None:
        return b""
    try:
        return await _under_newest_if_gone(
            redis, name, version, lambda current: _archive_tile(redis, name, current, z, x, y)
        )
    except UpstreamError:
        return await _previous_tile(redis, name, previous, z, x, y)
