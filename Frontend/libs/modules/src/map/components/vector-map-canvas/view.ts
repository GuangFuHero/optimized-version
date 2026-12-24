// SPDX-License-Identifier: GPL-3.0-only

/** A view as the vector map holds it. */
export interface VectorView {
  longitude: number;
  latitude: number;
  zoom: number;
  /** Flies to this view over this many ms; unset, jumps. */
  transitionMs?: number;
}

/** The address writes a position to 7 decimals and the zoom to 2. */
const inAddress = (view: VectorView) =>
  [
    view.longitude.toFixed(7),
    view.latitude.toFixed(7),
    view.zoom.toFixed(2),
  ].join();

/** Whether two views are the same once written to the address: what it hands back is not a move. */
export const sameInAddress = (a: VectorView, b: VectorView) =>
  inAddress(a) === inAddress(b);

/** The largest round length (1, 2, 3 or 5 times a power of ten) in metres that fits `maxWidth` px at `latitude`, with the px it takes: Leaflet's scale line. */
export function scaleBar(
  latitude: number,
  zoom: number,
  maxWidth: number,
) {
  const perPixel =
    (40075016.686 * Math.cos((latitude * Math.PI) / 180)) /
    2 ** (zoom + 9);
  const max = perPixel * maxWidth;
  const power = 10 ** (Math.floor(max).toString().length - 1);
  const step = max / power;
  const metres =
    power *
    (step >= 10 ? 10 : step >= 5 ? 5 : step >= 3 ? 3 : step >= 2 ? 2 : 1);
  return {
    width: Math.round(maxWidth * (metres / max)),
    label: metres < 1000 ? `${metres} m` : `${metres / 1000} km`,
  };
}
