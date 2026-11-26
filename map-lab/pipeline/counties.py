"""Builds data/counties.pmtiles: the borders between Taiwan's 縣市 as vector tiles for zoom 7 to 12.

The lines are Overture's `division_boundary` records of subtype `region` on land: one line for each pair of
neighbouring 縣市, so no border is drawn twice and the coast is left out. DuckDB reads only the row groups of
the GeoParquet file that overlap Taiwan.

Run from map-lab/:  uv run --project server --group pipeline python -m pipeline.counties
"""

import math
import time
from collections.abc import Iterator

import duckdb
import mapbox_vector_tile
import numpy as np
import shapely
from pmtiles.tile import zxy_to_tileid

from pipeline.buildings_gba import BOUNDS, LAB_ROOT, write_archive

OUTPUT = LAB_ROOT / "data" / "counties.pmtiles"
RELEASE = "2026-11-18.0"
SOURCE = f"s3://overturemaps-us-west-2/release/{RELEASE}/theme=divisions/type=division_boundary/*"
MIN_ZOOM, MAX_ZOOM = 7, 12
LAYER = "county"
EXTENT = 4096
BUFFER = 64
SIMPLIFY = 2.0
ATTRIBUTION = "© OpenStreetMap contributors, Overture Maps Foundation"


def load_lines(con: duckdb.DuckDBPyConnection, source: str = SOURCE) -> list[shapely.LineString]:
    """The land borders between 縣市 in Taiwan, in longitude and latitude."""
    west, south, east, north = BOUNDS
    con.execute("LOAD spatial")
    rows = con.execute(
        f"""
        SELECT ST_AsWKB(geometry) FROM read_parquet('{source}')
        WHERE country = 'TW' AND subtype = 'region' AND class = 'land'
          AND bbox.xmin < {east} AND bbox.xmax > {west} AND bbox.ymin < {north} AND bbox.ymax > {south}
        """
    ).fetchall()
    return [shapely.from_wkb(bytes(wkb)) for (wkb,) in rows]


def to_world(line: shapely.LineString) -> shapely.LineString:
    """Longitude and latitude to Web Mercator in units of the world's width, y down."""
    def project(xy: np.ndarray) -> np.ndarray:
        lon, lat = np.radians(xy[:, 0]), np.radians(xy[:, 1])
        return np.column_stack([(xy[:, 0] + 180) / 360, (1 - np.arcsinh(np.tan(lat)) / math.pi) / 2])
    return shapely.transform(line, project)


def tile_mvts(lines: list[shapely.LineString]) -> Iterator[tuple[int, bytes]]:
    """Yields (tile id, uncompressed MVT) in tile id order for every tile from zoom 7 to 12 that a line crosses."""
    world = [to_world(line) for line in lines]
    found = []
    for z in range(MIN_ZOOM, MAX_ZOOM + 1):
        n = 2**z
        simple = [shapely.simplify(line, SIMPLIFY / EXTENT / n) for line in world]
        tiles: dict[tuple[int, int], list[shapely.LineString]] = {}
        for line in simple:
            x0, y0, x1, y1 = line.bounds
            for tx in range(int(x0 * n), int(x1 * n) + 1):
                for ty in range(int(y0 * n), int(y1 * n) + 1):
                    piece = shapely.clip_by_rect(line, tx / n, ty / n, (tx + 1) / n, (ty + 1) / n)
                    if not piece.is_empty and piece.length > 0:
                        tiles.setdefault((tx, ty), []).append(line)
        for (tx, ty), parts in tiles.items():
            limit = EXTENT + BUFFER
            scaled = [
                shapely.clip_by_rect(shapely.transform(part, lambda xy: (xy * n - [tx, ty]) * EXTENT), -BUFFER, -BUFFER, limit, limit)
                for part in parts
            ]
            features = [{"geometry": g, "properties": {}} for g in scaled if not g.is_empty]
            if features:
                mvt = mapbox_vector_tile.encode([{"name": LAYER, "features": features}], default_options={"y_coord_down": True, "extents": EXTENT})
                found.append((zxy_to_tileid(z, tx, ty), mvt))
    yield from sorted(found, key=lambda t: t[0])


def main() -> None:
    started = time.time()
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; SET s3_region = 'us-west-2'")
    lines = load_lines(con)
    print(f"{len(lines)} borders, {time.time() - started:.0f} s")
    tiles = write_archive(
        tile_mvts(lines),
        OUTPUT,
        f"Land borders between Taiwan's 縣市 from Overture division_boundary, release {RELEASE}",
        name="County borders, Taiwan",
        attribution=ATTRIBUTION,
        vector_layers=[{"id": LAYER, "fields": {}, "minzoom": MIN_ZOOM, "maxzoom": MAX_ZOOM}],
        zoom=MAX_ZOOM,
    )
    print(f"{tiles} tiles, {OUTPUT.stat().st_size / 1e3:.0f} KB, {time.time() - started:.0f} s")


if __name__ == "__main__":
    main()
