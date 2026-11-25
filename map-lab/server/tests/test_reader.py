import asyncio

import httpx
import pytest

from server.reader import PMTilesReader, UpstreamError
from server.tests.archive import build_archive

TILES = {(0, 0, 0): b"root", (3, 5, 2): b"leaf-a", (3, 6, 2): b"leaf-b"}


def make_reader(path):
    return PMTilesReader(str(path), httpx.AsyncClient(), asyncio.Semaphore(8))


@pytest.mark.parametrize("use_leaf", [False, True])
def test_hit_and_miss(tmp_path, use_leaf):
    archive = tmp_path / "a.pmtiles"
    build_archive(archive, TILES, use_leaf=use_leaf)
    reader = make_reader(archive)

    async def run():
        hit = await reader.get_tile(3, 5, 2)
        assert hit.data == b"leaf-a"
        assert hit.content_type == "application/vnd.mapbox-vector-tile"
        assert hit.content_encoding == "gzip"
        assert await reader.get_tile(3, 0, 0) is None
        assert await reader.get_tile(9, 0, 0) is None  # beyond max zoom

    asyncio.run(run())


def test_leaf_directory_is_kept_in_memory(tmp_path):
    archive = tmp_path / "a.pmtiles"
    build_archive(archive, TILES, use_leaf=True)
    reader = make_reader(archive)

    async def run():
        await reader.get_tile(3, 5, 2)
        assert len(reader._leaves) == 1
        await reader.get_tile(3, 6, 2)
        assert len(reader._leaves) == 1

    asyncio.run(run())


def test_metadata(tmp_path):
    archive = tmp_path / "a.pmtiles"
    build_archive(archive, TILES, metadata={"vector_layers": [{"id": "roads"}]})
    assert asyncio.run(make_reader(archive).metadata()) == {
        "vector_layers": [{"id": "roads"}]
    }


def test_not_an_archive(tmp_path):
    bad = tmp_path / "bad.pmtiles"
    bad.write_bytes(b"x" * 200)
    with pytest.raises(UpstreamError):
        asyncio.run(make_reader(bad).get_tile(0, 0, 0))


def test_missing_file(tmp_path):
    with pytest.raises(UpstreamError):
        asyncio.run(make_reader(tmp_path / "nope.pmtiles").get_tile(0, 0, 0))
