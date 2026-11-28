import { WebMercatorViewport } from "@deck.gl/core";
import { latLngToCell } from "h3-js";
import { ringCentre } from "./geometry.ts";
import { centreOf, glowLevel, guestResolution, isTicket, type GlowLevel } from "./h3.ts";
import { clusterDiameter } from "./clusters.ts";
import { separateClusters } from "./separate.ts";
import { BUNDLED_STYLE, type OverlayStyle } from "./style.ts";
import { clusterTip, stationTypeWord, TICKET_STATUS_WORD, TIP_MAX_TITLES, type Tip } from "./tooltip.ts";
import Supercluster from "supercluster";
import type { AreaItem, CellItem, ClusterItem, DraftPointItem, OverlayData, TeardropItem } from "./index.ts";

type LngLat = [number, number];

/** The components a person can place; clusters are not among them, they form from the placed points. */
export const COMPONENTS = [
  { key: "teardrop-ticket-urgent", label: "Ticket, waiting", label_zh: "待處理任務單" },
  { key: "teardrop-ticket-in-progress", label: "Ticket, in progress", label_zh: "處理中任務單" },
  { key: "teardrop-station", label: "Station", label_zh: "站點" },
  { key: "teardrop-building", label: "Building (開啟空間)", label_zh: "大樓" },
  { key: "draft-point", label: "Draft-point crosshair", label_zh: "選點十字" },
  { key: "area-hazard", label: "危險區 (stripes)", label_zh: "危險區" },
  { key: "area-team", label: "責任區", label_zh: "責任區" },
  { key: "area-mark", label: "標示區", label_zh: "標示區" },
  { key: "area-mark-hidden", label: "標示區, hidden (dashed)", label_zh: "未公開標示區" },
  { key: "cell", label: "H3 cell 「N 求助」 (not on the public site)", label_zh: "求助格" },
] as const;
export type ComponentKey = (typeof COMPONENTS)[number]["key"];

export interface SceneItem {
  id: string;
  component: ComponentKey;
  /** [longitude, latitude]; an area's is the middle of its box, a cell's the cell's centre. */
  position: LngLat;
  label?: string;
  tickets?: number;
  stationType?: string;
  /** A ticket's type: rescue, supply, medical or hr. */
  taskType?: string;
  /** A ticket's priority: critical, high, medium or low. A waiting ticket glows when it is critical or high. */
  priority?: string;
  /** A finished ticket, an inactive station or a space whose tickets are all done: drawn dimmed (a scene file can say so; the panel does not). */
  dimmed?: boolean;
  count?: number;
  urgent?: boolean;
  polygon?: LngLat[];
  /** The H3 index of a cell. */
  cell?: string;
}

export interface SceneView {
  longitude: number;
  latitude: number;
  zoom: number;
  bearing?: number;
  pitch?: number;
}

/** What is saved in `data/live/scenes/<name>.json`. */
export interface Scene {
  version: 1;
  view: SceneView;
  /** The basemap style's name. */
  style?: string | null;
  clusterAppearance?: "gradient" | "solid";
  /** Tickets shown as a guest sees them, in H3 cells. */
  guestView?: boolean;
  /** The H3 grid over the view. */
  h3Grid?: boolean;
  items: SceneItem[];
}

export type SceneOp =
  | { op: "place"; item: SceneItem }
  | { op: "move"; id: string; position: LngLat }
  | { op: "delete"; id: string }
  | { op: "shape"; id: string; polygon: LngLat[] }
  | { op: "set"; id: string; fields: Partial<Omit<SceneItem, "id" | "component">> }
  | { op: "view"; guestView?: boolean; h3Grid?: boolean }
  | { op: "load"; scene: Scene };

/** The size of a placed area on screen, in pixels. */
const AREA_BOX = { width: 240, height: 170 };

export const viewportOf = (view: SceneView, size = { width: 1000, height: 1000 }) => new WebMercatorViewport({ ...view, ...size });

