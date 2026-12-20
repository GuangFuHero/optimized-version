"""Tests for vector and terrain tiles read from PMTiles archives; every upstream is mocked."""

import asyncio
import gzip
import hashlib
import io
import math
import os
import re
import threading
import time
from unittest.mock import patch

import duckdb
import httpx
import mapbox_vector_tile
import numpy as np
import pytest
import pytest_asyncio
import shapely
from httpx import ASGITransport
from PIL import Image
from pmtiles.tile import Compression, TileType, tileid_to_zxy, zxy_to_tileid
from pmtiles.writer import Writer, build_roots_leaves
from sqlalchemy import update
from sqlalchemy.exc import OperationalError

os.environ["ENV"] = "testing"

from app.core.config import Settings, settings  # noqa: E402
from app.main import app  # noqa: E402
from app.models.project_settings import ProjectSettings  # noqa: E402
from app.repositories.project_settings_repository import project_settings_repository  # noqa: E402
from app.services import county_tiles, tile_proxy, vector_tiles  # noqa: E402
from app.services.address import NON_STRICT_SSL  # noqa: E402

BUILDS_URL = "https://build-metadata.protomaps.dev/builds.json"
STAC_URL = "https://stac.overturemaps.org/"
DEM_URL = "https://download.mapterhorn.com/planet.pmtiles"
GIBS_DATES_URL = (
    "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/"
    "HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/GoogleMapsCompatible_Level12/all/all.xml"
)
SATELLITE_TILE_PREFIXES = (
    "https://wmts.nlsc.gov.tw/",
    "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/HLS_S30",
)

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
    tiles: dict[tuple[int, int, int], bytes],
    tile_type: TileType = TileType.MVT,
    leaf_size: int | None = None,
    tile_compression: Compression = Compression.GZIP,
) -> bytes:
    """A PMTiles archive holding `tiles` (z, x, y -> bytes); `leaf_size` puts entries in leaves."""
    buf = io.BytesIO()
    writer = Writer(buf)
    for (z, x, y), data in sorted(tiles.items(), key=lambda item: zxy_to_tileid(*item[0])):
        writer.write_tile(zxy_to_tileid(z, x, y), data)
    header = {"tile_type": tile_type, "tile_compression": tile_compression}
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
        self.ignore_ranges = False
        self.client_kwargs: list[dict] = []
        self.satellite_body = b"JPEG-1"
        self.satellite_status = 200
        self.satellite_content_type = "image/jpeg"
        self.satellite_fails = False
        self.fail_dates = False

    def satellite_reads(self) -> list[httpx.Request]:
        """Requests for satellite tile images."""
        return [r for r in self.requests if str(r.url).startswith(SATELLITE_TILE_PREFIXES)]

    def _satellite(self, request: httpx.Request) -> httpx.Response:
        if self.satellite_fails:
            raise httpx.ConnectError("unreachable")
        if self.satellite_status != 200:
            return httpx.Response(self.satellite_status)
        etag = f'"{hash(self.satellite_body)}"'
        if request.headers.get("if-none-match") == etag:
            return httpx.Response(304)
        headers = {
            "ETag": etag,
            "Last-Modified": "Sat, 28 Nov 2026 09:00:00 GMT",
            "Content-Type": self.satellite_content_type,
        }
        return httpx.Response(200, content=self.satellite_body, headers=headers)

    def publish(self, source: str, version: str, tiles: dict[tuple[int, int, int], bytes]) -> None:
        """Make `version` of `source` the newest one, with an archive holding `tiles`."""
        _, _, archive_url, _, _, _ = CASES[source]
        tile_type = TileType.WEBP if source == "dem" else TileType.MVT
        url = archive_url.format(version)
        compression = Compression.NONE if source == "dem" else Compression.GZIP
        self.archives[url] = build_archive(tiles, tile_type, tile_compression=compression)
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
        if url == GIBS_DATES_URL:
            if self.fail_dates:
                return httpx.Response(503)
            return httpx.Response(200, text="<Domain>2026-11-20/2026-11-28/P1D</Domain>")
        if url.startswith(SATELLITE_TILE_PREFIXES):
            return self._satellite(request)
        if url in (BUILDS_URL, STAC_URL) or (url == DEM_URL and "range" not in request.headers):
            return self._discovery(request, url)
        if self.fail_archives:
            return httpx.Response(503)
        if url not in self.archives:
            return httpx.Response(404)
        headers = {}
        if url in self.etags:
            headers["ETag"] = self.etags[url]
            if request.headers.get("if-match", self.etags[url]) != self.etags[url]:
                return httpx.Response(412)
        if self.ignore_ranges:
            return httpx.Response(200, content=self.archives[url])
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
    """A Redis whose every call fails; `calls` counts them."""

    calls = 0

    def __getattr__(self, name):
        """Return a call that fails."""

        async def fail(*args, **kwargs):
            self.calls += 1
            raise ConnectionError("Redis is down")

        return fail


class ExpiryFails:
    """A Redis that answers like `redis`, except that setting an expiry and transactions fail."""

    def __init__(self, redis):
        """Wrap `redis`."""
        self._redis = redis

    def __getattr__(self, name):
        """Pass a call on to the wrapped Redis."""
        return getattr(self._redis, name)

    async def expire(self, *args, **kwargs):
        """Fail, as a Redis that went away between two calls would."""
        raise ConnectionError("Redis is down")

    def pipeline(self, *args, **kwargs):
        """Fail, as a Redis that went away between two calls would."""
        raise ConnectionError("Redis is down")


@pytest_asyncio.fixture
async def tile_env(redis, monkeypatch):
    """(client, upstream, tile redis): requests go to the app, upstream calls to FakeUpstream."""
    upstream = FakeUpstream()
    real_client = httpx.AsyncClient
    monkeypatch.setattr(app.state, "redis", SharedRedisGuard(), raising=False)
    monkeypatch.setattr(app.state, "tile_redis", redis, raising=False)
    # The made-up tiles lie anywhere on the globe, so the map's bounds are all of it, read just now.
    monkeypatch.setattr(
        vector_tiles, "_map_bounds_cache", {"box": (-180, -90, 180, 90), "read": time.monotonic()}
    )
    async with real_client(transport=ASGITransport(app=app), base_url="http://test") as ac:
        monkeypatch.setattr(
            httpx,
            "AsyncClient",
            lambda **kwargs: upstream.client_kwargs.append(kwargs)
            or real_client(transport=httpx.MockTransport(upstream.handler), **kwargs),
        )
        yield ac, upstream, redis


