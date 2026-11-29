import json
from pathlib import Path

import httpx
import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from server.config import Config
from server.main import create_app
from server.mcp_server import COMPONENTS, MapLab, create_mcp

PNG = b"\x89PNG\r\n\x1a\n" + b"data"
STYLE = {
    "version": 8,
    "name": "one",
    "sources": {"s": {"type": "vector", "tiles": ["/tiles/s/{z}/{x}/{y}"]}},
    "layers": [
        {"id": "bg", "type": "background", "paint": {"background-color": "#ffffff"}},
        {"id": "water", "type": "fill", "source": "s", "source-layer": "water", "paint": {"fill-color": "#0000ff"}},
    ],
}


class FakeRenderLab(MapLab):
    """Runs the real style validator but not the browser: a render writes a fixed picture."""

    renders: list

    async def run_node(self, args, stdin=None, timeout=60):
        if args[0] != "scripts/render.ts":
            return await super().run_node(args, stdin, timeout)
        self.renders.append({"args": args, "state": json.loads(open(args[1]).read())})
        open(args[2], "wb").write(PNG)
        backend = args[args.index("--backend") + 1] if "--backend" in args else "auto"
        return 0, f"backend: {'webgl2' if backend != 'webgpu' else 'webgpu'} (asked for {backend})", ""


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def session(tmp_path):
    styles = tmp_path / "styles"
    styles.mkdir()
    (styles / "light.json").write_text(json.dumps(STYLE, indent=2) + "\n")
    (styles / "muted.json").write_text(json.dumps({**STYLE, "name": "muted"}, indent=2) + "\n")
    (tmp_path / "overlays").mkdir()
    (tmp_path / "overlays" / "app.json").write_text(json.dumps({"pin": {"size": 36, "ringWidth": 2, "ringColor": "#FFFFFF"}}) + "\n")
    config = Config({}, tmp_path / "cache", styles, tmp_path / "live", 8, "test", tmp_path / "overlays")
    app = create_app(config)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        lab = FakeRenderLab(client, "http://web/")
        lab.renders = []
        async with create_connected_server_and_client_session(create_mcp(lab)._mcp_server) as client_session:
            client_session.lab = lab
            client_session.api = client
            client_session.styles = styles
            client_session.app = app
            client_session.root = tmp_path
            yield client_session


async def call(session, tool, **arguments):
    return await session.call_tool(f"maplab_{tool}", arguments)


def text_of(result):
    return "\n".join(item.text for item in result.content if item.type == "text")


def data_of(result):
    """The structured result of a tool: a list comes wrapped, a dict does not."""
    content = result.structuredContent
    return content["result"] if set(content) == {"result"} else content


def saved(session, name="light"):
    return json.loads((session.styles / f"{name}.json").read_text())


@pytest.mark.anyio
async def test_every_tool_is_listed_with_a_description(session):
    tools = {t.name: t for t in (await session.list_tools()).tools}
    assert set(tools) == {f"maplab_{n}" for n in (
        "get_state", "list_snapshots", "get_snapshot", "list_styles", "get_style",
        "set_layer_property", "put_style", "undo_style", "goto", "render",
        "list_items", "list_components", "place_item", "move_item", "delete_item", "get_overlay_style", "set_overlay_style",
        "undo_overlay_style", "list_scenes", "save_scene", "load_scene",
        "draw_area", "set_guest_view", "set_h3_grid",
    )}
    for name in ("set_layer_property", "put_style", "undo_style"):
        assert "CHANGES A STYLE FILE" in tools[f"maplab_{name}"].description
    assert "MOVES HC'S MAP" in tools["maplab_goto"].description


@pytest.mark.anyio
async def test_state_leaves_out_editor_text_that_matches_the_saved_style(session):
    assert (await call(session, "get_state")).isError
    state = {"style": "light", "editorText": json.dumps(STYLE), "dirty": False, "view": {"zoom": 3}}
    await session.api.put("/live/state", json=state)
    shown = json.loads(text_of(await call(session, "get_state")))
    assert "editorText" not in shown and shown["view"] == {"zoom": 3}
    await session.api.put("/live/state", json={**state, "editorText": "{ broken"})
    assert json.loads(text_of(await call(session, "get_state")))["editorText"] == "{ broken"


