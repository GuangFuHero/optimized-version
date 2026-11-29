"""Tests for vector and terrain tiles read from PMTiles archives; every upstream is mocked."""

import gzip
import io
import os
import re
import time
from unittest.mock import patch

import httpx
import mapbox_vector_tile
import numpy as np
import pytest
import pytest_asyncio
from httpx import ASGITransport
from PIL import Image
from pmtiles.tile import Compression, TileType, tileid_to_zxy, zxy_to_tileid
from pmtiles.writer import Writer, build_roots_leaves

os.environ["ENV"] = "testing"

from app.core.config import settings  # noqa: E402
from app.main import app  # noqa: E402

BUILDS_URL = "https://build-metadata.protomaps.dev/builds.json"
STAC_URL = "https://stac.overturemaps.org/"
DEM_URL = "https://download.mapterhorn.com/planet.pmtiles"

MVT = gzip.compress(b"vector tile")
WEBP = b"RIFF-webp-elevation"

# source -> (type, first version, archive URL of a version, tile bytes, media type, content encoding)
CASES = {
    "basemap": (
        "vector",
        "20261129",
        "https://build.protomaps.com/{}.pmtiles",
        MVT,
        "application/vnd.mapbox-vector-tile",
        "gzip",
    ),
    "buildings": (
        "vector",
        "2026-11-18.0",
        "https://overturemaps-extras-us-west-2.s3.amazonaws.com/tiles/{}/buildings.pmtiles",
        MVT,
        "application/vnd.mapbox-vector-tile",
        "gzip",
    ),
    "dem": ("terrain", '"etag-1"', DEM_URL, WEBP, "image/webp", None),
}
ALL_SOURCES = list(CASES)


def newer(data: bytes) -> bytes:
    """Different tile bytes of the same kind (gzip stays gzip)."""
    return gzip.compress(b"newer") if data == MVT else b"newer"


def build_archive(
    tiles: dict[tuple[int, int, int], bytes], tile_type: TileType = TileType.MVT, leaf_size: int | None = None
) -> bytes:
    """A PMTiles archive holding `tiles` (z, x, y -> bytes); `leaf_size` puts entries in leaves."""
    buf = io.BytesIO()
    writer = Writer(buf)
    for (z, x, y), data in sorted(tiles.items(), key=lambda item: zxy_to_tileid(*item[0])):
        writer.write_tile(zxy_to_tileid(z, x, y), data)
    header = {"tile_type": tile_type, "tile_compression": Compression.GZIP}
    if leaf_size is None:
        writer.finalize(header, {})
    else:
        with patch(
            "pmtiles.writer.optimize_directories", lambda entries, _: build_roots_leaves(entries, leaf_size)
        ):
            writer.finalize(header, {})
    return buf.getvalue()


