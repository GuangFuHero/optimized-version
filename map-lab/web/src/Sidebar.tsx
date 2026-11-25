import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { useEffect, useMemo, useRef, useState } from "react";
import { listStyles, loadStyleText, saveStyle } from "./api.ts";
import { createDebouncer } from "./debounce.ts";
import { BuildingsSwitch } from "./BuildingsSwitch.tsx";
import { readBuildingsSource, setBuildingsSource } from "./buildingsSource.ts";
import { Editor, type EditorHandle } from "./Editor.tsx";
import { LayerList } from "./LayerList.tsx";
import { listLayers, setColor, setVisibility } from "./layers.ts";
import { evaluate, type Evaluation } from "./problems.ts";

// How long typing must pause before the text is validated (problem list, Save, layer list).
const VALIDATE_DELAY_MS = 300;
// How long editing must pause before a valid style is applied to the map.
const APPLY_DELAY_MS = 3000;

type SaveState = "idle" | "saving" | "saved" | "failed";

export function Sidebar({ onStyle }: { onStyle(style: StyleSpecification): void }) {
  const editor = useRef<EditorHandle>(null);
  const [names, setNames] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [evaluation, setEvaluation] = useState<Evaluation & { text: string }>({ style: null, problems: [], text: "" });
  const [saveState, setSaveState] = useState<SaveState>("idle");

  useEffect(() => {
    listStyles().then((all) => {
      setNames(all);
      setSelected(all.includes("light") ? "light" : (all[0] ?? null));
    });
  }, []);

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

  const load = (name: string) => {
    setSaveState("idle");
    loadStyleText(name).then((loaded) => {
      loadedText.current = loaded;
      editor.current?.setText(loaded);
    });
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

  const save = () => {
    if (!selected) return;
    setSaveState("saving");
    saveStyle(selected, text).then(
      () => setSaveState("saved"),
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
      <LayerList
        rows={rows}
        disabled={problems.length > 0 || !settled}
        onVisibility={(index, visible) => editor.current?.applyEdits(setVisibility(text, index, visible))}
        onColor={(index, property, color) => editor.current?.applyEdits(setColor(text, index, property, color))}
      />
    </aside>
  );
}
