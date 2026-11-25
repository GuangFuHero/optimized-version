import gzip
import json
from pathlib import Path

from pmtiles.tile import (
    Compression,
    Entry,
    TileType,
    serialize_directory,
    serialize_header,
    zxy_to_tileid,
)

ROOT_OFFSET = 127


def build_archive(
    path: Path,
    tiles: dict[tuple[int, int, int], bytes],
    *,
    use_leaf: bool = False,
    metadata: dict | None = None,
) -> None:
    """Write a PMTiles v3 archive; `use_leaf` puts all tile entries in one leaf directory."""
    ordered = sorted((zxy_to_tileid(*zxy), data) for zxy, data in tiles.items())
    entries, tile_data = [], b""
    for tile_id, data in ordered:
        entries.append(Entry(tile_id, len(tile_data), len(data), 1))
        tile_data += data

    leaves = b""
    if use_leaf:
        leaves = serialize_directory(entries)
        root = serialize_directory([Entry(entries[0].tile_id, 0, len(leaves), 0)])
    else:
        root = serialize_directory(entries)
    meta = gzip.compress(json.dumps(metadata or {}).encode(), mtime=0)

    zooms = [z for z, _, _ in tiles]
    metadata_offset = ROOT_OFFSET + len(root)
    leaf_offset = metadata_offset + len(meta)
    header = serialize_header(
        {
            "root_offset": ROOT_OFFSET,
            "root_length": len(root),
            "metadata_offset": metadata_offset,
            "metadata_length": len(meta),
            "leaf_directory_offset": leaf_offset,
            "leaf_directory_length": len(leaves),
            "tile_data_offset": leaf_offset + len(leaves),
            "tile_data_length": len(tile_data),
            "clustered": True,
            "internal_compression": Compression.GZIP,
            "tile_compression": Compression.GZIP,
            "tile_type": TileType.MVT,
            "min_zoom": min(zooms),
            "max_zoom": max(zooms),
            "min_lon_e7": 100 * 10**7,
            "min_lat_e7": 20 * 10**7,
            "max_lon_e7": 130 * 10**7,
            "max_lat_e7": 30 * 10**7,
        }
    )
    path.write_bytes(header + root + meta + leaves + tile_data)