class FakeUpstream:
    """Serves the discovery documents and PMTiles archives over httpx's mock transport and logs requests."""

    def __init__(self):
        """Start with no archives, no discovery answers and no failures."""
        self.requests: list[httpx.Request] = []
        self.archives: dict[str, bytes] = {}
        self.etags: dict[str, str] = {}
        self.builds: list[str] = []
        self.overture_latest: str | None = None
        self.fail_discovery = False
        self.fail_archives = False

    def publish(self, source: str, version: str, tiles: dict[tuple[int, int, int], bytes]) -> None:
        """Make `version` of `source` the newest one, with an archive holding `tiles`."""
        _, _, archive_url, _, _, _ = CASES[source]
        tile_type = TileType.WEBP if source == "dem" else TileType.MVT
        url = archive_url.format(version)
        self.archives[url] = build_archive(tiles, tile_type)
        if source == "basemap":
            self.builds.append(f"{version}.pmtiles")
        elif source == "buildings":
            self.overture_latest = version
        else:
            self.etags[url] = version

    def tile_reads(self) -> list[httpx.Request]:
        """Range reads of archives."""
        return [r for r in self.requests if r.method == "GET" and "range" in r.headers]

    def discoveries(self) -> list[httpx.Request]:
        """Requests that ask for the newest version."""
        urls = {BUILDS_URL, STAC_URL, DEM_URL}
        return [r for r in self.requests if str(r.url) in urls and "range" not in r.headers]

    def handler(self, request: httpx.Request) -> httpx.Response:
        """Answer one upstream request."""
        self.requests.append(request)
        url = str(request.url)
        if url in (BUILDS_URL, STAC_URL) or (url == DEM_URL and "range" not in request.headers):
            return self._discovery(request, url)
        if url not in self.archives or self.fail_archives:
            return httpx.Response(503)
        headers = {}
        if url in self.etags:
            headers["ETag"] = self.etags[url]
            if request.headers.get("if-match", self.etags[url]) != self.etags[url]:
                return httpx.Response(412)
        start, end = map(int, re.fullmatch(r"bytes=(\d+)-(\d+)", request.headers["range"]).groups())
        return httpx.Response(206, content=self.archives[url][start : end + 1], headers=headers)

    def _discovery(self, request: httpx.Request, url: str) -> httpx.Response:
        if self.fail_discovery:
            return httpx.Response(503)
        if url == DEM_URL:
            etag = self.etags[DEM_URL]
            body, headers = None, {"ETag": etag}
        elif url == BUILDS_URL:
            etag = f'W/"builds-{len(self.builds)}"'
            body = [{"key": key} for key in self.builds]
            headers = {"ETag": etag, "Last-Modified": "Sat, 28 Nov 2026 09:00:00 GMT"}
        else:
            etag = f'W/"stac-{self.overture_latest}"'
            body = {"latest": self.overture_latest}
            headers = {"ETag": etag, "Last-Modified": "Sat, 28 Nov 2026 09:00:00 GMT"}
        if request.headers.get("if-none-match") == etag:
            return httpx.Response(304)
        return (
            httpx.Response(200, json=body, headers=headers)
            if body is not None
            else httpx.Response(200, headers=headers)
        )


class SharedRedisGuard:
    """Stands in for the shared Redis; any use fails the test."""

    def __getattr__(self, name):
        """Fail on any attribute."""
        raise AssertionError(f"the shared Redis was used ({name})")


class DownRedis:
    """A Redis whose every call fails."""

    def __getattr__(self, name):
        """Return a call that fails."""

        async def fail(*args, **kwargs):
            raise ConnectionError("Redis is down")

        return fail


@pytest_asyncio.fixture
async def tile_env(redis, monkeypatch):
    """(client, upstream, tile redis): requests go to the app, upstream calls to FakeUpstream."""
    upstream = FakeUpstream()
    real_client = httpx.AsyncClient
    monkeypatch.setattr(app.state, "redis", SharedRedisGuard(), raising=False)
    monkeypatch.setattr(app.state, "tile_redis", redis, raising=False)
    async with real_client(transport=ASGITransport(app=app), base_url="http://test") as ac:
        monkeypatch.setattr(
            httpx,
            "AsyncClient",
            lambda **kwargs: real_client(transport=httpx.MockTransport(upstream.handler), **kwargs),
        )
        yield ac, upstream, redis


def path(source: str, z: int, x: int, y: int) -> str:
    """The tile URL of `source`."""
    return f"/api/v1/map/tile/{CASES[source][0]}/{source}/{z}/{x}/{y}"


async def age_version_check(redis, source: str, days: float) -> None:
    """Make the stored version of `source` look as if it was last checked `days` ago."""
    await redis.hset(f"version:{source}", "checked", str(int(time.time() - days * 86400)))


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_miss_reads_upstream_then_hit_makes_no_request(tile_env, source):
    """Miss reads upstream then hit makes no request."""
    ac, upstream, redis = tile_env
    _, version, _, data, media_type, encoding = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})

    first = await ac.get(path(source, 2, 1, 1))
    assert first.status_code == 200
    assert first.headers["content-type"] == media_type
    assert first.headers.get("content-encoding") == encoding
    assert "cache-control" not in first.headers
    assert len(upstream.tile_reads()) >= 1
    sha = (await redis.hgetall(f"tile:{source}:{version}:2/1/1"))[b"sha"]
    assert await redis.get(b"blob:" + sha) == data

    seen = len(upstream.requests)
    second = await ac.get(path(source, 2, 1, 1))
    assert second.content == first.content
    assert len(upstream.requests) == seen


