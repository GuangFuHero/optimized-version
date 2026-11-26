"""Builds data/contours.pmtiles: contour lines of Taiwan as vector tiles for zoom 11 to 14, traced from the DEM tiles.

The DEM tiles (the `dem` source, Terrarium, zoom 12) come through a running map-lab server, which caches them and
fetches with its own User-Agent and concurrency limit.

Run from map-lab/ with the server up:
    uv run --project server --group pipeline python -m pipeline.contours [--api http://localhost:18790]
"""

import argparse
import asyncio
import io
import math
import os
import time
from collections.abc import Iterator
from pathlib import Path

import contourpy
import httpx
import mapbox_vector_tile
import numpy as np
import shapely
from PIL import Image
from pmtiles.tile import zxy_to_tileid

from pipeline.buildings_gba import BOUNDS, LAB_ROOT, write_archive

OUTPUT = LAB_ROOT / "data" / "contours.pmtiles"
DEM_ZOOM = 12
DEM_SIZE = 512
MIN_ZOOM, MAX_ZOOM = 11, 14
# Metres between lines, by zoom.
INTERVALS = {11: 100, 12: 100, 13: 50, 14: 20}
LAYER = "contour"
EXTENT = 4096
# Samples across a tile; the grid also covers BORDER samples beyond each edge, which the tile keeps as its buffer.
SAMPLES = 256
BORDER = 4
UNIT = EXTENT / SAMPLES
SIMPLIFY = 2.0
# Elevations are kept as 0.1 m steps above this offset, so that a tile is 0.5 MB.
OFFSET_M = 500
SEA = round(OFFSET_M * 10)
ATTRIBUTION = "© Mapterhorn: 內政部地政司 20 m DTM (2024), Copernicus GLO-30 (© DLR, Airbus; EU/ESA)"


def rank(elevation: int) -> int:
    """How prominent a line is: 3 for every 1000 m, 2 for every 500 m, 1 for every 100 m, 0 otherwise."""
    return 3 if elevation % 1000 == 0 else 2 if elevation % 500 == 0 else 1 if elevation % 100 == 0 else 0


def decode(webp: bytes) -> np.ndarray:
    """Terrarium pixels to elevation steps (see OFFSET_M)."""
    rgb = np.asarray(Image.open(io.BytesIO(webp)).convert("RGB"), dtype=np.float64)
    metres = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    return np.clip(np.round((metres + OFFSET_M) * 10), 0, 65535).astype(np.uint16)


class Dem:
    """Zoom-12 DEM tiles by (x, y); a missing tile is sea level."""

    def __init__(self, tiles: dict[tuple[int, int], np.ndarray]):
        self.tiles = tiles

    def window(self, x0: int, y0: int, x1: int, y1: int) -> np.ndarray:
        """Elevations in metres of the DEM pixels x0 <= x < x1, y0 <= y < y1 (pixels of the whole zoom-12 world)."""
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
        """Elevations in metres on the grid of tile z/x/y, with BORDER extra samples on each side, interpolated bilinearly.

        The grid points are the same places for neighbouring tiles, so their lines meet.
        """
        span = DEM_SIZE * 2 ** (DEM_ZOOM - z)
        steps = (np.arange(-BORDER, SAMPLES + BORDER + 1) * span / SAMPLES)
        cx, cy = x * span + steps - 0.5, y * span + steps - 0.5
        ix, iy = np.floor(cx).astype(int), np.floor(cy).astype(int)
        fx, fy = cx - ix, cy - iy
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
        clipped = shapely.clip_by_rect(shapely.simplify(shapely.MultiLineString(lines), SIMPLIFY), -BORDER * UNIT, -BORDER * UNIT, limit, limit)
        if not clipped.is_empty:
            features.append({"geometry": clipped, "properties": {"ele": level, "rank": rank(level)}})
    if not features:
        return None
    return mapbox_vector_tile.encode([{"name": LAYER, "features": features}], default_options={"y_coord_down": True, "extents": EXTENT})


def tile_mvts(dem: Dem) -> Iterator[tuple[int, bytes]]:
    """Yields (tile id, uncompressed MVT) in tile id order for every tile from zoom 11 to 14 that has a line."""
    found = []
    for z in range(MIN_ZOOM, MAX_ZOOM + 1):
        scale = 2 ** (z - DEM_ZOOM)
        wanted = set()
        for tx, ty in dem.tiles:
            if scale >= 1:
                wanted.update((tx * scale + i, ty * scale + j) for i in range(scale) for j in range(scale))
            else:
                wanted.add((math.floor(tx * scale), math.floor(ty * scale)))
        for x, y in wanted:
            mvt = trace_tile(dem, z, x, y)
            if mvt:
                found.append((zxy_to_tileid(z, x, y), mvt))
    yield from sorted(found, key=lambda t: t[0])


def dem_tile_range() -> tuple[range, range]:
    west, south, east, north = BOUNDS
    n = 2**DEM_ZOOM
    x = lambda lon: int((lon + 180) / 360 * n)
    y = lambda lat: int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return range(x(west), x(east) + 1), range(y(north), y(south) + 1)


async def fetch_dem(api: str) -> tuple[Dem, int]:
    """Gets the DEM tiles over BOUNDS from the server; returns them and how many bytes came."""
    xs, ys = dem_tile_range()
    tiles: dict[tuple[int, int], np.ndarray] = {}
    received = 0
    limit = asyncio.Semaphore(8)

    async with httpx.AsyncClient(base_url=api, timeout=120) as client:

        async def one(x: int, y: int) -> None:
            nonlocal received
            async with limit:
                response = await client.get(f"/tiles/dem/{DEM_ZOOM}/{x}/{y}")
            response.raise_for_status()
            received += len(response.content)
            if response.status_code == 200:
                tile = decode(response.content)
                if (tile != SEA).any():
                    tiles[(x, y)] = tile

        await asyncio.gather(*(one(x, y) for x in xs for y in ys))
    return Dem(tiles), received


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default=os.environ.get("MAPLAB_API", "http://localhost:18790"))
    args = parser.parse_args()
    started = time.time()
    dem, received = asyncio.run(fetch_dem(args.api))
    xs, ys = dem_tile_range()
    print(f"{len(xs) * len(ys)} DEM tiles asked, {len(dem.tiles)} with land, {received / 1e6:.0f} MB, {time.time() - started:.0f} s")
    tiles = write_archive(
        tile_mvts(dem),
        OUTPUT,
        "Contour lines every 100 m (zoom 11-12), 50 m (13) and 20 m (14) from the zoom-12 DEM tiles",
        name="Contours, Taiwan",
        attribution=ATTRIBUTION,
        vector_layers=[{"id": LAYER, "fields": {"ele": "Number", "rank": "Number"}, "minzoom": MIN_ZOOM, "maxzoom": MAX_ZOOM}],
        zoom=MAX_ZOOM,
    )
    print(f"{tiles} tiles, {OUTPUT.stat().st_size / 1e6:.0f} MB, {time.time() - started:.0f} s")


if __name__ == "__main__":
    main()
