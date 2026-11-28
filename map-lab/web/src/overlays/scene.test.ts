import { readdirSync, readFileSync } from "node:fs";
import table from "../../../overlays/components.json" with { type: "json" };
import { GLYPHS } from "./glyphs.ts";
import { STATION_TYPE_WORD } from "./tooltip.ts";
import { describe, expect, it } from "vitest";
import { applyOp, clusterPoints, COMPONENTS, draggedPosition, grabOffset, itemsToOverlayData, pickedId, pointerPosition, viewportOf, type SceneItem } from "./scene.ts";

const GUANGFU = { longitude: 121.4099, latitude: 23.6446, zoom: 16.5 };
const item = (id: string, component: SceneItem["component"], dx = 0, dy = 0): SceneItem => ({ id, component, position: [GUANGFU.longitude + dx, GUANGFU.latitude + dy] });

describe("operations on the placed items", () => {
  it("place fills in what the component needs, move and delete change what they name", () => {
    let items = applyOp([], { op: "place", item: item("a", "area-team") }, 16.5);
    expect(items[0].polygon).toHaveLength(5);
    expect(items[0].label).toBe("責任區");
    items = applyOp(items, { op: "place", item: item("b", "teardrop-building") }, 16.5);
    expect(items[1].tickets).toBe(3);
    const before = items[0].polygon![0];
    items = applyOp(items, { op: "move", id: "a", position: [GUANGFU.longitude + 0.001, GUANGFU.latitude] }, 16.5);
    expect(items[0].polygon![0][0]).toBeCloseTo(before[0] + 0.001, 9);
    expect(items[0].polygon![0][1]).toBeCloseTo(before[1], 9);
    items = applyOp(items, { op: "delete", id: "a" }, 16.5);
    expect(items.map((i) => i.id)).toEqual(["b"]);
    expect(applyOp(items, { op: "move", id: "nope", position: [0, 0] }, 16.5)).toEqual(items);
  });
  it("a cell snaps to the H3 cell at its point and moves to the cell at the new one", () => {
    const [cell] = applyOp([], { op: "place", item: { ...item("c", "cell"), count: 7 } }, 16.5);
    expect(cell.cell).toBe("884ba35859fffff"); // resolution 8 at this zoom (see h3.test.ts)
    const [moved] = applyOp([cell], { op: "move", id: "c", position: [cell.position[0] + 0.1, cell.position[1]] }, 16.5);
    expect(moved.cell).not.toBe(cell.cell);
    expect(moved.count).toBe(7);
  });
  it("load replaces every item", () => {
    const scene = { version: 1 as const, view: GUANGFU, items: [item("z", "draft-point")] };
    expect(applyOp([item("a", "teardrop-building")], { op: "load", scene }, 16)).toEqual(scene.items);
  });
  it("load fills in what a hand-edited scene left out: a cell's index, an area's outline", () => {
    const scene = { version: 1 as const, view: GUANGFU, items: [item("c", "cell"), item("a", "area-team"), { ...item("k", "cell"), cell: "884ba35859fffff" }] };
    const [cell, area, kept] = applyOp([], { op: "load", scene }, 16);
    expect(cell.cell).toBe("884ba35859fffff");
    expect(area.polygon).toHaveLength(5);
    expect(kept.cell).toBe("884ba35859fffff");
  });
});