@pytest.mark.asyncio
async def test_identical_tiles_share_one_blob(tile_env):
    """Identical tiles share one blob."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 0, 0): MVT, (2, 1, 1): MVT})

    await ac.get(path("basemap", 2, 0, 0))
    await ac.get(path("basemap", 2, 1, 1))

    assert len(await redis.keys("tile:basemap:*")) == 2
    assert len(await redis.keys("blob:*")) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_empty_tile_is_204_and_recorded_without_blob(tile_env, source):
    """Empty tile is 204 and recorded without blob."""
    ac, upstream, redis = tile_env
    _, version, _, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})

    response = await ac.get(path(source, 2, 3, 3))
    assert response.status_code == 204
    assert response.content == b""
    assert (await redis.hgetall(f"tile:{source}:{version}:2/3/3"))[b"sha"] == b""
    assert await redis.keys("blob:*") == []

    seen = len(upstream.requests)
    assert (await ac.get(path(source, 2, 3, 3))).status_code == 204
    assert len(upstream.requests) == seen


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_zoom_past_the_archive_maximum_is_400_without_a_tile_read(tile_env, source):
    """Zoom past the archive maximum is 400 without a tile read."""
    ac, upstream, redis = tile_env
    _, version, _, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})

    response = await ac.get(path(source, 3, 0, 0))
    assert response.status_code == 400
    assert "out of range (0-2)" in response.json()["detail"]
    assert len(upstream.tile_reads()) == 1  # only the header and root directory
    assert await redis.keys("tile:*") == []


@pytest.mark.asyncio
async def test_position_outside_the_grid_is_400_without_any_request(tile_env):
    """Position outside the grid is 400 without any request."""
    ac, upstream, _ = tile_env

    response = await ac.get(path("basemap", 1, 5, 0))

    assert response.status_code == 400
    assert upstream.requests == []


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_first_request_finds_the_newest_version(tile_env, source):
    """First request finds the newest version."""
    ac, upstream, redis = tile_env
    _, version, _, data, _, _ = CASES[source]
    if source == "basemap":
        upstream.builds.append("20261128.pmtiles")
        upstream.builds.append("not-a-build.json")
    upstream.publish(source, version, {(2, 1, 1): data})

    await ac.get(path(source, 2, 1, 1))

    record = await redis.hgetall(f"version:{source}")
    assert record[b"current"] == version.encode()
    assert int(record[b"checked"]) > time.time() - 60
    [discovery] = upstream.discoveries()
    assert "if-none-match" not in discovery.headers


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_version_is_rechecked_only_after_seven_days_with_conditional_headers(tile_env, source):
    """Version is rechecked only after seven days with conditional headers."""
    ac, upstream, redis = tile_env
    _, version, _, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})
    await ac.get(path(source, 2, 1, 1))
    assert len(upstream.discoveries()) == 1

    await age_version_check(redis, source, 6)
    await ac.get(path(source, 2, 1, 1))
    assert len(upstream.discoveries()) == 1

    await age_version_check(redis, source, 8)
    await ac.get(path(source, 2, 1, 1))
    assert len(upstream.discoveries()) == 2
    conditional = upstream.discoveries()[1]
    assert conditional.headers["if-none-match"] == (await redis.hget(f"version:{source}", "etag")).decode()
    assert conditional.method == ("HEAD" if source == "dem" else "GET")
    if source != "dem":
        assert conditional.headers["if-modified-since"] == "Sat, 28 Nov 2026 09:00:00 GMT"
    # A 304 keeps the version and counts as a fresh check.
    record = await redis.hgetall(f"version:{source}")
    assert record[b"current"] == version.encode()
    assert int(record[b"checked"]) > time.time() - 60
    assert b"previous" not in record


@pytest.mark.asyncio
async def test_same_version_in_a_full_answer_keeps_the_version(tile_env):
    """Same version in a full answer keeps the version."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})
    await ac.get(path("basemap", 2, 1, 1))
    await redis.hdel("version:basemap", "etag", "last_modified")
    await age_version_check(redis, "basemap", 8)

    await ac.get(path("basemap", 2, 1, 1))

    record = await redis.hgetall("version:basemap")
    assert record[b"current"] == b"20261129"
    assert b"previous" not in record


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_new_version_becomes_current_and_the_old_one_previous(tile_env, source):
    """New version becomes current and the old one previous."""
    ac, upstream, redis = tile_env
    _, version, _, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})
    await ac.get(path(source, 2, 1, 1))
    new_version = '"etag-2"' if source == "dem" else "20261206" if source == "basemap" else "2026-12-16.0"
    upstream.publish(source, new_version, {(2, 1, 1): newer(data)})
    await age_version_check(redis, source, 8)

    response = await ac.get(path(source, 2, 1, 1))

    record = await redis.hgetall(f"version:{source}")
    assert record[b"current"] == new_version.encode()
    assert record[b"previous"] == version.encode()
    assert response.content == b"newer"
    assert len(await redis.keys(f"tile:{source}:*")) == 2


