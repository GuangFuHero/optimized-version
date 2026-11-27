import gzip

import pytest
from fastapi.testclient import TestClient

from server.config import Config, Source, load_config
from server.main import create_app
from server.tests.archive import build_archive


@pytest.fixture
def client(tmp_path):
    archive = tmp_path / "a.pmtiles"
    build_archive(
        archive,
        {(0, 0, 0): gzip.compress(b"root"), (2, 1, 1): gzip.compress(b"tile")},
        metadata={"vector_layers": [{"id": "roads"}]},
    )
    config = Config(
        sources={
            "local": Source("local", "v1", str(archive)),
            "unbuilt": Source("unbuilt", "v1", str(tmp_path / "missing.pmtiles"), hint="Run the pipeline."),
        },
        cache_dir=tmp_path / "cache",
        styles_dir=tmp_path / "styles",
        live_dir=tmp_path / "live",
        overlays_dir=tmp_path / "overlays",
        upstream_concurrency=8,
        user_agent="test",
    )
    with TestClient(create_app(config)) as client:
        yield client


def test_tile_then_cache_hit(client):
    first = client.get("/tiles/local/2/1/1")
    assert first.status_code == 200
    assert first.content == b"tile"
    assert first.headers["content-type"] == "application/vnd.mapbox-vector-tile"
    assert first.headers["content-encoding"] == "gzip"
    assert first.headers["x-cache"] == "MISS"

    second = client.get("/tiles/local/2/1/1")
    assert second.status_code == 200
    assert second.headers["x-cache"] == "HIT"
    assert second.headers["content-encoding"] == "gzip"
    assert second.content == b"tile"


def test_tiles_are_browser_cacheable(client):
    assert client.get("/tiles/local/2/1/1").headers["cache-control"] == "public, max-age=3600"
    assert client.get("/tiles/local/2/0/0").headers["cache-control"] == "public, max-age=3600"


def test_missing_tile_is_204_and_remembered(client):
    assert client.get("/tiles/local/2/0/0").status_code == 204
    again = client.get("/tiles/local/2/0/0")
    assert again.status_code == 204
    assert again.headers["x-cache"] == "HIT"


def test_zoom_outside_archive_is_204(client):
    assert client.get("/tiles/local/5/0/0").status_code == 204


def test_unknown_source_is_404(client):
    assert client.get("/tiles/nope/1/1/1").status_code == 404


@pytest.mark.parametrize("path", ["/tiles/local/1/2/0", "/tiles/local/1/0/-1"])
def test_out_of_range_coordinates_are_400(client, path):
    assert client.get(path).status_code == 400


def test_non_integer_coordinates_are_422(client):
    assert client.get("/tiles/local/a/0/0").status_code == 422


def test_unreadable_archive_is_502(client, tmp_path):
    (tmp_path / "a.pmtiles").write_bytes(b"not an archive")
    assert client.get("/tiles/local/1/0/0").status_code == 502


def test_tilejson(client):
    body = client.get("/tiles/local.json").json()
    assert body["tiles"] == ["http://testserver/tiles/local/{z}/{x}/{y}"]
    assert (body["minzoom"], body["maxzoom"]) == (0, 2)
    assert body["bounds"] == [100.0, 20.0, 130.0, 30.0]
    assert body["vector_layers"] == [{"id": "roads"}]


def test_tilejson_unknown_source(client):
    assert client.get("/tiles/nope.json").status_code == 404


def test_source_whose_file_is_missing_is_502_with_its_hint(client):
    for path in ("/tiles/unbuilt/2/1/1", "/tiles/unbuilt.json"):
        response = client.get(path)
        assert response.status_code == 502
        assert response.json()["detail"].endswith("Run the pipeline.")


@pytest.mark.parametrize("name", ["contours", "counties"])
def test_built_tiles_are_local_sources_with_a_build_hint(name):
    source = load_config().sources[name]
    assert source.location.endswith(f"data/{name}.pmtiles")
    assert f"pipeline.{name}" in source.hint
    assert not source.location.startswith("http")
