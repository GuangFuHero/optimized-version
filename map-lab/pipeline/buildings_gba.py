"""Builds data/buildings-gba.pmtiles: GlobalBuildingAtlas LoD1 buildings of Taiwan as zoom-14 vector tiles.

Run from map-lab/:  uv run --project server --group pipeline python pipeline/buildings_gba.py
"""

import gzip
import time
from collections.abc import Iterator
from pathlib import Path

import duckdb
import httpx
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write

LAB_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = LAB_ROOT / "data" / "raw" / "gba"
OUTPUT = LAB_ROOT / "data" / "buildings-gba.pmtiles"
TEMP_DIR = LAB_ROOT / "data" / "tmp"

BASE_URL = "https://data.source.coop/tge-labs/globalbuildingatlas-lod1/"
FILES = ["e120_n25_e125_n20", "e120_n30_e125_n25", "e115_n25_e120_n20"]
USER_AGENT = "map-lab-prototype"

ZOOM = 14
EXTENT = 4096
BUFFER = 64
LAYER = "building"
ATTRIBUTION = "GlobalBuildingAtlas (Zhu et al., TUM), CC BY-NC 4.0"
# Taiwan, Penghu, Kinmen: west, south, east, north.
BOUNDS = (118.0, 21.8, 122.1, 25.4)
WORLD_HALF = 20037508.342789244  # half the Web Mercator world width, in metres


def download(name: str, directory: Path = RAW_DIR) -> Path:
    """Fetches one input file unless a complete copy is already there."""
    target = directory / f"{name}.parquet"
    url = f"{BASE_URL}{name}.parquet"
    headers = {"User-Agent": USER_AGENT}
    with httpx.stream("GET", url, headers=headers, follow_redirects=True, timeout=60) as response:
        response.raise_for_status()
        size = int(response.headers["content-length"])
        if target.exists() and target.stat().st_size == size:
            return target
        directory.mkdir(parents=True, exist_ok=True)
        partial = target.with_name(target.name + ".part")
        with open(partial, "wb") as f:
            for chunk in response.iter_bytes(1 << 20):
                f.write(chunk)
    if partial.stat().st_size != size:
        raise RuntimeError(f"{name}: got {partial.stat().st_size} of {size} bytes")
    partial.rename(target)
    return target


def load_buildings(con: duckdb.DuckDBPyConnection, source_sql: str) -> int:
    """Creates table `buildings` (Taiwan only, Web Mercator) from a query over the input files."""
    con.execute("LOAD spatial")
    con.execute(f"""
        CREATE TABLE buildings AS
        SELECT round(height, 1)::DOUBLE AS height,
               ST_Transform(geometry, 'EPSG:4326', 'EPSG:3857', always_xy := true) AS geom
        FROM ({source_sql})
        WHERE region = 'TWN' AND geometry IS NOT NULL
    """)
    return con.execute("SELECT count(*) FROM buildings").fetchone()[0]


def tile_mvts(con: duckdb.DuckDBPyConnection) -> Iterator[tuple[int, bytes]]:
    """Yields (tile id, uncompressed MVT) for every zoom-14 tile a building's bounding box touches."""
    size = 2 * WORLD_HALF / 2**ZOOM
    last = 2**ZOOM - 1
    con.execute(f"""
        CREATE TEMP TABLE placed AS
        SELECT b.height, b.geom, tx::INTEGER AS tx, ty::INTEGER AS ty
        FROM (
            SELECT height, geom,
                   greatest(0, floor((ST_XMin(geom) + {WORLD_HALF}) / {size}))::INTEGER AS x0,
                   least({last}, floor((ST_XMax(geom) + {WORLD_HALF}) / {size}))::INTEGER AS x1,
                   greatest(0, floor(({WORLD_HALF} - ST_YMax(geom)) / {size}))::INTEGER AS y0,
                   least({last}, floor(({WORLD_HALF} - ST_YMin(geom)) / {size}))::INTEGER AS y1
            FROM buildings
        ) AS b, range(b.x0, b.x1 + 1) AS xs(tx), range(b.y0, b.y1 + 1) AS ys(ty)
    """)
    rows = con.execute(f"""
        SELECT tx, ty, ST_AsMVT({{'geom': geom, 'height': height}}, '{LAYER}', {EXTENT}, 'geom')
        FROM (
            SELECT tx, ty, height,
                   ST_AsMVTGeom(geom, ST_Extent(ST_TileEnvelope({ZOOM}, tx, ty)), {EXTENT}, {BUFFER}, true) AS geom
            FROM placed
        )
        WHERE geom IS NOT NULL
        GROUP BY tx, ty
    """).fetchall()
    for tile_id, mvt in sorted(((zxy_to_tileid(ZOOM, x, y), m) for x, y, m in rows), key=lambda t: t[0]):
        yield tile_id, bytes(mvt)


def lonlat_e7(value: float) -> int:
    return round(value * 1e7)


def write_archive(
    tiles: Iterator[tuple[int, bytes]],
    path: Path,
    description: str,
    *,
    name: str = "GlobalBuildingAtlas LoD1, Taiwan",
    attribution: str = ATTRIBUTION,
    vector_layers: list[dict] | None = None,
    zoom: int = ZOOM,
) -> int:
    """Writes gzip-compressed tiles (in ascending tile id order) to `path`; returns the tile count."""
    west, south, east, north = BOUNDS
    header = {
        "tile_type": TileType.MVT,
        "tile_compression": Compression.GZIP,
        "min_lon_e7": lonlat_e7(west),
        "min_lat_e7": lonlat_e7(south),
        "max_lon_e7": lonlat_e7(east),
        "max_lat_e7": lonlat_e7(north),
        "center_zoom": zoom,
        "center_lon_e7": lonlat_e7((west + east) / 2),
        "center_lat_e7": lonlat_e7((south + north) / 2),
    }
    metadata = {
        "name": name,
        "description": description,
        "attribution": attribution,
        "vector_layers": vector_layers
        or [{"id": LAYER, "fields": {"height": "Number"}, "minzoom": ZOOM, "maxzoom": ZOOM}],
    }
    count = 0
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(path.name + ".part")
    with write(partial) as writer:
        for tile_id, mvt in tiles:
            writer.write_tile(tile_id, gzip.compress(mvt, mtime=0))
            count += 1
        writer.finalize(header, metadata)
    partial.rename(path)
    return count


def main() -> None:
    started = time.time()
    paths = [download(name) for name in FILES]
    print(f"inputs ready: {sum(p.stat().st_size for p in paths) / 1e6:.0f} MB in {len(paths)} files")

    TEMP_DIR.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(config={"temp_directory": str(TEMP_DIR)})
    listing = ", ".join(f"'{p}'" for p in paths)
    buildings = load_buildings(con, f"SELECT * FROM read_parquet([{listing}])")

    description = "Buildings of Taiwan (region TWN) from " + ", ".join(f"{n}.parquet" for n in FILES)
    tiles = write_archive(tile_mvts(con), OUTPUT, description)
    print(
        f"{buildings} buildings, {tiles} tiles, {OUTPUT.stat().st_size / 1e6:.0f} MB, "
        f"{time.time() - started:.0f} s"
    )


if __name__ == "__main__":
    main()