@pytest.mark.asyncio
async def test_discovery_failure_keeps_the_old_version_and_retries_next_request(tile_env):
    """Discovery failure keeps the old version and retries next request."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})
    await ac.get(path("basemap", 2, 1, 1))
    await age_version_check(redis, "basemap", 8)
    stale = await redis.hget("version:basemap", "checked")
    upstream.fail_discovery = True

    response = await ac.get(path("basemap", 2, 1, 1))
    assert response.status_code == 200
    assert await redis.hget("version:basemap", "current") == b"20261129"
    assert await redis.hget("version:basemap", "checked") == stale

    await ac.get(path("basemap", 2, 1, 1))
    assert len(upstream.discoveries()) == 3


@pytest.mark.asyncio
async def test_no_version_at_all_gives_an_empty_tile_and_stores_nothing(tile_env):
    """No version at all gives an empty tile and stores nothing."""
    ac, upstream, redis = tile_env
    upstream.fail_discovery = True

    response = await ac.get(path("basemap", 2, 1, 1))

    assert response.status_code == 204
    assert await redis.keys("*") == []


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_upstream_failure_serves_the_previous_versions_tile(tile_env, source):
    """Upstream failure serves the previous versions tile."""
    ac, upstream, redis = tile_env
    _, version, _, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})
    await ac.get(path(source, 2, 1, 1))
    new_version = '"etag-2"' if source == "dem" else "20261206" if source == "basemap" else "2026-12-16.0"
    upstream.publish(source, new_version, {(2, 1, 1): newer(data)})
    upstream.fail_archives = True
    await age_version_check(redis, source, 8)

    response = await ac.get(path(source, 2, 1, 1))

    assert response.status_code == 200
    assert response.content != b"newer"
    assert await redis.keys(f"tile:{source}:{new_version}:*") == []


@pytest.mark.asyncio
async def test_upstream_failure_without_a_previous_version_is_empty_and_retried(tile_env):
    """Upstream failure without a previous version is empty and retried."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})
    upstream.fail_archives = True

    assert (await ac.get(path("basemap", 2, 1, 1))).status_code == 204
    assert await redis.keys("tile:*") == []

    upstream.fail_archives = False
    assert (await ac.get(path("basemap", 2, 1, 1))).status_code == 200


@pytest.mark.asyncio
async def test_a_replaced_dem_file_is_not_read_under_the_old_version(tile_env):
    """A replaced dem file is not read under the old version."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', {(2, 1, 1): WEBP, (2, 0, 0): b"other"})
    await ac.get(path("dem", 2, 1, 1))
    upstream.publish("dem", '"etag-2"', {(2, 1, 1): b"new"})

    response = await ac.get(path("dem", 2, 0, 0))

    assert response.status_code == 204
    assert upstream.tile_reads()[-1].headers["if-match"] == '"etag-1"'
    assert await redis.keys("tile:dem:*:2/0/0") == []


@pytest.mark.asyncio
async def test_a_tile_whose_blob_was_evicted_is_read_again(tile_env):
    """A tile whose blob was evicted is read again."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})
    await ac.get(path("basemap", 2, 1, 1))
    await redis.delete(*await redis.keys("blob:*"))
    reads = len(upstream.tile_reads())

    response = await ac.get(path("basemap", 2, 1, 1))

    assert response.status_code == 200
    assert len(upstream.tile_reads()) > reads
    assert len(await redis.keys("blob:*")) == 1


