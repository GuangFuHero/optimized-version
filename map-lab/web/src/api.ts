import type { Scene } from "./overlays/scene.ts";

export async function listStyles(): Promise<string[]> {
  const response = await fetch("/style");
  if (!response.ok) throw new Error(`listing styles failed: ${response.status}`);
  return response.json();
}

export async function loadStyleText(name: string): Promise<string> {
  // A style file can change on disk at any time, so the browser must not answer from its cache.
  const response = await fetch(`/style/${name}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`loading ${name} failed: ${response.status}`);
  return response.text();
}

export async function saveStyle(name: string, text: string): Promise<void> {
  const response = await fetch(`/style/${name}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: text,
  });
  if (!response.ok) throw new Error(`saving ${name} failed: ${response.status}`);
}

export async function sendLiveState(state: unknown): Promise<void> {
  const response = await fetch("/live/state", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(state),
  });
  if (!response.ok) throw new Error(`sending the live state failed: ${response.status}`);
}

/** Uploads a snapshot; resolves to the file name the server gave it. */
export async function sendSnapshot(png: Blob, state: unknown, note: string): Promise<string> {
  const form = new FormData();
  form.set("png", png, "snapshot.png");
  form.set("state", JSON.stringify(state));
  form.set("note", note);
  const response = await fetch("/live/snapshot", { method: "POST", body: form });
  if (!response.ok) throw new Error(`sharing the view failed: ${response.status}`);
  return (await response.json()).name;
}

export async function listScenes(): Promise<string[]> {
  const response = await fetch("/scenes", { cache: "no-store" });
  if (!response.ok) throw new Error(`listing scenes failed: ${response.status}`);
  return response.json();
}

export async function loadSceneFile(name: string): Promise<Scene> {
  const response = await fetch(`/scenes/${name}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`loading scene ${name} failed: ${response.status}`);
  return response.json();
}

export async function saveSceneFile(name: string, scene: Scene): Promise<void> {
  const response = await fetch(`/scenes/${name}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(scene) });
  if (!response.ok) throw new Error(`saving scene ${name} failed: ${response.status}`);
}
