import { useState } from "react";
import { sendSnapshot } from "./api.ts";
import type { LiveState } from "./liveState.ts";

interface Props {
  /** Resolves to a PNG of what the canvas shows right now. */
  capture(): Promise<Blob>;
  getState(): LiveState | null;
}

export function ShareView({ capture, getState }: Props) {
  const [note, setNote] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);

  const share = async () => {
    setBusy(true);
    setResult("");
    try {
      const png = await capture();
      setResult(`saved ${await sendSnapshot(png, getState(), note)}`);
    } catch (error) {
      setResult(`failed: ${error instanceof Error ? error.message : error}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input
        className="share-note"
        placeholder="note (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <button onClick={share} disabled={busy}>
        Share view
      </button>
      {result && <span className="share-result">{result}</span>}
    </>
  );
}
