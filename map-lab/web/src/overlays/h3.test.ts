import { latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";
import { centreOf, coarseResolution, gridCells, GRID_CELL_CAP, glowLevel, guestResolution, zoomToH3Resolution } from "./h3.ts";
import { completeItem, itemsToOverlayData, type SceneItem } from "./scene.ts";
import { BUNDLED_STYLE, setIn } from "./style.ts";
import { findTip, tipTargetOf, TIP_MAX_TITLES } from "./tooltip.ts";

describe("the backend's zoom → resolution rule (Backend/app/db/h3.py)", () => {
  // zoom: [zoom_to_h3_resolution, coarse_resolution]: zoom 13, the site's default, is the cap, and zooming out only coarsens.
  it.each([
    [0, 0, 0], [3, 1, 1], [5, 2, 2], [7, 4, 4], [8, 4, 4], [9, 5, 5], [10, 6, 6], [11, 7, 7], [12, 7, 7],
    [13, 8, 8], [14, 9, 8], [16, 10, 8], [20, 13, 8], [30, 15, 8],
  ])("zoom %d: resolution %d, never finer than 8 for a guest (%d)", (zoom, resolution, coarse) => {
    expect(zoomToH3Resolution(zoom)).toBe(resolution);
    expect(coarseResolution(zoom)).toBe(coarse);
  });
  it("a fractional zoom rounds to the nearest resolution", () => {
    expect(zoomToH3Resolution(11.5)).toBe(7);
    expect(zoomToH3Resolution(12.5)).toBe(8);
    expect(zoomToH3Resolution(13.4)).toBe(8);
  });
  it("deck.gl's zoom is one below the site's, so the same view gets the same resolution", () => {
    expect(guestResolution(12)).toBe(8); // site zoom 13
    expect(guestResolution(10)).toBe(7); // site zoom 11
    expect(guestResolution(16)).toBe(8);
  });
});

const GUANGFU = { lng: 121.4099, lat: 23.6446 };
const ticket = (id: string, component: SceneItem["component"], dx = 0, dy = 0, label = id): SceneItem => ({ id, component, label, position: [GUANGFU.lng + dx, GUANGFU.lat + dy] });

describe("which tickets glow", () => {
  const withPriority = (component: SceneItem["component"], priority?: string): SceneItem => ({ ...ticket("x", component), priority });
  it("a waiting ticket does by its priority: critical and high, not medium, low or none", () => {
    expect(glowLevel(withPriority("teardrop-ticket-urgent", "critical"))).toBe("critical");
    expect(glowLevel(withPriority("teardrop-ticket-urgent", "high"))).toBe("high");
    for (const priority of ["medium", "low", undefined]) expect(glowLevel(withPriority("teardrop-ticket-urgent", priority))).toBeUndefined();
  });
  it("one in progress never does, whatever its priority, and nor does anything else", () => {
    expect(glowLevel(withPriority("teardrop-ticket-in-progress", "critical"))).toBeUndefined();
    expect(glowLevel(withPriority("teardrop-station", "critical"))).toBeUndefined();
  });
});

describe("the guest view: pins at their cell's centre, clustered like any others", () => {
  const items = [
    ticket("a", "teardrop-ticket-in-progress", 0, 0, "甲"),
    ticket("b", "teardrop-ticket-in-progress", 0.0001, 0, "乙"),
    { ...ticket("c", "teardrop-ticket-urgent", 0.0002, 0, "丙"), priority: "high" },
    ticket("far", "teardrop-ticket-in-progress", 0.05, 0, "遠"),
    { ...ticket("s", "teardrop-station", 0.001), stationType: "water" },
  ];
  const view = (zoom: number, list = items) => itemsToOverlayData(list, { zoom, guestView: true });
  const CENTRE = centreOf("884ba35859fffff");

  it("draws no hexagon: the cells are not drawn", () => {
    expect(view(14).cells).toEqual([]);
  });
  it("puts a ticket's pin at the centre of its cell at the backend's resolution, and leaves a station where it is", () => {
    const { teardrops: pins } = view(20, items.filter((i) => i.id !== "b" && i.id !== "c"));
    expect(pins!.find((p) => p.id === "a")!.position).toEqual(CENTRE);
    expect(pins!.find((p) => p.id === "s")!.position).toEqual(items[4].position);
    expect(centreOf(latLngToCell(GUANGFU.lat, GUANGFU.lng, guestResolution(13)))).toEqual(CENTRE);
  });
  it("is coarser zoomed out and never finer than resolution 8", () => {
    const at = (zoom: number) => view(zoom, [items[0]]).teardrops![0].position;
    expect(at(13)).toEqual(at(20));
    expect(at(6)).toEqual(centreOf(latLngToCell(GUANGFU.lat, GUANGFU.lng, guestResolution(6))));
    expect(at(6)).not.toEqual(at(13));
  });
  it("tickets of one cell share a point, so they stay one cluster at every zoom, up to the deepest", () => {
    for (const zoom of [13, 16, 20, 22, 24, 26]) {
      const { clusters, teardrops: pins } = view(zoom, items.filter((i) => i.component !== "teardrop-station"));
      const stack = clusters!.filter((c) => c.count >= 3);
      expect(stack, `zoom ${zoom}`).toHaveLength(1);
      expect(stack[0].count).toBe(3);
      expect(pins!.filter((p) => ["a", "b", "c"].includes(p.id!))).toEqual([]);
    }
  });
  it("the stack glows as its most urgent waiting ticket does, and its tooltip lists the titles", () => {
    const stack = view(22).clusters!.find((c) => c.count === 3)!;
    expect(stack.glow).toBe("high");
    expect(stack.tip).toEqual({ head: "3 張", titles: ["甲", "乙", "丙"], more: false });
  });
  it("a picked ticket stays inside its stack, which is not split", () => {
    const stack = itemsToOverlayData(items.filter((i) => i.component !== "teardrop-station"), { zoom: 22, guestView: true, selectedId: "b" });
    expect(stack.clusters!.map((c) => c.count)).toContain(3);
    expect(stack.teardrops!.map((p) => p.id)).not.toContain("b");
    // Outside the guest view it leaves its cluster, as in the app.
    const app = itemsToOverlayData(items.filter((i) => i.component !== "teardrop-station"), { zoom: 22, selectedId: "b" });
    expect(app.teardrops!.map((p) => p.id)).toContain("b");
  });
  it("a lone picked ticket is a selected pin", () => {
    expect(itemsToOverlayData(items, { zoom: 22, guestView: true, selectedId: "far" }).teardrops!.find((p) => p.id === "far")!.selected).toBe(true);
  });
  it("a lone ticket of a cell is a normal pin with its own tooltip", () => {
    const far = view(22).teardrops!.find((p) => p.id === "far")!;
    expect(far.tip).toEqual({ head: "遠 · 處理中" });
  });
  it("a stack of many lists the first titles and counts the rest", () => {
    const many = Array.from({ length: 12 }, (_, i) => ticket(`t${i}`, "teardrop-ticket-in-progress", i * 0.00001, 0, `單${i}`));
    const stack = view(22, many).clusters![0];
    expect(stack.count).toBe(12);
    expect(stack.tip!.titles).toHaveLength(TIP_MAX_TITLES);
    expect(stack.tip!.more).toBe(true);
  });
});

describe("a hand-placed cell snaps to the grid", () => {
  it("to the cell under the point at the zoom's resolution, and keeps its count", () => {
    const placed = completeItem({ id: "c", component: "cell", position: [GUANGFU.lng, GUANGFU.lat], count: 7 }, 14);
    expect(placed.cell).toBe("884ba35859fffff");
    expect(placed.count).toBe(7);
    expect(completeItem({ id: "c", component: "cell", position: [GUANGFU.lng, GUANGFU.lat] }, 9).cell).toBe(latLngToCell(GUANGFU.lat, GUANGFU.lng, guestResolution(9)));
  });
});

describe("the H3 grid over the view", () => {
  const around = (half: number) => ({ west: GUANGFU.lng - half, east: GUANGFU.lng + half, south: GUANGFU.lat - half, north: GUANGFU.lat + half });
  it("covers a small view with a few cells", () => {
    const cells = gridCells(around(0.01), 8)!;
    expect(cells.length).toBeGreaterThan(4);
    expect(cells.length).toBeLessThan(GRID_CELL_CAP);
    expect(cells).toContain("884ba35859fffff");
  });
  it("leaves no gap at the view's edges: every point on the box lies in a returned cell", () => {
    const box = around(0.03);
    const cells = new Set(gridCells(box, 8)!);
    for (let i = 0; i <= 100; i++) {
      const [x, y] = [box.west + ((box.east - box.west) * i) / 100, box.south + ((box.north - box.south) * i) / 100];
      for (const [lng, lat] of [[x, box.south], [x, box.north], [box.west, y], [box.east, y]]) expect(cells.has(latLngToCell(lat, lng, 8))).toBe(true);
    }
  });
  it("is not drawn when the view would hold more cells than the cap", () => {
    expect(gridCells(around(0.5), 8)).toBeNull();
    expect(gridCells(around(2), 5)).not.toBeNull();
  });
});

describe("the tooltip is looked up in the current data", () => {
  const list = [ticket("a", "teardrop-ticket-urgent", 0, 0, "甲"), ticket("far", "teardrop-ticket-in-progress", 0.05, 0, "遠")];
  const data = (items: SceneItem[], zoom: number, extra = {}) => itemsToOverlayData(items, { zoom, ...extra });
  const key = (d: ReturnType<typeof itemsToOverlayData>, id: string) => tipTargetOf({ item: d.teardrops!.find((p) => p.id === id) })!;
  it("follows the item when it moves and is gone when the item is deleted", () => {
    const t = key(data(list, 18), "far");
    expect(findTip(data(list, 18), t, BUNDLED_STYLE)!.tip.head).toBe("遠 · 處理中");
    const moved = data([list[0], { ...list[1], position: [GUANGFU.lng + 0.1, GUANGFU.lat] }], 18);
    expect(findTip(moved, t, BUNDLED_STYLE)!.position).toEqual([GUANGFU.lng + 0.1, GUANGFU.lat]);
    expect(findTip(data([list[0]], 18), t, BUNDLED_STYLE)).toBeNull();
  });
  it("follows a guest pin to the centre of another cell when the zoom changes, and is gone once it joins a cluster", () => {
    const t = key(data(list, 22, { guestView: true }), "far");
    expect(findTip(data(list, 6, { guestView: true }), t, BUNDLED_STYLE)).toBeNull();
    expect(findTip(data(list, 14, { guestView: true }), t, BUNDLED_STYLE)!.position).toEqual(centreOf(latLngToCell(GUANGFU.lat, GUANGFU.lng + 0.05, guestResolution(14))));
  });
  it("a cluster's key is its position: gone when the cluster is, found again only by whatever stands there", () => {
    const pair = [list[0], ticket("b", "teardrop-ticket-in-progress", 0.0001, 0, "乙")];
    const cluster = data(pair, 18).clusters![0];
    expect(findTip(data(pair, 18), tipTargetOf({ item: cluster }), BUNDLED_STYLE)!.tip.head).toBe("2 張");
    expect(findTip(data(list, 18), tipTargetOf({ item: cluster }), BUNDLED_STYLE)).toBeNull();
  });
  it("sits above the drawing, read from the style as it is now: higher for a selected ticket, a bigger drop, a building with a badge, a big cluster", () => {
    const d = data(list, 18, { selectedId: "far" });
    const lift = (style: typeof BUNDLED_STYLE) => findTip(d, key(d, "far"), style)!.lift;
    const plain = data(list, 18);
    const plainLift = (style: typeof BUNDLED_STYLE) => findTip(plain, key(plain, "far"), style)!.lift;
    expect(lift(BUNDLED_STYLE)).toBeGreaterThan(plainLift(BUNDLED_STYLE));
    expect(plainLift(setIn(BUNDLED_STYLE, "teardrop.drop.size", 40))).toBeGreaterThan(plainLift(BUNDLED_STYLE));
    const card = (tickets: number) => data([{ id: "k", component: "teardrop-building", label: "樓", tickets, position: [GUANGFU.lng, GUANGFU.lat] }], 18);
    expect(findTip(card(3), "k", BUNDLED_STYLE)!.lift).toBeGreaterThan(findTip(card(0), "k", BUNDLED_STYLE)!.lift);
    expect(findTip(card(3), "k", setIn(BUNDLED_STYLE, "building.showCount", false))!.lift).toBe(findTip(card(0), "k", BUNDLED_STYLE)!.lift);
    const many = (n: number) => data(Array.from({ length: n }, (_, i) => ticket(`t${i}`, "teardrop-ticket-in-progress", i * 0.00001)), 18).clusters![0];
    const lifted = (n: number) => findTip({ clusters: [many(n)] }, tipTargetOf({ item: many(n) }), BUNDLED_STYLE)!.lift;
    expect(lifted(120)).toBeGreaterThan(lifted(3));
  });
});
