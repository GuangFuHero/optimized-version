interface Props {
  on: boolean;
  onChange(on: boolean): void;
}

export function SampleAreasControl({ on, onChange }: Props) {
  return (
    <fieldset className="option-group">
      <legend>Sample data</legend>
      <label>
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
        Sample areas (made-up)
      </label>
    </fieldset>
  );
}
