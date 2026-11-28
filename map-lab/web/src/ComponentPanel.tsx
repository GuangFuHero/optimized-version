import { useEffect, useMemo, useState } from "react";
import { listScenes } from "./api.ts";
import { createOverlayLayers, type OverlayStyle } from "./overlays/index.ts";
import { StyleControls, type Tuning } from "./StyleControls.tsx";
import { COMPONENTS, completeItem, itemsToOverlayData, type ComponentKey, type SceneItem } from "./overlays/scene.ts";

export const DRAG_TYPE = "application/x-maplab-component";

/** The component as the shared code draws it, as an image; none for the components drawn on the ground (areas, cells). */
export function previewUrl(component: ComponentKey, style: OverlayStyle): string | null {
  const item = completeItem({ id: "preview", component, position: [0, 0] }, 16);
  const layers = createOverlayLayers(itemsToOverlayData([item], { zoom: 16 }), style);
  // The glow under a waiting ticket is a sprite too, but the preview is the icon.
  for (const layer of layers.filter((l) => !l.id.startsWith("overlay-glow"))) {
    const first = (layer.props.data as { sprite?: { url: string } }[])[0];
    if (first?.sprite) return first.sprite.url;
  }
  return null;
}

interface Props {
  style: OverlayStyle | null;
  selectedId: string | null;
  onDelete(): void;
  clusterAppearance: "gradient" | "solid";
  onClusterAppearance(value: "gradient" | "solid"): void;
  guestView: boolean;
  onGuestView(on: boolean): void;
  h3Grid: boolean;
  onH3Grid(on: boolean): void;
  touchMode: boolean;
  onTouchMode(on: boolean): void;
  /** The kind of area being drawn, or null. */
  drawing: ComponentKey | null;
  onDrawing(kind: ComponentKey | null): void;
  cellCount: number;
  cellUrgent: boolean;
  onCell(fields: { count?: number; urgent?: boolean }): void;
  selected: SceneItem | undefined;
  onSaveScene(name: string): Promise<void>;
  onLoadScene(name: string): Promise<void>;
  tuning: Tuning;
}

/** The components to drag onto the map, a Delete button for the picked item, and saving and loading scenes. */
export function ComponentPanel({ style, selectedId, onDelete, clusterAppearance, onClusterAppearance, guestView, onGuestView, h3Grid, onH3Grid, touchMode, onTouchMode, drawing, onDrawing, cellCount, cellUrgent, onCell, selected, onSaveScene, onLoadScene, tuning }: Props) {
  // The component clicked in the list, for its style settings when nothing is picked on the map.
  const [clicked, setClicked] = useState<ComponentKey | null>(null);
  useEffect(() => setClicked(null), [selectedId]);
  const previews = useMemo(() => (style ? Object.fromEntries(COMPONENTS.map((c) => [c.key, previewUrl(c.key, style)])) : {}), [style]);
  const [areaKind, setAreaKind] = useState<ComponentKey>("area-hazard");
  const [scenes, setScenes] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState("");
  const [note, setNote] = useState("");
  const refresh = () => listScenes().then(setScenes, () => setScenes([]));
  useEffect(() => void refresh(), []);
  const run = (work: Promise<void>, done: string) =>
    work.then(
      () => {
        setNote(done);
        refresh();
      },
      (error) => setNote(String(error)),
    );
  return (
    <aside className="panel">
      <h2>Components</h2>
      <p className="panel-hint">Drag onto the map. Drag a placed item to move it, click to pick it.</p>
      <ul className="components">
        {COMPONENTS.map((c) => (
          <li key={c.key} draggable onClick={() => setClicked(c.key)} onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, c.key)} title={c.label_zh}>
            {previews[c.key] ? <img src={previews[c.key]!} alt="" draggable={false} /> : <span className="no-preview" />}
            {c.label}
          </li>
        ))}
      </ul>
      <button disabled={!selectedId} onClick={onDelete}>
        Delete picked item
      </button>
      <StyleControls component={clicked ?? selected?.component ?? null} tuning={tuning} />
      <label className="panel-row">
        Clusters
        <select value={clusterAppearance} onChange={(e) => onClusterAppearance(e.target.value as "gradient" | "solid")}>
          <option value="gradient">site (gradient)</option>
          <option value="solid">admin (solid)</option>
        </select>
      </label>
      <h2>Areas</h2>
      <div className="panel-row">
        <select value={areaKind} onChange={(e) => {
            setAreaKind(e.target.value as ComponentKey);
            if (drawing) onDrawing(e.target.value as ComponentKey);
          }}>
          {COMPONENTS.filter((c) => c.key.startsWith("area-")).map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <button onClick={() => onDrawing(drawing ? null : areaKind)}>{drawing ? "Cancel" : "Draw"}</button>
      </div>
      <p className="panel-hint">
        Click corners; click the first corner or double-click to finish. Pick an area to edit it: drag a corner, click a corner to remove it, click a + to add one, drag the area to move it. Esc cancels.
      </p>
      <h2>Tooltips</h2>
      <label className="panel-row" title="A click acts as a tap on a touch screen: it shows the tooltip of the icon it hits, and a click elsewhere closes it">
        <input type="checkbox" checked={touchMode} onChange={(e) => onTouchMode(e.target.checked)} />
        Touch mode (click = tap)
      </label>
      <h2>Guest view</h2>
      <label className="panel-row">
        <input type="checkbox" checked={guestView} onChange={(e) => onGuestView(e.target.checked)} />
        Tickets as a guest sees them (each drawn at its H3 cell's centre)
      </label>
      <label className="panel-row">
        <input type="checkbox" checked={h3Grid} onChange={(e) => onH3Grid(e.target.checked)} />
        H3 grid (debug)
      </label>
      <div className="panel-row">
        Cell
        <input type="number" min={0} value={selected?.component === "cell" ? (selected.count ?? 0) : cellCount} onChange={(e) => onCell({ count: Number(e.target.value) })} />
        <label>
          <input type="checkbox" checked={selected?.component === "cell" ? !!selected.urgent : cellUrgent} onChange={(e) => onCell({ urgent: e.target.checked })} />
          urgent
        </label>
      </div>
      <h2>Scenes</h2>
      <div className="panel-row">
        <input value={name} placeholder="name" onChange={(e) => setName(e.target.value.toLowerCase())} />
        <button disabled={!/^[a-z0-9-]+$/.test(name)} onClick={() => run(onSaveScene(name), `saved ${name}`)}>
          Save
        </button>
      </div>
      <div className="panel-row">
        <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
          <option value="">(saved scenes)</option>
          {scenes.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button disabled={!chosen} onClick={() => run(onLoadScene(chosen), `loaded ${chosen}`)}>
          Load
        </button>
      </div>
      <div className="panel-note">{note}</div>
    </aside>
  );
}
