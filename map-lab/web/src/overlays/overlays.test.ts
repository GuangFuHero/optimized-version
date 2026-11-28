import { describe, expect, it } from "vitest";
import { showsEdge } from "./areas.ts";
import { glowOpacity, withGlowPhase } from "./glow.ts";
import { BUNDLED_STYLE, createOverlayLayers, getIn, setIn } from "./index.ts";
import { SAMPLES, sampleProjector } from "./samples.ts";
import { textWidth } from "./sprite.ts";
import { clusterTip, tipText, type Tip } from "./tooltip.ts";

const at = sampleProjector();
const decoded = (url: string) => decodeURIComponent(url);
type Props = Record<string, any>;
const layerNamed = (layers: { id: string; props: unknown }[], id: string) => layers.find((l) => l.id === id)!.props as Props;
const spritesOf = (layers: { id: string; props: unknown }[], id: string): Props[] => layerNamed(layers, id).data.map((d: Props) => d.sprite);

describe("the overlay style file", () => {
  it("has an entry for every component", () => {
    expect(Object.keys(BUNDLED_STYLE)).toEqual(["version", "font", "shadow", "pin", "building", "teardrop", "draftPoint", "cluster", "area", "cell", "areaEdit", "glow", "tooltip"]);
  });
  it("reads and replaces a value by its path without touching the original", () => {
    const changed = setIn(BUNDLED_STYLE, "tooltip.titleSize", 20);
    expect(getIn(changed, "tooltip.titleSize")).toBe(20);
    expect(getIn(BUNDLED_STYLE, "tooltip.titleSize")).toBe(14);
    expect(changed.pin.size).toBe(BUNDLED_STYLE.pin.size);
  });
});

describe("every component builds layers from the style", () => {
  it.each(Object.keys(SAMPLES) as (keyof typeof SAMPLES)[])("%s", (group) => {
    const layers = createOverlayLayers(SAMPLES[group](at), BUNDLED_STYLE);
    for (const layer of layers) expect(layer.props.data, layer.id).toBeDefined();
    const filled = layers.filter((l) => (l.props.data as unknown[]).length > 0);
    expect(filled.length).toBeGreaterThan(0);
  });
});

describe("the controls change the built layers", () => {
  it("colour: a pin's fill is in its icon", () => {
    const layers = createOverlayLayers(SAMPLES.pins(at), setIn(BUNDLED_STYLE, "pin.ticket.fill", "#00FF00"));
    expect(decoded(spritesOf(layers, "overlay-pins")[0].url)).toContain("#00FF00");
  });
  it("colour: a teardrop's colour comes from the style's colour table", () => {
    const layers = createOverlayLayers(SAMPLES.teardrops(at), setIn(BUNDLED_STYLE, "teardrop.colors.priority.critical", "#00FF00"));
    const dot = spritesOf(layers, "overlay-teardrops")[6];
    expect(decoded(dot.url)).toContain("#00FF00");
  });
  it("size: the pin's icon grows with pin.size", () => {
    const small = spritesOf(createOverlayLayers(SAMPLES.pins(at), BUNDLED_STYLE), "overlay-pins")[0].size;
    const big = spritesOf(createOverlayLayers(SAMPLES.pins(at), setIn(BUNDLED_STYLE, "pin.size", 60)), "overlay-pins")[0].size;
    expect(big - small).toBe(24);
  });
  it("alpha: a cell's fill takes cell.fillAlpha", () => {
    const layers = createOverlayLayers(SAMPLES.cells(at), setIn(BUNDLED_STYLE, "cell.fillAlpha", 0.5));
    const { data, getFillColor } = layerNamed(layers, "overlay-cells");
    expect(getFillColor(data.find((c: Props) => !c.selected))[3]).toBe(128);
  });
  it("width and dash: the picked zone's edge width and the hidden zone's dash", () => {
    const style = setIn(setIn(BUNDLED_STYLE, "area.team.highlightedWidth", 7), "area.hidden.dash", [3, 3]);
    const props = layerNamed(createOverlayLayers(SAMPLES.areas(at), style), "overlay-zones");
    const picked = props.data.find((i: Props) => i.kind === "team" && i.highlighted);
    const hiddenMark = props.data.find((i: Props) => i.hidden);
    expect(props.getLineWidth(picked)).toBe(7);
    expect(props.getDashArray(hiddenMark)).toEqual([3, 3]);
    expect(props.getDashArray(picked)).toEqual([0, 0]);
  });
  it("sample text and counts: a title is in the pin's tooltip and a count in the building's card", () => {
    const data = SAMPLES.pins(at);
    data.pins![0].tip = { head: "試試看 · 待處理" };
    data.buildings![0].tickets = 77;
    const layers = createOverlayLayers(data, BUNDLED_STYLE);
    expect(layerNamed(layers, "overlay-pins").data[0].item.tip.head).toBe("試試看 · 待處理");
    expect(decoded(spritesOf(layers, "overlay-buildings")[0].url)).toContain("77 件");
  });
});

