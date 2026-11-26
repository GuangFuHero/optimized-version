import { GPU_CHOICES, searchWithChoice, type GpuChoice, type GpuReport } from "./gpu.ts";

interface Props {
  requested: GpuChoice;
  report: GpuReport | null;
  /** The editor holds edits that a reload would lose. */
  unsaved: boolean;
}

export function GpuSwitch({ requested, report, unsaved }: Props) {
  const choose = (choice: GpuChoice) => {
    if (choice === requested) return;
    if (unsaved && !window.confirm("Changing the graphics API reloads the page and loses the unsaved style edits. Continue?")) return;
    window.location.search = searchWithChoice(window.location.search, choice);
  };
  return (
    <fieldset className="option-group">
      <legend>Graphics</legend>
      {GPU_CHOICES.map(({ value, label }) => (
        <label key={value}>
          <input type="radio" name="gpu" checked={requested === value} onChange={() => choose(value)} />
          {label}
        </label>
      ))}
      {report?.fallback && <span className="gpu-fallback">{report.fallback}</span>}
    </fieldset>
  );
}
