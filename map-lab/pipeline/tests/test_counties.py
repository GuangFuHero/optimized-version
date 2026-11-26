import duckdb
import mapbox_vector_tile
from pmtiles.tile import tileid_to_zxy

from pipeline import counties

# Two land borders in Taiwan, a maritime one, a land border elsewhere and a township-level one.
ROWS = [
    ("TW", "region", "land", "LINESTRING (120.9 23.0, 121.0 23.5, 121.2 24.0)"),
    ("TW", "region", "land", "LINESTRING (121.2 24.0, 121.5 24.2)"),
    ("TW", "region", "maritime", "LINESTRING (121.6 23.0, 121.9 23.5)"),
    ("CN", "region", "land", "LINESTRING (119.5 25.0, 119.7 25.1)"),
    ("TW", "county", "land", "LINESTRING (120.5 23.0, 120.6 23.1)"),
]


def fixture(tmp_path) -> str:
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial")
    values = ", ".join(f"('{c}', '{s}', '{k}', ST_GeomFromText('{g}'), {{'xmin': 0.0, 'xmax': 180.0, 'ymin': 0.0, 'ymax': 90.0}})" for c, s, k, g in ROWS)
    path = tmp_path / "boundaries.parquet"
    con.execute(f"COPY (SELECT * FROM (VALUES {values}) AS t(country, subtype, class, geometry, bbox)) TO '{path}' (FORMAT parquet)")
    return str(path)


def lines(tmp_path):
    con = duckdb.connect()
    con.execute("LOAD spatial")
    return counties.load_lines(con, fixture(tmp_path))


def test_only_land_borders_between_taiwan_regions_are_kept(tmp_path):
    kept = lines(tmp_path)
    assert len(kept) == 2
    assert {line.wkt for line in kept} == {"LINESTRING (120.9 23, 121 23.5, 121.2 24)", "LINESTRING (121.2 24, 121.5 24.2)"}


def test_tiles_cover_zooms_7_to_12_and_carry_one_line_per_border_in_each_tile(tmp_path):
    tiles = [(tileid_to_zxy(tile_id), mvt) for tile_id, mvt in counties.tile_mvts(lines(tmp_path))]
    assert {z for (z, _, _), _ in tiles} == set(range(7, 13))
    z7 = [mvt for (z, _, _), mvt in tiles if z == 7]
    assert 1 <= len(z7) <= 2
    for (z, x, y), mvt in tiles:
        found = mapbox_vector_tile.decode(mvt)[counties.LAYER]["features"]
        assert found and all(f["geometry"]["type"] in ("LineString", "MultiLineString") for f in found)
        assert len(found) <= 2


def test_a_long_border_spans_a_connected_run_of_zoom_12_tiles(tmp_path):
    ids = {(x, y) for (z, x, y), _ in ((tileid_to_zxy(i), m) for i, m in counties.tile_mvts(lines(tmp_path))) if z == 12}
    assert len(ids) > 20
    # Every tile touches another one of the run, so the line has no gap.
    assert all(any((x + dx, y + dy) in ids for dx in (-1, 0, 1) for dy in (-1, 0, 1) if (dx, dy) != (0, 0)) for x, y in ids)
