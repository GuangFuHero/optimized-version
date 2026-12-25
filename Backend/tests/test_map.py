"""Unit tests for the map tile proxy service: attribution lookup and the GIBS date."""

import os
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import pytest_asyncio
import redis.asyncio as aioredis
from httpx import ASGITransport, AsyncClient

os.environ["ENV"] = "testing"

from app.core.config import Settings, settings  # noqa: E402
from app.main import app  # noqa: E402
from app.schemas.map import AttributionResponse  # noqa: E402
from app.services.tile_proxy import get_attribution, resolve_tile_date  # noqa: E402
from tests.conftest import TEST_REDIS_URL  # noqa: E402


def test_attribution_response_valid():
    """AttributionResponse is valid without a logo when requires_logo is False."""
    resp = AttributionResponse(
        source="nasa_gibs",
        type="satellite",
        name="NASA GIBS",
        license="US Gov Open Data",
        attribution_text="Imagery provided by NASA's Global Imagery Browse Services (GIBS), part of NASA's ESDIS",  # noqa: E501
        attribution_url="https://earthdata.nasa.gov/eosdis/science-system-description/eosdis-components/gibs",
        image_format="image/jpeg",
        commercial_use=True,
        requires_logo=False,
        logo_url=None,
        notes=None,
    )
    assert resp.source == "nasa_gibs"
    assert resp.logo_url is None


def test_attribution_response_with_logo():
    """AttributionResponse with requires_logo=True and a valid logo_url is accepted."""
    resp = AttributionResponse(
        source="mapbox",
        type="road",
        name="Mapbox",
        license="Mapbox ToS",
        attribution_text="© Mapbox, © OpenStreetMap contributors",
        attribution_url="https://www.mapbox.com/about/maps/",
        image_format="image/png",
        commercial_use=True,
        requires_logo=True,
        logo_url="https://www.mapbox.com/mapbox-logo/",
        notes=None,
    )
    assert resp.requires_logo is True
    assert resp.logo_url == "https://www.mapbox.com/mapbox-logo/"


def test_attribution_response_requires_logo_without_url_raises():
    """AttributionResponse raises ValueError when requires_logo=True but logo_url is None."""
    with pytest.raises(ValueError):
        AttributionResponse(
            source="mapbox",
            type="road",
            name="Mapbox",
            license="Mapbox ToS",
            attribution_text="© Mapbox",
            attribution_url="https://www.mapbox.com/about/maps/",
            image_format="image/png",
            commercial_use=True,
            requires_logo=True,
            logo_url=None,
            notes=None,
        )


def test_get_attribution_valid():
    """Valid type/source returns an AttributionResponse with expected fields."""
    attr = get_attribution("satellite", "nasa_gibs")
    assert attr is not None
    assert attr.source == "nasa_gibs"
    assert attr.commercial_use is True
    assert attr.requires_logo is False
    assert attr.logo_url is None


def test_get_attribution_invalid():
    """Invalid type/source combination returns None."""
    attr = get_attribution("satellite", "carto")
    assert attr is None


@pytest_asyncio.fixture
async def fake_redis():
    """Provide a real Redis instance (db 15, flushed per test) for unit tests."""
    r = aioredis.from_url(TEST_REDIS_URL, decode_responses=False)
    await r.flushdb()
    yield r
    await r.flushdb()
    await r.aclose()


def _gibs_client(domains_response):
    """Mock httpx client answering GIBS's dates URL with domains_response and any tile URL with a PNG."""
    tile_response = MagicMock()
    tile_response.status_code = 200
    tile_response.content = b"HLS_TILE"
    tile_response.headers = {"content-type": "image/png"}
    requested = []

    async def get(url, **kwargs):
        requested.append(url)
        return domains_response if url.endswith("all.xml") else tile_response

    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = get
    return client, requested


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("domain", "expected"),
    [
        # A lone newest date right after a gap: 2026-10-21 isn't listed, so use the range before it.
        ("2026-03-02/2026-10-20/P1D,2026-10-22", "2026-10-20"),
        ("2026-03-02/2026-10-20/P1D,2026-10-22/2026-10-22/P1D", "2026-10-20"),
        ("2026-10-18,2026-10-22", "2026-10-18"),
        ("2026-10-22", "2026-10-22"),
    ],
)
async def test_resolve_tile_date_picks_a_listed_date(fake_redis, domain, expected):
    """The tile date is always one GIBS lists, even when the newest date follows a gap."""
    domains = MagicMock()
    domains.text = f"<Domains><Domain>{domain}</Domain></Domains>"
    client, _ = _gibs_client(domains)

    with patch("app.services.tile_proxy.httpx.AsyncClient", return_value=client):
        tile_date = await resolve_tile_date(fake_redis, "nasa_gibs", "https://example.test/all.xml")

    assert tile_date == expected