def path(source: str, z: int, x: int, y: int) -> str:
    """The tile URL of `source`."""
    return f"/api/v1/map/tile/{CASES[source][0]}/{source}/{z}/{x}/{y}"


async def age_version_check(redis, source: str, days: float) -> None:
    """Make the stored version of `source` look as if it was last checked `days` ago."""
    long_ago = str(int(time.time() - days * 86400))
    await redis.hset(f"version:{source}", mapping={"checked": long_ago, "tried": long_ago})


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
@pytest.mark.parametrize(("source", "deepest"), [("basemap", 15), ("buildings", 14), ("dem", 12)])
async def test_zoom_past_the_source_maximum_is_400_without_any_request(tile_env, source, deepest):
    """Zoom past the source maximum is 400 without any request."""
    ac, upstream, redis = tile_env
    _, version, _, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})

    response = await ac.get(path(source, deepest + 1, 0, 0))

    assert response.status_code == 400
    assert f"out of range (0-{deepest})" in response.json()["detail"]
    assert upstream.requests == []
    assert await redis.keys("*") == []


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
async def test_a_failed_version_check_keeps_the_old_version_and_is_repeated_after_an_hour(tile_env):
    """A failed version check keeps the old version and is repeated only after an hour."""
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
    assert int(await redis.hget("version:basemap", "tried")) > time.time() - 60

    await ac.get(path("basemap", 2, 1, 1))
    assert len(upstream.discoveries()) == 2

    await redis.hset("version:basemap", "tried", str(int(time.time()) - 3601))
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
    first = await ac.get(path(source, 2, 1, 1))
    new_version = '"etag-2"' if source == "dem" else "20261206" if source == "basemap" else "2026-12-16.0"
    upstream.publish(source, new_version, {(2, 1, 1): newer(data)})
    upstream.fail_archives = True
    await age_version_check(redis, source, 8)

    response = await ac.get(path(source, 2, 1, 1))

    assert response.status_code == 200
    assert response.content == first.content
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
@pytest.mark.parametrize("source", ALL_SOURCES)
async def test_a_deleted_or_replaced_archive_is_followed_to_the_new_version_at_most_once_an_hour(
    tile_env, source
):
    """A deleted (404) or replaced (412) archive makes a version check, at most once an hour."""
    ac, upstream, redis = tile_env
    _, version, archive_url, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data, (2, 0, 0): data})
    await ac.get(path(source, 2, 1, 1))
    new_version = '"etag-2"' if source == "dem" else "20261206" if source == "basemap" else "2026-12-16.0"
    upstream.publish(source, new_version, {(2, 0, 0): newer(data)})
    if source != "dem":
        del upstream.archives[archive_url.format(version)]

    # The version was just checked: no new check, so no tile; a replaced file is read under the old version.
    response = await ac.get(path(source, 2, 0, 0))
    assert response.status_code == 204
    assert len(upstream.discoveries()) == 1
    assert upstream.tile_reads()[-1].headers.get("if-match") == (version if source == "dem" else None)
    assert await redis.keys(f"tile:{source}:*:2/0/0") == []

    await redis.hset(f"version:{source}", "tried", str(int(time.time()) - 3601))
    response = await ac.get(path(source, 2, 0, 0))
    assert response.content == b"newer"
    assert len(upstream.discoveries()) == 2
    record = await redis.hgetall(f"version:{source}")
    assert (record[b"current"], record[b"previous"]) == (new_version.encode(), version.encode())
    assert len(await redis.keys(f"tile:{source}:{new_version}:2/0/0")) == 1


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
    app.state.tile_redis = down = DownRedis()

    response = await ac.get(path("basemap", 2, 1, 1))

    assert response.status_code == 200
    assert response.content == b"vector tile"
    # One failed call, then the tile Redis is left alone for 30 seconds and tried again after.
    assert down.calls == 1
    await ac.get(path("basemap", 2, 1, 1))
    assert down.calls == 1
    tile_proxy._tile_redis_skip["until"] = time.monotonic()
    await ac.get(path("basemap", 2, 1, 1))
    assert down.calls == 2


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


def ramp_tiles(base: float = 1000) -> dict[tuple[int, int, int], bytes]:
    """Zoom-12 tiles x 195-205, y 90-110: `base` metres at pixel column 102400, rising 1 m per pixel."""
    tiles = {}
    for tx in range(195, 206):
        columns = base + tx * 512 + np.arange(512) - 102400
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


