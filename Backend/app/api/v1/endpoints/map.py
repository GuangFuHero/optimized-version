"""Map tile proxy and attribution endpoints."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response

from app.core.config import settings
from app.schemas.map import SatelliteAttributionResponse
from app.services.tile_proxy import get_attribution
from app.services.vector_tiles import (
    TILE_FORMATS,
    TileOutOfRange,
    get_satellite_tile,
    get_vector_tile,
    satellite_config,
)

router = APIRouter()

VALID_SOURCES = {
    "satellite": {"nasa_gibs", "nlsc"},
    "vector": {"basemap", "buildings", "contours", "counties"},
    "terrain": {"dem"},
}


def _validate(type_: str, source: str, z: int) -> None:
    allowed = VALID_SOURCES.get(type_)
    if allowed is None or source not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid type/source combination: {type_}/{source}",
        )
    if not (0 <= z <= 19):
        raise HTTPException(
            status_code=400,
            detail=f"Zoom level z={z} is out of range (0-19)",
        )


@router.get("/tile/satellite/{z}/{x}/{y}")
async def get_satellite_tile_for_taiwan(
    z: int, x: int, y: int, request: Request, source: Literal["nlsc", "nasa_gibs"] | None = None
):
    """The satellite tile from the provider named by `source`, else the configured one (`SATELLITE_SOURCE`).

    Tiles outside the map's bounds (Taiwan, Penghu, Kinmen and Matsu by default) are empty (204).
    """
    source = source or settings.SATELLITE_SOURCE
    _validate("satellite", source, z)
    try:
        data, content_type = await get_satellite_tile(request.app.state.tile_redis, source, z, x, y)
    except TileOutOfRange as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not data:
        return Response(status_code=204)
    return Response(content=data, media_type=content_type)


@router.get("/tile/{type_}/{source}/{z}/{x}/{y}")
async def get_tile(
    type_: str,
    source: str,
    z: int,
    x: int,
    y: int,
    request: Request,
):
    """Serve a vector or terrain map tile.

    **type** — `vector` or `terrain`

    **source** — one of:
    - vector: `basemap`, `buildings`, `contours` (z11–14), `counties` (z7–12); gzipped Mapbox vector tiles
    - terrain: `dem` (image/webp elevation tiles)

    **z/x/y** — Standard XYZ slippy map tile coordinates (z: 0–19; a source also stops at the deepest zoom
    of its archive)

    A tile is kept until its source publishes a new version, which is looked for weekly, and one outside the
    map's bounds is empty (204). On upstream error a tile is empty (204), or the previous version's copy when
    there is one.
    """
    _validate(type_, source, z)
    if source in TILE_FORMATS:
        try:
            data = await get_vector_tile(request.app.state.tile_redis, source, z, x, y)
        except TileOutOfRange as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not data:
            return Response(status_code=204)
        media_type, encoding = TILE_FORMATS[source]
        headers = {"Content-Encoding": encoding} if encoding else {}
        return Response(content=data, media_type=media_type, headers=headers)

    raise HTTPException(status_code=400, detail=f"Invalid type/source combination: {type_}/{source}")


@router.get("/attribution/satellite", response_model=SatelliteAttributionResponse)
async def get_satellite_attribution():
    """Attribution of the configured satellite provider, and the deepest zoom its tiles are served at."""
    attribution = get_attribution("satellite", settings.SATELLITE_SOURCE)
    max_zoom = satellite_config(settings.SATELLITE_SOURCE).max_zoom
    return SatelliteAttributionResponse(**attribution.model_dump(), max_zoom=max_zoom)
