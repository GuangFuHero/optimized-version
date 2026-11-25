import asyncio
import re

import httpx
import pytest

from server.reader import PMTilesReader, UpstreamError
from server.tests.archive import build_archive

URL = "https://example.test/planet.pmtiles"


def serve(archive: bytes, etag: str, *, honors_if_match: bool):
    """A mock upstream that serves byte ranges of `archive` with the given ETag."""

    def handler(request: httpx.Request) -> httpx.Response:
        if honors_if_match and request.headers.get("if-match", etag) != etag:
            return httpx.Response(412)
        start, end = map(int, re.fullmatch(r"bytes=(\d+)-(\d+)", request.headers["range"]).groups())
        return httpx.Response(206, content=archive[start : end + 1], headers={"etag": etag})

    return httpx.MockTransport(handler)


@pytest.fixture
def archive(tmp_path):
    path = tmp_path / "a.pmtiles"
    build_archive(path, {(0, 0, 0): b"tile"})
    return path.read_bytes()


def read(transport, expected_etag):
    async def run():
        async with httpx.AsyncClient(transport=transport) as client:
            reader = PMTilesReader(URL, client, asyncio.Semaphore(8), expected_etag)
            return await reader.get_tile(0, 0, 0)

    return asyncio.run(run())


@pytest.mark.parametrize("honors_if_match", [True, False])
def test_matching_etag_serves_the_tile(archive, honors_if_match):
    tile = read(serve(archive, '"abc"', honors_if_match=honors_if_match), '"abc"')
    assert tile.data == b"tile"


@pytest.mark.parametrize("honors_if_match", [True, False])
def test_changed_file_is_refused(archive, honors_if_match):
    with pytest.raises(UpstreamError, match="has changed"):
        read(serve(archive, '"new"', honors_if_match=honors_if_match), '"abc"')


def test_if_match_is_sent_only_when_an_etag_is_configured(archive):
    seen = []

    def handler(request):
        seen.append(request.headers.get("if-match"))
        return serve(archive, '"x"', honors_if_match=False).handler(request)

    read(httpx.MockTransport(handler), None)
    assert set(seen) == {None}
