export interface View {
  zoom: number;
  latitude: number;
  longitude: number;
  bearing: number;
  pitch: number;
}

export function parseHash(hash: string): View | null {
  const parts = hash.replace(/^#/, "").split("/");
  if (parts.length !== 5) return null;
  const [zoom, latitude, longitude, bearing, pitch] = parts.map(Number);
  if (![zoom, latitude, longitude, bearing, pitch].every(Number.isFinite)) return null;
  return { zoom, latitude, longitude, bearing, pitch };
}

export function formatHash(view: View): string {
  const { zoom, latitude, longitude, bearing, pitch } = view;
  return `#${zoom.toFixed(2)}/${latitude.toFixed(5)}/${longitude.toFixed(5)}/${bearing.toFixed(1)}/${pitch.toFixed(1)}`;
}
