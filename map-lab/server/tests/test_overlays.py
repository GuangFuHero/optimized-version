import json

import pytest
from fastapi.testclient import TestClient

from server.config import Config
from server.main import create_app


@pytest.fixture
def client(tmp_path):
    styles = tmp_path / "styles"
    styles.mkdir()
    (styles / "light.json").write_text('{"version": 8}\n')
    overlays = tmp_path / "overlays"
    overlays.mkdir()
    (overlays / "app.json").write_text('{"version": 1, "pin": {"size": 36}}\n')
    config = Config({}, tmp_path / "cache", styles, tmp_path / "live", 8, "test", overlays)
    with TestClient(create_app(config)) as client:
        client.root = tmp_path
        yield client


def size(client):
    return client.get("/overlays/app").json()["pin"]["size"]


def test_the_style_file_is_read_from_its_own_directory(client):
    assert size(client) == 36
    assert client.get("/overlays").json() == ["app"]
    assert client.get("/style").json() == ["light"]
    assert client.get("/overlays/light").status_code == 404


def test_save_keeps_history_and_undo_steps_back(client):
    client.put("/overlays/app", json={"version": 1, "pin": {"size": 40}})
    client.put("/overlays/app", json={"version": 1, "pin": {"size": 44}})
    kept = (client.root / "live" / "overlays-history").glob("app-*.json")
    assert {json.loads(p.read_text())["pin"]["size"] for p in kept} == {36, 40}
    assert size(client) == 44
    assert client.post("/overlays/app/undo").status_code == 204
    assert size(client) == 40
    assert client.post("/overlays/app/undo").status_code == 204
    assert size(client) == 36
    assert client.post("/overlays/app/undo").status_code == 409


def test_overlay_history_does_not_mix_with_style_history(client):
    client.put("/overlays/app", json={"version": 1, "pin": {"size": 40}})
    assert client.post("/style/light/undo").status_code == 409
    assert not list((client.root / "live" / "style-history").glob("*"))


def test_a_change_on_disk_is_announced_as_an_overlays_event(tmp_path):
    from server.live import StyleWatcher

    directory = tmp_path / "overlays"
    directory.mkdir()
    watcher = StyleWatcher(directory)
    (directory / "app.json").write_text("{}")
    assert watcher.poll() == ["app"]


def test_scenes_are_saved_listed_read_and_undone(client):
    scene = {"version": 1, "view": {"zoom": 16}, "items": [{"id": "a"}]}
    assert client.get("/scenes").json() == []
    client.put("/scenes/guangfu", json=scene)
    client.put("/scenes/guangfu", json={**scene, "items": []})
    assert client.get("/scenes").json() == ["guangfu"]
    assert (client.root / "live" / "scenes" / "guangfu.json").is_file()
    assert client.get("/scenes/guangfu").json()["items"] == []
    assert client.post("/scenes/guangfu/undo").status_code == 204
    assert client.get("/scenes/guangfu").json() == scene
    assert client.get("/scenes/nope").status_code == 404
    assert client.put("/scenes/Bad Name", json=scene).status_code == 404
