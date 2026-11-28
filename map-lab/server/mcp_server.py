"""MCP server (stdio) that lets a supervisor work with the map-lab app: read what the browser shows, edit styles, move the map and render pictures."""

import argparse
import asyncio
import json
import os
import re
import tempfile
import uuid
from pathlib import Path
from typing import Any, Literal

import httpx
from mcp.server.fastmcp import FastMCP, Image
from mcp.server.fastmcp.exceptions import ToolError

from server.config import LAB_ROOT

WEB_DIR = LAB_ROOT / "web"
DEFAULT_VIEW = {"zoom": 13, "latitude": 23.98, "longitude": 121.6, "bearing": 0, "pitch": 0}
RENDER_TIMEOUT_SECONDS = 240
# The overlay components a scene can hold, with their kinds and options: overlays/components.json, which the page's own list (web/src/overlays/scene.ts) is tested against.
COMPONENT_TABLE = json.loads((LAB_ROOT / "overlays" / "components.json").read_text())
COMPONENTS = tuple(c["name"] for c in COMPONENT_TABLE["components"])


def _side(a, b, c) -> int:
    value = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    return (value > 0) - (value < 0)


def _within(a, b, c) -> bool:
    return min(a[0], b[0]) <= c[0] <= max(a[0], b[0]) and min(a[1], b[1]) <= c[1] <= max(a[1], b[1])


def _meet(a, b, c, d) -> bool:
    o1, o2, o3, o4 = _side(a, b, c), _side(a, b, d), _side(c, d, a), _side(c, d, b)
    if o1 != o2 and o3 != o4:
        return True
    return (o1 == 0 and _within(a, b, c)) or (o2 == 0 and _within(a, b, d)) or (o3 == 0 and _within(c, d, a)) or (o4 == 0 and _within(c, d, b))


def distinct_corners(points: list[list[float]]) -> list[list[float]]:
    """The corners of an outline: a corner repeated in a row, or the first again at the end, is one corner (as `corners` in web/src/overlays/geometry.ts reads it)."""
    corners = [p for i, p in enumerate(points) if i == 0 or p != points[i - 1]]
    return corners[:-1] if len(corners) > 1 and corners[0] == corners[-1] else corners


def crosses_itself(points: list[list[float]]) -> bool:
    """Whether a closed outline crosses itself: two edges that are not neighbours meet (touching counts), or two neighbours run back along each other. The same rule as `crossesItself` in web/src/overlays/geometry.ts."""
    corners = distinct_corners(points)
    n = len(corners)
    if n < 3:
        return False
    edges = [(corners[i], corners[(i + 1) % n]) for i in range(n)]
    for i in range(n):
        for j in range(i + 1, n):
            if j == i + 1 or (i == 0 and j == n - 1):
                far1, shared, far2 = (edges[i][0], edges[i][1], edges[j][1]) if j == i + 1 else (edges[i][1], edges[i][0], edges[j][0])
                dot = (far1[0] - shared[0]) * (far2[0] - shared[0]) + (far1[1] - shared[1]) * (far2[1] - shared[1])
                if _side(far1, shared, far2) == 0 and dot > 0:
                    return True
            elif _meet(*edges[i], *edges[j]):
                return True
    return False


def check_scene_name(name: str) -> None:
    if not re.fullmatch(r"[a-z0-9-]+", name):
        raise ToolError("a scene name is lowercase letters, digits and hyphens")


def same_json(a: str, b: str) -> bool:
    try:
        return json.loads(a) == json.loads(b)
    except ValueError:
        return False


def pretty(style: Any) -> str:
    return json.dumps(style, indent=2, ensure_ascii=False) + "\n"


def describe(items: list[dict]) -> str:
    return "; ".join(f"line {item['line']}: {item['message']}" for item in items)