@pytest.mark.asyncio
async def test_leaf_directories_are_read_once_per_version(tile_env):
    """Leaf directories are read once per version."""
    ac, upstream, redis = tile_env
    tiles = {
        (z, x, y): gzip.compress(b"%d/%d/%d" % (z, x, y))
        for z in range(4)
        for x in range(1 << z)
        for y in range(1 << z)
    }
    upstream.publish("basemap", "20261129", {(0, 0, 0): b"x"})
    upstream.archives["https://build.protomaps.com/20261129.pmtiles"] = build_archive(tiles, leaf_size=4)
    (z1, x1, y1), (z2, x2, y2) = tileid_to_zxy(21), tileid_to_zxy(22)  # entries of one leaf

    assert (await ac.get(path("basemap", z1, x1, y1))).content == b"%d/%d/%d" % (z1, x1, y1)
    index = await redis.hgetall("index:basemap:20261129")
    assert any(field.startswith(b"leaf:") for field in index)

    reads = len(upstream.tile_reads())
    assert (await ac.get(path("basemap", z2, x2, y2))).content == b"%d/%d/%d" % (z2, x2, y2)
    assert len(upstream.tile_reads()) == reads + 1  # the tile bytes only


@pytest.mark.asyncio
async def test_without_the_tile_redis_tiles_come_from_upstream(tile_env):
    """Without the tile redis tiles come from upstream."""
    ac, upstream, _ = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})
    app.state.tile_redis = DownRedis()

    response = await ac.get(path("basemap", 2, 1, 1))

    assert response.status_code == 200
    assert response.content == b"vector tile"


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_every_upstream_request_sends_the_platform_user_agent(tile_env, source):
    """Every upstream request sends the platform user agent."""
    ac, upstream, _ = tile_env
    _, version, _, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})

    await ac.get(path(source, 2, 1, 1))

    assert upstream.requests
    assert {r.headers["user-agent"] for r in upstream.requests} == {settings.UPSTREAM_USER_AGENT}


@pytest.mark.asyncio
async def test_tiles_are_cached_only_in_the_tile_redis(tile_env):
    """Tiles are cached only in the tile redis."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})

    await ac.get(path("basemap", 2, 1, 1))

    # The shared Redis is a guard that fails the test on any use; the tile Redis holds all four key kinds.
    prefixes = {key.split(b":")[0] for key in await redis.keys("*")}
    assert prefixes == {b"version", b"index", b"tile", b"blob"}


def terrarium_webp(metres: np.ndarray) -> bytes:
    """A 512-pixel Terrarium tile of the given elevations, stored losslessly."""
    value = metres + 32768
    whole = np.floor(value)
    rgb = np.stack([whole // 256, whole % 256, np.floor((value - whole) * 256)], axis=-1).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(rgb, "RGB").save(buf, "WEBP", lossless=True)
    return buf.getvalue()


def ramp_tiles() -> dict[tuple[int, int, int], bytes]:
    """Zoom-12 tiles x 195-205, y 90-110: 1000 m at pixel column 102400, rising 1 m per pixel."""
    tiles = {}
    for tx in range(195, 206):
        columns = 1000 + tx * 512 + np.arange(512) - 102400
        webp = terrarium_webp(np.tile(columns, (512, 1)))
        tiles.update({(12, tx, ty): webp for ty in range(90, 111)})
    return tiles


def contour_path(z: int, x: int, y: int) -> str:
    """The contour tile URL."""
    return f"/api/v1/map/tile/vector/contours/{z}/{x}/{y}"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("z", "x", "y", "interval", "dem_x", "dem_y"),
    [
        (11, 100, 50, 100, range(199, 203), range(99, 103)),
        (12, 200, 100, 100, range(199, 202), range(99, 102)),
        (13, 400, 200, 50, range(199, 201), range(99, 101)),
        (14, 800, 400, 20, range(199, 201), range(99, 101)),
    ],
)
async def test_contour_tile_is_traced_at_the_zoom_interval_from_the_dem_tiles_around_it(
    tile_env, z, x, y, interval, dem_x, dem_y
):
    """Contour tile is traced at the zoom interval from the dem tiles around it."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles())

    response = await ac.get(contour_path(z, x, y))

    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    assert response.headers["content-type"] == "application/vnd.mapbox-vector-tile"
    features = mapbox_vector_tile.decode(response.content)["contour"]["features"]
    levels = sorted({f["properties"]["ele"] for f in features})
    assert levels
    assert all(level % interval == 0 for level in levels)
    assert {b - a for a, b in zip(levels, levels[1:], strict=False)} <= {interval}
    asked = {key.decode().split(":", 3)[3] for key in await redis.keys('tile:dem:"etag-1":*')}
    assert asked == {f"12/{tx}/{ty}" for tx in dem_x for ty in dem_y}


