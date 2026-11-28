import type { ArgTypes } from "@storybook/react-vite";
import { MapView, WebMercatorViewport } from "@deck.gl/core";
import { TextLayer } from "@deck.gl/layers";
import DeckGL from "@deck.gl/react";
import { useEffect, useMemo, useState } from "react";
import type { Control } from "../controls.ts";
import { basemapOf, BUNDLED_STYLE, createOverlayLayers, getIn, loadOverlayStyle, saveOverlayStyle, setIn, withBasemap, type OverlayStyle } from "../index.ts";
import { SAMPLE_SIZE, SAMPLE_VIEW, sampleProjector, type At, type SampleData } from "../samples.ts";
import { withGlowPhase } from "../glow.ts";
import { useGlowPhase } from "../useGlowPhase.ts";
import { OverlayTooltip } from "../Tooltip.tsx";
import { findTip } from "../tooltip.ts";
import { useTooltip } from "../useTooltip.tsx";
import dark from "./backdrops/dark.jpg";
import light from "./backdrops/light.jpg";
import satellite from "./backdrops/satellite.jpg";

const BACKDROPS: Record<string, string | undefined> = { light, dark, satellite, none: undefined };
const view = new MapView({ id: "stage" });

/** A control is a style value (`teardrop.drop.size`) or, with the `sample.` prefix, a word or number in the sample data. Storybook args cannot carry dots, so they are written with `__`. */
export const argName = (path: string) => path.replace(/\./g, "__");
export const argPath = (name: string) => name.replace(/__/g, ".");

/** Storybook's controls for a list of shared controls (the lab's panel reads the same list). */
export function argTypesOf(list: Control[]): ArgTypes {
  return Object.fromEntries(
    list.map((c) => [argName(c.path), { name: c.path, table: { category: /^(dark|satellite)\./.exec(c.path)?.[1] ?? "light" }, control: c.type === "number" ? { type: "number", min: c.min, max: c.max, step: c.step } : c.type === "bool" ? "boolean" : c.type }]),
  );
}

/** The value a control shows: the bundled one, or for a `dark.`/`satellite.` twin the value that map has (its own, or the one it inherits when the part does not name it). */
function bundled(path: string) {
  const part = /^(dark|satellite)\.(.*)/.exec(path);
  return part ? getIn(withBasemap(BUNDLED_STYLE, part[1] as "dark" | "satellite"), part[2]) : getIn(BUNDLED_STYLE, path);
}

/** The args a story starts with: the bundled value of every control (`sample.` ones from `samples`). */
export function defaultArgs(controls: ArgTypes, samples: Record<string, unknown> = {}) {
  return Object.fromEntries(Object.keys(controls).map((name) => [name, argPath(name).startsWith("sample.") ? samples[argPath(name)] : bundled(argPath(name))]));
}

/** The saved style with the controls the person has moved (args that differ from the initial ones) applied. */
export function withControls(saved: OverlayStyle, args: Record<string, unknown>, initial: Record<string, unknown>): OverlayStyle {
  let style = saved;
  for (const [name, value] of Object.entries(args)) {
    const path = argPath(name);
    if (!path.startsWith("sample.") && JSON.stringify(value) !== JSON.stringify(initial[name])) style = setIn(style, path, value);
  }
  return style;
}

interface Props {
  args: Record<string, unknown>;
  initialArgs: Record<string, unknown>;
  backdrop: string;
  data: (at: At, samples: Record<string, unknown>) => SampleData;
  /** Where the component is used in the app and what decides its look. */
  description?: string;
}

/** The sentence the icon stories end their description with: on a dark or satellite crop the light controls do not move a setting that part of the style names. */
export const DARK_NOTE = ` On a dark or satellite crop (those backdrops, and their parts of "all") a control whose setting the style's dark or satellite part also names (the rings, the glow sizes, the kind colours) does not move anything, because the controls edit the light settings: tune the dark values on the Design tokens page and, with the dark or satellite style active, in map-lab's panel. The Ticket story is the exception for the glow: its "dark" and "satellite" control groups edit that part's glow (a setting the part does not name shows the value it inherits from the saved file, not from unsaved light edits, and moving it writes it into the part).`;

/** The backdrops "all" shows side by side. */
const ALL_BACKDROPS = ["light", "dark", "satellite"];

