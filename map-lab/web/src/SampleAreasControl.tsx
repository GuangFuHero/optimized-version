interface Props {
  sampleAreas: boolean;
  onSampleAreas(on: boolean): void;
  contours: boolean;
  onContours(on: boolean): void;
}

export function SampleAreasControl({ sampleAreas, onSampleAreas, contours, onContours }: Props) {
  return (
    <fieldset className="option-group">
      <legend>Overlays</legend>
      <label>
        <input type="checkbox" checked={sampleAreas} onChange={(e) => onSampleAreas(e.target.checked)} />
        Sample areas (made-up)
      </label>
      <label>
        <input type="checkbox" checked={contours} onChange={(e) => onContours(e.target.checked)} />
        等高線
      </label>
    </fieldset>
  );
}
