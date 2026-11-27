import type { TerrainState } from "./elevation.ts";
import type { GpuReport } from "./gpu.ts";
import type { View } from "./hash.ts";
import type { LayerRow } from "./layers.ts";
import type { SceneItem } from "./overlays/scene.ts";
import type { Problem } from "./problems.ts";

// The layout switches to its phone form at this width; see the media query in app.css.
export const PHONE_MAX_WIDTH = 700;

export interface SidebarState {
  /** The active preset's name. */
  style: string | null;
  /** The editor's full text, even when unsaved or invalid. */
  editorText: string;
  problems: Problem[];
  buildingSource: string | null;
  layers: Record<string, boolean>;
  /** The editor text differs from the text last loaded or saved. */
  dirty: boolean;
}

export interface MapState {
  view: View;
  /** The graphics API in use, taken from the created device; `gpu` also holds what was asked for and why it differs. */
  backend: string | null;
  gpu: GpuReport | null;
  terrain: TerrainState;
  sampleAreas: boolean;
  contours: boolean;
}

export interface Environment {
  canvas: { width: number; height: number; devicePixelRatio: number };
  windowWidth: number;
  clientId: string;
  now: Date;
}

export type LiveState = SidebarState &
  MapState & {
    /** The overlay items placed on the map (see overlays/scene.ts). */
    scene?: { items: SceneItem[]; selectedId: string | null; clusterAppearance: "gradient" | "solid"; guestView: boolean; h3Grid: boolean };
    canvas: Environment["canvas"];
    device: "phone" | "desktop";
    clientId: string;
    sentAt: string;
  };

/** A random id for this tab; `crypto.randomUUID` does not exist on a page served over plain http from a LAN address. */
export function newClientId(random: Pick<Crypto, "getRandomValues"> = crypto): string {
  return Array.from(random.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function deviceLabel(windowWidth: number): "phone" | "desktop" {
  return windowWidth <= PHONE_MAX_WIDTH ? "phone" : "desktop";
}

export function layerVisibility(rows: LayerRow[]): Record<string, boolean> {
  return Object.fromEntries(rows.map((row) => [row.id, row.visible]));
}

export function buildState(sidebar: SidebarState, map: MapState, env: Environment): LiveState {
  const { zoom, latitude, longitude, bearing, pitch } = map.view;
  return {
    view: { zoom, latitude, longitude, bearing, pitch },
    style: sidebar.style,
    editorText: sidebar.editorText,
    problems: sidebar.problems,
    buildingSource: sidebar.buildingSource,
    layers: sidebar.layers,
    backend: map.backend,
    gpu: map.gpu,
    terrain: map.terrain,
    sampleAreas: map.sampleAreas,
    contours: map.contours,
    canvas: env.canvas,
    device: deviceLabel(env.windowWidth),
    dirty: sidebar.dirty,
    clientId: env.clientId,
    sentAt: env.now.toISOString(),
  };
}

/** Reads `state.json` (a state) or a snapshot's `.json` (`{state, note, serverTime}`); the note is empty for the former. */
export function parseStateFile(raw: unknown): { state: LiveState; note: string } {
  const record = raw as { state?: unknown; note?: unknown } | null;
  const isRecord = typeof record === "object" && record !== null && "state" in record;
  const state = (isRecord ? record.state : raw) as LiveState | null;
  if (typeof state !== "object" || state === null || typeof state.view !== "object" || typeof state.editorText !== "string") {
    throw new Error("not a live state or a snapshot record: it has no view and editorText");
  }
  return { state, note: isRecord && typeof record.note === "string" ? record.note : "" };
}
