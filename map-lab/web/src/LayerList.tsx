import { formatColor, type LayerRow } from "./layers.ts";

interface Props {
  rows: LayerRow[];
  disabled: boolean;
  onVisibility(index: number, visible: boolean): void;
  onColor(index: number, path: (string | number)[], color: string): void;
  onSaturation(index: number, saturation: number): void;
}

export function LayerList({ rows, disabled, onVisibility, onColor, onSaturation }: Props) {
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
            {row.saturation !== undefined && (
              <span className="swatch" title="raster-saturation: -1 grey, 0 original, 1 vivid">
                <small>saturation</small>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={row.saturation}
                  disabled={disabled}
                  aria-label={`${row.id} saturation`}
                  onChange={(e) => onSaturation(row.index, Number(e.target.value))}
                />
              </span>
            )}
            {row.swatches.map(({ path, label, hex, alpha }) => (
              <span key={path.join(".")} className="swatch" title={`${path.join(".")}: ${label}`}>
                {row.swatches.length > 1 && <small>{label}</small>}
                <input
                  type="color"
                  value={hex}
                  disabled={disabled}
                  aria-label={`${row.id} ${label}`}
                  onChange={(e) => onColor(row.index, path, formatColor(e.target.value, alpha))}
                />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={alpha}
                  disabled={disabled}
                  aria-label={`${row.id} ${label} alpha`}
                  onChange={(e) => onColor(row.index, path, formatColor(hex, Number(e.target.value)))}
                />
              </span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
