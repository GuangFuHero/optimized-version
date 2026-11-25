import json
import os

import pytest
from fastapi.testclient import TestClient

from server.config import Config
from server.live import StyleWatcher
from server.main import create_app

PNG = b"\x89PNG\r\n\x1a\n" + b"data"


@pytest.fixture
def live(tmp_path):
    styles = tmp_path / "styles"
    styles.mkdir()
    config = Config({}, tmp_path / "cache", styles, tmp_path / "live", 8, "test")
    with TestClient(create_app(config)) as client:
        client.live_dir = tmp_path / "live"
        yield client


def test_state_is_written_pretty(live):
    assert live.put("/live/state", json={"view": {"zoom": 3}, "note": "花蓮"}).status_code == 204
    text = (live.live_dir / "state.json").read_text()
    assert text == '{\n  "view": {\n    "zoom": 3\n  },\n  "note": "花蓮"\n}\n'


def test_state_last_writer_wins(live):
    live.put("/live/state", json={"n": 1})
    live.put("/live/state", json={"n": 2})
    assert json.loads((live.live_dir / "state.json").read_text()) == {"n": 2}


@pytest.mark.parametrize("body", [b"[1]", b'"x"', b"{oops"])
def test_state_rejects_non_objects_and_bad_json(live, body):
    assert live.put("/live/state", content=body).status_code == 400
    assert not (live.live_dir / "state.json").exists()


def test_state_body_is_capped(live):
    response = live.put("/live/state", json={"text": "x" * (2 * 1024 * 1024)})
    assert response.status_code == 413


def snapshot(live, png=PNG, state=None, note="look here"):
    state = {"device": "phone"} if state is None else state
    return live.post(
        "/live/snapshot",
        files={"png": ("shot.png", png, "image/png")},
        data={"state": json.dumps(state), "note": note},
    )


def test_snapshot_is_stored_and_copied_to_latest(live):
    response = snapshot(live)
    assert response.status_code == 200
    name = response.json()["name"]
    assert name.endswith("-phone.png") and len(name) == len("20261125T103012Z-phone.png")
    folder = live.live_dir / "snapshots"
    assert (folder / name).read_bytes() == PNG
    record = json.loads((folder / name.replace(".png", ".json")).read_text())
    assert record["state"] == {"device": "phone"}
    assert record["note"] == "look here"
    assert record["serverTime"].endswith("+00:00")
    assert (live.live_dir / "latest.png").read_bytes() == PNG
    assert json.loads((live.live_dir / "latest.json").read_text()) == record


def test_snapshot_rejects_a_non_png(live):
    assert snapshot(live, png=b"GIF89a").status_code == 400
    assert not (live.live_dir / "latest.png").exists()


def test_snapshot_rejects_bad_state(live):
    assert snapshot(live, state=[1]).status_code == 400


def test_goto_reaches_every_subscriber(live):
    hub = live.app.state.hub
    first, second = hub.subscribe(), hub.subscribe()
    view = {"zoom": 12.5, "latitude": 24.0, "longitude": 121.6, "bearing": 10, "pitch": 45}
    response = live.put("/live/goto", json=view)
    assert response.json() == {"clients": 2}
    assert first.get_nowait() == ("goto", view)
    assert second.get_nowait() == ("goto", view)


def test_goto_without_subscribers(live):
    view = {"zoom": 1, "latitude": 0, "longitude": 0}
    assert live.put("/live/goto", json=view).json() == {"clients": 0}


@pytest.mark.parametrize(
    "change",
    [{"zoom": 23}, {"zoom": -1}, {"latitude": 86}, {"longitude": -181}, {"pitch": 61}, {"pitch": -1}],
)
def test_goto_validates_ranges(live, change):
    view = {"zoom": 10, "latitude": 24, "longitude": 121, "bearing": 0, "pitch": 0} | change
    assert live.put("/live/goto", json=view).status_code == 422


def test_style_watcher_reports_changed_and_new_files(tmp_path):
    (tmp_path / "light.json").write_text("{}")
    (tmp_path / "muted.json").write_text("{}")
    watcher = StyleWatcher(tmp_path)
    assert watcher.poll() == []
    stat = (tmp_path / "light.json").stat()
    os.utime(tmp_path / "light.json", ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_000_000_000))
    (tmp_path / "new.json").write_text("{}")
    assert sorted(watcher.poll()) == ["light", "new"]
    assert watcher.poll() == []
