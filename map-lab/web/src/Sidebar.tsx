import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { useEffect, useMemo, useRef, useState } from "react";
import { listStyles, loadStyleText, saveStyle } from "./api.ts";
import { layerVisibility, type SidebarState } from "./liveState.ts";
import { decideStyleChange } from "./styleSync.ts";
import { createDebouncer } from "./debounce.ts";
import { BuildingsSwitch } from "./BuildingsSwitch.tsx";
import type { TerrainState } from "./elevation.ts";
import { TerrainControls } from "./TerrainControls.tsx";
import { SampleAreasControl } from "./SampleAreasControl.tsx";
import { GpuSwitch } from "./GpuSwitch.tsx";
import type { GpuChoice, GpuReport } from "./gpu.ts";
import { readBuildingsSource, setBuildingsSource } from "./buildingsSource.ts";
import { Editor, type EditorHandle } from "./Editor.tsx";
import { LayerList } from "./LayerList.tsx";
import { listLayers, setColor, setSaturation, setVisibility } from "./layers.ts";
import { evaluate, type Evaluation } from "./problems.ts";

// How long typing must pause before the text is validated (problem list, Save, layer list).
const VALIDATE_DELAY_MS = 300;
// How long editing must pause before a valid style is applied to the map.
const APPLY_DELAY_MS = 3000;

type SaveState = "idle" | "saving" | "saved" | "failed";

interface Props {
  onStyle(style: StyleSpecification): void;
  /** A style file that changed on disk; `seq` tells repeated changes of the same file apart. */
  changedStyle: { name: string; seq: number } | null;
  /** A basemap style to switch to (a scene was loaded); `seq` tells repeated requests apart. */
  requestedStyle: { name: string; seq: number } | null;
  onState(state: SidebarState): void;
  terrain: TerrainState;
  onTerrain(terrain: TerrainState): void;
  sampleAreas: boolean;
  onSampleAreas(on: boolean): void;
  contours: boolean;
  onContours(on: boolean): void;
  gpuRequested: GpuChoice;
  gpu: GpuReport | null;
}

