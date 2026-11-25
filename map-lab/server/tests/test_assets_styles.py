import httpx
import pytest
from fastapi.testclient import TestClient

from server import main
from server.config import Config
from server.main import create_app


@pytest.fixture
def client(tmp_path, monkeypatch):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        if request.url.path.endswith("missing.pbf"):
            return httpx.Response(404)
        return httpx.Response(200, content=b"glyphs", headers={"content-type": "application/x-protobuf"})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        main.httpx,
        "AsyncClient",
        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw),
    )
    styles = tmp_path / "styles"
    styles.mkdir()
    (styles / "light.json").write_text('{"version": 8}')
    config = Config({}, tmp_path / "cache", 8, "test")
    with TestClient(create_app(config, styles_dir=styles)) as client:
        client.calls = calls
        yield client


def test_style_served(client):
    response = client.get("/style/light")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"version": 8}


@pytest.mark.parametrize("name", ["nope", "Light", "light.json", "a_b"])
def test_style_missing_or_invalid_name_is_404(client, name):
    assert client.get(f"/style/{name}").status_code == 404


def test_asset_fetched_once_then_served_from_cache(client):
    first = client.get("/assets/fonts/Noto/0-255.pbf")
    assert first.status_code == 200
    assert first.headers["x-cache"] == "MISS"
    assert first.headers["content-type"] == "application/x-protobuf"
    second = client.get("/assets/fonts/Noto/0-255.pbf")
    assert second.content == b"glyphs"
    assert second.headers["x-cache"] == "HIT"
    assert client.calls == ["https://protomaps.github.io/basemaps-assets/fonts/Noto/0-255.pbf"]


def test_asset_path_traversal_rejected(client):
    assert client.get("/assets/%2e%2e/secret").status_code == 400
    assert client.calls == []


def test_asset_upstream_404(client):
    assert client.get("/assets/fonts/missing.pbf").status_code == 404
