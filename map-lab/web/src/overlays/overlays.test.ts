import { describe, expect, it } from "vitest";
import { BUNDLED_STYLE, createOverlayLayers, getIn, setIn } from "./index.ts";
import { allSamples, SAMPLES, sampleProjector } from "./samples.ts";

const at = sampleProjector();
const decoded = (url: string) => decodeURIComponent(url);
type Props = Record<string, any>;
const layerNamed = (layers: { id: string; props: unknown }[], id: string) => layers.find((l) => l.id === id)!.props as Props;
const spritesOf = (layers: { id: string; props: unknown }[], id: string): Props[] => layerNamed(layers, id).data.map((d: Props) => d.sprite);

describe("the overlay style file", () => {
  it("has an entry for every component", () => {
    expect(Object.keys(BUNDLED_STYLE)).toEqual(["version", "font", "shadow", "pin", "building", "teardrop", "draftPoint", "cluster", "area", "cell", "areaEdit"]);
  });
  it("reads and replaces a value by its path without touching the original", () => {
    const changed = setIn(BUNDLED_STYLE, "pin.label.textSize", 20);
    expect(getIn(changed, "pin.label.textSize")).toBe(20);
    expect(getIn(BUNDLED_STYLE, "pin.label.textSize")).toBe(13);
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
  it("all the groups together, each layer once", () => {
    const ids = createOverlayLayers(allSamples(at), BUNDLED_STYLE).map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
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
  it("width and dash: the zones' edge width and the hidden zone's dash", () => {
    const style = setIn(setIn(BUNDLED_STYLE, "area.team.edgeWidth", 6), "area.hidden.dash", [3, 3]);
    const props = layerNamed(createOverlayLayers(SAMPLES.areas(at), style), "overlay-zones");
    const [team, , hiddenMark] = props.data.filter((i: Props) => i.kind === "team").concat(props.data.filter((i: Props) => i.hidden));
    expect(props.getLineWidth(team)).toBe(6);
    expect(props.getDashArray(hiddenMark)).toEqual([3, 3]);
    expect(props.getDashArray(team)).toEqual([0, 0]);
  });
  it("sample text and counts: a label and a count are in the drawn layers", () => {
    const data = SAMPLES.pins(at);
    data.pins![0].label = "試試看";
    data.buildings![0].tickets = 77;
    const layers = createOverlayLayers(data, BUNDLED_STYLE);
    expect(layerNamed(layers, "overlay-pin-labels").data[0].text).toBe("試試看");
    expect(decoded(spritesOf(layers, "overlay-buildings")[0].url)).toContain("77 件");
  });
  it("text size: the labels follow pin.label.textSize", () => {
    const layers = createOverlayLayers(SAMPLES.pins(at), setIn(BUNDLED_STYLE, "pin.label.textSize", 20));
    expect(layerNamed(layers, "overlay-pin-labels").getSize).toBe(20);
  });
});
