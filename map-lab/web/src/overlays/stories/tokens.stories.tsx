import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { loadOverlayStyle, saveOverlayStyle, setIn, type OverlayStyle } from "../index.ts";

const meta = { title: "Design tokens" } satisfies Meta;
export default meta;

/** The leaves of the token tree with their dotted names: a colour (`#RRGGBB`) or a number. */
function leaves(node: unknown, path = "tokens"): { path: string; value: string | number }[] {
  if (typeof node === "string" || typeof node === "number") return [{ path, value: node }];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) => leaves(value, `${path}.${key}`));
}

/** The page's sections: the keys under `tokens` each holds, with a note. */
const GROUPS: { title: string; note: string; keys: string[] }[] = [
  { title: "Kinds", note: "The colour of a ticket, a station and a building: the icon, and the disc of its clusters.", keys: ["kind"] },
  { title: "Shadows", note: "The shadow under a ticket, a station and a building, and under its clusters.", keys: ["shadow"] },
  { title: "Text on a kind", note: "The icon's colour on its kind's colour.", keys: ["onKind"] },
  { title: "Urgent and selected", note: "The glow of a critical and of a high-priority waiting ticket (and of a cluster holding one); selected is the ring of the picked item.", keys: ["glow", "selected"] },
  { title: "Dimmed and clusters", note: "dimmedAlpha fades a finished ticket; clusterTint is how far toward white the top of a cluster's gradient lies (0 is the kind's colour itself); clusterText is the count's colour.", keys: ["dimmedAlpha", "clusterTint", "clusterText"] },
  { title: "Areas", note: "The stripes and edge of a 危險區 and the colours of a 責任區 and a 標示區.", keys: ["area"] },
];

/** A colour's hex as text that can be typed: what is typed is kept as it is and only a whole `#RRGGBB` is passed on (and a value changed from outside, by the picker, replaces it). */
function HexInput({ value, onCommit }: { value: string; onCommit(hex: string): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) onCommit(e.target.value.toUpperCase());
      }}
      style={{ width: 84, font: "13px monospace", borderColor: /^#[0-9a-fA-F]{6}$/.test(draft) ? undefined : "#D32F2F" }}
    />
  );
}

/** Every colour of the design as a swatch with its name and value, editable, saved to overlays/app.json like the other settings. */
function Tokens() {
  const [style, setStyle] = useState<OverlayStyle | null>(null);
  const [status, setStatus] = useState("");
  // The tokens as they were when loaded or last saved: a save writes only the ones changed since.
  const [base, setBase] = useState<{ path: string; value: string | number }[]>([]);
  useEffect(() => void loadOverlayStyle().then((loaded) => (setStyle(loaded), setBase(leaves((loaded as unknown as { tokens: unknown }).tokens)))), []);
  if (!style) return <p>Loading…</p>;
  const all = leaves((style as unknown as { tokens: unknown }).tokens);
  const edit = (path: string, value: string | number) => setStyle((current) => setIn(current!, path, value));
  const save = async () => {
    try {
      // The file may have changed since this page loaded it (map-lab, the MCP server, another tab): the edited tokens go onto what is there now.
      const latest = all.filter((l) => l.value !== base.find((b) => b.path === l.path)?.value).reduce((current, l) => setIn(current, l.path, l.value), await loadOverlayStyle(true));
      await saveOverlayStyle(latest);
      setStyle(latest);
      setBase(leaves((latest as unknown as { tokens: unknown }).tokens));
      setStatus("Saved to overlays/app.json; map-lab reloads it.");
    } catch (error) {
      setStatus(String(error));
    }
  };
  return (
    <div style={{ font: "13px/1.5 sans-serif", maxWidth: 960 }} data-tokens data-stage>
      <p>
        One set of tokens, read by the icons and by the clusters, so a ticket cluster is always the colour of the ticket icon and a station cluster the colour of the station icon.{" "}
        <button onClick={save}>Save to overlays/app.json</button> {status}
      </p>
      {GROUPS.map((group) => {
        const mine = all.filter((l) => group.keys.includes(l.path.split(".")[1]));
        return (
          <section key={group.title}>
            <h3 style={{ margin: "18px 0 2px" }}>{group.title}</h3>
            <p style={{ margin: "0 0 8px", color: "#475569" }}>{group.note}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
              {mine.map((l) => (
                <label key={l.path} style={{ display: "flex", gap: 8, alignItems: "center", width: 300 }}>
                  {typeof l.value === "string" ? (
                    <>
                      <input type="color" value={l.value} onChange={(e) => edit(l.path, e.target.value.toUpperCase())} style={{ width: 44, height: 44, padding: 0, border: "1px solid #CBD5E1" }} />
                      <span>
                        <code>{l.path}</code>
                        <br />
                        <HexInput value={l.value} onCommit={(hex) => edit(l.path, hex)} />
                      </span>
                    </>
                  ) : (
                    <span>
                      <code>{l.path}</code>
                      <br />
                      <input type="number" min={0} max={1} step={0.01} value={l.value} onChange={(e) => edit(l.path, Number(e.target.value))} style={{ width: 84 }} />
                    </span>
                  )}
                </label>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export const Tokens_: StoryObj = { name: "Design tokens", render: () => <Tokens /> };