@pytest.mark.asyncio
async def test_contour_tile_is_stored_under_the_dem_version_and_served_without_requests_next_time(tile_env):
    """Contour tile is stored under the dem version and served without requests next time."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles())

    first = await ac.get(contour_path(11, 100, 50))
    features = mapbox_vector_tile.decode(first.content)["contour"]["features"]
    assert {f["properties"]["ele"]: f["properties"]["rank"] for f in features}[1000] == 3
    assert {f["properties"]["ele"]: f["properties"]["rank"] for f in features}[1500] == 2
    sha = (await redis.hgetall('tile:contours:"etag-1":11/100/50'))[b"sha"]
    assert "contour" in mapbox_vector_tile.decode(gzip.decompress(await redis.get(b"blob:" + sha)))
    assert await redis.exists("version:contours") == 0

    seen = len(upstream.requests)
    second = await ac.get(contour_path(11, 100, 50))
    assert second.content == first.content
    assert len(upstream.requests) == seen


@pytest.mark.asyncio
async def test_flat_sea_has_no_contour_tile_but_a_record(tile_env):
    """Flat sea has no contour tile but a record."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', {(12, 200, 100): terrarium_webp(np.zeros((512, 512)))})

    response = await ac.get(contour_path(12, 200, 100))

    assert response.status_code == 204
    assert (await redis.hgetall('tile:contours:"etag-1":12/200/100'))[b"sha"] == b""
    assert len(await redis.keys("blob:*")) == 1  # the elevation tile only


@pytest.mark.asyncio
async def test_contours_stop_at_zoom_14(tile_env):
    """Contours stop at zoom 14."""
    ac, upstream, _ = tile_env

    response = await ac.get(contour_path(15, 0, 0))

    assert response.status_code == 400
    assert "out of range (0-14)" in response.json()["detail"]
    assert upstream.requests == []


@pytest.mark.asyncio
async def test_contours_below_zoom_11_are_empty_without_any_request(tile_env):
    """Contours below zoom 11 are empty without any request."""
    ac, upstream, redis = tile_env

    response = await ac.get(contour_path(10, 0, 0))

    assert response.status_code == 204
    assert upstream.requests == []
    assert await redis.keys("*") == []


@pytest.mark.asyncio
async def test_dem_failure_serves_the_previous_versions_contours(tile_env):
    """Dem failure serves the previous versions contours."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles())
    first = await ac.get(contour_path(14, 800, 400))
    upstream.publish("dem", '"etag-2"', ramp_tiles())
    upstream.fail_archives = True
    await age_version_check(redis, "dem", 8)

    response = await ac.get(contour_path(14, 800, 400))

    assert response.content == first.content
    assert await redis.keys('tile:contours:"etag-2":*') == []


@pytest.mark.asyncio
async def test_dem_failure_without_a_previous_version_is_empty_and_retried(tile_env):
    """Dem failure without a previous version is empty and retried."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles())
    upstream.fail_archives = True

    assert (await ac.get(contour_path(14, 800, 400))).status_code == 204
    assert await redis.keys("tile:contours:*") == []

    upstream.fail_archives = False
    assert (await ac.get(contour_path(14, 800, 400))).status_code == 200
