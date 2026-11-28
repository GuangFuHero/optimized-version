import { useState } from "react";
import { controlsFor, hasEdits } from "./overlays/controls.ts";
import { getIn, withDark, type OverlayStyle } from "./overlays/index.ts";

/** What the style section needs from the app: the style being drawn, the file's, and the three actions. */
export interface Tuning {
  /** The basemap is dark: the controls show and edit the style's `dark` settings. */
  dark: boolean;
  live: OverlayStyle | null;
  saved: OverlayStyle | null;
  onEdit(path: string, value: unknown): void;
  /** Writes the edits to overlays/app.json. */
  onSave(): Promise<void>;
  /** Goes back to the saved file, or when nothing is edited undoes the last save. */
  onReset(): Promise<void>;
}

/** The settings of the picked component's kind (the same list as its Storybook story), applied to the map at once, with Save and Reset. */
export function StyleControls({ component, tuning }: { component: string | null; tuning: Tuning }) {
  const [note, setNote] = useState("");
  const found = controlsFor(component);
  const { live, saved, dark } = tuning;
  if (!live || !saved) return null;
  const run = (work: Promise<void>, done: string) => work.then(() => setNote(done), (error) => setNote(String(error)));
  return (
    <>
      <h2>Style{found ? `: ${found.title}` : ""}{dark ? " (dark map)" : ""}</h2>
      {!found && <p className="panel-hint">Pick an item on the map, or click a component above, to tune its look.</p>}
      {found?.list.map((c) => {
        const value = getIn(dark ? withDark(live) : live, c.path);
        const edit = (v: unknown) => (setNote(""), tuning.onEdit(dark ? `dark.${c.path}` : c.path, v));
        return (
          <label className="panel-row style-row" key={c.path} title={c.path}>
            <span className="style-name">{c.path}</span>
            {c.type === "color" && <input type="color" value={String(value)} onChange={(e) => edit(e.target.value.toUpperCase())} />}
            {c.type === "number" && (
              <>
                <input type="range" min={c.min} max={c.max} step={c.step} value={Number(value)} onChange={(e) => edit(Number(e.target.value))} />
                <input type="number" className="style-number" min={c.min} max={c.max} step={c.step} value={Number(value)} onChange={(e) => e.target.value !== "" && edit(Number(e.target.value))} />
              </>
            )}
            {c.type === "text" && <input value={String(value)} onChange={(e) => edit(e.target.value)} />}
            {c.type === "bool" && <input type="checkbox" checked={!!value} onChange={(e) => edit(e.target.checked)} />}
            {c.type === "object" && (
              <input
                key={JSON.stringify(value)}
                defaultValue={JSON.stringify(value)}
                onBlur={(e) => {
                  try {
                    edit(JSON.parse(e.target.value));
                  } catch {
                    // Not JSON: show the last good value again.
                    e.target.value = JSON.stringify(value);
                  }
                }}
              />
            )}
          </label>
        );
      })}
      <div className="panel-row">
        <button onClick={() => run(tuning.onSave(), "Saved to overlays/app.json")} disabled={!hasEdits(live, saved)}>
          Save
        </button>
        <button onClick={() => run(tuning.onReset(), hasEdits(live, saved) ? "Back to the saved file" : "Last save undone")}>Reset</button>
      </div>
      <div className="panel-note">{note}</div>
    </>
  );
}