@pytest.mark.anyio
async def test_snapshots_are_listed_and_returned_as_png(session):
    await session.api.post(
        "/live/snapshot",
        files={"png": ("s.png", PNG, "image/png")},
        data={"state": json.dumps({"device": "phone", "view": {"zoom": 5}}), "note": "look"},
    )
    rows = data_of(await call(session, "list_snapshots", limit=5))
    assert rows[0]["note"] == "look" and rows[0]["device"] == "phone"
    for snapshot_id in ("latest", rows[0]["id"]):
        result = await call(session, "get_snapshot", id=snapshot_id)
        image = next(item for item in result.content if item.type == "image")
        assert image.mimeType == "image/png"
        assert json.loads(text_of(result))["note"] == "look"


@pytest.mark.anyio
@pytest.mark.parametrize("bad", ["../state", "..%2Fstate", "latest/../x", "20261125T100000Z-phone.png", "nope"])
async def test_snapshot_ids_that_are_not_ids_are_refused(session, bad):
    assert (await call(session, "get_snapshot", id=bad)).isError


@pytest.mark.anyio
async def test_styles_are_listed_and_read(session):
    assert data_of(await call(session, "list_styles")) == ["light", "muted"]
    assert json.loads(text_of(await call(session, "get_style", name="muted")))["name"] == "muted"
    assert (await call(session, "get_style", name="nope")).isError


@pytest.mark.anyio
async def test_set_layer_property_edits_and_undo_restores_it(session):
    result = await call(session, "set_layer_property", style="light", layer_id="water", property="fill-color", value="#ff0000")
    assert not result.isError
    assert saved(session)["layers"][1]["paint"]["fill-color"] == "#ff0000"
    await call(session, "set_layer_property", style="light", layer_id="water", property="visibility", value="none", kind="layout")
    assert saved(session)["layers"][1]["layout"]["visibility"] == "none"
    await call(session, "set_layer_property", style="light", layer_id="water", property="fill-color", value=None)
    assert "fill-color" not in saved(session)["layers"][1]["paint"]
    for step in range(3):
        assert not (await call(session, "undo_style", name="light")).isError
    assert saved(session) == STYLE
    assert (await call(session, "undo_style", name="light")).isError


@pytest.mark.anyio
async def test_unknown_layer_and_bad_kind_are_errors_that_write_nothing(session):
    before = (session.styles / "light.json").read_text()
    assert (await call(session, "set_layer_property", style="light", layer_id="nope", property="x", value=1)).isError
    assert (await call(session, "set_layer_property", style="light", layer_id="water", property="x", value=1, kind="other")).isError
    assert (session.styles / "light.json").read_text() == before


@pytest.mark.anyio
async def test_an_invalid_style_is_refused_with_its_errors_and_nothing_is_written(session):
    before = (session.styles / "light.json").read_text()
    result = await call(session, "put_style", name="light", style_json='{"version": 8,\n "layers": "no"}')
    assert result.isError and "line" in text_of(result)
    broken = await call(session, "set_layer_property", style="light", layer_id="water", property="fill-color", value={"bad": ["nope"]})
    assert broken.isError
    assert (session.styles / "light.json").read_text() == before
    assert not (session.styles.parent / "live" / "style-history").exists()


@pytest.mark.anyio
async def test_put_style_writes_and_keeps_history(session):
    new = {**STYLE, "name": "two"}
    result = await call(session, "put_style", name="light", style_json=json.dumps(new))
    assert not result.isError
    assert saved(session)["name"] == "two"
    assert len(list((session.styles.parent / "live" / "style-history").glob("light-*.json"))) == 1
    assert not (await call(session, "put_style", name="fresh", style_json=json.dumps(new))).isError
    assert saved(session, "fresh")["name"] == "two"