export function Sidebar({ onStyle, changedStyle, requestedStyle, onState, terrain, onTerrain, sampleAreas, onSampleAreas, contours, onContours, gpuRequested, gpu }: Props) {
  const editor = useRef<EditorHandle>(null);
  const [names, setNames] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [evaluation, setEvaluation] = useState<Evaluation & { text: string }>({ style: null, problems: [], text: "" });
  const [saveState, setSaveState] = useState<SaveState>("idle");
  // The text last loaded from or saved to disk; the editor is "dirty" when it differs.
  const [baseText, setBaseText] = useState<string | null>(null);
  // A newer version of the open style that is on disk while the editor holds unsaved edits.
  const [offered, setOffered] = useState<string | null>(null);

  useEffect(() => {
    listStyles().then((all) => {
      setNames(all);
      setSelected(all.includes("light") ? "light" : (all[0] ?? null));
    });
  }, []);

  useEffect(() => {
    if (requestedStyle) setSelected(requestedStyle.name);
  }, [requestedStyle]);

  // The text a preset load put in the editor: it is applied at once, unlike typed text.
  const loadedText = useRef<string | null>(null);
  const applyDelay = useRef(createDebouncer(APPLY_DELAY_MS)).current;
  const candidate = useRef<StyleSpecification | null>(null);
  const applied = useRef<StyleSpecification | null>(null);
  const onStyleRef = useRef(onStyle);
  onStyleRef.current = onStyle;

  const applyCandidate = () => {
    if (candidate.current && candidate.current !== applied.current) {
      applied.current = candidate.current;
      onStyleRef.current(candidate.current);
    }
  };
  useEffect(() => applyDelay.cancel, [applyDelay]);

  const show = (loaded: string) => {
    loadedText.current = loaded;
    setBaseText(loaded);
    setOffered(null);
    editor.current?.setText(loaded);
  };
  const load = (name: string) => {
    setSaveState("idle");
    loadStyleText(name).then(show);
  };
  useEffect(() => {
    if (selected) load(selected);
  }, [selected]);

  useEffect(() => {
    if (text === "") return;
    const timer = window.setTimeout(
      () => setEvaluation((previous) => ({ ...evaluate(text, previous.style), text })),
      VALIDATE_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [text]);

  // Every edit restarts the wait before the map changes.
  useEffect(() => {
    if (text !== "") applyDelay.call(applyCandidate);
  }, [text]);

  useEffect(() => {
    candidate.current = evaluation.style;
    if (evaluation.text === loadedText.current) applyDelay.flush(applyCandidate);
  }, [evaluation]);

  const { problems } = evaluation;
  const settled = evaluation.text === text;
  const buildingsSource = useMemo(() => readBuildingsSource(text), [text]);
  const rows = useMemo(() => (evaluation.style ? listLayers(evaluation.style) : []), [evaluation.style]);

  const textRef = useRef(text);
  textRef.current = text;
  const baseRef = useRef(baseText);
  baseRef.current = baseText;
  useEffect(() => {
    if (!changedStyle) return;
    loadStyleText(changedStyle.name).then((diskText) => {
      const decision = decideStyleChange({
        active: selected,
        changed: changedStyle.name,
        diskText,
        editorText: textRef.current,
        baseText: baseRef.current,
      });
      if (decision === "load") show(diskText);
      else if (decision === "banner") setOffered(diskText);
    });
  }, [changedStyle]);

  const layers = useMemo(() => layerVisibility(rows), [rows]);
  useEffect(() => {
    onState({
      style: selected,
      editorText: text,
      problems,
      buildingSource: buildingsSource,
      layers,
      dirty: baseText !== null && text !== baseText,
    });
  }, [selected, text, problems, buildingsSource, layers, baseText]);

  const save = () => {
    if (!selected) return;
    setSaveState("saving");
    const saved = text;
    saveStyle(selected, saved).then(
      () => {
        setBaseText(saved);
        setSaveState("saved");
      },
      () => setSaveState("failed"),
    );
  };

  return (
    <aside className="sidebar">
      <h2>Style</h2>
      <div className="toolbar">
        <select value={selected ?? ""} onChange={(e) => setSelected(e.target.value)}>
          {names.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <button onClick={save} disabled={!settled || problems.length > 0 || saveState === "saving"}>
          Save
        </button>
        <button onClick={() => selected && load(selected)}>Reset</button>
        <span className="save-state" data-state={saveState}>
          {saveState === "saved" ? "saved" : saveState === "failed" ? "save failed" : ""}
        </span>
      </div>
      {offered !== null && (
        <div className="changed-banner">
          Style changed on disk:
          <button onClick={() => show(offered)}>Load</button>
          <button onClick={() => setOffered(null)}>Keep mine</button>
        </div>
      )}
      <Editor
        ref={editor}
        onChange={(next) => {
          setText(next);
          setSaveState("idle");
        }}
      />
      {problems.length > 0 && (
        <div className="problems">
          <strong>
            ⚠ {problems.length} {problems.length === 1 ? "problem" : "problems"} (line {problems[0].line}:{" "}
            {problems[0].message})
          </strong>
          <ul>
            {problems.map((problem, i) => (
              <li key={i}>
                <button onClick={() => editor.current?.goToLine(problem.line)}>
                  line {problem.line}: {problem.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <BuildingsSwitch
        current={buildingsSource}
        disabled={problems.length > 0 || !settled}
        onChange={(source) => editor.current?.applyEdits(setBuildingsSource(text, source))}
      />
      <TerrainControls terrain={terrain} onChange={onTerrain} />
      <SampleAreasControl sampleAreas={sampleAreas} onSampleAreas={onSampleAreas} contours={contours} onContours={onContours} />
      <GpuSwitch requested={gpuRequested} report={gpu} unsaved={baseText !== null && text !== baseText} />
      <LayerList
        rows={rows}
        disabled={problems.length > 0 || !settled}
        onVisibility={(index, visible) => editor.current?.applyEdits(setVisibility(text, index, visible))}
        onColor={(index, path, color) => editor.current?.applyEdits(setColor(text, index, path, color))}
        onSaturation={(index, saturation) => editor.current?.applyEdits(setSaturation(text, index, saturation))}
      />
    </aside>
  );
}
