import { latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";
import { coarseResolution, gridCells, GRID_CELL_CAP, guestCells, guestResolution, isUrgent, zoomToH3Resolution } from "./h3.ts";
import { completeItem, type SceneItem } from "./scene.ts";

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
const ticket = (id: string, component: SceneItem["component"], dx = 0, dy = 0): SceneItem => ({ id, component, position: [GUANGFU.lng + dx, GUANGFU.lat + dy] });

describe("tickets as a guest sees them", () => {
  const items = [
    ticket("a", "pin-ticket-in-progress"),
    ticket("b", "pin-ticket-in-progress", 0.0001),
    ticket("c", "pin-ticket-urgent", 0.0002),
    ticket("far", "pin-ticket-in-progress", 0.05),
    { ...ticket("s", "pin-station"), stationType: "water" },
  ];
  it("counts the tickets of a cell, red when one is urgent; a station is not a ticket", () => {
    const cells = guestCells(items, 14);
    expect(cells.map((c) => [c.cell, c.count, c.urgent])).toEqual([
      ["884ba35859fffff", 3, true],
      [latLngToCell(GUANGFU.lat, GUANGFU.lng + 0.05, 8), 1, false],
    ]);
  });
  it("zoomed out the cells are coarser and hold more", () => {
    const cells = guestCells(items, 6);
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ count: 4, urgent: true });
    expect(cells[0].cell).toBe(latLngToCell(GUANGFU.lat, GUANGFU.lng, guestResolution(6)));
  });
  it("urgent is the site's rule: an in-progress ticket and a calm priority are not", () => {
    expect(isUrgent(ticket("u", "pin-ticket-urgent"))).toBe(true);
    expect(isUrgent(ticket("p", "pin-ticket-in-progress"))).toBe(false);
    expect(isUrgent({ ...ticket("d", "teardrop-dot"), color: "priority.critical" })).toBe(true);
    expect(isUrgent({ ...ticket("d", "teardrop-dot"), color: "priority.medium" })).toBe(false);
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