@pytest.mark.asyncio
async def test_a_replaced_dem_file_is_followed_to_the_new_version_for_contours(tile_env):
    """A replaced dem file makes the contours' elevation reads check the version, then use the new one."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles())
    await ac.get(contour_path(14, 800, 400))
    upstream.publish("dem", '"etag-2"', ramp_tiles(base=2000))

    # This tile needs elevation tiles that were not read yet, and the version was just checked.
    assert (await ac.get(contour_path(14, 804, 400))).status_code == 204
    assert len(upstream.discoveries()) == 1

    await redis.hset("version:dem", "tried", str(int(time.time()) - 3601))
    response = await ac.get(contour_path(14, 804, 400))
    assert mapbox_vector_tile.decode(response.content)["contour"]["features"]
    assert await redis.hget("version:dem", "current") == b'"etag-2"'
    assert len(await redis.keys('tile:contours:"etag-2":*')) == 1


RELEASE = "2026-11-18.0"


def row_latitude(row: float, n: int) -> float:
    """Latitude in degrees at tile row `row` of an n-row world."""
    return math.degrees(2 * math.atan(math.exp(math.pi * (1 - 2 * row / n))) - math.pi / 2)


def crossing_line(z: int, x: int, y: int) -> bytes:
    """WKB of a line from a quarter to three quarters across tile z/x/y, in degrees."""
    n = 2**z
    lon = lambda column: column / n * 360 - 180  # noqa: E731
    line = shapely.LineString(
        [(lon(x + 0.25), row_latitude(y + 0.25, n)), (lon(x + 0.75), row_latitude(y + 0.75, n))]
    )
    return shapely.to_wkb(line)


def county_path(z: int, x: int, y: int) -> str:
    """The county tile URL."""
    return f"/api/v1/map/tile/vector/counties/{z}/{x}/{y}"


@pytest.fixture
def county_queries(monkeypatch):
    """Replace the DuckDB query: records each (release, bounds) and returns what `result` holds."""

    class Queries:
        calls: list = []
        result: list = []
        error: Exception | None = None

    queries = Queries()
    queries.calls = []

    def fetch(release, bounds):
        queries.calls.append((release, bounds))
        if queries.error:
            raise queries.error
        return queries.result

    monkeypatch.setattr(county_tiles, "fetch_wkb", fetch)
    return queries


@pytest.mark.asyncio
async def test_county_tile_is_queried_once_for_the_tile_bounds_then_served_from_the_cache(
    tile_env, county_queries
):
    """County tile is queried once for the tile bounds then served from the cache."""
    ac, upstream, redis = tile_env
    upstream.publish("buildings", RELEASE, {(2, 1, 1): MVT})
    county_queries.result = [crossing_line(8, 214, 110)]

    first = await ac.get(county_path(8, 214, 110))

    assert first.status_code == 200
    assert first.headers["content-encoding"] == "gzip"
    assert first.headers["content-type"] == "application/vnd.mapbox-vector-tile"
    assert len(mapbox_vector_tile.decode(first.content)["county"]["features"]) == 1
    [(release, (west, south, east, north))] = county_queries.calls
    pad = 1 / 64
    assert release == RELEASE
    assert west == pytest.approx((214 - pad) / 256 * 360 - 180)
    assert east == pytest.approx((214 + 1 + pad) / 256 * 360 - 180)
    assert north == pytest.approx(row_latitude(110 - pad, 256))
    assert south == pytest.approx(row_latitude(110 + 1 + pad, 256))
    assert await redis.exists(f"tile:counties:{RELEASE}:8/214/110") == 1
    assert await redis.exists("version:counties") == 0

    second = await ac.get(county_path(8, 214, 110))
    assert second.content == first.content
    assert len(county_queries.calls) == 1


@pytest.mark.asyncio
async def test_counties_stop_at_zoom_12(tile_env, county_queries):
    """Counties stop at zoom 12."""
    ac, upstream, _ = tile_env

    response = await ac.get(county_path(13, 0, 0))

    assert response.status_code == 400
    assert "out of range (0-12)" in response.json()["detail"]
    assert upstream.requests == []
    assert county_queries.calls == []


@pytest.mark.asyncio
async def test_counties_below_zoom_7_are_empty_without_a_query(tile_env, county_queries):
    """Counties below zoom 7 are empty without a query."""
    ac, upstream, redis = tile_env

    response = await ac.get(county_path(6, 0, 0))

    assert response.status_code == 204
    assert upstream.requests == []
    assert county_queries.calls == []
    assert await redis.keys("*") == []


@pytest.mark.asyncio
@pytest.mark.parametrize("lines", [[], [crossing_line(8, 100, 100)]], ids=["no border", "border elsewhere"])
async def test_county_tile_without_a_border_is_empty_with_a_record(tile_env, county_queries, lines):
    """County tile without a border is empty with a record."""
    ac, upstream, redis = tile_env
    upstream.publish("buildings", RELEASE, {(2, 1, 1): MVT})
    county_queries.result = lines

    response = await ac.get(county_path(8, 214, 110))

    assert response.status_code == 204
    assert (await redis.hgetall(f"tile:counties:{RELEASE}:8/214/110"))[b"sha"] == b""
    assert await redis.keys("blob:*") == []


@pytest.mark.asyncio
async def test_duckdb_failure_serves_the_previous_releases_county_tile(tile_env, county_queries):
    """Duckdb failure serves the previous releases county tile."""
    ac, upstream, redis = tile_env
    upstream.publish("buildings", RELEASE, {(2, 1, 1): MVT})
    county_queries.result = [crossing_line(8, 214, 110)]
    first = await ac.get(county_path(8, 214, 110))
    upstream.publish("buildings", "2026-12-16.0", {(2, 1, 1): MVT})
    county_queries.error = duckdb.IOException("S3 is unreachable")
    await age_version_check(redis, "buildings", 8)

    response = await ac.get(county_path(8, 214, 110))

    assert response.content == first.content
    assert await redis.keys("tile:counties:2026-12-16.0:*") == []


@pytest.mark.asyncio
async def test_duckdb_failure_without_a_previous_release_is_empty_and_retried(tile_env, county_queries):
    """Duckdb failure without a previous release is empty and retried."""
    ac, upstream, redis = tile_env
    upstream.publish("buildings", RELEASE, {(2, 1, 1): MVT})
    county_queries.error = duckdb.IOException("S3 is unreachable")

    assert (await ac.get(county_path(8, 214, 110))).status_code == 204
    assert await redis.keys("tile:counties:*") == []

    county_queries.error = None
    county_queries.result = [crossing_line(8, 214, 110)]
    assert (await ac.get(county_path(8, 214, 110))).status_code == 200


def test_county_connection_is_capped_and_never_installs_extensions():
    """County connection is capped and never installs extensions."""
    con = duckdb.connect()
    county_tiles.configure(con)

    def setting(name):
        return con.execute(f"SELECT current_setting('{name}')").fetchone()[0]

    assert setting("threads") == 2
    assert setting("memory_limit").startswith("244")  # 256 MB, shown in MiB
    assert setting("autoinstall_known_extensions") is False
    assert setting("autoload_known_extensions") is False
    assert setting("allow_community_extensions") is False


def test_county_tile_bounds_widen_the_tile_by_the_buffer():
    """County tile bounds widen the tile by the buffer."""
    west, south, east, north = county_tiles.tile_bounds(7, 0, 64)

    pad = 1 / 64
    assert west == pytest.approx(-180 - 360 / 128 * pad)
    assert east == pytest.approx(-180 + 360 / 128 * (1 + pad))
    assert north == pytest.approx(row_latitude(64 - pad, 128))
    assert south == pytest.approx(row_latitude(65 + pad, 128))


SATELLITE_SOURCES = ["nlsc", "nasa_gibs"]
GIBS_DATE = "2026-11-27"


@pytest.fixture
def satellite(tile_env, monkeypatch, request):
    """tile_env with the satellite setting at the parametrized source, plus that source's version."""
    source = request.param
    monkeypatch.setattr(settings, "SATELLITE_SOURCE", source)
    ac, upstream, redis = tile_env
    return ac, upstream, redis, "PHOTO2" if source == "nlsc" else GIBS_DATE


def tile_containing(lon: float, lat: float, z: int) -> tuple[int, int]:
    """The (x, y) of the tile at zoom z that contains the point."""
    n = 2**z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return x, y


def satellite_path(z: int, x: int, y: int) -> str:
    """The source-free satellite tile URL."""
    return f"/api/v1/map/tile/satellite/{z}/{x}/{y}"