describe("no text on pins and building cards", () => {
  it("draws no label layer at all", () => {
    const ids = createOverlayLayers(SAMPLES.pins(at), BUNDLED_STYLE).map((l) => l.id);
    expect(ids.filter((id) => /pin|building/.test(id) && id.includes("label"))).toEqual([]);
  });
  it("the building's count is shown or hidden by building.showCount", () => {
    const withCount = createOverlayLayers(SAMPLES.pins(at), BUNDLED_STYLE);
    expect(decoded(spritesOf(withCount, "overlay-buildings")[0].url)).toContain("3 件");
    expect(decoded(spritesOf(withCount, "overlay-buildings")[1].url)).not.toContain("<text");
    const without = createOverlayLayers(SAMPLES.pins(at), setIn(BUNDLED_STYLE, "building.showCount", false));
    for (const sprite of spritesOf(without, "overlay-buildings")) expect(decoded(sprite.url)).not.toMatch(/件|看各樓層|<text/);
  });
  it("the tooltip of a pin is its name and status or station type, a building's its count", () => {
    const layers = createOverlayLayers(SAMPLES.pins(at), BUNDLED_STYLE);
    const tips = layerNamed(layers, "overlay-pins").data.map((d: Props) => d.item.tip);
    expect(tips[0]).toEqual({ head: "三樓需要輪椅協助 · 待處理" });
    expect(tips[1]).toEqual({ head: "清運淤泥 · 處理中" });
    expect(tips[2]).toEqual({ head: "光復國小收容所 · 避難" });
    expect(layerNamed(layers, "overlay-buildings").data[0].item.tip).toEqual({ head: "大馬路 12 號 · 3 件" });
  });
});

describe("area boundary lines", () => {
  it("shows a line only for a picked area, a self-crossing one and a hidden 標示區", () => {
    expect(showsEdge({ polygon: [], kind: "team", label: "" })).toBe(false);
    expect(showsEdge({ polygon: [], kind: "hazard", label: "", dimmed: true })).toBe(false);
    expect(showsEdge({ polygon: [], kind: "team", label: "", highlighted: true })).toBe(true);
    expect(showsEdge({ polygon: [], kind: "mark", label: "", hidden: true })).toBe(true);
    expect(showsEdge({ polygon: [], kind: "hazard", label: "", invalid: true })).toBe(true);
  });
  it("the layers draw width 0 for the others", () => {
    const layers = createOverlayLayers(SAMPLES.areas(at), BUNDLED_STYLE);
    const zones = layerNamed(layers, "overlay-zones");
    const hazard = layerNamed(layers, "overlay-hazard");
    for (const item of [...zones.data, ...hazard.data]) {
      const layer = item.kind === "hazard" ? hazard : zones;
      expect(layer.getLineWidth(item) > 0).toBe(!!(item.highlighted || item.hidden));
    }
  });
});

