// SPDX-License-Identifier: GPL-3.0-only
import { PathStyleExtension } from '@deck.gl/extensions';
import { PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import { rgba, type OverlayStyle } from './style.ts';

type LngLat = [number, number];

/** An outline being drawn: an open dashed line through fewer than 3 corners, a closed polygon from 3, and a circle on each corner. It is red while the outline crosses itself. */
export function areaEditLayers(
  points: LngLat[],
  invalid: boolean,
  style: OverlayStyle,
) {
  const e = style.areaEdit;
  const stroke = invalid ? e.invalid : e.stroke;
  const dashed = {
    extensions: [new PathStyleExtension({ dash: true })],
    // Props of the dash extension, which the layer's type does not list; the dash is in screen pixels.
    ...({ getDashArray: e.dash, dashUnits: 'pixels' } as object),
  };
  return [
    points.length >= 3
      ? new PolygonLayer<LngLat[]>({
          id: 'overlay-area-edit-outline',
          data: [points],
          getPolygon: (d) => d,
          stroked: true,
          filled: true,
          lineWidthUnits: 'pixels',
          getLineWidth: e.width,
          getLineColor: rgba(stroke),
          getFillColor: rgba(stroke, e.fillAlpha),
          pickable: false,
          ...dashed,
        })
      : new PathLayer<LngLat[]>({
          id: 'overlay-area-edit-outline',
          data: [points],
          getPath: (d) => d,
          widthUnits: 'pixels',
          getWidth: e.width,
          getColor: rgba(stroke),
          pickable: false,
          ...dashed,
        }),
    new ScatterplotLayer<LngLat>({
      id: 'overlay-area-edit-vertices',
      data: points,
      getPosition: (d) => d,
      radiusUnits: 'pixels',
      getRadius: e.vertex.radius,
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: e.vertex.width,
      getLineColor: rgba(stroke),
      getFillColor: rgba(e.vertex.fill),
      pickable: false,
    }),
  ];
}
