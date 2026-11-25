import type { LayerRow } from "./layers.ts";

interface Props {
  rows: LayerRow[];
  disabled: boolean;
  onVisibility(index: number, visible: boolean): void;
  onColor(index: number, property: string, color: string): void;
}

export function LayerList({ rows, disabled, onVisibility, onColor }: Props) {
  return (
    <div className="layer-list">
      <h2>Layers</h2>
      {disabled && <p className="hint">Fix the problems above to edit layers here.</p>}
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <label>
              <input
                type="checkbox"
                checked={row.visible}
                disabled={disabled}
                onChange={(e) => onVisibility(row.index, e.target.checked)}
              />
              {row.id}
            </label>
            {row.colorProperty && row.color && (
              <input
                type="color"
                value={row.color}
                disabled={disabled}
                title={`${row.colorProperty} ${row.color}`}
                onChange={(e) => onColor(row.index, row.colorProperty!, e.target.value)}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