HUALIEN = (10, 857, 442)


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
async def test_satellite_miss_reads_upstream_then_hit_makes_no_request(satellite):
    """Satellite miss reads upstream then hit makes no request."""
    ac, upstream, redis, version = satellite

    first = await ac.get(satellite_path(*HUALIEN))

    assert first.status_code == 200
    assert first.content == b"JPEG-1"
    assert first.headers["content-type"] == "image/jpeg"
    assert "cache-control" not in first.headers
    source = settings.SATELLITE_SOURCE
    record = await redis.hgetall(f"tile:{source}:{version}:10/857/442")
    assert record[b"content_type"] == b"image/jpeg"
    assert float(record[b"expires"]) > time.time()
    assert record[b"etag"] and record[b"last_modified"]
    assert await redis.get(b"blob:" + record[b"sha"]) == b"JPEG-1"
    assert len(upstream.satellite_reads()) == 1

    seen = len(upstream.requests)
    second = await ac.get(satellite_path(*HUALIEN))
    assert second.content == b"JPEG-1"
    assert len(upstream.requests) == seen
    assert len(upstream.satellite_reads()) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
@pytest.mark.parametrize(
    ("place", "lon", "lat", "served"),
    [
        ("Taiwan", 121.42, 23.66, True),
        ("Penghu", 119.58, 23.57, True),
        ("Orchid Island", 121.55, 22.05, True),
        ("Kinmen", 118.32, 24.45, True),
        ("Matsu", 120.2, 26.15, True),
        ("mainland next to Kinmen", 118.0, 24.5, False),
        ("Yonaguni", 123.0, 24.45, False),
        ("Okinawa", 127.7, 26.3, False),
    ],
)
async def test_tiles_are_served_only_inside_the_bounds(satellite, county_queries, place, lon, lat, served):
    """Outside the default bounds every tile type is empty and reaches no upstream, county query or cache."""
    ac, upstream, redis, _ = satellite
    vector_tiles._map_bounds_cache["box"] = Settings.model_fields["MAP_BOUNDS"].default
    x, y = tile_containing(lon, lat, 12)

    response = await ac.get(satellite_path(12, x, y))

    assert response.status_code == (200 if served else 204), place
    if not served:
        for source in (
            "vector/basemap",
            "vector/buildings",
            "terrain/dem",
            "vector/contours",
            "vector/counties",
        ):
            assert (await ac.get(f"/api/v1/map/tile/{source}/12/{x}/{y}")).status_code == 204, source
        assert upstream.requests == []
        assert county_queries.calls == []
        assert await redis.keys("*") == []


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", ["nlsc"], indirect=True)
async def test_the_settings_row_sets_the_bounds_and_is_read_again_only_after_a_minute(
    satellite, db, fresh_app_engine, monkeypatch
):
    """The row's bounds replace `MAP_BOUNDS`, a change shows a minute on, a database error keeps the box."""
    ac, _, _, _ = satellite
    monkeypatch.setattr(settings, "MAP_BOUNDS", (118.13, 21.85, 122.10, 26.40))
    cache = vector_tiles._map_bounds_cache
    taiwan = satellite_path(12, *tile_containing(121.42, 23.66, 12))
    okinawa = satellite_path(12, *tile_containing(127.7, 26.3, 12))

    async def status(url, *, minute_later=False):
        if minute_later:
            cache["read"] = time.monotonic() - 61
        return (await ac.get(url)).status_code

    cache["read"] = float("-inf")
    assert await status(taiwan) == 200  # no row: MAP_BOUNDS
    db.add(
        ProjectSettings(
            name="花蓮 0816",
            map_bounds_west=127.0,
            map_bounds_south=26.0,
            map_bounds_east=128.5,
            map_bounds_north=26.9,
        )
    )
    await db.commit()
    assert await status(taiwan) == 200  # the row is not looked at again yet
    assert await status(okinawa, minute_later=True) == 200
    assert await status(taiwan) == 204

    # Requests that arrive while the first read is running share it, and a cancelled read is not counted.
    monkeypatch.setattr(vector_tiles, "_map_bounds_lock", asyncio.Lock())
    real_read = project_settings_repository.get_singleton
    gate, entered = asyncio.Event(), asyncio.Event()

    async def gated_read(session):
        entered.set()
        await asyncio.wait_for(gate.wait(), timeout=5)
        return await real_read(session)

    with monkeypatch.context() as patched:
        patched.setattr(project_settings_repository, "get_singleton", gated_read)
        cache.update(box=None, read=float("-inf"))
        both = asyncio.gather(ac.get(taiwan), ac.get(taiwan))
        await asyncio.wait_for(entered.wait(), timeout=5)
        for _ in range(50):
            await asyncio.sleep(0)
        gate.set()
        assert [r.status_code for r in await asyncio.wait_for(both, timeout=5)] == [204, 204]

        # A read that never answers is given up on, and the box is `MAP_BOUNDS` again.
        gate.clear()
        cache.update(box=None, read=float("-inf"))
        with monkeypatch.context() as quick:
            quick.setattr(vector_tiles, "BOUNDS_READ_SECONDS", 0.1)
            assert (await asyncio.wait_for(ac.get(taiwan), timeout=2)).status_code == 200

        gate.clear()
        entered.clear()
        cache.update(box=None, read=float("-inf"))
        first = asyncio.create_task(ac.get(taiwan))
        await asyncio.wait_for(entered.wait(), timeout=5)
        first.cancel()
        with pytest.raises(asyncio.CancelledError):
            await first
        gate.set()
        assert await status(okinawa) == 200
        assert await status(taiwan) == 204

    with patch.object(
        project_settings_repository, "get_singleton", side_effect=OperationalError("x", None, Exception())
    ):
        cache["read"] = time.monotonic() - 61
        assert await status(okinawa) == 200  # the error keeps the old box
    await db.execute(
        update(ProjectSettings).values(
            map_bounds_west=None, map_bounds_south=None, map_bounds_east=None, map_bounds_north=None
        )
    )
    await db.commit()
    assert await status(okinawa) == 200  # the failed read counted: no new try yet
    assert await status(taiwan, minute_later=True) == 200  # no bounds in the row: MAP_BOUNDS


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
async def test_expired_satellite_tile_is_asked_for_with_its_validators(satellite, monkeypatch):
    """Expired satellite tile is asked for with its validators; a 304 renews it unless it was replaced."""
    ac, upstream, redis, version = satellite
    key = f"tile:{settings.SATELLITE_SOURCE}:{version}:10/857/442"
    await ac.get(satellite_path(*HUALIEN))
    record = await redis.hgetall(key)
    await redis.hset(key, "expires", "1")

    response = await ac.get(satellite_path(*HUALIEN))

    assert response.content == b"JPEG-1"
    conditional = upstream.satellite_reads()[-1]
    assert conditional.headers["if-none-match"] == record[b"etag"].decode()
    assert conditional.headers["if-modified-since"] == record[b"last_modified"].decode()
    renewed = await redis.hgetall(key)
    assert float(renewed[b"expires"]) > time.time()
    assert renewed[b"sha"] == record[b"sha"]
    assert len(await redis.keys("blob:*")) == 1

    # A record replaced while the answer was on its way is left as it is.
    await redis.hset(key, "expires", "1")
    asked = vector_tiles._satellite_response

    async def replaced_meanwhile(*args):
        response = await asked(*args)
        await redis.hset(key, mapping={"sha": "other", "expires": "5", "etag": '"other"'})
        return response

    monkeypatch.setattr(vector_tiles, "_satellite_response", replaced_meanwhile)
    response = await ac.get(satellite_path(*HUALIEN))

    assert response.content == b"JPEG-1"
    replaced = await redis.hgetall(key)
    assert (replaced[b"sha"], replaced[b"expires"], replaced[b"etag"]) == (b"other", b"5", b'"other"')


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
async def test_expired_satellite_tile_with_new_content_is_stored_again(satellite):
    """Expired satellite tile with new content is stored again."""
    ac, upstream, redis, version = satellite
    key = f"tile:{settings.SATELLITE_SOURCE}:{version}:10/857/442"
    await ac.get(satellite_path(*HUALIEN))
    await redis.hset(key, "expires", "1")
    upstream.satellite_body = b"JPEG-2"

    response = await ac.get(satellite_path(*HUALIEN))

    assert response.content == b"JPEG-2"
    assert await redis.get(b"blob:" + (await redis.hget(key, "sha"))) == b"JPEG-2"
    assert float(await redis.hget(key, "expires")) > time.time()


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
@pytest.mark.parametrize("failure", ["unreachable", "server error", "error page"])
async def test_expired_satellite_tile_is_served_when_upstream_fails(satellite, failure):
    """Expired satellite tile is served when upstream fails or answers with an error page."""
    ac, upstream, redis, version = satellite
    key = f"tile:{settings.SATELLITE_SOURCE}:{version}:10/857/442"
    await ac.get(satellite_path(*HUALIEN))
    await redis.hset(key, "expires", "1")
    if failure == "error page":
        upstream.satellite_body = b"<html>error</html>"
        upstream.satellite_content_type = "text/html"
    else:
        upstream.satellite_fails = failure == "unreachable"
        upstream.satellite_status = 503

    response = await ac.get(satellite_path(*HUALIEN))

    assert response.status_code == 200
    assert response.content == b"JPEG-1"
    assert await redis.hget(key, "expires") == b"1"


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", ["nasa_gibs"], indirect=True)
async def test_gibs_tiles_of_the_last_date_are_served_when_the_date_cannot_be_read(satellite):
    """Gibs tiles of the last date are served when the date cannot be read; with no copy they are empty."""
    ac, upstream, redis, _ = satellite
    await ac.get(satellite_path(*HUALIEN))
    await redis.delete("tile:nasa_gibs:date")
    upstream.fail_dates = True

    cached = await ac.get(satellite_path(*HUALIEN))

    assert cached.status_code == 200
    assert cached.content == b"JPEG-1"

    # The last date is then used without asking GIBS again, for a few minutes only.
    def date_requests():
        return [r for r in upstream.requests if str(r.url) == GIBS_DATES_URL]

    asked = len(date_requests())
    assert 0 < await redis.ttl("tile:nasa_gibs:date") <= 300
    assert (await ac.get(satellite_path(*HUALIEN))).content == b"JPEG-1"
    assert len(date_requests()) == asked

    upstream.satellite_status = 503
    assert (await ac.get(satellite_path(10, 858, 442))).status_code == 204

    await redis.delete("tile:nasa_gibs:date", "tile:nasa_gibs:last-date")
    assert (await ac.get(satellite_path(*HUALIEN))).status_code == 204


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", ["nasa_gibs"], indirect=True)
async def test_gibs_empty_answer_is_a_failed_read(satellite):
    """Gibs empty answer is a failed read: nothing is stored, and an expired copy is served."""
    ac, upstream, redis, version = satellite
    key = f"tile:nasa_gibs:{version}:10/857/442"
    upstream.satellite_body = b""

    assert (await ac.get(satellite_path(*HUALIEN))).status_code == 204
    assert await redis.keys("tile:*:*:10/*") == []

    upstream.satellite_body = b"JPEG-1"
    await ac.get(satellite_path(*HUALIEN))
    await redis.hset(key, "expires", "1")
    upstream.satellite_body = b""

    response = await ac.get(satellite_path(*HUALIEN))

    assert response.content == b"JPEG-1"
    assert await redis.hget(key, "expires") == b"1"


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
@pytest.mark.parametrize("failure", ["server error", "error page"])
async def test_satellite_miss_with_upstream_failure_is_empty_and_retried(satellite, failure):
    """Satellite miss with upstream failure or an error page is empty and retried."""
    ac, upstream, redis, _ = satellite
    if failure == "error page":
        upstream.satellite_body = b"<html>error</html>"
        upstream.satellite_content_type = "text/html"
    else:
        upstream.satellite_status = 503

    assert (await ac.get(satellite_path(*HUALIEN))).status_code == 204
    assert await redis.keys("tile:*:*:10/*") == []

    upstream.satellite_status = 200
    upstream.satellite_body = b"JPEG-1"
    upstream.satellite_content_type = "image/jpeg"
    assert (await ac.get(satellite_path(*HUALIEN))).status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