@pytest.mark.anyio
async def test_unsupported_properties_come_back_as_warnings(session):
    label = {"id": "lbl", "type": "symbol", "source": "s", "source-layer": "p", "layout": {"symbol-spacing": 250}}
    style = {**STYLE, "layers": [*STYLE["layers"], label]}
    result = await call(session, "put_style", name="light", style_json=json.dumps(style))
    assert not result.isError and "warnings" in text_of(result)


@pytest.mark.anyio
async def test_goto_reports_how_many_browsers_got_it(session):
    queue = session.api._transport.app.state.hub.subscribe()
    result = await call(session, "goto", zoom=12, latitude=24, longitude=121.5, pitch=40)
    assert text_of(result).startswith("1 browser")
    assert queue.get_nowait() == ("goto", {"zoom": 12.0, "latitude": 24.0, "longitude": 121.5, "bearing": 0.0, "pitch": 40.0})
    assert (await call(session, "goto", zoom=30, latitude=0, longitude=0)).isError


@pytest.mark.anyio
async def test_render_uses_the_current_state_and_returns_a_png(session):
    state = {"style": "muted", "editorText": json.dumps({**STYLE, "name": "edited"}), "view": {"zoom": 9, "latitude": 24, "longitude": 121, "bearing": 5, "pitch": 30}, "terrain": {"on": True, "exaggeration": 2}}
    await session.api.put("/live/state", json=state)
    result = await call(session, "render", width=800, height=600, toggles={"water": False}, building_source="gba-buildings")
    assert not result.isError
    image = next(item for item in result.content if item.type == "image")
    assert image.mimeType == "image/png"
    run = session.lab.renders[0]
    assert run["state"]["view"] == state["view"]
    assert json.loads(run["state"]["editorText"])["name"] == "edited"
    assert run["state"]["terrain"] == {"on": True, "exaggeration": 2.0}
    assert "--toggles" in run["args"] and run["args"][run["args"].index("--building-source") + 1] == "gba-buildings"
    assert run["state"]["canvas"] == {"width": 800, "height": 600, "devicePixelRatio": 1}


@pytest.mark.anyio
async def test_render_options_override_the_state_and_use_a_preset_or_a_full_style(session):
    await call(session, "render", style="muted", view={"zoom": 4}, terrain={"on": False, "exaggeration": 1})
    first = session.lab.renders[-1]["state"]
    assert json.loads(first["editorText"])["name"] == "muted"
    assert first["view"]["zoom"] == 4 and first["view"]["latitude"] == 23.98
    await call(session, "render", style={**STYLE, "name": "inline"})
    assert json.loads(session.lab.renders[-1]["state"]["editorText"])["name"] == "inline"
    assert (await call(session, "render", style="nope")).isError
    assert (await call(session, "render", terrain={"on": True, "exaggeration": 9})).isError
    assert (await call(session, "render", style='{"version": 8}')).isError


@pytest.mark.anyio
async def test_render_passes_the_gpu_choice_and_reports_the_backend_used(session):
    default = await call(session, "render")
    assert "--backend" not in session.lab.renders[-1]["args"]
    assert "asked for auto" in text_of(default)
    for gpu in ("webgpu", "webgl"):
        result = await call(session, "render", gpu=gpu)
        args = session.lab.renders[-1]["args"]
        assert args[args.index("--backend") + 1] == gpu
        assert f"asked for {gpu}" in text_of(result)
    runs = len(session.lab.renders)
    for bad in ("auto", "webgl2", "WebGPU", ""):
        assert (await call(session, "render", gpu=bad)).isError
    assert len(session.lab.renders) == runs


@pytest.mark.anyio
async def test_render_draws_the_sample_areas_as_the_browser_has_them(session):
    await call(session, "render")
    assert session.lab.renders[-1]["state"]["sampleAreas"] is True
    await session.api.put("/live/state", json={"style": "muted", "editorText": "{}", "view": {"zoom": 2, "latitude": 1, "longitude": 1, "bearing": 0, "pitch": 0}, "sampleAreas": False})
    await call(session, "render")
    assert session.lab.renders[-1]["state"]["sampleAreas"] is False