describe("clustering (80 px radius, one index per kind, selected and standalone kinds stay out)", () => {
  // Three points 10 m apart and one 2 km away.
  const near = (id: string, component: SceneItem["component"], dx: number) => item(id, component, dx);
  const items = [near("a", "teardrop-station", 0), near("b", "teardrop-station", 0.0001), near("c", "teardrop-ticket-urgent", 0.0002), item("far", "teardrop-ticket-urgent", 0.02)];

  it("joins tickets with tickets and stations with stations, never one kind with the other", () => {
    const { clusters, single } = clusterPoints(items, 16);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({ count: 2, kind: "station" });
    expect(single.map((i) => i.id).sort()).toEqual(["c", "far"]);
  });
  it("never puts a ticket and a station at the very same point in one cluster", () => {
    const same = [near("s1", "teardrop-station", 0), near("s2", "teardrop-station", 0), near("t1", "teardrop-ticket-urgent", 0), near("t2", "teardrop-ticket-in-progress", 0)];
    for (const zoom of [3, 10, 16, 22, 26]) {
      const { clusters, single } = clusterPoints(same, zoom);
      expect(single, `zoom ${zoom}`).toEqual([]);
      expect(clusters.map((c) => [c.kind, c.count]).sort()).toEqual([["station", 2], ["ticket", 2]]);
    }
  });
  it("takes the kind of its members, and the flat disc in the admin appearance", () => {
    const tickets = [near("a", "teardrop-ticket-urgent", 0), near("b", "teardrop-ticket-in-progress", 0.0001)];
    expect(clusterPoints(tickets, 16).clusters[0]).toMatchObject({ kind: "ticket", solid: false });
    expect(clusterPoints(tickets, 16, "solid").clusters[0].solid).toBe(true);
  });
  it("glows as its most urgent waiting ticket: critical over high, and not for medium, low or one in progress", () => {
    const t = (id: string, component: SceneItem["component"], priority: string, dx: number): SceneItem => ({ ...near(id, component, dx), priority });
    const glow = (...items: SceneItem[]) => clusterPoints(items, 16).clusters[0].glow;
    expect(glow(t("a", "teardrop-ticket-urgent", "high", 0), t("b", "teardrop-ticket-urgent", "critical", 0.0001), t("c", "teardrop-ticket-urgent", "medium", 0.0002))).toBe("critical");
    expect(glow(t("a", "teardrop-ticket-urgent", "high", 0), t("b", "teardrop-ticket-urgent", "low", 0.0001))).toBe("high");
    expect(glow(t("a", "teardrop-ticket-urgent", "medium", 0), t("b", "teardrop-ticket-in-progress", "critical", 0.0001))).toBeUndefined();
  });
  it("a loaded scene's waiting ticket with no priority is critical, so an older scene's glow stays", () => {
    const loaded = applyOp([], { op: "load", scene: { version: 1, view: { longitude: 121.4, latitude: 23.6, zoom: 16 }, items: [near("a", "teardrop-ticket-urgent", 0), { ...near("b", "teardrop-ticket-urgent", 0.1), priority: "high" }, near("c", "teardrop-ticket-in-progress", 0.2)] } }, 16);
    expect(loaded.map((i) => i.priority)).toEqual(["critical", "high", undefined]);
  });
  it("a scene item that says dimmed is drawn dimmed, and the others are not", () => {
    const data = itemsToOverlayData([{ ...near("a", "teardrop-station", 0), dimmed: true }, near("b", "teardrop-station", 0.1)], { zoom: 16 });
    expect(data.teardrops!.map((t) => !!t.dimmed)).toEqual([true, false]);
  });
  it("a waiting ticket placed without a priority is critical, and a given one is kept", () => {
    expect(applyOp([], { op: "place", item: near("a", "teardrop-ticket-urgent", 0) }, 16)[0].priority).toBe("critical");
    expect(applyOp([], { op: "place", item: { ...near("a", "teardrop-ticket-urgent", 0), priority: "low" } }, 16)[0].priority).toBe("low");
  });
  it("lets them go at a zoom where 10 m is more than 80 px", () => {
    expect(clusterPoints(items, 21).clusters).toEqual([]);
  });
  it("keeps buildings, cells and the picked teardrop out of the clusters", () => {
    const data = itemsToOverlayData([...items, item("bld", "teardrop-building", 0.0001), { ...item("cell", "cell", 0.0001), cell: "884ba35859fffff", count: 3 }], { selectedId: "b", zoom: 16 });
    expect(data.clusters).toHaveLength(0);
    expect(data.teardrops!.find((p) => p.selected)).toBeTruthy();
    expect(data.teardrops!.filter((p) => p.kind === "building")).toHaveLength(1);
    expect(data.cells).toHaveLength(1);
  });
});

describe("the components of earlier rounds load as their teardrop", () => {
  const old = (component: string, extra = {}) => ({ id: "x", position: [121.4, 23.6] as [number, number], ...extra, component }) as unknown as SceneItem;
  it.each([
    ["pin-ticket-urgent", {}, "teardrop-ticket-urgent"],
    ["pin-ticket-in-progress", {}, "teardrop-ticket-in-progress"],
    ["pin-station", {}, "teardrop-station"],
    ["building", {}, "teardrop-building"],
    ["teardrop-drop", { color: "stationType.shelter" }, "teardrop-station"],
    ["teardrop-square", { color: "priority.high" }, "teardrop-building"],
    ["teardrop-dot", { color: "priority.critical" }, "teardrop-ticket-urgent"],
    ["teardrop-dot", { color: "priority.medium" }, "teardrop-ticket-in-progress"],
    ["teardrop-station", {}, "teardrop-station"],
  ])("%s %j is %s", (component, extra, want) => {
    const scene = { version: 1 as const, view: GUANGFU, items: [old(component, extra)] };
    const [loaded] = applyOp([], { op: "load", scene }, 16);
    expect(loaded.component).toBe(want);
    expect(loaded).not.toHaveProperty("color");
  });
});