async def test_satellite_zoom_limit_follows_the_source(satellite):
    """Satellite zoom limit follows the source."""
    ac, upstream, _, _ = satellite
    x, y = tile_containing(121.42, 23.66, 13)

    unknown = await ac.get(satellite_path(13, x, y), params={"source": "eox"})
    assert unknown.status_code == 422
    assert upstream.requests == []

    response = await ac.get(satellite_path(13, x, y))

    if settings.SATELLITE_SOURCE == "nasa_gibs":
        assert response.status_code == 400
        assert "out of range (0-12)" in response.json()["detail"]
        assert upstream.requests == []
    else:
        assert response.status_code == 200

    named = await ac.get(satellite_path(13, x, y), params={"source": "nasa_gibs"})

    assert named.status_code == 400
    assert "out of range (0-12)" in named.json()["detail"]


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
async def test_satellite_requests_use_the_platform_user_agent_and_the_sources_tls(satellite):
    """Satellite requests use the platform user agent and the sources tls."""
    ac, upstream, _, _ = satellite

    await ac.get(satellite_path(*HUALIEN))

    assert upstream.requests
    assert {r.headers["user-agent"] for r in upstream.requests} == {settings.UPSTREAM_USER_AGENT}
    assert all("referer" not in r.headers for r in upstream.requests)
    expected = NON_STRICT_SSL if settings.SATELLITE_SOURCE == "nlsc" else True
    assert [kwargs["verify"] for kwargs in upstream.client_kwargs if "verify" in kwargs] == [expected]