/** The ring of a box AREA_BOX big on screen around `position`. */
function defaultPolygon(position: LngLat, zoom: number): LngLat[] {
  const vp = viewportOf({ longitude: position[0], latitude: position[1], zoom });
  const [x, y] = [500, 500];
  const { width: w, height: h } = AREA_BOX;
  return [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2], [x - w / 2, y - h / 2]].map((p) => vp.unproject(p) as LngLat);
}

/**
 * The components of earlier rounds (the round pins, the building card, the dot, the square and the drop) and the teardrop they became: a saved scene that
 * names one loads as the new one. A dot was a ticket, urgent unless its priority colour was low or medium; the old drop was a station's.
 */
const LEGACY: Record<string, ComponentKey> = {
  "pin-ticket-urgent": "teardrop-ticket-urgent",
  "pin-ticket-in-progress": "teardrop-ticket-in-progress",
  "pin-station": "teardrop-station",
  building: "teardrop-building",
  "teardrop-drop": "teardrop-station",
  "teardrop-square": "teardrop-building",
};

/** The item with an old component name replaced by its teardrop (and the teardrop colour it carried dropped: colours come from the kind now). */
export function renameLegacy(item: SceneItem): SceneItem {
  const old = item as SceneItem & { color?: string };
  // The dot is the one that depends on the item: urgent unless its priority colour was low or medium.
  const component = old.component === ("teardrop-dot" as string) ? (/priority\.(low|medium)$/.test(old.color ?? "") ? "teardrop-ticket-in-progress" : "teardrop-ticket-urgent") : LEGACY[old.component];
  if (!component) return item;
  const { color: _color, ...rest } = old;
  return { ...rest, component };
}

/** A placed item with what its component needs and the caller left out. */
export function completeItem(placed: SceneItem, zoom: number): SceneItem {
  const done = { ...placed };
  if (done.component.startsWith("area-")) done.polygon ??= defaultPolygon(done.position, zoom);
  if (done.component === "cell") {
    done.cell = latLngToCell(done.position[1], done.position[0], guestResolution(zoom));
    done.position = centreOf(done.cell);
    done.count ??= 5;
  }
  if (done.component === "teardrop-building") done.tickets ??= 3;
  if (done.component !== "draft-point" && done.component !== "cell") done.label ??= COMPONENTS.find((c) => c.key === done.component)!.label_zh;
  if (done.component === "teardrop-station") done.stationType ??= "shelter";
  // A waiting ticket placed without a priority is the most urgent one, as the "urgent" ticket of earlier rounds was.
  if (done.component === "teardrop-ticket-urgent") done.priority ??= "critical";
  return done;
}

/** The items of a loaded scene, with the old component names replaced, a cell's index, an area's outline and a waiting ticket's priority (critical) filled in where an older or hand-edited file left them out. */
export const completeLoaded = (items: SceneItem[], zoom: number): SceneItem[] =>
  items.map(renameLegacy).map((i) => ((i.component === "cell" && !i.cell) || (i.component.startsWith("area-") && !i.polygon) || (i.component === "teardrop-ticket-urgent" && !i.priority) ? completeItem(i, zoom) : i));

/** The items after one operation; an operation on an item that is not there changes nothing. */
export function applyOp(items: SceneItem[], op: SceneOp, zoom: number): SceneItem[] {
  switch (op.op) {
    case "place":
      return [...items.filter((i) => i.id !== op.item.id), completeItem(op.item, zoom)];
    case "delete":
      return items.filter((i) => i.id !== op.id);
    case "load":
      // The zoom of the scene's own view: the map has not flown there yet.
      return completeLoaded(op.scene.items, op.scene.view.zoom);
    case "view":
      return items;
    case "shape":
      return items.map((item) => (item.id === op.id && item.polygon ? { ...item, polygon: op.polygon, position: ringCentre(op.polygon) } : item));
    case "set":
      return items.map((item) => (item.id === op.id ? { ...item, ...op.fields } : item));
    case "move":
      return items.map((item) => {
        if (item.id !== op.id) return item;
        if (item.component === "cell") return completeItem({ ...item, position: op.position }, zoom);
        const [dx, dy] = [op.position[0] - item.position[0], op.position[1] - item.position[1]];
        return { ...item, position: op.position, ...(item.polygon ? { polygon: item.polygon.map(([x, y]) => [x + dx, y + dy] as LngLat) } : {}) };
      });
  }
}

