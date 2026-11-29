"""Contour-line vector tiles traced from zoom-12 elevation tiles (Terrarium-encoded WebP)."""

import gzip
import io

import contourpy
import mapbox_vector_tile
import numpy as np
import shapely
from PIL import Image

DEM_ZOOM = 12
DEM_SIZE = 512
MIN_ZOOM, MAX_ZOOM = 11, 14
# Metres between lines, by zoom.
INTERVALS = {11: 100, 12: 100, 13: 50, 14: 20}
LAYER = "contour"
EXTENT = 4096
# Samples across a tile; the grid also covers BORDER samples beyond each edge, kept as the tile's buffer.
SAMPLES = 256
BORDER = 4
UNIT = EXTENT / SAMPLES
SIMPLIFY = 2.0
# Elevations are held as 0.1 m steps above this offset, so that they fit 16 bits.
OFFSET_M = 500
SEA = round(OFFSET_M * 10)


def rank(elevation: int) -> int:
    """How prominent a line is: 3 for every 1000 m, 2 for every 500 m, 1 for every 100 m, 0 otherwise."""
    return 3 if elevation % 1000 == 0 else 2 if elevation % 500 == 0 else 1 if elevation % 100 == 0 else 0


def decode(webp: bytes) -> np.ndarray:
    """Terrarium pixels to elevation steps (see OFFSET_M)."""
    rgb = np.asarray(Image.open(io.BytesIO(webp)).convert("RGB"), dtype=np.float64)
    metres = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    return np.clip(np.round((metres + OFFSET_M) * 10), 0, 65535).astype(np.uint16)


def _grid(z: int, x: int, y: int) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """The DEM pixel (ix, iy) at or before each sample of tile z/x/y, and the fractions (fx, fy) past it."""
    span = DEM_SIZE * 2 ** (DEM_ZOOM - z)
    steps = np.arange(-BORDER, SAMPLES + BORDER + 1) * span / SAMPLES
    cx, cy = x * span + steps - 0.5, y * span + steps - 0.5
    ix, iy = np.floor(cx).astype(int), np.floor(cy).astype(int)
    return ix, iy, cx - ix, cy - iy


def dem_tiles(z: int, x: int, y: int) -> list[tuple[int, int]]:
    """The zoom-12 DEM tiles (x, y) that tile z/x/y is sampled from, border included."""
    ix, iy, _, _ = _grid(z, x, y)
    last = 2**DEM_ZOOM - 1
    return [
        (tx, ty)
        for ty in range(max(0, int(iy.min()) // DEM_SIZE), min(last, (int(iy.max()) + 1) // DEM_SIZE) + 1)
        for tx in range(max(0, int(ix.min()) // DEM_SIZE), min(last, (int(ix.max()) + 1) // DEM_SIZE) + 1)
    ]


class Dem:
    """Zoom-12 DEM tiles by (x, y); a missing tile is sea level."""

    def __init__(self, tiles: dict[tuple[int, int], np.ndarray]):
        """Hold `tiles`, each decoded with `decode`."""
        self.tiles = tiles

    def window(self, x0: int, y0: int, x1: int, y1: int) -> np.ndarray:
        """Elevations in metres of the DEM pixels x0 <= x < x1, y0 <= y < y1 (pixels of the zoom-12 world)."""
        out = np.full((y1 - y0, x1 - x0), SEA, dtype=np.uint16)
        for ty in range(y0 // DEM_SIZE, (y1 - 1) // DEM_SIZE + 1):
            for tx in range(x0 // DEM_SIZE, (x1 - 1) // DEM_SIZE + 1):
                tile = self.tiles.get((tx, ty))
                if tile is None:
                    continue
                ox, oy = tx * DEM_SIZE, ty * DEM_SIZE
                a, b, c, d = max(x0, ox), max(y0, oy), min(x1, ox + DEM_SIZE), min(y1, oy + DEM_SIZE)
                out[b - y0 : d - y0, a - x0 : c - x0] = tile[b - oy : d - oy, a - ox : c - ox]
        return out / 10 - OFFSET_M

    def sample(self, z: int, x: int, y: int) -> np.ndarray:
        """Elevations in metres on tile z/x/y's grid plus BORDER samples each side, interpolated bilinearly.

        The grid points are the same places for neighbouring tiles, so their lines meet.
        """
        ix, iy, fx, fy = _grid(z, x, y)
        x0, y0 = ix.min(), iy.min()
        w = self.window(x0, y0, ix.max() + 2, iy.max() + 2)
        a, b = ix - x0, iy - y0
        top = w[np.ix_(b, a)] * (1 - fx) + w[np.ix_(b, a + 1)] * fx
        bottom = w[np.ix_(b + 1, a)] * (1 - fx) + w[np.ix_(b + 1, a + 1)] * fx
        return top * (1 - fy)[:, None] + bottom * fy[:, None]


def trace_tile(dem: Dem, z: int, x: int, y: int) -> bytes | None:
    """The MVT of tile z/x/y, or None when it has no line."""
    grid = dem.sample(z, x, y)
    interval = INTERVALS[z]
    top = grid.max()
    coordinates = np.arange(-BORDER, SAMPLES + BORDER + 1) * UNIT
    generator = contourpy.contour_generator(coordinates, coordinates, grid)
    limit = EXTENT + BORDER * UNIT
    features = []
    for level in range(interval, int(top) + 1, interval):
        lines = [shapely.LineString(line) for line in generator.lines(level)]
        simplified = shapely.simplify(shapely.MultiLineString(lines), SIMPLIFY)
        clipped = shapely.clip_by_rect(simplified, -BORDER * UNIT, -BORDER * UNIT, limit, limit)
        if not clipped.is_empty:
            features.append({"geometry": clipped, "properties": {"ele": level, "rank": rank(level)}})
    if not features:
        return None
    return mapbox_vector_tile.encode(
        [{"name": LAYER, "features": features}], default_options={"y_coord_down": True, "extents": EXTENT}
    )


def contour_tile(dem_tiles_webp: dict[tuple[int, int], bytes], z: int, x: int, y: int) -> bytes:
    """The gzipped contour tile z/x/y from the WebP bytes of its DEM tiles; b"" when it has no line."""
    dem = Dem({key: decode(webp) for key, webp in dem_tiles_webp.items() if webp})
    mvt = trace_tile(dem, z, x, y)
    return gzip.compress(mvt, mtime=0) if mvt else b""