@pytest.mark.asyncio
@pytest.mark.parametrize("satellite", SATELLITE_SOURCES, indirect=True)
async def test_the_setting_picks_the_provider_and_its_attribution(satellite):
    """The setting picks the provider and its attribution; the address can name the other source."""
    ac, upstream, redis, version = satellite
    hosts = {"nlsc": "wmts.nlsc.gov.tw", "nasa_gibs": "gibs.earthdata.nasa.gov"}
    other = "nasa_gibs" if settings.SATELLITE_SOURCE == "nlsc" else "nlsc"
    other_key = f"tile:{other}:{'PHOTO2' if other == 'nlsc' else GIBS_DATE}:10/857/442"

    named = await ac.get(satellite_path(*HUALIEN), params={"source": other})

    assert named.status_code == 200
    assert upstream.satellite_reads()[0].url.host == hosts[other]
    assert await redis.keys("tile:*:10/857/442") == [other_key.encode()]

    await ac.get(satellite_path(*HUALIEN))
    attribution = await ac.get("/api/v1/map/attribution/satellite")

    assert upstream.satellite_reads()[1].url.host == hosts[settings.SATELLITE_SOURCE]
    assert await redis.exists(f"tile:{settings.SATELLITE_SOURCE}:{version}:10/857/442")
    assert attribution.status_code == 200
    assert attribution.json()["source"] == settings.SATELLITE_SOURCE
    assert attribution.json()["max_zoom"] == {"nlsc": 19, "nasa_gibs": 12}[settings.SATELLITE_SOURCE]


@pytest.mark.asyncio
async def test_satellite_tiles_come_from_upstream_when_the_tile_redis_is_down(tile_env):
    """Satellite tiles come from upstream when the tile redis is down."""
    ac, upstream, _ = tile_env
    app.state.tile_redis = down = DownRedis()

    response = await ac.get(satellite_path(*HUALIEN))

    assert response.status_code == 200
    assert response.content == b"JPEG-1"

    # The old route and the GIBS date lookup call a failing tile Redis once, then leave it alone.
    z, x, y = HUALIEN
    old_route = "/api/v1/map/tile/satellite/nasa_gibs"
    tile_proxy._tile_redis_skip["until"] = 0.0
    down.calls = 0
    for tile_x in (x, x + 1):
        assert (await ac.get(f"{old_route}/{z}/{tile_x}/{y}")).content == b"JPEG-1"
        assert down.calls == 1
    tile_proxy._tile_redis_skip["until"] = 0.0
    down.calls = 0
    for tile_x in (x, x + 1):
        assert (await ac.get(satellite_path(z, tile_x, y), params={"source": "nasa_gibs"})).status_code == 200
        assert down.calls == 1


@pytest.mark.asyncio
async def test_a_full_answer_to_a_range_request_is_an_upstream_failure(tile_env):
    """A full answer to a range request is an upstream failure."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})
    upstream.ignore_ranges = True

    response = await ac.get(path("basemap", 2, 1, 1))

    assert response.status_code == 204
    assert await redis.keys("tile:*") == []
    assert await redis.keys("index:*") == []


@pytest.mark.asyncio
@pytest.mark.parametrize("latest", ["latest", "2026-11", "2026-11-18", "../2026-11-18.0", 20261118, None])
async def test_an_overture_latest_that_is_not_a_release_is_a_discovery_failure(tile_env, latest):
    """An overture latest that is not a release is a discovery failure."""
    ac, upstream, redis = tile_env
    upstream.publish("buildings", "2026-11-18.0", {(2, 1, 1): MVT})
    upstream.overture_latest = latest

    response = await ac.get(path("buildings", 2, 1, 1))

    assert response.status_code == 204
    assert await redis.keys("*") == []


@pytest.mark.asyncio
async def test_at_most_eight_upstream_requests_run_at_once_per_source(tile_env):
    """At most eight upstream requests run at once per source, and a cached date and tile need no slot."""
    ac, upstream, redis = tile_env
    tiles = {(3, x, y): gzip.compress(b"%d/%d" % (x, y)) for x in range(8) for y in range(8)}
    upstream.publish("basemap", "20261129", tiles)
    await ac.get(path("basemap", 3, 0, 0))
    in_flight = peak = 0
    full, go = asyncio.Event(), asyncio.Event()
    handle = upstream.handler

    async def held(request):
        nonlocal in_flight, peak
        in_flight += 1
        peak = max(peak, in_flight)
        if in_flight == 8:
            full.set()
        await go.wait()
        in_flight -= 1
        return handle(request)

    upstream.handler = held
    pending = asyncio.gather(*(ac.get(path("basemap", 3, x, y)) for x in range(8) for y in range(1, 8)))
    try:
        await asyncio.wait_for(full.wait(), timeout=5)
        for _ in range(50):
            await asyncio.sleep(0)
        assert in_flight == 8
    finally:
        go.set()
    responses = await asyncio.wait_for(pending, timeout=5)

    assert {r.status_code for r in responses} == {200}
    assert peak == 8

    gibs = {"source": "nasa_gibs"}
    await ac.get(satellite_path(*HUALIEN), params=gibs)
    go.clear()
    full.clear()
    z, x, y = HUALIEN
    downloads = asyncio.gather(*(ac.get(satellite_path(z, x + 1 + i, y), params=gibs) for i in range(8)))
    try:
        await asyncio.wait_for(full.wait(), timeout=5)
        cached = await asyncio.wait_for(ac.get(satellite_path(*HUALIEN), params=gibs), timeout=5)
        assert cached.content == b"JPEG-1"
    finally:
        go.set()
    assert {r.status_code for r in await asyncio.wait_for(downloads, timeout=5)} == {200}

    # Requests that waited for a slot use the date stored meanwhile instead of asking GIBS again.
    await redis.delete("tile:nasa_gibs:date")
    asked = len([r for r in upstream.requests if str(r.url) == GIBS_DATES_URL])
    go.clear()
    full.clear()
    downloads = asyncio.gather(*(ac.get(satellite_path(z, x + 20 + i, y), params=gibs) for i in range(9)))
    try:
        await asyncio.wait_for(full.wait(), timeout=5)
    finally:
        go.set()
    assert {r.status_code for r in await asyncio.wait_for(downloads, timeout=5)} == {200}
    assert len([r for r in upstream.requests if str(r.url) == GIBS_DATES_URL]) - asked == 8


def test_county_connection_sends_the_platform_user_agent():
    """County connection sends the platform user agent."""
    con = county_tiles.open_connection()

    assert (
        con.execute("SELECT current_setting('custom_user_agent')").fetchone()[0]
        == settings.UPSTREAM_USER_AGENT
    )


@pytest.mark.asyncio
async def test_contours_follow_elevations_above_6000_metres(tile_env):
    """Contours follow elevations above 6000 metres."""
    ac, upstream, _ = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles(base=6100))

    response = await ac.get(contour_path(14, 800, 400))

    features = mapbox_vector_tile.decode(response.content)["contour"]["features"]
    levels = {f["properties"]["ele"] for f in features}
    assert {6120, 6160, 6200, 6220} <= levels
    assert min(levels) >= 6100
    assert max(levels) <= 6240


def oversized_webp() -> bytes:
    """A lossless WebP of one pixel whose header declares 16383 by 16383 pixels."""
    buf = io.BytesIO()
    Image.new("RGB", (1, 1)).save(buf, "WEBP", lossless=True)
    data = bytearray(buf.getvalue())
    start = data.index(b"VP8L") + 9  # after the chunk header and the signature byte
    data[start : start + 4] = (16382 | 16382 << 14).to_bytes(4, "little")
    return bytes(data)


@pytest.mark.asyncio
@pytest.mark.parametrize("corrupt", [b"not an image", oversized_webp()], ids=["not-an-image", "oversized"])
async def test_a_corrupt_elevation_tile_serves_the_previous_versions_contours(tile_env, corrupt):
    """A corrupt elevation tile serves the previous versions contours."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles())
    first = await ac.get(contour_path(14, 800, 400))
    upstream.publish("dem", '"etag-2"', {key: corrupt for key in ramp_tiles()})
    await age_version_check(redis, "dem", 8)

    response = await ac.get(contour_path(14, 800, 400))

    assert response.content == first.content
    assert await redis.keys('tile:contours:"etag-2":*') == []


