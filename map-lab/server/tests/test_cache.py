from server.cache import TileCache
from server.reader import Tile

TILE = Tile(b"data", "image/png", None)


def test_version_is_part_of_the_path(tmp_path):
    cache = TileCache(tmp_path)
    assert cache.path("s", "v1", 1, 2, 3) == tmp_path / "s" / "v1" / "1" / "2" / "3"
    assert cache.path("s", "v1", 1, 2, 3) != cache.path("s", "v2", 1, 2, 3)


def test_versions_do_not_collide(tmp_path):
    cache = TileCache(tmp_path)
    cache.put("s", "v1", 1, 0, 0, TILE)
    assert cache.get("s", "v2", 1, 0, 0) is None
    assert cache.get("s", "v1", 1, 0, 0).tile == TILE


def test_empty_tile_is_remembered(tmp_path):
    cache = TileCache(tmp_path)
    assert cache.get("s", "v1", 1, 0, 0) is None
    cache.put("s", "v1", 1, 0, 0, None)
    assert cache.get("s", "v1", 1, 0, 0).tile is None


def test_headers_survive_the_round_trip(tmp_path):
    cache = TileCache(tmp_path)
    tile = Tile(b"x", "application/vnd.mapbox-vector-tile", "gzip")
    cache.put("s", "v1", 2, 1, 1, tile)
    assert cache.get("s", "v1", 2, 1, 1).tile == tile
