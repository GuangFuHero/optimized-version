import asyncio
import gzip
import math

import duckdb
import httpx
import mapbox_vector_tile

from pipeline import buildings_gba
from server.reader import PMTilesReader

ZOOM, TILE_X, TILE_Y = buildings_gba.ZOOM, 13726, 7067


def tile_lonlat(x: int, y: int) -> tuple[float, float, float, float]:
    """West, south, east, north of an XYZ tile."""
    n = 2**ZOOM

    def lat(row: int) -> float:
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * row / n))))

    return x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y)


def box(west, south, east, north) -> str:
    return f"POLYGON(({west} {south}, {east} {south}, {east} {north}, {west} {north}, {west} {south}))"


def source_table(con) -> str:
    west, south, east, north = tile_lonlat(TILE_X, TILE_Y)
    mid_x, mid_y = (west + east) / 2, (south + north) / 2
    dx, dy = (east - west) / 50, (north - south) / 50
    rows = [
        ("TWN", 7.26, box(mid_x - dx, mid_y - dy, mid_x + dx, mid_y + dy)),
        # Crosses the tile's east edge, so it belongs to this tile and the next one.
        ("TWN", 12.0, box(east - dx, mid_y - dy, east + dx, mid_y + dy)),
        ("CHN", 99.0, box(mid_x - 2 * dx, south + dy, mid_x - 3 * dx, south + 2 * dy)),
    ]
    values = ", ".join(f"('{r}', {h}, ST_GeomFromText('{wkt}'))" for r, h, wkt in rows)
    con.execute(f"CREATE TABLE src AS SELECT * FROM (VALUES {values}) AS t(region, height, geometry)")
    return "SELECT * FROM src"


def build(tmp_path):
    con = duckdb.connect()
    con.execute("LOAD spatial")
    count = buildings_gba.load_buildings(con, source_table(con))
    path = tmp_path / "out.pmtiles"
    tiles = buildings_gba.write_archive(buildings_gba.tile_mvts(con), path, "test inputs")
    return count, tiles, path


def read_heights(path, x, y) -> list[float] | None:
    async def get():
        async with httpx.AsyncClient() as client:
            reader = PMTilesReader(str(path), client, asyncio.Semaphore(1))
            return await reader.header(), await reader.metadata(), await reader.get_tile(ZOOM, x, y)

    header, metadata, tile = asyncio.run(get())
    assert header["min_zoom"] == header["max_zoom"] == ZOOM
    assert metadata["vector_layers"][0]["id"] == "building"
    if tile is None:
        return None
    assert tile.content_encoding == "gzip"
    layer = mapbox_vector_tile.decode(gzip.decompress(tile.data))["building"]
    return sorted(f["properties"]["height"] for f in layer["features"])


def test_only_taiwan_buildings_are_kept(tmp_path):
    count, _, _ = build(tmp_path)
    assert count == 2


def test_tile_has_rounded_heights_and_no_foreign_building(tmp_path):
    _, _, path = build(tmp_path)
    assert read_heights(path, TILE_X, TILE_Y) == [7.3, 12.0]


def test_building_on_a_tile_edge_is_in_both_tiles(tmp_path):
    _, tiles, path = build(tmp_path)
    assert read_heights(path, TILE_X + 1, TILE_Y) == [12.0]
    assert tiles == 2


def test_archive_metadata_names_inputs_and_licence(tmp_path):
    _, _, path = build(tmp_path)

    async def meta():
        async with httpx.AsyncClient() as client:
            return await PMTilesReader(str(path), client, asyncio.Semaphore(1)).metadata()

    metadata = asyncio.run(meta())
    assert metadata["description"] == "test inputs"
    assert "CC BY-NC 4.0" in metadata["attribution"]
    assert metadata["vector_layers"][0]["fields"] == {"height": "Number"}