class MapLab:
    """The map-lab server over HTTP, and the node scripts of the web app."""

    def __init__(self, client: httpx.AsyncClient, web_url: str, web_dir: Path = WEB_DIR, gpu: bool = False):
        self.client = client
        self.web_url = web_url
        self.web_dir = web_dir
        self.gpu = gpu
        self.render_lock = asyncio.Lock()

    async def request(self, method: str, path: str, **kwargs) -> httpx.Response:
        try:
            response = await self.client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise ToolError(f"cannot reach the map-lab server: {exc!r}") from exc
        if response.status_code >= 400:
            try:
                detail = response.json()["detail"]
            except (ValueError, KeyError, TypeError):
                detail = response.text
            raise ToolError(f"{method} {path} answered {response.status_code}: {detail}")
        return response

    async def run_node(self, args: list[str], stdin: str | None = None, timeout: float = 60) -> tuple[int, str, str]:
        process = await asyncio.create_subprocess_exec(
            "node",
            *args,
            cwd=self.web_dir,
            stdin=asyncio.subprocess.PIPE if stdin is not None else None,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            out, err = await asyncio.wait_for(
                process.communicate(stdin.encode() if stdin is not None else None), timeout
            )
        except asyncio.TimeoutError:
            process.kill()
            raise ToolError(f"node {args[0]} did not finish within {timeout:.0f} s") from None
        return process.returncode, out.decode(), err.decode()

    async def validate(self, text: str) -> list[dict]:
        """Warnings for `text`; raises when the style is invalid."""
        code, out, err = await self.run_node(["scripts/validate-style.ts"], text)
        if code != 0:
            raise ToolError(f"the style validator failed: {err.strip()[-500:]}")
        result = json.loads(out)
        if result["problems"]:
            raise ToolError(f"the style is invalid and was not written: {describe(result['problems'])}")
        return result["warnings"]

    async def write_style(self, name: str, text: str) -> list[dict]:
        warnings = await self.validate(text)
        await self.request("PUT", f"/style/{name}", content=text, headers={"content-type": "application/json"})
        return warnings

    async def saved_text(self, name: str) -> str:
        return (await self.request("GET", f"/style/{name}")).text

    async def require_item(self, id: str) -> None:
        """Fails unless the open page reports an item with this id (it reports a moment after a change, so a just-placed item may not be there yet)."""
        state = await self.state_or_none()
        if state is None:
            raise ToolError("no browser has reported its state yet: open the app")
        if id not in [item["id"] for item in (state.get("scene") or {}).get("items", [])]:
            raise ToolError(f"no placed item {id!r}: list_items shows the ids")

    async def scene_ops(self, ops: list[dict]) -> int:
        """Sends operations to the open map-lab pages, which apply them to the scene; fails when no page is open."""
        clients = (await self.request("PUT", "/live/scene-ops", json=ops)).json()["clients"]
        if clients == 0:
            raise ToolError("no browser has map-lab open: open the app")
        return clients

    async def state_or_none(self) -> dict | None:
        try:
            return (await self.request("GET", "/live/state")).json()
        except ToolError as exc:
            if "answered 404" in str(exc):
                return None
            raise

    async def render_style_text(self, style: str | dict | None, state: dict | None) -> tuple[str, str]:
        """The style text to draw and a name for it."""
        if isinstance(style, dict):
            return pretty(style), "custom"
        if isinstance(style, str) and style.lstrip().startswith("{"):
            return style, "custom"
        if isinstance(style, str):
            return await self.saved_text(style), style
        name = (state or {}).get("style") or "light"
        text = (state or {}).get("editorText")
        if text is not None:
            try:
                await self.validate(text)
                return text, name
            except ToolError:
                pass
        return await self.saved_text(name), name

    async def render(self, args: dict) -> tuple[bytes, str]:
        state = await self.state_or_none()
        view = {**((state or {}).get("view") or DEFAULT_VIEW), **(args["view"] or {})}
        text, name = await self.render_style_text(args["style"], state)
        await self.validate(text)
        terrain = args["terrain"] or (state or {}).get("terrain") or {"on": False, "exaggeration": 1}
        if not isinstance(terrain.get("on"), bool) or not 1 <= float(terrain.get("exaggeration", 1)) <= 3:
            raise ToolError("terrain must be {on: bool, exaggeration: 1 to 3}")
        width, height = args["width"], args["height"]
        async with self.render_lock:
            with tempfile.TemporaryDirectory(prefix="maplab-render-") as tmp:
                folder = Path(tmp)
                record = {
                    "view": view,
                    "style": name,
                    "editorText": text,
                    "terrain": {"on": terrain["on"], "exaggeration": float(terrain.get("exaggeration", 1))},
                    "sampleAreas": (state or {}).get("sampleAreas", True),
                    "contours": (state or {}).get("contours", True) if args["contours"] is None else args["contours"],
                    "canvas": {"width": width, "height": height, "devicePixelRatio": 1},  # the picture is the map alone; render adds the sidebar to the window
                    "device": "desktop",
                }
                (folder / "state.json").write_text(json.dumps(record))
                command = [
                    "scripts/render.ts", str(folder / "state.json"), str(folder / "out.png"),
                    "--url", self.web_url,
                ]
                if args["building_source"]:
                    command += ["--building-source", args["building_source"]]
                if args["toggles"]:
                    (folder / "toggles.json").write_text(json.dumps(args["toggles"]))
                    command += ["--toggles", str(folder / "toggles.json")]
                if args["gpu"]:
                    command += ["--backend", args["gpu"]]
                if self.gpu:
                    command.append("--gpu")
                code, out, err = await self.run_node(command, timeout=RENDER_TIMEOUT_SECONDS)
                if code != 0:
                    raise ToolError(failure_line(err or out))
                return (folder / "out.png").read_bytes(), out.strip()


def failure_line(output: str) -> str:
    """The `render failed:` line the render script ended with, or else the start of its output."""
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    reported = [line for line in lines if line.startswith("render failed:")]
    return reported[-1] if reported else f"render failed: {' '.join(lines)[:300] or 'no output'}"


def create_mcp(lab: MapLab) -> FastMCP:
    mcp = FastMCP("maplab")

    @mcp.tool(name="maplab_get_state")
    async def get_state() -> dict:
        """What the browser tab shows now: view, style name, dirty flag, problems, building source, layer toggles, terrain, backend, device, canvas and when it was sent. Includes editorText only when the editor text differs from the saved style. Read-only."""
        state = await lab.state_or_none()
        if state is None:
            raise ToolError("no browser has reported its state yet: open the app")
        text = state.get("editorText")
        if text is not None and state.get("style"):
            try:
                saved = await lab.saved_text(state["style"])
            except ToolError:
                saved = None
            if saved is not None and same_json(text, saved):
                del state["editorText"]
        return state

    @mcp.tool(name="maplab_list_snapshots")
    async def list_snapshots(limit: int = 10) -> list[dict]:
        """The newest Share view snapshots first, as id, time, device and note. Read-only."""
        return (await lab.request("GET", "/live/snapshots", params={"limit": limit})).json()

    @mcp.tool(name="maplab_get_snapshot")
    async def get_snapshot(id: str = "latest") -> list:
        """A snapshot's picture (image/png, exactly what the map showed) and its note and state as text. `id` is from list_snapshots, or "latest". Read-only."""
        record = (await lab.request("GET", f"/live/snapshots/{id}.json")).json()
        png = (await lab.request("GET", f"/live/snapshots/{id}.png")).content
        return [Image(data=png, format="png"), json.dumps({"note": record["note"], "state": record["state"]}, ensure_ascii=False)]

    @mcp.tool(name="maplab_list_styles")
    async def list_styles() -> list[str]:
        """The names of the saved styles. Read-only."""
        return (await lab.request("GET", "/style")).json()

    @mcp.tool(name="maplab_get_style")
    async def get_style(name: str) -> dict:
        """A saved style file as JSON. Read-only."""
        return (await lab.request("GET", f"/style/{name}")).json()

    @mcp.tool(name="maplab_set_layer_property")
    async def set_layer_property(style: str, layer_id: str, property: str, value: Any, kind: str = "paint") -> str:
        """Sets one paint or layout property of one layer in a saved style (`value` is any JSON; null removes the property). The style is validated first and an invalid result is refused with its errors and nothing written. CHANGES A STYLE FILE: the previous file is kept so undo_style can restore it, and HC's screen changes (or shows the "Style changed on disk" banner if HC has unsaved edits). Returns a confirmation and any warnings about properties tangram.gl does not draw."""
        if kind not in ("paint", "layout"):
            raise ToolError('kind must be "paint" or "layout"')
        data = json.loads(await lab.saved_text(style))
        layer = next((l for l in data.get("layers", []) if l.get("id") == layer_id), None)
        if layer is None:
            raise ToolError(f"style {style!r} has no layer {layer_id!r}")
        if value is None:
            layer.get(kind, {}).pop(property, None)
        else:
            layer.setdefault(kind, {})[property] = value
        warnings = await lab.write_style(style, pretty(data))
        done = f"set {kind}.{property} of {layer_id} in {style}" if value is not None else f"removed {kind}.{property} of {layer_id} in {style}"
        return done + (f"; warnings: {describe(warnings)}" if warnings else "")

    @mcp.tool(name="maplab_put_style")
    async def put_style(name: str, style_json: str) -> str:
        """Writes a whole style file from JSON text (a new name creates a style). The text is validated first and an invalid style is refused with its errors, line numbers relative to your text, and nothing written. CHANGES A STYLE FILE: the previous file is kept for undo_style, and HC's screen changes (or shows the "Style changed on disk" banner if HC has unsaved edits). Returns a confirmation and any warnings."""
        warnings = await lab.validate(style_json)
        await lab.request("PUT", f"/style/{name}", content=style_json, headers={"content-type": "application/json"})
        return f"wrote {name}" + (f"; warnings: {describe(warnings)}" if warnings else "")

    @mcp.tool(name="maplab_undo_style")
    async def undo_style(name: str) -> str:
        """Restores the style file as it was before its latest write (by anyone, including HC's Save); repeating steps further back. Fails when there is nothing to undo. CHANGES A STYLE FILE, which changes HC's screen (or shows the "Style changed on disk" banner)."""
        await lab.request("POST", f"/style/{name}/undo")
        return f"restored the previous {name}"

    @mcp.tool(name="maplab_goto")
    async def goto(zoom: float, latitude: float, longitude: float, bearing: float = 0, pitch: float = 0) -> str:
        """Flies HC's map to a view (zoom 0-22, latitude +-85, longitude +-180, pitch 0-60). MOVES HC'S MAP in every open tab. Returns how many browsers received it."""
        view = {"zoom": zoom, "latitude": latitude, "longitude": longitude, "bearing": bearing, "pitch": pitch}
        clients = (await lab.request("PUT", "/live/goto", json=view)).json()["clients"]
        return f"{clients} browser(s) received it"

    @mcp.tool(name="maplab_list_items")
    async def list_items() -> list[dict]:
        """The overlay items placed on HC's map now (id, component, position [longitude, latitude] and the component's own fields), as the open page reports them. Read-only."""
        state = await lab.state_or_none()
        if state is None:
            raise ToolError("no browser has reported its state yet: open the app")
        return (state.get("scene") or {}).get("items", [])

    @mcp.tool(name="maplab_list_components")
    async def list_components() -> dict[str, Any]:
        """Every component `maplab_place_item` and `maplab_draw_area` accept: its `name` (what `component` is), its `kind` (ticket, station, building, draft point, area or cell), what it is (`about`), the `fields` of place_item it takes (label, station_type, task_type, priority, tickets, count, urgent), and for an area the `draw_kind` that `maplab_draw_area` names it by; the `station_types` a station can have and the `task_types` and `priorities` a ticket can have. Read-only."""
        return COMPONENT_TABLE

    @mcp.tool(name="maplab_place_item")
    async def place_item(
        component: str,
        longitude: float,
        latitude: float,
        label: str | None = None,
        tickets: int | None = None,
        station_type: str | None = None,
        task_type: str | None = None,
        priority: str | None = None,
        count: int | None = None,
        urgent: bool | None = None,
    ) -> str:
        """Places an overlay item on HC's map and returns its id. PLACES ITEMS in every open tab. `component` is a name from `maplab_list_components`, which also lists each one's kind, state and fields. `label` is the name an item's tooltip shows (and an area's text); `tickets` a building's open tickets (its count badge; 0 means no badge); `station_type` a station's type, one of the list's `station_types`; `task_type` a ticket's type, one of the list's `task_types` (none draws a burst); `priority` a ticket's priority, one of the list's `priorities`: a waiting ticket (teardrop-ticket-urgent) glows when it is critical or high, and one placed without a priority is critical; `count` and `urgent` a cell's number and colour (a cell is a hand-placed 「N 求助」 hexagon, not used on the public site, snapped in the browser to the H3 cell under the point at the resolution the backend uses for the map's current zoom: 8 at the site's default zoom, coarser zoomed out); an area (area-*) is a box around the point (draw one from corners with maplab_draw_area). Tickets cluster with tickets and stations with stations (a building never clusters), so a placed teardrop may be drawn in a cluster."""
        if component not in COMPONENTS:
            raise ToolError(f"component must be one of {', '.join(COMPONENTS)}")
        if station_type is not None and station_type not in COMPONENT_TABLE["station_types"]:
            raise ToolError(f"station_type must be one of {', '.join(COMPONENT_TABLE['station_types'])}")
        if task_type is not None and task_type not in COMPONENT_TABLE["task_types"]:
            raise ToolError(f"task_type must be one of {', '.join(COMPONENT_TABLE['task_types'])}")
        if priority is not None and priority not in COMPONENT_TABLE["priorities"]:
            raise ToolError(f"priority must be one of {', '.join(COMPONENT_TABLE['priorities'])}")
        fields = {"label": label, "tickets": tickets, "stationType": station_type, "taskType": task_type, "priority": priority, "count": count, "urgent": urgent}
        item = {"id": uuid.uuid4().hex[:8], "component": component, "position": [longitude, latitude]}
        item.update({k: v for k, v in fields.items() if v is not None})
        await lab.scene_ops([{"op": "place", "item": item}])
        return item["id"]

    @mcp.tool(name="maplab_move_item")
    async def move_item(id: str, longitude: float, latitude: float) -> str:
        """Moves a placed item to a point (an area moves as a whole; a cell snaps to the cell there). MOVES AN ITEM in every open tab."""
        await lab.require_item(id)
        await lab.scene_ops([{"op": "move", "id": id, "position": [longitude, latitude]}])
        return f"moved {id}"

    @mcp.tool(name="maplab_delete_item")
    async def delete_item(id: str) -> str:
        """Deletes a placed item. DELETES AN ITEM in every open tab."""
        await lab.require_item(id)
        await lab.scene_ops([{"op": "delete", "id": id}])
        return f"deleted {id}"

    @mcp.tool(name="maplab_draw_area")
    async def draw_area(kind: Literal["hazard", "team", "mark", "mark-hidden"], points: list[list[float]], label: str | None = None) -> str:
        """Draws an area on HC's map from its corners and returns its id. DRAWS AN AREA in every open tab. (`maplab_list_components` lists the components with their kinds.) `kind` is the area's kind (mark-hidden is a 標示區 only an admin sees); `points` are at least three [longitude, latitude] corners in order (the outline closes itself). An outline that crosses itself (two edges meet, touching included) is refused with an error and nothing is drawn."""
        if any(len(p) != 2 for p in points):
            raise ToolError("a corner is [longitude, latitude]")
        corners = distinct_corners(points)
        if len(corners) < 3:
            raise ToolError("an area needs at least three different [longitude, latitude] corners")
        if crosses_itself(corners):
            raise ToolError("the outline crosses itself: two of its edges meet; reorder the corners so that it does not")
        ring = [*corners, corners[0]]
        xs, ys = [p[0] for p in ring], [p[1] for p in ring]
        item = {"id": uuid.uuid4().hex[:8], "component": f"area-{kind}", "position": [(min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2], "polygon": ring}
        if label is not None:
            item["label"] = label
        await lab.scene_ops([{"op": "place", "item": item}])
        return item["id"]

    @mcp.tool(name="maplab_set_guest_view")
    async def set_guest_view(on: bool) -> str:
        """Shows the placed tickets as a guest sees them or as exact teardrops. A guest's ticket is a normal ticket teardrop at the centre of its H3 cell (the resolution the backend picks for the zoom, never finer than 8), clustered like any other tickets; tickets of one cell share a point, so they stay one cluster at every zoom, and hovering or tapping it lists their titles. CHANGES HC'S MAP in every open tab."""
        await lab.scene_ops([{"op": "view", "guestView": on}])
        return f"guest view {'on' if on else 'off'}"

    @mcp.tool(name="maplab_set_h3_grid")
    async def set_h3_grid(on: bool) -> str:
        """Shows or hides the H3 grid over the map view at the current resolution: a lab-only debug view (the public site draws no hexagons), not drawn when the view would hold more than 1500 cells. CHANGES HC'S MAP in every open tab."""
        await lab.scene_ops([{"op": "view", "h3Grid": on}])
        return f"H3 grid {'on' if on else 'off'}"

    @mcp.tool(name="maplab_get_overlay_style")
    async def get_overlay_style() -> dict:
        """The overlay style file (overlays/app.json: colours, alphas, sizes, widths, dashes and fonts of every overlay component) as JSON. Read-only."""
        return (await lab.request("GET", "/overlays/app")).json()

    @mcp.tool(name="maplab_set_overlay_style")
    async def set_overlay_style(path: str, value: Any) -> str:
        """Sets one value of the overlay style file by its dotted path, e.g. `teardrop.drop.size` = 30 or `tokens.kind.ticket` = "#FF8800" (the colour of the ticket icon and of its clusters; `tokens.shadow.ticket` is the shadow under them). The path must exist (a `dark.` or `satellite.` path, a setting of the dark or satellite map such as `dark.tokens.kind.ticket`, must already be in the file's `dark` or `satellite` part: `dark.teardrop.outlineWidth` is not, so this tool cannot set it; map-lab's panel and the Design tokens page can) and the value must be the same kind (number, text, true/false or list) as the old one, else it is refused and nothing is written. CHANGES THE STYLE FILE: the previous file is kept so undo_overlay_style can restore it, and HC's map redraws at once."""
        data = (await lab.request("GET", "/overlays/app")).json()
        node = data
        *parents, last = path.split(".")
        for key in parents:
            node = node.get(key) if isinstance(node, dict) else None
        if not isinstance(node, dict) or last not in node:
            raise ToolError(f"the overlay style has no value {path!r}")
        old = node[last]
        if isinstance(old, dict):
            raise ToolError(f"{path} is a group of values, not a value: set one of those (such as {path}.<name>)")
        kind = lambda v: "number" if isinstance(v, (int, float)) and not isinstance(v, bool) else type(v).__name__
        if kind(old) != kind(value):
            raise ToolError(f"{path} is a {kind(old)}, not a {kind(value)}")
        node[last] = value
        await lab.request("PUT", "/overlays/app", json=data)
        return f"set {path} to {json.dumps(value, ensure_ascii=False)} (was {json.dumps(old, ensure_ascii=False)})"

    @mcp.tool(name="maplab_undo_overlay_style")
    async def undo_overlay_style() -> str:
        """Restores the overlay style file as it was before its latest write (by anyone, including HC's Save in Storybook); repeating steps further back. Fails when there is nothing to undo. CHANGES THE STYLE FILE and HC's map."""
        await lab.request("POST", "/overlays/app/undo")
        return "restored the previous overlay style"

    @mcp.tool(name="maplab_list_scenes")
    async def list_scenes() -> list[str]:
        """The names of the saved scenes. Read-only."""
        return (await lab.request("GET", "/scenes")).json()

    @mcp.tool(name="maplab_save_scene")
    async def save_scene(name: str) -> str:
        """Saves what HC's map shows now (the placed items, the view and the basemap style) as the scene `name` (lowercase letters, digits and hyphens) in data/live/scenes. An existing scene is overwritten, the old file kept in its history."""
        check_scene_name(name)
        state = await lab.state_or_none()
        if state is None:
            raise ToolError("no browser has reported its state yet: open the app")
        scene = state.get("scene") or {}
        record = {
            "version": 1,
            "view": state["view"],
            "style": state.get("style"),
            "clusterAppearance": scene.get("clusterAppearance", "gradient"),
            "guestView": scene.get("guestView", False),
            "h3Grid": scene.get("h3Grid", False),
            "items": scene.get("items", []),
        }
        await lab.request("PUT", f"/scenes/{name}", json=record)
        return f"saved {name} with {len(record['items'])} item(s)"

    @mcp.tool(name="maplab_load_scene")
    async def load_scene(name: str) -> str:
        """Loads a saved scene into HC's map: its items replace the placed ones, and the map flies to its view and switches to its basemap style. CHANGES HC'S MAP in every open tab."""
        check_scene_name(name)
        scene = (await lab.request("GET", f"/scenes/{name}")).json()
        await lab.scene_ops([{"op": "load", "scene": scene}])
        return f"loaded {name} ({len(scene.get('items', []))} item(s))"

    @mcp.tool(name="maplab_render")
    async def render(
        view: dict | None = None,
        style: str | dict | None = None,
        building_source: str | None = None,
        toggles: dict[str, bool] | None = None,
        terrain: dict | None = None,
        gpu: Literal["webgpu", "webgl"] | None = None,
        contours: bool | None = None,
        width: int = 1280,
        height: int = 800,
    ) -> list:
        """Draws the map in a headless browser and returns the picture (image/png) and the graphics backend used. The picture is `width` × `height` pixels of map. Defaults come from HC's current state: its view (`view` may give only some of zoom, latitude, longitude, bearing, pitch), its editor text if valid else the saved style, its terrain. `style` is a preset name or a full style JSON; `building_source` is "buildings" (Overture) or "gba-buildings"; `toggles` maps layer ids to visibility; `terrain` is {on, exaggeration 1-3}; `gpu` is "webgpu" or "webgl" (default: the app's own choice, which is WebGL2 for now). The text result names the backend that drew the picture and, if it differs from `gpu`, why (WebGPU is experimental here and may draw wrongly or crash the page, which is an error). Draws the sample areas as HC's browser has them; `contours` shows or hides the contour lines (default: as HC's browser has them). Does not touch HC's browser or any style file; one render runs at a time and it can take tens of seconds. Needs the web app running."""
        png, info = await lab.render(
            {"view": view, "style": style, "building_source": building_source, "toggles": toggles,
             "terrain": terrain, "gpu": gpu, "contours": contours, "width": width, "height": height}
        )
        return [Image(data=png, format="png"), info]

    return mcp


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default=os.environ.get("MAPLAB_API", "http://localhost:18790"), help="the map-lab server")
    parser.add_argument("--web", default=os.environ.get("MAPLAB_WEB", "http://localhost:15790/"), help="the web app, for render")
    parser.add_argument("--gpu", action="store_true", help="render with the Mac's GPU instead of software WebGL")
    args = parser.parse_args()
    client = httpx.AsyncClient(base_url=args.api, timeout=30)
    create_mcp(MapLab(client, args.web, gpu=args.gpu)).run()


if __name__ == "__main__":
    main()