@pytest.mark.anyio
async def test_render_carries_the_contour_switch_from_the_state_or_the_argument(session):
    await call(session, "render")
    assert session.lab.renders[-1]["state"]["contours"] is True
    await session.api.put("/live/state", json={"style": "muted", "editorText": "{}", "view": {"zoom": 2, "latitude": 1, "longitude": 1, "bearing": 0, "pitch": 0}, "contours": False})
    await call(session, "render")
    assert session.lab.renders[-1]["state"]["contours"] is False
    await call(session, "render", contours=True)
    assert session.lab.renders[-1]["state"]["contours"] is True


@pytest.mark.anyio
async def test_render_falls_back_to_the_saved_style_when_the_editor_text_is_invalid(session):
    await session.api.put("/live/state", json={"style": "muted", "editorText": "{ broken", "view": {"zoom": 2, "latitude": 1, "longitude": 1, "bearing": 0, "pitch": 0}})
    await call(session, "render")
    assert json.loads(session.lab.renders[-1]["state"]["editorText"])["name"] == "muted"


@pytest.mark.anyio
async def test_render_failure_is_an_error_with_the_script_output(session):
    async def failing(args, stdin=None, timeout=60):
        if args[0] == "scripts/render.ts":
            return 1, "", "the style text has 1 problem(s)"
        return await FakeRenderLab.run_node(session.lab, args, stdin, timeout)

    session.lab.run_node = failing
    result = await call(session, "render")
    assert result.isError and "1 problem" in text_of(result)


@pytest.mark.anyio
async def test_render_failure_reports_the_script_s_last_render_failed_line_not_the_stack_trace(session):
    stderr = "\n".join(
        ["[browser] luma.gl: Error while parsing WGSL"] * 100
        + ["render failed: the page crashed on webgpu (first console error: Error while parsing WGSL: :762:1)"]
        + ["node:internal/modules/run_main:107", "    at Proxy.emit (node_modules/playwright-core/lib/client/eventEmitter.js:66:29)", "Node.js v26.0.0"]
    )

    async def crashing(args, stdin=None, timeout=60):
        if args[0] == "scripts/render.ts":
            return 1, "", stderr
        return await FakeRenderLab.run_node(session.lab, args, stdin, timeout)

    session.lab.run_node = crashing
    result = await call(session, "render", gpu="webgpu")
    assert result.isError
    message = text_of(result)
    assert message.endswith("render failed: the page crashed on webgpu (first console error: Error while parsing WGSL: :762:1)")
    assert "node:internal" not in message and "Proxy.emit" not in message and len(message) < 300


def events(session):
    """What the open pages would receive from now on."""
    queue = session.app.state.hub.subscribe()

    def drained():
        out = []
        while not queue.empty():
            out.append(queue.get_nowait())
        return out

    return drained


@pytest.mark.anyio
async def test_items_are_placed_moved_and_deleted_through_the_open_page(session):
    assert (await call(session, "place_item", component="teardrop-station", longitude=121.4, latitude=23.6)).isError
    # A name that is not a component is refused before any page is asked (the names of earlier versions are only for scenes saved then).
    assert "must be one of" in text_of(await call(session, "place_item", component="pin-station", longitude=121.4, latitude=23.6))
    drained = events(session)
    result = await call(session, "place_item", component="teardrop-station", longitude=121.4, latitude=23.6, label="供水站", station_type="water")
    item_id = text_of(result)
    assert (await call(session, "move_item", id=item_id, longitude=1, latitude=1)).isError  # the page has not reported it yet
    await session.api.put("/live/state", json={"view": {"zoom": 3}, "scene": {"items": [{"id": item_id, "component": "teardrop-station"}]}})
    for tool in ("move_item", "delete_item"):
        refused = await call(session, tool, id="nope", **({"longitude": 1, "latitude": 1} if tool == "move_item" else {}))
        assert refused.isError and "no placed item" in text_of(refused)
    await call(session, "move_item", id=item_id, longitude=121.5, latitude=23.7)
    await call(session, "delete_item", id=item_id)
    ops = [data["ops"][0] for event, data in drained() if event == "scene"]
    assert ops[0] == {"op": "place", "item": {"id": item_id, "component": "teardrop-station", "position": [121.4, 23.6], "label": "供水站", "stationType": "water"}}
    assert ops[1:] == [{"op": "move", "id": item_id, "position": [121.5, 23.7]}, {"op": "delete", "id": item_id}]
    assert (await call(session, "place_item", component="nope", longitude=1, latitude=1)).isError
    tools = {t.name: t for t in (await session.list_tools()).tools}
    assert "polygon" not in tools["maplab_place_item"].inputSchema["properties"]