describe("pointer to position", () => {
  const size = { width: 960, height: 540 };
  const vp = viewportOf({ ...GUANGFU, bearing: 0, pitch: 0 }, size);
  it("the middle of the canvas is the view's centre, and the north-east is up and right", () => {
    const [lng, lat] = pointerPosition(vp, 480, 270);
    expect(lng).toBeCloseTo(GUANGFU.longitude, 9);
    expect(lat).toBeCloseTo(GUANGFU.latitude, 9);
    const [east, north] = pointerPosition(vp, 580, 170);
    expect(east).toBeGreaterThan(lng);
    expect(north).toBeGreaterThan(lat);
  });
  it("a drop lands on the point it came from: projecting the result gives the pointer back", () => {
    const position = pointerPosition(vp, 123, 456);
    const [x, y] = vp.project(position);
    expect(x).toBeCloseTo(123, 6);
    expect(y).toBeCloseTo(456, 6);
  });
  it("a drag keeps the grabbed spot under the pointer and follows it", () => {
    const position = pointerPosition(vp, 300, 200);
    const grab = grabOffset(vp, position, 310, 215);
    expect(grab[0]).toBeCloseTo(-10, 6);
    expect(draggedPosition(vp, grab, 310, 215)[0]).toBeCloseTo(position[0], 9);
    const [x, y] = vp.project(draggedPosition(vp, grab, 500, 400));
    expect(x).toBeCloseTo(490, 6);
    expect(y).toBeCloseTo(385, 6);
  });
});

describe("picking", () => {
  it("finds the item behind an icon's datum, a polygon's or a cell's, and none for the rest", () => {
    expect(pickedId({ item: { id: "p" }, sprite: {} })).toBe("p");
    expect(pickedId({ id: "a", polygon: [] })).toBe("a");
    expect(pickedId(null)).toBeNull();
    expect(pickedId({ position: [0, 0] })).toBeNull();
  });
});

describe("overlays/components.json, which the MCP tool lists", () => {
  it("names exactly the components the page has, and station types it can draw", () => {
    expect(table.components.map((c) => c.name)).toEqual(COMPONENTS.map((c) => c.key));
    expect(table.station_types.slice().sort()).toEqual(Object.keys(GLYPHS).filter((k) => k !== "building" && !k.startsWith("ticket-")).sort());
    for (const type of Object.keys(STATION_TYPE_WORD)) expect(table.station_types).toContain(type);
    // Each ticket type has an icon, and none is a station icon's shape.
    const ticketKeys = Object.keys(GLYPHS).filter((k) => k.startsWith("ticket-"));
    expect(table.task_types.map((t) => `ticket-${t}`).sort()).toEqual(ticketKeys.sort());
    const stationShapes = Object.entries(GLYPHS).filter(([k]) => !k.startsWith("ticket-")).map(([, shape]) => shape);
    for (const key of ticketKeys) expect(stationShapes).not.toContain(GLYPHS[key]);
  });
  it("gives an area the kind that draw_area names it by", () => {
    for (const c of table.components.filter((c) => c.kind === "area")) expect(c.name).toBe(`area-${c.draw_kind}`);
  });
});

describe("the committed scenes", () => {
  const dir = new URL("../../../overlays/scenes/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  it.each(files)("%s loads: known components, listed types and priorities, a mix on its tickets", (file) => {
    const scene = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    const items = applyOp([], { op: "load", scene }, scene.view.zoom);
    expect(items.length).toBeGreaterThan(0);
    const names = COMPONENTS.map((c) => c.key) as string[];
    for (const i of items) expect(names, i.id).toContain(i.component);
    const tickets = items.filter((i) => i.component.startsWith("teardrop-ticket"));
    for (const i of tickets) {
      if (i.taskType) expect(table.task_types).toContain(i.taskType);
      expect(table.priorities).toContain(i.priority);
    }
    if (tickets.length >= 10) {
      expect(new Set(tickets.map((i) => i.taskType)).size).toBeGreaterThanOrEqual(4);
      expect(new Set(tickets.map((i) => i.priority)).size).toBe(4);
    }
  });
});
