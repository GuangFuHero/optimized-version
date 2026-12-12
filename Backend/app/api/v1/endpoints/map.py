"""Map tile proxy and attribution endpoints."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response

from app.core.config import settings
from app.schemas.map import AttributionResponse, SatelliteAttributionResponse
from app.services.tile_proxy import (
    fetch_tile,
    get_attribution,
)
from app.services.vector_tiles import (
    TILE_FORMATS,
    TileOutOfRange,
    get_satellite_tile,
    get_vector_tile,
    satellite_config,
)

router = APIRouter()

VALID_SOURCES = {
    "satellite": {"nasa_gibs", "eox", "nlsc"},
    "road": {"osm"},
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
    """Proxy a map tile from an upstream source with Redis caching.

    **type** — `satellite`, `road`, `vector` or `terrain`

    **source** — one of:
    - satellite: `nasa_gibs` (image/png), `eox` (image/jpeg), `nlsc` (image/jpeg)
    - road: `osm` (image/png)
    - vector: `basemap`, `buildings`, `contours` (z11–14), `counties` (z7–12); gzipped Mapbox vector tiles
    - terrain: `dem` (image/webp elevation tiles)

    **z/x/y** — Standard XYZ slippy map tile coordinates (z: 0–19; a vector or terrain source also stops at
    the deepest zoom of its archive)

    Tiles are cached for 7 days, `nasa_gibs` for 1 day, and `osm` for as long as its caching headers say.
    A vector or terrain tile is kept until its source publishes a new version, which is looked for weekly,
    and one outside the map's bounds is empty (204).

    Returns the raw tile image bytes with the upstream Content-Type header.
    On upstream error, returns a 1×1 transparent PNG; a vector or terrain tile is then empty (204), or the
    previous version's copy when there is one.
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

    redis_client = request.app.state.tile_redis
    tile_bytes, content_type = await fetch_tile(
        redis=redis_client,
        source=source,
        type_=type_,
        z=z,
        x=x,
        y=y,
        query_params={},
        referer=request.headers.get("referer"),
    )

    return Response(content=tile_bytes, media_type=content_type)


@router.get("/attribution/satellite", response_model=SatelliteAttributionResponse)
async def get_satellite_attribution():
    """Attribution of the configured satellite provider, and the deepest zoom its tiles are served at."""
    attribution = get_attribution("satellite", settings.SATELLITE_SOURCE)
    max_zoom = satellite_config(settings.SATELLITE_SOURCE).max_zoom
    return SatelliteAttributionResponse(**attribution.model_dump(), max_zoom=max_zoom)


@router.get("/attribution/{type_}/{source}", response_model=AttributionResponse)
async def get_attribution_info(type_: str, source: str):
    """Return attribution metadata for a given tile source.

    The frontend should display `attribution_text` on the map.
    When `requires_logo` is true, also render the logo from `logo_url`.
    """
    _validate(type_, source, z=0)  # z=0 is always valid, just checking type/source
    attr = get_attribution(type_, source)
    if attr is None:
        raise HTTPException(status_code=400, detail=f"No attribution for {type_}/{source}")
    return attr
