import { BUILDING_SOURCES } from "./buildingsSource.ts";

interface Props {
  /** The `source` the extrusion layer has in the editor text; null when it has no such layer. */
  current: string | null;
  disabled: boolean;
  onChange(source: string): void;
}

export function BuildingsSwitch({ current, disabled, onChange }: Props) {
  return (
    <fieldset className="buildings-switch" disabled={disabled || current === null}>
      <legend>Buildings</legend>
      {BUILDING_SOURCES.map(({ id, label }) => (
        <label key={id}>
          <input type="radio" name="buildings-source" checked={current === id} onChange={() => onChange(id)} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
