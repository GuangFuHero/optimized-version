"""County-border vector tiles: Overture's land borders between regions, read with DuckDB."""

import gzip
import math

import duckdb
import mapbox_vector_tile
import numpy as np
import shapely

from app.core.config import settings

MIN_ZOOM, MAX_ZOOM = 7, 12
LAYER = "county"
EXTENT = 4096
BUFFER = 64
SIMPLIFY = 2.0
MEMORY_LIMIT = "256MB"
THREADS = 2
HTTP_TIMEOUT_SECONDS = 10
SOURCE = "s3://overturemaps-us-west-2/release/{release}/theme=divisions/type=division_boundary/*"
QUERY = """
    SELECT geometry FROM read_parquet(?)
    WHERE subtype = 'region' AND class = 'land'
      AND bbox.xmin <= ? AND bbox.xmax >= ? AND bbox.ymin <= ? AND bbox.ymax >= ?
"""


def configure(con: duckdb.DuckDBPyConnection) -> None:
    """Cap the connection's resources and stop it from downloading extensions."""
    con.execute(f"SET memory_limit = '{MEMORY_LIMIT}'")
    con.execute(f"SET threads = {THREADS}")
    con.execute("SET autoinstall_known_extensions = false")
    con.execute("SET autoload_known_extensions = false")
    con.execute("SET allow_community_extensions = false")


def row_latitude(row: float, n: int) -> float:
    """Latitude in degrees at tile row `row` of an n-row world; rows past the edges count as the edges."""
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * min(max(row, 0), n) / n))))


def tile_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    """(west, south, east, north) in degrees of tile z/x/y widened by the tile buffer."""
    n = 2**z
    pad = BUFFER / EXTENT
    return (
        (x - pad) / n * 360 - 180,
        row_latitude(y + 1 + pad, n),
        (x + 1 + pad) / n * 360 - 180,
        row_latitude(y - pad, n),
    )


def open_connection() -> duckdb.DuckDBPyConnection:
    """A capped in-memory connection that identifies itself with the platform User-Agent."""
    con = duckdb.connect(config={"custom_user_agent": settings.UPSTREAM_USER_AGENT})
    configure(con)
    return con


def fetch_wkb(release: str, bounds: tuple[float, float, float, float]) -> list[bytes]:
    """The WKB of each region land border of `release` whose box meets `bounds` (west, south, east, north)."""
    west, south, east, north = bounds
    con = open_connection()
    try:
        con.execute("LOAD httpfs")
        con.execute("SET s3_region = 'us-west-2'")
        con.execute(f"SET http_timeout = {HTTP_TIMEOUT_SECONDS}")
        con.execute("SET http_retries = 0")
        rows = con.execute(QUERY, [SOURCE.format(release=release), east, west, north, south]).fetchall()
    finally:
        con.close()
    return [bytes(wkb) for (wkb,) in rows]


def to_world(line: shapely.Geometry) -> shapely.Geometry:
    """Longitude and latitude to Web Mercator in units of the world's width, y down."""

    def project(xy: np.ndarray) -> np.ndarray:
        lat = np.radians(xy[:, 1])
        return np.column_stack([(xy[:, 0] + 180) / 360, (1 - np.arcsinh(np.tan(lat)) / math.pi) / 2])

    return shapely.transform(line, project)


def encode_tile(wkbs: list[bytes], z: int, x: int, y: int) -> bytes:
    """The gzipped tile z/x/y of the borders given as WKB; b"" when no border crosses it."""
    n = 2**z
    limit = EXTENT + BUFFER
    features = []
    for wkb in wkbs:
        line = shapely.simplify(to_world(shapely.from_wkb(wkb)), SIMPLIFY / EXTENT / n)
        piece = shapely.clip_by_rect(line, x / n, y / n, (x + 1) / n, (y + 1) / n)
        if piece.is_empty or piece.length == 0:
            continue
        scaled = shapely.transform(line, lambda xy: (xy * n - [x, y]) * EXTENT)
        clipped = shapely.clip_by_rect(scaled, -BUFFER, -BUFFER, limit, limit)
        if not clipped.is_empty:
            features.append({"geometry": clipped, "properties": {}})
    if not features:
        return b""
    mvt = mapbox_vector_tile.encode(
        [{"name": LAYER, "features": features}], default_options={"y_coord_down": True, "extents": EXTENT}
    )
    return gzip.compress(mvt, mtime=0)


def county_tile(release: str, z: int, x: int, y: int) -> bytes:
    """The gzipped county tile z/x/y of `release`, read from Overture; b"" when it has no border."""
    return encode_tile(fetch_wkb(release, tile_bounds(z, x, y)), z, x, y)