describe("the urgent glow", () => {
  const glowData = (layers: { id: string; props: unknown }[]) => layerNamed(layers, "overlay-glow").data as Props[];
  it("is behind an urgent ticket's pin and no other", () => {
    const layers = createOverlayLayers(SAMPLES.pins(at), BUNDLED_STYLE);
    const urgent = layerNamed(layers, "overlay-pins").data.filter((d: Props) => d.item.kind === "ticket-urgent");
    expect(glowData(layers)).toHaveLength(urgent.length);
    expect(layers.findIndex((l) => l.id === "overlay-glow")).toBeLessThan(layers.findIndex((l) => l.id === "overlay-pins"));
  });
  it("is behind a cluster that holds an urgent ticket, when glow.clusters is on", () => {
    const sample = SAMPLES.clusters(at);
    const urgentClusters = sample.clusters!.filter((c) => c.urgent).length;
    expect(urgentClusters).toBeGreaterThan(0);
    expect(glowData(createOverlayLayers(sample, BUNDLED_STYLE))).toHaveLength(urgentClusters);
    expect(glowData(createOverlayLayers(sample, setIn(BUNDLED_STYLE, "glow.clusters", false)))).toHaveLength(0);
  });
  it("takes its colour and size from the style", () => {
    const small = glowData(createOverlayLayers(SAMPLES.pins(at), setIn(BUNDLED_STYLE, "glow.size", 4)))[0].sprite;
    const big = glowData(createOverlayLayers(SAMPLES.pins(at), setIn(setIn(BUNDLED_STYLE, "glow.size", 20), "glow.color", "#00FF00")))[0].sprite;
    expect(big.size).toBeGreaterThan(small.size);
    expect(decoded(big.url)).toContain("#00FF00");
  });
  it("surrounds a selected pin's ring, which is bigger than the pin", () => {
    const radius = (selected: boolean) => {
      const sample = { pins: [{ position: [0, 0] as [number, number], kind: "ticket-urgent" as const, selected }] };
      return glowData(createOverlayLayers(sample, BUNDLED_STYLE))[0].sprite.size;
    };
    expect(radius(true)).toBeGreaterThan(radius(false));
  });
  it("is steady without the pulse and between glow.minOpacity and 1 with it", () => {
    expect(glowOpacity(BUNDLED_STYLE, 0.3)).toBe(1);
    const pulsing = setIn(BUNDLED_STYLE, "glow.pulse", true);
    const seen = [0, 0.25, 0.5, 0.75].map((phase) => glowOpacity(pulsing, phase));
    expect(Math.max(...seen)).toBeCloseTo(1);
    expect(Math.min(...seen)).toBeCloseTo(BUNDLED_STYLE.glow.minOpacity);
    const layers = createOverlayLayers(SAMPLES.pins(at), pulsing);
    expect(withGlowPhase(layers, pulsing, 0.5).find((l) => l.id === "overlay-glow")!.props.opacity).toBeCloseTo(BUNDLED_STYLE.glow.minOpacity);
    // Only the glow layer is cloned; with the pulse off nothing is.
    expect(withGlowPhase(layers, pulsing, 0.5).filter((l, i) => l !== layers[i]).map((l) => l.id)).toEqual(["overlay-glow"]);
    const steady = createOverlayLayers(SAMPLES.pins(at), BUNDLED_STYLE);
    expect(withGlowPhase(steady, BUNDLED_STYLE, 0.5)).toBe(steady);
  });
});

describe("the one-line tooltip text", () => {
  const fit = (tip: Tip, max: number) => tipText(tip, max, 14, 700);
  it("is a pin's title and status, whole, when it fits", () => {
    expect(fit({ head: "清運淤泥 · 處理中" }, 400)).toBe("清運淤泥 · 處理中");
  });
  it("cuts a line that is too long with 「…」 and never makes it longer than the width", () => {
    const long = { head: "這是一個很長很長很長很長很長很長的任務單標題 · 處理中" };
    const line = fit(long, 200);
    expect(line.endsWith("…")).toBe(true);
    expect(textWidth(line, 14, 700)).toBeLessThanOrEqual(200);
    expect(line.length).toBeLessThan(long.head.length);
  });
  it("lists as many whole titles of a stack as fit, then 「…」", () => {
    const tip = clusterTip(5, ["任務單 09", "任務單 10", "任務單 11", "任務單 12", "任務單 13"]);
    expect(fit(tip, 2000)).toBe("5 張 · 任務單 09、任務單 10、任務單 11、任務單 12、任務單 13");
    const some = fit(tip, 250);
    expect(some).toMatch(/^5 張 · 任務單 09、任務單 10.*…$/);
    expect(some).not.toContain("任務單 13");
    expect(textWidth(some, 14, 700)).toBeLessThanOrEqual(250);
  });
  it("shows 「…」 after all the listed titles when the cluster has more members than titles", () => {
    expect(fit(clusterTip(12, ["甲", "乙"]), 2000)).toBe("12 張 · 甲、乙…");
  });
  it("cuts the first title when not even one fits", () => {
    expect(fit(clusterTip(3, ["一個非常非常非常長的標題"]), 90).endsWith("…")).toBe(true);
  });
});