/** The more urgent of two glows: critical over high over none. */
const worse = (a?: GlowLevel, b?: GlowLevel) => (a === "critical" || b === "critical" ? "critical" : (a ?? b));

/** What a teardrop clusters with: tickets with tickets, stations with stations. A building (and anything else) never clusters. */
const clusterKind = (i: SceneItem): ClusterItem["kind"] | null => (isTicket(i) ? "ticket" : i.component === "teardrop-station" ? "station" : null);

/**
 * A cluster index per kind, so that a ticket and a station at the very same point never share a disc (the app's marker layer, leaflet.markercluster, has one group for tickets and
 * one for stations). Within a kind: a cluster lies within 80 px (supercluster's radius, here at deck.gl's 512 px tiles) of its members, at every zoom; its colour is the kind's token,
 * the same as its icon's, or the admin's flat `solid` disc; its size is by count (under 10, under 100, more).
 */
export function clusterPoints(items: SceneItem[], zoom: number, appearance: "gradient" | "solid" = "gradient") {
  const clusters: ClusterItem[] = [];
  const single: SceneItem[] = [];
  for (const kind of ["ticket", "station"] as const) {
    const members = items.filter((i) => clusterKind(i) === kind);
    const index = new Supercluster<{ id: string; glow?: GlowLevel }, { glow?: GlowLevel }>({
      radius: 80,
      extent: 512,
      // Past the deepest zoom a map shows, so that points on one spot (a guest's tickets of one cell) are never split apart.
      maxZoom: 24,
      minPoints: 2,
      map: (p) => ({ glow: p.glow }),
      reduce: (total, p) => void (total.glow = worse(total.glow, p.glow)),
    });
    index.load(members.map((i) => ({ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: i.position }, properties: { id: i.id, glow: glowLevel(i) } })));
    const byId = new Map(members.map((i) => [i.id, i]));
    // Capped at maxZoom: supercluster groups nothing at its zoom maxZoom + 1, so deeper zooms would split a stack.
    for (const feature of index.getClusters([-180, -85, 180, 85], Math.min(Math.floor(zoom), 24))) {
      const p = feature.properties as { cluster?: boolean; cluster_id?: number; point_count?: number; glow?: GlowLevel; id?: string };
      if (p.cluster) {
        const count = p.point_count!;
        const titles = index.getLeaves(p.cluster_id!, TIP_MAX_TITLES).map((leaf) => byId.get(leaf.properties.id)?.label ?? "");
        clusters.push({ position: feature.geometry.coordinates as LngLat, count, kind, solid: appearance === "solid", glow: p.glow, tip: clusterTip(count, titles, kind) });
      } else single.push(byId.get(p.id!)!);
    }
  }
  return { clusters, single };
}

/** What hovering or tapping an item says, in one line: its name, and its status, station type or count. */
export function tipFor(i: SceneItem): Tip {
  const title = i.label ?? "";
  if (i.component === "teardrop-ticket-urgent" || i.component === "teardrop-ticket-in-progress") return { head: `${title} · ${TICKET_STATUS_WORD[i.component.slice(9) as keyof typeof TICKET_STATUS_WORD]}` };
  if (i.component === "teardrop-building") return { head: i.tickets ? `${title} · ${i.tickets} 件` : title };
  return { head: i.component === "teardrop-station" ? `${title} · ${stationTypeWord(i.stationType)}` : title };
}