@pytest.mark.anyio
async def test_items_are_listed_from_the_pages_state(session):
    await session.api.put("/live/state", json={"view": {"zoom": 3}, "scene": {"items": [{"id": "a", "component": "teardrop-building"}]}})
    assert data_of(await call(session, "list_items")) == [{"id": "a", "component": "teardrop-building"}]


@pytest.mark.anyio
async def test_overlay_style_is_set_with_history_and_undone(session):
    assert json.loads(text_of(await call(session, "get_overlay_style")))["pin"]["size"] == 36
    assert not (await call(session, "set_overlay_style", path="pin.ringWidth", value=3)).isError
    assert json.loads(text_of(await call(session, "get_overlay_style")))["pin"]["ringWidth"] == 3
    for path, value in (("pin.nope", 1), ("pin.size", "big"), ("pin.ringColor", 3), ("pin.nope.deeper", 1), ("pin", {"size": 1})):
        assert (await call(session, "set_overlay_style", path=path, value=value)).isError
    assert not (await call(session, "undo_overlay_style")).isError
    assert json.loads(text_of(await call(session, "get_overlay_style")))["pin"]["ringWidth"] == 2
    assert (await call(session, "undo_overlay_style")).isError


@pytest.mark.anyio
async def test_the_building_badge_offsets_of_the_real_style_file_can_be_set(session):
    real = Path(__file__).resolve().parents[2] / "overlays" / "app.json"
    (session.root / "overlays" / "app.json").write_text(real.read_text())
    for path, value in (("teardrop.badge.offsetX", 3), ("teardrop.badge.offsetY", -2.5)):
        assert not (await call(session, "set_overlay_style", path=path, value=value)).isError
    badge = json.loads(text_of(await call(session, "get_overlay_style")))["teardrop"]["badge"]
    assert (badge["offsetX"], badge["offsetY"]) == (3, -2.5)


@pytest.mark.anyio
async def test_a_scene_name_that_the_server_would_refuse_is_refused_up_front(session):
    for tool in ("save_scene", "load_scene"):
        result = await call(session, tool, name="Bad Name")
        assert result.isError and "lowercase" in text_of(result)


def test_the_component_lists_of_the_mcp_server_and_the_web_app_agree():
    import re
    from pathlib import Path

    from server.mcp_server import COMPONENTS

    source = (Path(__file__).resolve().parents[2] / "web" / "src" / "overlays" / "scene.ts").read_text()
    assert re.findall(r'\{ key: "([a-z-]+)"', source) == list(COMPONENTS)


@pytest.mark.anyio
async def test_a_scene_is_saved_from_the_pages_state_and_loaded_back(session):
    drained = events(session)
    assert (await call(session, "save_scene", name="demo")).isError  # no page has reported yet
    state = {
        "view": {"zoom": 16.5, "latitude": 23.6, "longitude": 121.4, "bearing": 0, "pitch": 0},
        "style": "dark",
        "scene": {"items": [{"id": "a", "component": "teardrop-building", "position": [121.4, 23.6], "tickets": 2}], "clusterAppearance": "solid", "guestView": True},
    }
    await session.api.put("/live/state", json=state)
    assert not (await call(session, "save_scene", name="demo")).isError
    assert data_of(await call(session, "list_scenes")) == ["demo"]
    on_disk = json.loads((session.root / "live" / "scenes" / "demo.json").read_text())
    assert on_disk == {"version": 1, "view": state["view"], "style": "dark", "clusterAppearance": "solid", "guestView": True, "h3Grid": False, "items": state["scene"]["items"]}
    assert not (await call(session, "load_scene", name="demo")).isError
    assert [d for e, d in drained() if e == "scene"] == [{"ops": [{"op": "load", "scene": on_disk}]}]
    assert (await call(session, "load_scene", name="missing")).isError


