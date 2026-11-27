import { WebMercatorViewport } from "@deck.gl/core";
import { gridDisk, latLngToCell } from "h3-js";
import type { OverlayData } from "./index.ts";
import { itemsToOverlayData, type SceneItem } from "./scene.ts";
import { clusterTip } from "./tooltip.ts";

/** Where the made-up samples lie, and how the stories and map-lab are looking at them (Guangfu). */
export const SAMPLE_VIEW = { longitude: 121.4099, latitude: 23.6446, zoom: 16.5 };
export const SAMPLE_SIZE = { width: 960, height: 540 };

/** Pixel offsets from the middle of the sample view, as longitude and latitude. */
export type At = (dx: number, dy: number) => [number, number];

export function sampleProjector(view = SAMPLE_VIEW, size = SAMPLE_SIZE): At {
  const viewport = new WebMercatorViewport({ ...view, ...size });
  return (dx, dy) => viewport.unproject([size.width / 2 + dx, size.height / 2 + dy]) as [number, number];
}

const STATION_TYPES = ["water", "shelter", "medical", "shower", "supply", "power"];

/** A caption under a sample, naming its state; drawn by the stories only. */
export interface Caption {
  position: [number, number];
  text: string;
}
export type SampleData = OverlayData & { captions?: Caption[] };

const ZOOM = SAMPLE_VIEW.zoom;
/** A caption a little below the sample's point. */
const under = (at: At, x: number, y: number, text: string, drop = 16): Caption => ({ position: at(x, y + drop), text });

export const SAMPLES = {
  pins: (at: At): SampleData => {
    const pin = (id: string, component: SceneItem["component"], x: number, y: number, label: string, extra: Partial<SceneItem> = {}): SceneItem => ({ id, component, position: at(x, y), label, ...extra });
    const items: SceneItem[] = [
      pin("a", "pin-ticket-urgent", -300, -60, "三樓需要輪椅協助"),
      pin("b", "pin-ticket-in-progress", -150, -60, "清運淤泥"),
      pin("c", "pin-station", 0, -60, "光復國小收容所", { stationType: "shelter" }),
      pin("d", "pin-station", 150, -60, "供水站", { stationType: "water" }),
      pin("e", "pin-ticket-urgent", 300, -60, "選取中的任務單"),
      pin("f", "pin-station", -300, 120, "醫療站", { stationType: "medical" }),
      pin("g", "pin-station", -150, 120, "沐浴站", { stationType: "shower" }),
      pin("h", "pin-station", 0, 120, "物資站", { stationType: "supply" }),
      pin("i", "pin-ticket-in-progress", 150, 120, "這是一個很長很長很長很長的任務單標題"),
      pin("j", "pin-station", 300, 120, "供電站", { stationType: "power" }),
      { id: "k", component: "building", position: at(-300, 230), label: "大馬路 12 號", tickets: 3 },
      { id: "l", component: "building", position: at(-100, 230), label: "社區活動中心", tickets: 0 },
    ];
    const data = itemsToOverlayData(items, { zoom: ZOOM, selectedId: "e" });
    for (const p of data.pins!) if (p.id === "j") p.selected = true;
    return {
      ...data,
      captions: [
        under(at, -300, -60, "ticket · urgent (glows)"),
        under(at, -150, -60, "ticket · in progress"),
        under(at, 0, -60, "station · 避難"),
        under(at, 150, -60, "station · 加水"),
        under(at, 300, -60, "ticket · urgent, selected"),
        under(at, -300, 120, "station · 醫療"),
        under(at, -150, 120, "station · 洗澡"),
        under(at, 0, 120, "station · 物資"),
        under(at, 150, 120, "ticket · in progress"),
        under(at, 300, 120, "station · 發電, selected"),
        under(at, -300, 230, "building card · 3 件", 12),
        under(at, -100, 230, "building card · no tickets", 12),
      ],
    };
  },
  teardrops: (at: At): SampleData => {
    const shapes = ["drop", "square", "dot", "station"] as const;
    const states = [{ name: "normal" }, { name: "dimmed", dimmed: true }, { name: "selected", selected: true }];
    const colors = { drop: "stationType.shelter", square: "priority.high", dot: "priority.critical", station: "stationSquare" };
    return {
      teardrops: shapes.flatMap((shape, row) =>
        states.map(({ name: _name, ...state }, col) => ({
          position: at(-260 + col * 130, -140 + row * 90),
          shape,
          color: colors[shape],
          stationType: STATION_TYPES[(row + col) % STATION_TYPES.length],
          tip: { title: `${shape}`, lines: [] },
          ...state,
        })),
      ),
      draftPoints: [{ position: at(220, 0) }],
      captions: [
        ...shapes.flatMap((shape, row) => states.map(({ name }, col) => under(at, -260 + col * 130, -140 + row * 90, `${shape} · ${name}`))),
        under(at, 220, 0, "draft point", 30),
      ],
    };
  },
  clusters: (at: At): SampleData => {
    const titles = ["三樓需要輪椅協助", "清運淤泥", "供水站", "光復國小收容所"];
    const tones = ["ticket", "station", "solid"] as const;
    const counts = [4, 27, 134];
    return {
      clusters: tones.flatMap((tone, row) =>
        counts.map((count, col) => ({ position: at(-200 + col * 200, -130 + row * 130), count, tone, urgent: col === 1 && tone !== "station", tip: clusterTip(count, titles) })),
      ),
      captions: tones.flatMap((tone, row) => counts.map((count, col) => under(at, -200 + col * 200, -130 + row * 130, `${tone} cluster · ${count}${col === 1 && tone !== "station" ? " · urgent inside (glows)" : ""}`, 44))),
    };
  },
  areas: (at: At): SampleData => {
    const box = (x: number, y: number, w: number, h: number): [number, number][] => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h), at(x, y)];
    return {
      areas: [
        { kind: "hazard", label: "危險區 · 淹水", polygon: box(-420, -220, 260, 200) },
        { kind: "hazard", label: "危險區 · 淡化", dimmed: true, polygon: box(-420, 40, 260, 170) },
        { kind: "team", label: "責任區 A 組", polygon: box(-120, -220, 260, 200) },
        { kind: "team", label: "責任區 B 組", highlighted: true, polygon: box(-120, 40, 260, 170) },
        { kind: "mark", label: "標示區 · 集合點", polygon: box(180, -220, 240, 200) },
        { kind: "mark", label: "標示區 · 未公開", hidden: true, polygon: box(180, 40, 240, 170) },
      ],
      captions: [
        under(at, -290, -20, "危險區 · no line", 12),
        under(at, -290, 210, "危險區 · dimmed", 12),
        under(at, 10, -20, "責任區 · no line", 12),
        under(at, 10, 210, "責任區 · selected (line)", 12),
        under(at, 300, -20, "標示區 · no line", 12),
        under(at, 300, 210, "標示區 · hidden (dashed)", 12),
      ],
    };
  },
  cells: (at: At): SampleData => {
    const [lng, lat] = at(0, 0);
    const [first, ...ring] = gridDisk(latLngToCell(lat, lng, 10), 1);
    const counts = [12, 3, 27, 1, 8, 105, 5];
    return {
      cells: [first, ...ring].map((cell, i) => ({ cell, count: counts[i], urgent: i === 2 || i === 5, selected: i === 1 })),
      captions: [under(at, 0, 180, "H3 cell 「N 求助」: normal, urgent (red) and selected (heavier). Not used on the public site", 0)],
    };
  },
};
