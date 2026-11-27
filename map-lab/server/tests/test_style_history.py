import json

import pytest
from fastapi.testclient import TestClient

from server.config import Config
from server.main import create_app


@pytest.fixture
def client(tmp_path):
    styles = tmp_path / "styles"
    styles.mkdir()
    (styles / "light.json").write_text('{"version": 8, "name": "one"}\n')
    config = Config({}, tmp_path / "cache", styles, tmp_path / "live", 8, "test", tmp_path / "overlays")
    with TestClient(create_app(config)) as client:
        client.root = tmp_path
        yield client


def name_of(client, which="light"):
    return client.get(f"/style/{which}").json()["name"]


def test_each_write_keeps_the_previous_file(client):
    client.put("/style/light", json={"version": 8, "name": "two"})
    client.put("/style/light", json={"version": 8, "name": "three"})
    kept = (client.root / "live" / "style-history").glob("light-*.json")
    assert {json.loads(p.read_text())["name"] for p in kept} == {"one", "two"}


def test_a_new_style_has_no_history(client):
    client.put("/style/fresh", json={"version": 8})
    assert not list((client.root / "live" / "style-history").glob("fresh-*"))


def test_undo_steps_back_then_refuses(client):
    client.put("/style/light", json={"version": 8, "name": "two"})
    client.put("/style/light", json={"version": 8, "name": "three"})
    assert client.post("/style/light/undo").status_code == 204
    assert name_of(client) == "two"
    assert client.post("/style/light/undo").status_code == 204
    assert name_of(client) == "one"
    assert client.post("/style/light/undo").status_code == 409
    assert name_of(client) == "one"


def test_writes_in_the_same_millisecond_do_not_collide(client, monkeypatch):
    monkeypatch.setattr("server.main.time.time", lambda: 1_800_000_000.123)
    for name in ("two", "three", "four"):
        client.put("/style/light", json={"version": 8, "name": name})
    assert len(list((client.root / "live" / "style-history").glob("light-*.json"))) == 3
    for expected in ("three", "two", "one"):
        client.post("/style/light/undo")
        assert name_of(client) == expected


def test_history_is_kept_per_style_name(client):
    (client.root / "styles" / "light-hillshade-top.json").write_text('{"name": "other"}')
    client.put("/style/light-hillshade-top", json={"name": "other two"})
    client.put("/style/light", json={"version": 8, "name": "two"})
    client.post("/style/light/undo")
    assert name_of(client) == "one"
    assert client.post("/style/light/undo").status_code == 409
    assert name_of(client, "light-hillshade-top") == "other two"
