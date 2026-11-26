import mapbox_vector_tile
import numpy as np
import shapely

from pipeline import contours
from pipeline.buildings_gba import write_archive

TILES = 3
SIZE = contours.DEM_SIZE


def cone_dem(peak=1200.0, slope=2.0) -> contours.Dem:
    """A cone centred on the middle of a 3 × 3 block of zoom-12 DEM tiles, `slope` m per pixel, sea level beyond its foot."""
    yy, xx = np.mgrid[0 : TILES * SIZE, 0 : TILES * SIZE]
    metres = np.clip(peak - slope * np.hypot(xx - TILES * SIZE / 2, yy - TILES * SIZE / 2), 0, None)
    steps = np.round((metres + contours.OFFSET_M) * 10).astype(np.uint16)
    return contours.Dem({(i, j): steps[j * SIZE : (j + 1) * SIZE, i * SIZE : (i + 1) * SIZE] for i in range(TILES) for j in range(TILES)})


def features(dem, z, x, y) -> list[dict]:
    mvt = contours.trace_tile(dem, z, x, y)
    return mapbox_vector_tile.decode(mvt)[contours.LAYER]["features"] if mvt else []


def levels(found) -> dict[int, int]:
    return {f["properties"]["ele"]: f["properties"]["rank"] for f in found}


def test_interval_follows_the_zoom():
    dem = cone_dem()
    assert sorted(levels(features(dem, 12, 1, 1))) == list(range(500, 1200, 100))
    z13 = sorted(levels(features(dem, 13, 1, 1)))
    assert z13[:3] == [50, 100, 150] and z13[-1] == 450
    z14 = sorted(levels(features(dem, 14, 4 * 1 + 2, 4 * 1 + 2)))
    assert all(level % 20 == 0 for level in z14) and 1180 in z14 and 1160 in z14


def test_rank_steps_up_at_100_500_and_1000_m():
    dem = cone_dem()
    found = {**levels(features(dem, 13, 1, 1)), **levels(features(dem, 13, 2, 2))}
    assert found[50] == 0 and found[150] == 0
    assert found[100] == 1 and found[600] == 1
    assert found[500] == 2
    assert found[1000] == 3
    assert contours.rank(2000) == 3 and contours.rank(1500) == 2


def test_100_m_interval_has_no_thin_lines_but_500_and_1000_stay_apart():
    found = levels(features(cone_dem(), 11, 0, 0) + features(cone_dem(), 12, 1, 1))
    assert set(found.values()) == {1, 2, 3}


def test_nothing_at_sea_level_or_below_and_no_tile_of_sea():
    dem = cone_dem(peak=60.0)
    assert min(levels(features(dem, 14, 4 * 1 + 2, 4 * 1 + 2))) == 20
    assert contours.trace_tile(contours.Dem({}), 12, 0, 0) is None
    flat = contours.Dem({(0, 0): np.full((SIZE, SIZE), contours.SEA, dtype=np.uint16)})
    assert contours.trace_tile(flat, 12, 0, 0) is None


def global_lines(dem, z, x, y, level):
    """The line at `level` in tile z/x/y, in units of the zoom-13 world: tile coordinates shifted by the tile's place."""
    found = [f for f in features(dem, z, x, y) if f["properties"]["ele"] == level]
    lines = []
    for feature in found:
        geometry = feature["geometry"]
        parts = geometry["coordinates"] if geometry["type"] == "MultiLineString" else [geometry["coordinates"]]
        lines += [shapely.LineString([(px + x * contours.EXTENT, py + y * contours.EXTENT) for px, py in part]) for part in parts]
    return shapely.MultiLineString(lines)


def test_lines_continue_across_a_tile_edge_without_a_seam():
    dem = cone_dem()
    edge = 3 * contours.EXTENT
    band = shapely.box(edge - 40, 0, edge + 40, 10**9)
    for level in (800, 900):
        left, right = (shapely.intersection(global_lines(dem, 13, x, 2, level), band) for x in (2, 3))
        assert not left.is_empty and not right.is_empty
        # Both tiles trace the same line through their shared buffer, up to the simplification.
        assert left.hausdorff_distance(right) <= 2 * contours.SIMPLIFY
        assert shapely.intersection(global_lines(dem, 13, 2, 2, level), shapely.box(edge, 0, edge + 8, 10**9)).length > 0


def test_archive_holds_the_traced_tiles(tmp_path):
    dem = cone_dem()
    path = tmp_path / "contours.pmtiles"
    count = write_archive(contours.tile_mvts(dem), path, "test", vector_layers=[{"id": contours.LAYER}], zoom=contours.MAX_ZOOM)
    assert count > 0 and path.stat().st_size > 0
