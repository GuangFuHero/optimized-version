import { cellToLatLng, getHexagonAreaAvg, getHexagonEdgeLengthAvg, latLngToCell, polygonToCells } from "h3-js";
import type { CellItem } from "./cells.ts";
import type { SceneItem } from "./scene.ts";

// The backend's zoom → resolution rule, from `zoom_to_h3_resolution` and `coarse_resolution` in Backend/app/db/h3.py.
// Each zoom level is 2 / log2(7) of a resolution step, anchored so zoom 13 is the cap (resolution 8), and a caller who
// may not see exact points never gets a finer cell than the cap.
const ZOOM_TO_RES_SLOPE = 2 / Math.log2(7);
const ANCHOR_ZOOM = 13;
const COARSE_MAX_H3_RESOLUTION = 8;

/** The backend's `zoom_to_h3_resolution`: a (possibly fractional) zoom to a resolution in [0, 15]. */
export const zoomToH3Resolution = (zoom: number) => Math.max(0, Math.min(15, Math.round(ZOOM_TO_RES_SLOPE * (zoom - ANCHOR_ZOOM) + COARSE_MAX_H3_RESOLUTION)));
/** The backend's `coarse_resolution`: what a guest's cells are at `zoom`. */
export const coarseResolution = (zoom: number) => Math.min(zoomToH3Resolution(zoom), COARSE_MAX_H3_RESOLUTION);
/**
 * The resolution at a deck.gl zoom. The backend's zoom is the site's Leaflet zoom (256 px tiles, 13 by default); deck.gl's world is
 * 512 px, so the same view has a deck.gl zoom one lower.
 */
export const guestResolution = (deckZoom: number) => coarseResolution(deckZoom + 1);

/** The centre of an H3 cell as [longitude, latitude]. */
export const centreOf = (cell: string): [number, number] => {
  const [lat, lng] = cellToLatLng(cell);
  return [lng, lat];
};

/** A ticket as the site draws it: a ticket pin or the admin map's dot. */
export const isTicket = (item: SceneItem) => item.component === "pin-ticket-urgent" || item.component === "pin-ticket-in-progress" || item.component === "teardrop-dot";

/**
 * The site colours a ticket urgent unless its priority is low or medium or it is in progress (`resolveTicketVariant` in the Frontend's
 * `map/markers.ts`, and `CALM_PRIORITIES` with the in-progress test in the backend's `ticket_cells_active`): the lab's urgent pin is
 * urgent, the in-progress one is not, and a dot is urgent when its priority colour is not the calm one.
 */
export const isUrgent = (item: SceneItem) => item.component === "pin-ticket-urgent" || (item.component === "teardrop-dot" && !/priority\.(low|medium)$/.test(item.color ?? ""));

/** The tickets as a guest sees them: one 「N 求助」 cell per H3 cell at the zoom's resolution, red when any ticket in it is urgent. */
export function guestCells(items: SceneItem[], zoom: number): CellItem[] {
  const resolution = guestResolution(zoom);
  const byCell = new Map<string, { count: number; urgent: boolean }>();
  for (const item of items.filter(isTicket)) {
    const cell = latLngToCell(item.position[1], item.position[0], resolution);
    const found = byCell.get(cell) ?? { count: 0, urgent: false };
    byCell.set(cell, { count: found.count + 1, urgent: found.urgent || isUrgent(item) });
  }
  return [...byCell].map(([cell, { count, urgent }]) => ({ cell, count, urgent }));
}

/** More cells than this are not drawn as a grid; a view of a whole county at the finest resolution would be tens of thousands. */
export const GRID_CELL_CAP = 1500;

/** The cells covering a view's box at `resolution`, or null when there would be more than `GRID_CELL_CAP` of them. */
export function gridCells(bounds: { west: number; south: number; east: number; north: number }, resolution: number): string[] | null {
  const km2 = Math.max(0, bounds.east - bounds.west) * 111.32 * Math.cos(((bounds.north + bounds.south) / 2) * (Math.PI / 180)) * Math.max(0, bounds.north - bounds.south) * 110.57;
  if (km2 / getHexagonAreaAvg(resolution, "km2") > GRID_CELL_CAP) return null;
  // polygonToCells keeps the cells whose centre is inside, so the box grows by a cell edge to leave no gap at the view's edge.
  const edge = getHexagonEdgeLengthAvg(resolution, "km");
  const dLat = edge / 110.57;
  const dLng = edge / (111.32 * Math.cos(((bounds.north + bounds.south) / 2) * (Math.PI / 180)));
  const [west, south, east, north] = [bounds.west - dLng, bounds.south - dLat, bounds.east + dLng, bounds.north + dLat];
  return polygonToCells([[[west, south], [east, south], [east, north], [west, north], [west, south]]], resolution, true);
}
