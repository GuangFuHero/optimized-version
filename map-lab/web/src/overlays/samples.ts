import { WebMercatorViewport } from "@deck.gl/core";
import { gridDisk, latLngToCell } from "h3-js";
import type { OverlayData } from "./index.ts";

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

export const SAMPLES = {
  pins: (at: At): OverlayData => ({
    pins: [
      { position: at(-300, -60), kind: "ticket-urgent", label: "三樓需要輪椅協助" },
      { position: at(-150, -60), kind: "ticket-in-progress", label: "清運淤泥" },
      { position: at(0, -60), kind: "station", stationType: "shelter", label: "光復國小收容所" },
      { position: at(150, -60), kind: "station", stationType: "water", label: "供水站" },
      { position: at(300, -60), kind: "ticket-urgent", label: "選取中的任務單", selected: true },
      { position: at(-300, 120), kind: "station", stationType: "medical", label: "醫療站" },
      { position: at(-150, 120), kind: "station", stationType: "shower", label: "沐浴站" },
      { position: at(0, 120), kind: "station", stationType: "supply", label: "物資站" },
      { position: at(150, 120), kind: "ticket-in-progress", label: "這是一個很長很長很長很長的任務單標題會被截斷" },
      { position: at(300, 120), kind: "station", stationType: "power", label: "供電站", selected: true },
    ],
    buildings: [
      { position: at(-300, 230), tickets: 3, label: "大馬路 12 號" },
      { position: at(-100, 230), tickets: 0, label: "社區活動中心" },
    ],
  }),
  teardrops: (at: At): OverlayData => ({
    teardrops: (["drop", "square", "dot", "station"] as const).flatMap((shape, row) =>
      [{}, { dimmed: true }, { selected: true }].map((state, col) => ({
        position: at(-260 + col * 130, -140 + row * 90),
        shape,
        color: { drop: "stationType.shelter", square: "priority.high", dot: "priority.critical", station: "stationType.water" }[shape],
        stationType: STATION_TYPES[(row + col) % STATION_TYPES.length],
        ...state,
      })),
    ),
    draftPoints: [{ position: at(220, 0) }],
  }),
  clusters: (at: At): OverlayData => ({
    clusters: (["ticket", "station", "solid"] as const).flatMap((tone, row) =>
      [4, 27, 134].map((count, col) => ({ position: at(-200 + col * 200, -130 + row * 130), count, tone })),
    ),
  }),
  areas: (at: At): OverlayData => {
    const box = (x: number, y: number, w: number, h: number): [number, number][] => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h), at(x, y)];
    return {
      areas: [
        { kind: "hazard", label: "危險區 · 淹水", polygon: box(-420, -220, 260, 200) },
        { kind: "hazard", label: "危險區 · 淡化", dimmed: true, polygon: box(-420, 40, 260, 170) },
        { kind: "team", label: "責任區 A 組", polygon: box(-120, -220, 260, 200) },
        { kind: "team", label: "責任區 B 組（選取）", highlighted: true, polygon: box(-120, 40, 260, 170) },
        { kind: "mark", label: "標示區 · 集合點", polygon: box(180, -220, 240, 200) },
        { kind: "mark", label: "標示區 · 未公開", hidden: true, polygon: box(180, 40, 240, 170) },
      ],
    };
  },
  cells: (at: At): OverlayData => {
    const [lng, lat] = at(0, 0);
    const [first, ...ring] = gridDisk(latLngToCell(lat, lng, 10), 1);
    const counts = [12, 3, 27, 1, 8, 105, 5];
    return { cells: [first, ...ring].map((cell, i) => ({ cell, count: counts[i], urgent: i === 2 || i === 5, selected: i === 1 })) };
  },
};

/** The six sample groups on a grid of boards one stage apart (3 wide), for map-lab's sample switch: the middle of the top row is the pins board, at `SAMPLE_VIEW`. */
export function allSamples(at: At): OverlayData {
  const merged: Record<string, unknown[]> = {};
  Object.values(SAMPLES).forEach((make, i) => {
    const part = make((dx, dy) => at(dx + ((i % 3) - 1) * SAMPLE_SIZE.width, dy + Math.floor(i / 3) * SAMPLE_SIZE.height));
    for (const [key, list] of Object.entries(part)) merged[key] = [...(merged[key] ?? []), ...(list as unknown[])];
  });
  return merged as OverlayData;
}