SQUARE = [[121.40, 23.60], [121.41, 23.60], [121.41, 23.61], [121.40, 23.61]]


@pytest.mark.anyio
async def test_an_area_is_drawn_from_its_corners_and_a_crossing_outline_is_refused(session):
    drained = events(session)
    result = await call(session, "draw_area", kind="team", points=SQUARE, label="責任區 A")
    assert not result.isError
    op = next(data["ops"][0] for event, data in drained() if event == "scene")
    assert op["item"]["component"] == "area-team" and op["item"]["label"] == "責任區 A"
    assert op["item"]["polygon"] == [*SQUARE, SQUARE[0]] and op["item"]["position"] == [121.405, 23.605]
    bowtie = [SQUARE[0], SQUARE[2], SQUARE[1], SQUARE[3]]
    refused = await call(session, "draw_area", kind="hazard", points=bowtie)
    assert refused.isError and "crosses itself" in text_of(refused)
    assert (await call(session, "draw_area", kind="hazard", points=SQUARE[:2])).isError
    # repeated corners count once: a, b, a is two corners; a, a, b, c, c is three
    assert (await call(session, "draw_area", kind="hazard", points=[SQUARE[0], SQUARE[1], SQUARE[0]])).isError
    assert not (await call(session, "draw_area", kind="hazard", points=[SQUARE[0], SQUARE[0], SQUARE[1], SQUARE[2], SQUARE[2], SQUARE[0]])).isError
    assert drained()[0][1]["ops"][0]["item"]["polygon"] == [SQUARE[0], SQUARE[1], SQUARE[2], SQUARE[0]]
    assert (await call(session, "draw_area", kind="nope", points=SQUARE)).isError
    assert drained() == []


@pytest.mark.anyio
async def test_the_guest_view_and_the_grid_are_switched_and_a_cell_is_placed(session):
    drained = events(session)
    await call(session, "set_guest_view", on=True)
    await call(session, "set_h3_grid", on=False)
    cell_id = text_of(await call(session, "place_item", component="cell", longitude=121.4, latitude=23.6, count=9, urgent=True))
    ops = [data["ops"][0] for event, data in drained() if event == "scene"]
    assert ops[0] == {"op": "view", "guestView": True} and ops[1] == {"op": "view", "h3Grid": False}
    assert ops[2] == {"op": "place", "item": {"id": cell_id, "component": "cell", "position": [121.4, 23.6], "count": 9, "urgent": True}}


@pytest.mark.parametrize(
    "points, crosses",
    [
        (SQUARE, False),
        ([SQUARE[0], SQUARE[2], SQUARE[1], SQUARE[3]], True),  # a bow tie
        ([[0, 0], [2, 0], [2, 2], [1, 0], [0, 2]], True),  # a corner touching an edge
        ([[0, 0], [2, 0], [1, 0], [1, 1]], True),  # an edge folded back along its neighbour
        ([[0, 0], [1, 0], [2, 0], [2, 2], [0, 2]], False),  # three corners in a line, as a bend of 180 degrees
        ([[0, 0], [4, 0], [4, 4], [2, 4], [2, 1], [1, 1], [1, 4], [0, 4]], False),  # a U shape
        ([[0, 0], [4, 4]], False),  # two corners: no area, no crossing (the web rule agrees)
    ],
)
def test_crossing_detection_on_the_same_cases_as_the_web_rule(points, crosses):
    from server.mcp_server import crosses_itself

    assert crosses_itself(points) is crosses


