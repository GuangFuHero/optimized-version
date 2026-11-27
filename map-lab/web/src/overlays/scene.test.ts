import { describe, expect, it } from "vitest";
import { applyOp, clusterPoints, draggedPosition, grabOffset, itemsToOverlayData, pickedId, pointerPosition, viewportOf, type SceneItem } from "./scene.ts";

const GUANGFU = { longitude: 121.4099, latitude: 23.6446, zoom: 16.5 };
const item = (id: string, component: SceneItem["component"], dx = 0, dy = 0): SceneItem => ({ id, component, position: [GUANGFU.longitude + dx, GUANGFU.latitude + dy] });

describe("operations on the placed items", () => {
  it("place fills in what the component needs, move and delete change what they name", () => {
    let items = applyOp([], { op: "place", item: item("a", "area-team") }, 16.5);
    expect(items[0].polygon).toHaveLength(5);
    expect(items[0].label).toBe("責任區");
    items = applyOp(items, { op: "place", item: item("b", "building") }, 16.5);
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
    expect(applyOp([item("a", "building")], { op: "load", scene }, 16)).toEqual(scene.items);
  });
  it("load fills in what a hand-edited scene left out: a cell's index, an area's outline", () => {
    const scene = { version: 1 as const, view: GUANGFU, items: [item("c", "cell"), item("a", "area-team"), { ...item("k", "cell"), cell: "884ba35859fffff" }] };
    const [cell, area, kept] = applyOp([], { op: "load", scene }, 16);
    expect(cell.cell).toBe("884ba35859fffff");
    expect(area.polygon).toHaveLength(5);
    expect(kept.cell).toBe("884ba35859fffff");
  });
});

describe("clustering (80 px radius, tone by majority, selected and standalone kinds stay out)", () => {
  // Three pins 10 m apart and one 2 km away.
  const near = (id: string, component: SceneItem["component"], dx: number) => item(id, component, dx);
  const items = [near("a", "pin-station", 0), near("b", "pin-station", 0.0001), near("c", "pin-ticket-urgent", 0.0002), item("far", "pin-ticket-urgent", 0.02)];

  it("joins the near pins into one cluster of three, in the station tone (two of three are stations)", () => {
    const { clusters, single } = clusterPoints(items, 16);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({ count: 3, tone: "station" });
    expect(single.map((i) => i.id)).toEqual(["far"]);
  });
  it("takes the ticket tone when stations are fewer than half, and the flat disc in the admin appearance", () => {
    const tickets = [near("a", "pin-ticket-urgent", 0), near("b", "pin-ticket-in-progress", 0.0001), near("c", "pin-station", 0.0002)];
    expect(clusterPoints(tickets, 16).clusters[0].tone).toBe("ticket");
    expect(clusterPoints(tickets, 16, "solid").clusters[0].tone).toBe("solid");
  });
  it("lets them go at a zoom where 10 m is more than 80 px", () => {
    expect(clusterPoints(items, 21).clusters).toEqual([]);
  });
  it("keeps buildings, cells and the picked pin out of the clusters", () => {
    const data = itemsToOverlayData([...items, item("bld", "building", 0.0001), { ...item("cell", "cell", 0.0001), cell: "884ba35859fffff", count: 3 }], { selectedId: "b", zoom: 16 });
    expect(data.clusters).toHaveLength(1);
    expect(data.clusters![0].count).toBe(2);
    expect(data.pins!.find((p) => p.selected)).toBeTruthy();
    expect(data.buildings).toHaveLength(1);
    expect(data.cells).toHaveLength(1);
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
