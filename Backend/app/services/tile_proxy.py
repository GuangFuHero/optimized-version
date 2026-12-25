"""Map tile source settings, attribution and the GIBS date lookup shared by the tile pipeline."""

import contextlib
import re
import time
from dataclasses import dataclass
from datetime import date, timedelta

import httpx

from app.core.config import settings
from app.schemas.map import AttributionResponse

# After a tile Redis call fails, the tile Redis is left alone for this long.
TILE_REDIS_SKIP_SECONDS = 30

# Until when (time.monotonic) tile Redis calls are skipped.
_tile_redis_skip = {"until": 0.0}


async def _try(call, default=None):
    """Await a Redis call; if Redis is unavailable, return `default` so the cache is skipped."""
    if time.monotonic() < _tile_redis_skip["until"]:
        call.close()
        return default
    try:
        return await call
    except Exception:
        _tile_redis_skip["until"] = time.monotonic() + TILE_REDIS_SKIP_SECONDS
        return default


# After a failed date lookup the last date is used for this long before GIBS is asked again.
DATE_RETRY_SECONDS = 300


@dataclass
class SourceConfig:
    """Configuration for an upstream map tile source."""

    url_template: str
    image_format: str
    # False verifies with NON_STRICT_SSL instead of httpx's default context.
    strict_x509: bool = True
    # GIBS DescribeDomains URL; when set, `{date}` in url_template is the second-newest date it lists.
    dates_url: str | None = None
    # Seconds a fetched tile stays in Redis.
    cache_ttl: int = 604800
    # Deepest zoom the source serves; deeper requests are refused without asking upstream.
    max_zoom: int | None = None


SOURCE_REGISTRY: dict[tuple[str, str], SourceConfig] = {
    # HLS Sentinel-2 at 30 m, native up to z12. Each day is one satellite pass, so areas outside it
    # come back transparent.
    ("satellite", "nasa_gibs"): SourceConfig(
        url_template=(
            "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/"
            "HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/{date}/"
            "GoogleMapsCompatible_Level12/{z}/{y}/{x}.png"
        ),
        image_format="image/png",
        dates_url=(
            "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/"
            "HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/"
            "GoogleMapsCompatible_Level12/all/all.xml"
        ),
        # The date moves daily, so a copy older than a day is never read again.
        cache_ttl=86400,
        max_zoom=12,
    ),
}

ATTRIBUTION_REGISTRY: dict[tuple[str, str], AttributionResponse] = {
    ("satellite", "nasa_gibs"): AttributionResponse(
        source="nasa_gibs",
        type="satellite",
        name="NASA GIBS",
        license="US Gov Open Data",
        attribution_text=(
            "Imagery provided by NASA's Global Imagery Browse Services (GIBS), "
            "part of NASA's ESDIS (HLS, contains modified Copernicus Sentinel data)"
        ),
        attribution_url=(
            "https://earthdata.nasa.gov/eosdis/science-system-description/eosdis-components/gibs"
        ),
        image_format="image/png",
        commercial_use=True,
        requires_logo=False,
        logo_url=None,
        notes="One satellite pass from the second-newest date GIBS lists; areas outside it are blank.",
    ),
    ("satellite", "nlsc"): AttributionResponse(
        source="nlsc",
        type="satellite",
        name="內政部國土測繪中心",
        license="國土測繪圖資服務雲服務使用條款",
        attribution_text="© 內政部國土測繪中心",
        attribution_url="https://maps.nlsc.gov.tw/pro/use_clause.jsp",
        image_format="image/jpeg",
        commercial_use=True,
        requires_logo=False,
        logo_url=None,
        notes=(
            "No layer-specific licence found. The service terms allow public display with the source "
            "credited, and forbid bulk downloading and removing or covering source and copyright notices."
        ),
    ),
}


def upstream_headers() -> dict[str, str]:
    """Headers for an upstream request: the configured User-Agent."""
    return {"User-Agent": settings.UPSTREAM_USER_AGENT}


def get_attribution(type_: str, source: str) -> AttributionResponse | None:
    """Return the AttributionResponse for the given tile type and source name, or None."""
    return ATTRIBUTION_REGISTRY.get((type_, source))


async def resolve_tile_date(
    redis, source: str, dates_url: str, limiter=contextlib.nullcontext()
) -> str | None:
    """Return the second-newest date GIBS lists at dates_url, or None if it cannot be read.

    The newest day is often still empty over Taiwan. The answer is cached in Redis for an hour so tile
    requests do not each ask GIBS; when GIBS cannot be read, the last date it gave is used. Only the cache
    read and the request to GIBS run inside `limiter`; the read lets a request that waited use a date stored
    meanwhile.
    """
    cache_key = f"tile:{source}:date"
    cached = await _try(redis.get(cache_key))
    if cached:
        return cached.decode()

    try:
        async with limiter:
            cached = await _try(redis.get(cache_key))
            if cached:
                return cached.decode()
            async with httpx.AsyncClient(timeout=10.0, headers=upstream_headers()) as client:
                response = await client.get(dates_url)
        # The domain is comma-separated dates or ranges such as "2026-03-02/2026-10-22/P1D", newest last,
        # with gaps between them that GIBS answers with 404. Only each item's last two days can matter.
        domain = re.search(r"<Domain>([^<]+)</Domain>", response.text).group(1)
        days = []
        for item in domain.split(","):
            bounds = item.strip().split("/")[:2]
            start, end = date.fromisoformat(bounds[0]), date.fromisoformat(bounds[-1])
            days += [end - timedelta(days=1), end] if start < end else [end]
        tile_date = days[-2 if len(days) > 1 else -1].isoformat()
    except Exception:
        # The last date read has no expiry: the tile Redis is LRU, and a date is a few bytes.
        last = await _try(redis.get(f"tile:{source}:last-date"))
        if last:
            await _try(redis.set(cache_key, last, ex=DATE_RETRY_SECONDS))
        return last.decode() if last else None

    await _try(redis.set(cache_key, tile_date, ex=3600))
    await _try(redis.set(f"tile:{source}:last-date", tile_date))

    return tile_date