@pytest.mark.anyio
async def test_the_component_list_is_exactly_what_place_item_accepts(session):
    table = data_of(await call(session, "list_components"))
    names = [c["name"] for c in table["components"]]
    assert names == list(COMPONENTS)
    assert {c["kind"] for c in table["components"]} == {"ticket", "station", "building", "draft point", "area", "cell"}
    assert "station_type" in next(c for c in table["components"] if c["name"] == "teardrop-station")["fields"]
    # draw_area's `kind` enum (in the tool's schema) is the list's draw_kinds, and each is the area component's name without "area-".
    draw_kinds = [c["draw_kind"] for c in table["components"] if c["kind"] == "area"]
    tools = {t.name: t for t in (await session.list_tools()).tools}
    assert sorted(tools["maplab_draw_area"].inputSchema["properties"]["kind"]["enum"]) == sorted(draw_kinds)
    assert [f"area-{k}" for k in draw_kinds] == [c["name"] for c in table["components"] if c["kind"] == "area"]
    assert "water" in table["station_types"]
    # Every listed name is accepted by place_item (it gets as far as asking the page); a name that is not listed is refused first.
    for name in names:
        assert "must be one of" not in text_of(await call(session, "place_item", component=name, longitude=121.4, latitude=23.6))
    assert "must be one of" in text_of(await call(session, "place_item", component="pin-station", longitude=121.4, latitude=23.6))
    assert "maplab_list_components" in tools["maplab_place_item"].description and "maplab_list_components" in tools["maplab_draw_area"].description


@pytest.mark.anyio
async def test_a_station_type_must_be_one_of_the_listed_ones(session):
    table = data_of(await call(session, "list_components"))
    bad = await call(session, "place_item", component="teardrop-station", longitude=121.4, latitude=23.6, station_type="spaceport")
    assert bad.isError and "station_type must be one of" in text_of(bad)
    for station_type in table["station_types"]:
        assert "station_type must be" not in text_of(await call(session, "place_item", component="teardrop-station", longitude=121.4, latitude=23.6, station_type=station_type))


@pytest.mark.anyio
async def test_a_task_type_must_be_one_of_the_listed_ones_and_is_stored(session):
    table = data_of(await call(session, "list_components"))
    assert table["task_types"] == ["rescue", "supply", "medical", "hr"]
    for name in ("teardrop-ticket-urgent", "teardrop-ticket-in-progress"):
        assert "task_type" in next(c for c in table["components"] if c["name"] == name)["fields"]
    bad = await call(session, "place_item", component="teardrop-ticket-urgent", longitude=121.4, latitude=23.6, task_type="fire")
    assert bad.isError and "task_type must be one of" in text_of(bad)
    for task_type in table["task_types"]:
        assert "task_type must be" not in text_of(await call(session, "place_item", component="teardrop-ticket-urgent", longitude=121.4, latitude=23.6, task_type=task_type))


@pytest.mark.anyio
async def test_a_priority_must_be_one_of_the_listed_ones(session):
    table = data_of(await call(session, "list_components"))
    assert table["priorities"] == ["critical", "high", "medium", "low"]
    for name in ("teardrop-ticket-urgent", "teardrop-ticket-in-progress"):
        assert "priority" in next(c for c in table["components"] if c["name"] == name)["fields"]
    bad = await call(session, "place_item", component="teardrop-ticket-urgent", longitude=121.4, latitude=23.6, priority="urgent")
    assert bad.isError and "priority must be one of" in text_of(bad)
    for priority in table["priorities"]:
        assert "priority must be" not in text_of(await call(session, "place_item", component="teardrop-ticket-urgent", longitude=121.4, latitude=23.6, priority=priority))


@pytest.mark.anyio
async def test_every_component_says_what_it_is(session):
    table = data_of(await call(session, "list_components"))
    assert all(c["about"].strip() for c in table["components"])
    assert {c["name"]: c["fields"] for c in table["components"]}["draft-point"] == []
