export async function listStyles(): Promise<string[]> {
  const response = await fetch("/style");
  if (!response.ok) throw new Error(`listing styles failed: ${response.status}`);
  return response.json();
}

export async function loadStyleText(name: string): Promise<string> {
  const response = await fetch(`/style/${name}`);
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