/** What the overlay components draw for the placed items. */
export function itemsToOverlayData(items: SceneItem[], options: { selectedId?: string | null; zoom: number; clusterAppearance?: "gradient" | "solid"; guestView?: boolean; invalidId?: string | null; grid?: string[] | null; style?: OverlayStyle }): OverlayData {
  const { selectedId, zoom } = options;
  // A guest is not shown a ticket's point: its teardrop stands at the centre of its H3 cell, so tickets of one cell share a point and cluster together.
  const shown = options.guestView ? items.map((i) => (isTicket(i) ? { ...i, position: centreOf(latLngToCell(i.position[1], i.position[0], guestResolution(zoom))) } : i)) : items;
  const picked = (i: SceneItem) => i.id === selectedId;
  // The picked teardrop leaves its cluster, as in the app; in the guest view a picked ticket stays in its stack, which is never split.
  const apart = (i: SceneItem) => picked(i) && !(options.guestView && isTicket(i));
  const { clusters, single } = clusterPoints(shown.filter((i) => !apart(i)), zoom, options.clusterAppearance);
  const points = [...single, ...shown.filter((i) => clusterKind(i) && apart(i)), ...shown.filter((i) => i.component === "teardrop-building")];
  return {
    // A ticket cluster and a station cluster that would overlap are moved apart on the screen.
    // (In the guest view the tickets stay at their cell's centre, so only a station cluster gives way.)
    clusters: separateClusters(clusters, zoom, (c) => clusterDiameter(c, options.style ?? BUNDLED_STYLE), options.guestView ? "ticket" : undefined),
    teardrops: points.map((i): TeardropItem => ({ id: i.id, position: i.position, tip: tipFor(i), kind: i.component.slice(9) as TeardropItem["kind"], stationType: i.stationType, taskType: i.taskType, glow: glowLevel(i), count: i.tickets, selected: picked(i), dimmed: i.dimmed })),
    draftPoints: shown.filter((i) => i.component === "draft-point").map((i): DraftPointItem => ({ id: i.id, position: i.position })),
    areas: items
      .filter((i) => i.component.startsWith("area-"))
      .map((i): AreaItem => ({ id: i.id, polygon: i.polygon ?? [], kind: i.component === "area-hazard" ? "hazard" : i.component === "area-team" ? "team" : "mark", label: i.label ?? "", hidden: i.component === "area-mark-hidden", highlighted: picked(i), invalid: i.id === options.invalidId })),
    cells: items.filter((i) => i.component === "cell").map((i): CellItem => ({ id: i.id, cell: i.cell!, count: i.count ?? 0, urgent: i.urgent, selected: picked(i) })),
    grid: options.grid ?? undefined,
  };
}

// Pointer ↔ position. `x` and `y` are pixels from the map canvas's top left.
interface Projection {
  project(p: number[]): number[];
  unproject(p: number[]): number[];
}
/** Where a dropped component lands: the point under the pointer. */
export const pointerPosition = (vp: Projection, x: number, y: number) => vp.unproject([x, y]) as LngLat;
/** How far (in pixels) an item's point lies from the pointer when it is grabbed, so that it does not jump to the pointer. */
export const grabOffset = (vp: Projection, position: LngLat, x: number, y: number): [number, number] => {
  const [px, py] = vp.project(position);
  return [px - x, py - y];
};
/** Where a dragged item goes: the pointer's point, kept the same distance from it as when grabbed. */
export const draggedPosition = (vp: Projection, grab: [number, number], x: number, y: number) => vp.unproject([x + grab[0], y + grab[1]]) as LngLat;

/** The scene item behind a picked object (an icon's datum holds it as `item`, a polygon's or cell's datum is it). */
export const pickedId = (object: unknown): string | null => {
  const o = object as { id?: string; item?: { id?: string } } | null | undefined;
  return o?.item?.id ?? o?.id ?? null;
};