@pytest.mark.asyncio
async def test_an_elevation_tile_of_the_wrong_size_serves_the_previous_versions_contours(tile_env):
    """An elevation tile of the wrong size serves the previous versions contours."""
    ac, upstream, redis = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles())
    first = await ac.get(contour_path(14, 800, 400))
    small = terrarium_webp(np.zeros((256, 256)))
    upstream.publish("dem", '"etag-2"', {key: small for key in ramp_tiles()})
    await age_version_check(redis, "dem", 8)

    response = await ac.get(contour_path(14, 800, 400))

    assert response.content == first.content
    assert await redis.keys('tile:contours:"etag-2":*') == []


@pytest.mark.asyncio
async def test_bad_county_geometry_is_an_upstream_failure(tile_env, county_queries):
    """Bad county geometry is an upstream failure."""
    ac, upstream, redis = tile_env
    upstream.publish("buildings", RELEASE, {(2, 1, 1): MVT})
    county_queries.result = [b"not a geometry"]

    assert (await ac.get(county_path(8, 214, 110))).status_code == 204
    assert await redis.keys("tile:counties:*") == []

    county_queries.result = [crossing_line(8, 214, 110)]
    assert (await ac.get(county_path(8, 214, 110))).status_code == 200


@pytest.mark.asyncio
async def test_only_the_tile_redis_client_has_short_timeouts_and_no_retries(monkeypatch):
    """Only the tile redis client has short timeouts and no retries."""
    monkeypatch.setattr(app.state, "redis", None, raising=False)
    monkeypatch.setattr(app.state, "tile_redis", None, raising=False)

    async with app.router.lifespan_context(app):
        shared = app.state.redis.connection_pool.connection_kwargs
        tile = app.state.tile_redis.connection_pool.connection_kwargs

    assert (tile["socket_timeout"], tile["socket_connect_timeout"]) == (1, 1)
    assert "retry" not in tile
    assert "socket_timeout" not in shared
    assert "socket_connect_timeout" not in shared
    assert "retry" in shared


@pytest.mark.asyncio
async def test_contours_come_from_upstream_when_the_tile_redis_is_down(tile_env):
    """Contours come from upstream when the tile redis is down."""
    ac, upstream, _ = tile_env
    upstream.publish("dem", '"etag-1"', ramp_tiles())
    app.state.tile_redis = DownRedis()

    response = await ac.get(contour_path(14, 800, 400))

    assert response.status_code == 200
    assert mapbox_vector_tile.decode(response.content)["contour"]["features"]


@pytest.mark.asyncio
async def test_counties_come_from_upstream_when_the_tile_redis_is_down(tile_env, county_queries):
    """Counties come from upstream when the tile redis is down."""
    ac, upstream, _ = tile_env
    upstream.publish("buildings", RELEASE, {(2, 1, 1): MVT})
    county_queries.result = [crossing_line(8, 214, 110)]
    app.state.tile_redis = DownRedis()

    response = await ac.get(county_path(8, 214, 110))

    assert response.status_code == 200
    assert len(mapbox_vector_tile.decode(response.content)["county"]["features"]) == 1


@pytest.mark.asyncio
async def test_at_most_four_county_queries_run_at_once(tile_env, monkeypatch):
    """At most four county queries run at once."""
    ac, upstream, _ = tile_env
    upstream.publish("buildings", RELEASE, {(2, 1, 1): MVT})
    lock = threading.Lock()
    running = peak = 0
    full, go = threading.Event(), threading.Event()

    def held_query(release, bounds):
        nonlocal running, peak
        with lock:
            running += 1
            peak = max(peak, running)
            if running == 4:
                full.set()
        go.wait(timeout=5)
        with lock:
            running -= 1
        return []

    monkeypatch.setattr(county_tiles, "fetch_wkb", held_query)
    await ac.get(county_path(8, 0, 0))

    pending = asyncio.gather(*(ac.get(county_path(8, x, 1)) for x in range(12)))
    try:
        assert await asyncio.to_thread(full.wait, 5)
        await asyncio.sleep(0.05)
        assert running == 4
    finally:
        go.set()
    responses = await asyncio.wait_for(pending, timeout=5)

    assert {r.status_code for r in responses} == {204}
    assert peak == 4


