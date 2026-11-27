import { useEffect, useMemo, useState } from "react";
import { listScenes } from "./api.ts";
import { createOverlayLayers, type OverlayStyle } from "./overlays/index.ts";
import { COMPONENTS, completeItem, itemsToOverlayData, type ComponentKey } from "./overlays/scene.ts";

export const DRAG_TYPE = "application/x-maplab-component";

/** The component as the shared code draws it, as an image; none for the components drawn on the ground (areas, cells). */
function previewUrl(component: ComponentKey, style: OverlayStyle): string | null {
  const item = completeItem({ id: "preview", component, position: [0, 0] }, 16);
  const layers = createOverlayLayers(itemsToOverlayData([item], { zoom: 16 }), style);
  for (const layer of layers) {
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
  onSaveScene(name: string): Promise<void>;
  onLoadScene(name: string): Promise<void>;
}

/** The components to drag onto the map, a Delete button for the picked item, and saving and loading scenes. */
export function ComponentPanel({ style, selectedId, onDelete, clusterAppearance, onClusterAppearance, onSaveScene, onLoadScene }: Props) {
  const previews = useMemo(() => (style ? Object.fromEntries(COMPONENTS.map((c) => [c.key, previewUrl(c.key, style)])) : {}), [style]);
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
          <li key={c.key} draggable onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, c.key)} title={c.label_zh}>
            {previews[c.key] ? <img src={previews[c.key]!} alt="" draggable={false} /> : <span className="no-preview" />}
            {c.label}
          </li>
        ))}
      </ul>
      <button disabled={!selectedId} onClick={onDelete}>
        Delete picked item
      </button>
      <label className="panel-row">
        Clusters
        <select value={clusterAppearance} onChange={(e) => onClusterAppearance(e.target.value as "gradient" | "solid")}>
          <option value="gradient">site (gradient)</option>
          <option value="solid">admin (solid)</option>
        </select>
      </label>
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
