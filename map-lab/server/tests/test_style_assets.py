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
    (styles / "dark.json").write_text("{}")
    config = Config({}, tmp_path / "cache", styles, tmp_path / "live", 8, "test", tmp_path / "overlays")
    with TestClient(create_app(config)) as client:
        client.calls = calls
        yield client


def test_style_names_listed_sorted(client):
    assert client.get("/style").json() == ["dark", "light"]


def test_put_style_writes_pretty_json_atomically(client, tmp_path):
    body = {"version": 8, "name": "花蓮", "layers": []}
    assert client.put("/style/new-one", json=body).status_code == 204
    written = (tmp_path / "styles" / "new-one.json").read_text()
    assert written == '{\n  "version": 8,\n  "name": "花蓮",\n  "layers": []\n}\n'
    assert client.get("/style/new-one").json() == body
    assert [p.name for p in (tmp_path / "styles").iterdir() if p.name.startswith(".tmp")] == []


def test_put_style_replaces_existing(client):
    assert client.put("/style/light", json={"version": 8, "name": "x"}).status_code == 204
    assert client.get("/style/light").json()["name"] == "x"


@pytest.mark.parametrize("body", [[1, 2], "text", 3])
def test_put_style_rejects_non_objects(client, body):
    assert client.put("/style/light", json=body).status_code == 422


def test_put_style_rejects_invalid_json(client):
    response = client.put("/style/light", content=b"{oops", headers={"content-type": "application/json"})
    assert response.status_code == 422


@pytest.mark.parametrize("name", ["Light", "a_b", "..%2Fx"])
def test_put_style_rejects_bad_names(client, tmp_path, name):
    assert client.put(f"/style/{name}", json={}).status_code == 404
    assert sorted(p.name for p in (tmp_path / "styles").iterdir()) == ["dark.json", "light.json"]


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
    assert first.headers["cache-control"] == "public, max-age=3600"
    assert "cache-control" not in client.get("/style/light").headers
    second = client.get("/assets/fonts/Noto/0-255.pbf")
    assert second.content == b"glyphs"
    assert second.headers["x-cache"] == "HIT"
    assert client.calls == ["https://protomaps.github.io/basemaps-assets/fonts/Noto/0-255.pbf"]


def test_asset_path_traversal_rejected(client):
    assert client.get("/assets/%2e%2e/secret").status_code == 400
    assert client.calls == []


def test_asset_upstream_404(client):
    assert client.get("/assets/fonts/missing.pbf").status_code == 404