# ===== Integration tests for endpoints =====


@pytest_asyncio.fixture
async def map_client():
    """Provide an HTTP test client with a fake tile Redis; the shared Redis is an unused mock."""
    fake_redis = aioredis.from_url(TEST_REDIS_URL, decode_responses=False)
    await fake_redis.flushdb()
    app.state.redis = MagicMock()
    app.state.tile_redis = fake_redis
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac, fake_redis
    del app.state.redis
    del app.state.tile_redis
    await fake_redis.flushdb()
    await fake_redis.aclose()


@pytest.mark.asyncio
async def test_tile_endpoint_invalid_source(map_client):
    """Tile endpoint returns 400 for an unregistered source name."""
    ac, _ = map_client
    resp = await ac.get("/api/v1/map/tile/satellite/mapbox/10/1/2")
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_tile_endpoint_invalid_type_source_combo(map_client):
    """Tile endpoint returns 400 for a valid source used with the wrong tile type."""
    ac, _ = map_client
    resp = await ac.get("/api/v1/map/tile/road/nasa_gibs/10/1/2")
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_tile_endpoint_invalid_zoom(map_client):
    """Tile endpoint returns 400 when zoom level exceeds the maximum (24)."""
    ac, _ = map_client
    resp = await ac.get("/api/v1/map/tile/satellite/nasa_gibs/25/1/2")
    assert resp.status_code == 400


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("type_", "source"),
    [
        ("road", "carto"),
        ("satellite", "sinica"),
        ("road", "osm"),
        ("satellite", "eox"),
        ("satellite", "nlsc"),
        ("satellite", "nasa_gibs"),
    ],
)
async def test_tile_and_attribution_endpoints_refuse_removed_sources(map_client, type_, source):
    """The type/source tile route serves only vector and terrain, and the type/source attribution is gone."""
    ac, _ = map_client
    with patch("app.services.tile_proxy.httpx.AsyncClient") as cls:
        tile = await ac.get(f"/api/v1/map/tile/{type_}/{source}/10/1/2?layer=TAIWAN_MOSAIC")
    attribution = await ac.get(f"/api/v1/map/attribution/{type_}/{source}")

    assert tile.status_code == 400
    assert attribution.status_code == 404
    cls.assert_not_called()


def _client_returning(response):
    """Mock httpx client whose GET always returns response."""
    client = AsyncMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.get = AsyncMock(return_value=response)
    return client


@pytest.mark.asyncio
async def test_resolve_tile_date_sends_platform_user_agent(fake_redis):
    """The GIBS dates lookup identifies the platform too."""
    domains = MagicMock(text="<Domain>2026-10-20/2026-10-22/P1D</Domain>")
    with patch("app.services.tile_proxy.httpx.AsyncClient", return_value=_client_returning(domains)) as cls:
        await resolve_tile_date(fake_redis, "nasa_gibs", "https://example.test/all.xml")

    assert cls.call_args.kwargs["headers"] == {"User-Agent": settings.UPSTREAM_USER_AGENT}


def test_nlsc_attribution_names_service_terms():
    """NLSC attribution points at the service terms and keeps the source credit."""
    attr = get_attribution("satellite", "nlsc")
    assert attr.license == "國土測繪圖資服務雲服務使用條款"
    assert attr.attribution_url == "https://maps.nlsc.gov.tw/pro/use_clause.jsp"
    assert attr.attribution_text == "© 內政部國土測繪中心"
    assert attr.image_format == "image/jpeg"
    assert attr.commercial_use is True
    assert "bulk downloading" in attr.notes


def test_settings_accept_the_tile_redis_memory_cap_from_an_env_file(tmp_path):
    """The cap is read by the compose files, so a .env that sets it must not stop the backend starting."""
    env_file = tmp_path / ".env"
    env_file.write_text("TILE_REDIS_MAXMEMORY=300mb\n")

    assert Settings(_env_file=env_file).TILE_REDIS_MAXMEMORY == "300mb"
