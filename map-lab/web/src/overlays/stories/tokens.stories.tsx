import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { getIn, loadOverlayStyle, saveOverlayStyle, setIn, withDark, type OverlayStyle } from "../index.ts";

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
  { title: "Glow and selected", note: "The glow of a critical and of a high-priority waiting ticket (and of a cluster holding one); selected is the ring of the picked item.", keys: ["glow", "selected"] },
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

type Leaf = { path: string; value: string | number };
const tokensOf = (style: OverlayStyle) => leaves((style as unknown as { tokens: unknown }).tokens);

/** One token's value as a swatch with its hex (or a number box), for the light or the dark column. */
function Cell({ value, onChange }: { value: string | number; onChange(value: string | number): void }) {
  return typeof value === "string" ? (
    <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} style={{ width: 36, height: 36, padding: 0, border: "1px solid #CBD5E1" }} />
      <HexInput value={value} onCommit={onChange} />
    </span>
  ) : (
    <input type="number" min={0} max={1} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: 84 }} />
  );
}

/**
 * Every colour of the design as a swatch with its name and value, in a light and a dark column, editable and saved to overlays/app.json like the other settings. The dark column is
 * the dark map's value: the style's `dark.tokens` where it names the token and the light value where it does not; editing it writes `dark.tokens.<name>`.
 */
function Tokens() {
  const [style, setStyle] = useState<OverlayStyle | null>(null);
  const [status, setStatus] = useState("");
  // The dark cells the person edited: only those are written as `dark.` settings (a dark cell with no dark value of its own follows the light one and stays unwritten).
  const [darkEdited, setDarkEdited] = useState<string[]>([]);
  // The values as they were when loaded or last saved: a save writes only the ones changed since.
  const [base, setBase] = useState<{ light: Leaf[]; dark: Leaf[] }>({ light: [], dark: [] });
  const remember = (loaded: OverlayStyle) => (setStyle(loaded), setBase({ light: tokensOf(loaded), dark: tokensOf(withDark(loaded)) }));
  useEffect(() => void loadOverlayStyle().then(remember), []);
  if (!style) return <p>Loading…</p>;
  const light = tokensOf(style);
  const dark = tokensOf(withDark(style));
  const edit = (path: string, value: string | number) => setStyle((current) => setIn(current!, path, value));
  const save = async () => {
    try {
      // The file may have changed since this page loaded it (map-lab, the MCP server, another tab): the edited tokens go onto what is there now.
      const changed = (now: Leaf[], was: Leaf[], prefix: string) => now.filter((l) => l.value !== was.find((b) => b.path === l.path)?.value).map((l) => ({ path: prefix + l.path, value: l.value }));
      const edits = [...changed(light, base.light, ""), ...changed(dark.filter((l) => darkEdited.includes(l.path)), base.dark, "dark.")];
      const latest = edits.reduce((current, l) => setIn(current, l.path, l.value), await loadOverlayStyle(true));
      await saveOverlayStyle(latest);
      remember(latest);
      setDarkEdited([]);
      setStatus("Saved to overlays/app.json; map-lab reloads it.");
    } catch (error) {
      setStatus(String(error));
    }
  };
  return (
    <div style={{ font: "13px/1.5 sans-serif", maxWidth: 960 }} data-tokens data-stage>
      <p>
        One set of tokens, read by the icons and by the clusters, so a ticket cluster is always the colour of the ticket icon and a station cluster the colour of the station icon. The light column is
        the light and satellite maps; the dark column is the dark map (map-lab's dark style, Storybook's dark backdrop), where a token with no dark value of its own is the light one.{" "}
        <button onClick={save}>Save to overlays/app.json</button> {status}
      </p>
      {GROUPS.map((group) => {
        const mine = light.filter((l) => group.keys.includes(l.path.split(".")[1]));
        return (
          <section key={group.title}>
            <h3 style={{ margin: "18px 0 2px" }}>{group.title}</h3>
            <p style={{ margin: "0 0 8px", color: "#475569" }}>{group.note}</p>
            <div style={{ display: "grid", gridTemplateColumns: "260px 170px 170px", gap: "6px 12px", alignItems: "center" }}>
              <b />
              <b>light</b>
              <b>dark</b>
              {mine.map((l) => (
                <Row key={l.path} path={l.path} light={l.value} dark={getIn(withDark(style), l.path) as string | number} onLight={(v) => edit(l.path, v)} onDark={(v) => (edit(`dark.${l.path}`, v), setDarkEdited((now) => (now.includes(l.path) ? now : [...now, l.path])))} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Row({ path, light, dark, onLight, onDark }: { path: string; light: string | number; dark: string | number; onLight(v: string | number): void; onDark(v: string | number): void }) {
  return (
    <>
      <code>{path}</code>
      <Cell value={light} onChange={onLight} />
      <Cell value={dark} onChange={onDark} />
    </>
  );
}

export const Tokens_: StoryObj = { name: "Design tokens", render: () => <Tokens /> };
