import asyncio
import hashlib
import ssl

import httpx
import pytest
from fastapi.testclient import TestClient

from server.config import Config, Source, load_config
from server.main import create_app
from server.reader import UpstreamError
from server.xyz import XYZReader, relaxed_tls

TEMPLATE = "https://photo.test/wmts/{z}/{y}/{x}"
BLANK = b"flat blue placeholder"
REAL = b"\xff\xd8 a photograph"


class Upstream:
    """A fake XYZ service: what it answers for each (z, y, x) in its URL, and every URL asked."""

    def __init__(self):
        self.answers: dict[str, httpx.Response] = {}
        self.asked: list[str] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request.url.path)
        return self.answers.get(request.url.path, httpx.Response(404))

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self.handler))


def jpeg(body: bytes) -> httpx.Response:
    return httpx.Response(200, content=body, headers={"content-type": "image/jpeg"})


def reader(upstream: Upstream) -> XYZReader:
    return XYZReader(TEMPLATE, upstream.client(), asyncio.Semaphore(8), 20, (hashlib.md5(BLANK).hexdigest(),))


def test_the_url_puts_y_before_x():
    upstream = Upstream()
    upstream.answers["/wmts/14/7066/13726"] = jpeg(REAL)
    tile = asyncio.run(reader(upstream).get_tile(14, 13726, 7066))
    assert tile.data == REAL and tile.content_type == "image/jpeg" and tile.content_encoding is None
    assert upstream.asked == ["/wmts/14/7066/13726"]


def test_no_picture_is_none_and_an_upstream_failure_is_an_error():
    upstream = Upstream()
    upstream.answers["/wmts/10/1/1"] = jpeg(BLANK)
    upstream.answers["/wmts/10/2/2"] = httpx.Response(200, content=b"", headers={"content-type": "image/gif"})
    upstream.answers["/wmts/10/3/3"] = httpx.Response(200, content=b"<Error/>", headers={"content-type": "text/xml"})
    upstream.answers["/wmts/10/4/4"] = httpx.Response(500)

    async def run():
        r = reader(upstream)
        assert await r.get_tile(10, 1, 1) is None  # the placeholder
        assert await r.get_tile(10, 2, 2) is None  # an empty gif
        assert await r.get_tile(10, 3, 3) is None  # not an image
        assert await r.get_tile(10, 9, 9) is None  # a 404
        with pytest.raises(UpstreamError):
            await r.get_tile(10, 4, 4)

    asyncio.run(run())


def test_nothing_is_asked_past_the_deepest_zoom():
    upstream = Upstream()
    assert asyncio.run(reader(upstream).get_tile(21, 0, 0)) is None
    assert upstream.asked == []


def test_tls_keeps_verification_and_clears_only_the_strict_flag():
    context = relaxed_tls()
    assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
    assert not context.verify_flags & ssl.VERIFY_X509_STRICT
    assert ssl.create_default_context().verify_flags & ~ssl.VERIFY_X509_STRICT == context.verify_flags


def test_the_photo_source_is_configured_with_y_before_x_and_the_relaxed_tls():
    photo = load_config().sources["photo"]
    assert photo.location.endswith("/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}") and photo.maxzoom == 20
    assert photo.relax_x509_strict and len(photo.blank) == 2


@pytest.fixture
def app_client(tmp_path):
    upstream = Upstream()
    config = Config(
        sources={"photo": Source("photo", "v1", TEMPLATE, maxzoom=20, blank=(hashlib.md5(BLANK).hexdigest(),))},
        cache_dir=tmp_path / "cache",
        styles_dir=tmp_path / "styles",
        live_dir=tmp_path / "live",
        overlays_dir=tmp_path / "overlays",
        upstream_concurrency=8,
        user_agent="test",
    )
    with TestClient(create_app(config)) as client:
        client.app.state.readers["photo"]._client = upstream.client()
        yield client, upstream


def test_a_tile_is_fetched_once_and_then_served_from_the_cache(app_client):
    client, upstream = app_client
    upstream.answers["/wmts/14/7066/13726"] = jpeg(REAL)
    first = client.get("/tiles/photo/14/13726/7066")
    second = client.get("/tiles/photo/14/13726/7066")
    assert (first.status_code, first.headers["x-cache"], first.headers["content-type"], first.content) == (200, "MISS", "image/jpeg", REAL)
    assert (second.status_code, second.headers["x-cache"], second.content) == (200, "HIT", REAL)
    assert len(upstream.asked) == 1


def test_a_placeholder_is_204_and_remembered_as_empty(app_client):
    client, upstream = app_client
    upstream.answers["/wmts/14/1/2"] = jpeg(BLANK)
    assert client.get("/tiles/photo/14/2/1").status_code == 204
    again = client.get("/tiles/photo/14/2/1")
    assert again.status_code == 204 and again.headers["x-cache"] == "HIT"
    assert len(upstream.asked) == 1


def test_an_upstream_error_is_502_and_not_cached(app_client):
    client, upstream = app_client
    upstream.answers["/wmts/14/1/2"] = httpx.Response(503)
    assert client.get("/tiles/photo/14/2/1").status_code == 502
    upstream.answers["/wmts/14/1/2"] = jpeg(REAL)
    retry = client.get("/tiles/photo/14/2/1")
    assert retry.status_code == 200 and retry.headers["x-cache"] == "MISS"
    assert len(upstream.asked) == 2
