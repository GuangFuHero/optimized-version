import type { TerrainState } from "./elevation.ts";

interface Props {
  terrain: TerrainState;
  onChange(terrain: TerrainState): void;
}

export function TerrainControls({ terrain, onChange }: Props) {
  return (
    <fieldset className="terrain-controls">
      <legend>Terrain</legend>
      <label>
        <input
          type="checkbox"
          checked={terrain.on}
          onChange={(e) => onChange({ ...terrain, on: e.target.checked })}
        />
        3D terrain
      </label>
      <label>
        Exaggeration
        <input
          type="range"
          min={1}
          max={3}
          step={0.1}
          value={terrain.exaggeration}
          disabled={!terrain.on}
          onChange={(e) => onChange({ ...terrain, exaggeration: Number(e.target.value) })}
        />
        <span>{terrain.exaggeration.toFixed(1)}×</span>
      </label>
    </fieldset>
  );
}