def test_the_county_query_returns_only_the_borders_whose_box_meets_the_tile(tmp_path):
    """The county query returns only the borders whose box meets the tile."""
    parquet = tmp_path / "borders.parquet"
    con = duckdb.connect()
    con.execute(
        "CREATE TABLE borders (subtype VARCHAR, class VARCHAR,"
        " bbox STRUCT(xmin DOUBLE, xmax DOUBLE, ymin DOUBLE, ymax DOUBLE), geometry BLOB)"
    )
    boxes = {
        "inside": ("region", "land", (121.3, 121.5, 23.5, 23.7)),
        "straddling": ("region", "land", (121.0, 121.35, 23.0, 23.6)),
        "far away": ("region", "land", (100.0, 101.0, 10.0, 11.0)),
        "coast": ("region", "maritime", (121.3, 121.5, 23.5, 23.7)),
        "country": ("country", "land", (121.3, 121.5, 23.5, 23.7)),
    }
    for name, (subtype, class_, (west, east, south, north)) in boxes.items():
        con.execute(
            "INSERT INTO borders VALUES (?, ?, {'xmin': ?, 'xmax': ?, 'ymin': ?, 'ymax': ?}, ?)",
            [subtype, class_, west, east, south, north, name.encode()],
        )
    con.execute(f"COPY borders TO '{parquet}' (FORMAT parquet)")
    tile_west, tile_south, tile_east, tile_north = 121.29, 23.56, 121.64, 23.89

    def run(west, south, east, north):
        # The same parameter order as fetch_wkb.
        rows = con.execute(county_tiles.QUERY, [str(parquet), east, west, north, south]).fetchall()
        return sorted(bytes(geometry) for (geometry,) in rows)

    assert run(tile_west, tile_south, tile_east, tile_north) == [b"inside", b"straddling"]
    assert run(110.0, 30.0, 111.0, 31.0) == []


@pytest.mark.asyncio
@pytest.mark.parametrize(("source", "wrong"), [("basemap", Compression.NONE), ("dem", Compression.GZIP)])
async def test_an_archive_with_another_tile_compression_is_an_upstream_failure(tile_env, source, wrong):
    """An archive with another tile compression is an upstream failure."""
    ac, upstream, redis = tile_env
    _, version, archive_url, data, _, _ = CASES[source]
    upstream.publish(source, version, {(2, 1, 1): data})
    tile_type = TileType.WEBP if source == "dem" else TileType.MVT
    upstream.archives[archive_url.format(version)] = build_archive(
        {(2, 1, 1): data}, tile_type, tile_compression=wrong
    )

    response = await ac.get(path(source, 2, 1, 1))

    assert response.status_code == 204
    assert await redis.keys("tile:*") == []
    assert await redis.keys("index:*") == []


@pytest.mark.asyncio
async def test_a_truncated_root_directory_is_an_upstream_failure(tile_env):
    """A truncated root directory is an upstream failure."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})
    url = "https://build.protomaps.com/20261129.pmtiles"
    archive = bytearray(upstream.archives[url])
    root_length = int.from_bytes(archive[16:24], "little")
    archive[16:24] = (root_length // 2).to_bytes(8, "little")
    upstream.archives[url] = bytes(archive)

    response = await ac.get(path("basemap", 2, 1, 1))

    assert response.status_code == 204
    assert await redis.keys("index:*") == []


@pytest.mark.asyncio
async def test_a_short_header_is_an_upstream_failure(tile_env):
    """A short header is an upstream failure."""
    ac, upstream, redis = tile_env
    upstream.publish("basemap", "20261129", {(2, 1, 1): MVT})
    upstream.archives["https://build.protomaps.com/20261129.pmtiles"] = b"PMTiles\x03" + bytes(20)

    response = await ac.get(path("basemap", 2, 1, 1))

    assert response.status_code == 204
    assert await redis.keys("index:*") == []


@pytest.mark.asyncio
async def test_the_new_route_asks_nlsc_for_the_plain_photo_with_y_before_x(tile_env, monkeypatch):
    """The new route asks nlsc for the plain photo with y before x."""
    ac, upstream, _ = tile_env
    monkeypatch.setattr(settings, "SATELLITE_SOURCE", "nlsc")

    await ac.get(satellite_path(*HUALIEN))

    assert str(upstream.satellite_reads()[0].url) == (
        "https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/10/442/857"
    )


@pytest.mark.asyncio
async def test_the_old_route_still_asks_nlsc_for_the_mixed_photo(tile_env):
    """The old route still asks nlsc for the mixed photo, and keeps a tile only together with its expiry."""
    ac, upstream, redis = tile_env

    response = await ac.get("/api/v1/map/tile/satellite/nlsc/10/857/442")

    assert response.status_code == 200
    assert str(upstream.satellite_reads()[0].url) == (
        "https://wmts.nlsc.gov.tw/wmts/PHOTO_MIX/default/EPSG:3857/10/442/857"
    )
    assert await redis.ttl("tile:nlsc:satellite:_:10:857:442") > 0

    app.state.tile_redis = ExpiryFails(redis)
    response = await ac.get("/api/v1/map/tile/satellite/nlsc/10/858/442")

    assert response.status_code == 200
    assert await redis.ttl("tile:nlsc:satellite:_:10:858:442") != -1


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("body", "content_type"),
    [(b"blank", "image/jpeg"), (b"", "image/gif")],
    ids=["blank photo", "empty body"],
)
async def test_nlsc_answers_that_are_no_picture_are_empty_tiles_that_are_remembered(
    tile_env, monkeypatch, body, content_type
):
    """Nlsc answers that are no picture are empty tiles that are remembered."""
    ac, upstream, redis = tile_env
    monkeypatch.setattr(settings, "SATELLITE_SOURCE", "nlsc")
    monkeypatch.setattr(vector_tiles, "NLSC_BLANK_PHOTOS", {hashlib.md5(b"blank").hexdigest()})
    upstream.satellite_body = body
    upstream.satellite_content_type = content_type
    key = "tile:nlsc:PHOTO2:10/857/442"

    assert (await ac.get(satellite_path(*HUALIEN))).status_code == 204
    record = await redis.hgetall(key)
    assert record[b"sha"] == b""
    assert float(record[b"expires"]) > time.time()
    assert await redis.keys("blob:*") == []

    assert (await ac.get(satellite_path(*HUALIEN))).status_code == 204
    assert len(upstream.satellite_reads()) == 1

    await redis.hset(key, "expires", "1")
    await ac.get(satellite_path(*HUALIEN))
    assert len(upstream.satellite_reads()) == 2