/** The sample drawn by the shared code in a deck.gl view over one basemap crop; on the dark and the satellite one that part of the style is laid over it. */
function Canvas({ edited, sample, backdrop, touch }: { edited: OverlayStyle; sample: SampleData; backdrop: string; touch: boolean }) {
  const style = useMemo(() => withBasemap(edited, basemapOf(backdrop)), [edited, backdrop]);
  const glowPhase = useGlowPhase(style);
  const built = useMemo(
    () => [
      ...createOverlayLayers(sample, style),
      // The caption under each sample names its state; the stories draw them, the app does not.
      new TextLayer({ id: "captions", data: sample.captions ?? [], getPosition: (c) => c.position, getText: (c) => c.text, getSize: 11, getColor: [51, 65, 85], getTextAnchor: "middle", getAlignmentBaseline: "top", fontFamily: style.font.family, characterSet: "auto", background: true, getBackgroundColor: [255, 255, 255, 215], backgroundPadding: [4, 2] }),
    ],
    [sample, style],
  );
  const layers = useMemo(() => withGlowPhase(built, style, glowPhase), [built, style, glowPhase]);
  // The tooltip of what the pointer is over, or with touch mode on of what was tapped: the same box as in map-lab.
  const viewport = useMemo(() => new WebMercatorViewport({ ...SAMPLE_VIEW, ...SAMPLE_SIZE }), []);
  const tooltip = useTooltip({ data: sample, style, project: (position) => viewport.project(position), touchMode: touch });
  const image = BACKDROPS[backdrop];
  return (
    <div data-stage data-backdrop={backdrop} style={{ position: "relative", flex: "none", width: SAMPLE_SIZE.width, height: SAMPLE_SIZE.height, background: image ? `url(${image}) center/cover` : "#e5e5e5" }}>
      <DeckGL views={view} viewState={{ ...SAMPLE_VIEW }} controller={false} layers={layers} style={{ position: "absolute", inset: "0" }} onHover={tooltip.onHover} onClick={tooltip.onClick} />
      {tooltip.element}
      {(sample.tipKeys ?? []).map((key) => {
        // The tooltips a story shows all the time, to name the hover state.
        const found = findTip(sample, key, style);
        const xy = found && viewport.project(found.position);
        return found && xy ? <OverlayTooltip key={key} tip={found.tip} x={xy[0]} y={xy[1] - found.lift} style={style} /> : null;
      })}
    </div>
  );
}

/** The overlays on the chosen backdrop (or, with "all", on light, dark and satellite side by side), with the controls' edits applied and a Save button. */
export function Stage({ args, initialArgs, backdrop, data, description }: Props) {
  const [saved, setSaved] = useState<OverlayStyle>(BUNDLED_STYLE);
  const [status, setStatus] = useState("");
  // The args the file already has: a control only counts as moved when it differs from these, and a save makes the saved args the new ones.
  const [baseline, setBaseline] = useState(initialArgs);
  useEffect(() => void loadOverlayStyle().then(setSaved), []);
  const edited = useMemo(() => withControls(saved, args, baseline), [saved, args, baseline]);
  const samples = Object.fromEntries(Object.entries(args).filter(([name]) => argPath(name).startsWith("sample.")).map(([name, v]) => [argPath(name), v]));
  const sample = useMemo(() => data(sampleProjector(), samples), [JSON.stringify(samples)]);
  const [touch, setTouch] = useState(false);
  const save = async () => {
    try {
      // The file may have changed since this page loaded it (map-lab, the MCP server, another tab): the edits go onto what is there now.
      const latest = withControls(await loadOverlayStyle(true), args, baseline);
      await saveOverlayStyle(latest);
      setSaved(latest);
      setBaseline(args);
      setStatus("Saved to overlays/app.json; map-lab reloads it.");
    } catch (error) {
      setStatus(String(error));
    }
  };
  return (
    <div>
      {/* Touch mode remounts the canvases, which closes any open tooltip. */}
      <div data-stages style={{ display: "flex", gap: 12, overflowX: "auto" }} key={String(touch)}>
        {(backdrop === "all" ? ALL_BACKDROPS : [backdrop]).map((b) => (
          <Canvas key={b} edited={edited} sample={sample} backdrop={b} touch={touch} />
        ))}
      </div>
      <p style={{ font: "13px sans-serif" }}>
        <button onClick={save}>Save to overlays/app.json</button> {status}{" "}
        <label style={{ marginLeft: 12 }}>
          <input type="checkbox" checked={touch} onChange={(e) => setTouch(e.target.checked)} /> touch mode (a click is a tap)
        </label>
      </p>
      {description && <p data-description style={{ font: "13px/1.5 sans-serif", maxWidth: SAMPLE_SIZE.width, whiteSpace: "pre-line" }}>{description}</p>}
    </div>
  );
}
