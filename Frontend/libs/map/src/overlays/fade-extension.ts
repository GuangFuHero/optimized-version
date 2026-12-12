// SPDX-License-Identifier: GPL-3.0-only
import { LayerExtension } from '@deck.gl/core';
import type { Layer } from '@deck.gl/core';
import { OUTSIDE } from './fade.ts';

export interface FadeCurveProps {
  /** The fade this layer's picture is drawn with, or nothing for a picture drawn as it is. */
  fadeCurve?: {
    /** Where the fill starts to fade, as a share of the depth to the deepest point. */
    start: number;
    /** Where it has faded away. */
    end: number;
    /** How much depth one texel covers, which sets how far the outline is softened. */
    pixel: number;
    /** The area's colour, 0 to 1 per channel. */
    tint: [number, number, number];
  } | null;
}

interface FadeCurveUniforms {
  start: number;
  end: number;
  pixel: number;
  outside: number;
  tint: [number, number, number];
}

const uniformBlock = /* glsl */ `\
layout(std140) uniform fadeCurveUniforms {
  float start;
  float end;
  float pixel;
  float outside;
  vec3 tint;
} fadeCurve;
`;

const fadeCurveModule = {
  name: 'fadeCurve',
  fs: uniformBlock,
  inject: {
    // The texture's red channel holds the depth inside the outline. Matches fadeValue() in
    // fade.ts, which the tests check.
    'fs:DECKGL_FILTER_COLOR': /* glsl */ `
  // The picture puts the outline at OUTSIDE (see fade.ts); below it is outside the area.
  float depth = (color.r - fadeCurve.outside) / (1.0 - fadeCurve.outside);
  float from = clamp(fadeCurve.start, 0.0, 0.98);
  float to = clamp(fadeCurve.end, from + 0.01, 1.0);
  float fade = depth <= from ? 1.0 : max(0.0, 1.0 - (depth - from) / (to - from));
  // The outline itself is softened over about one texel, measured on screen rather than in the
  // picture, so it stays an even hairline however far the area is zoomed in.
  float edge = max(fwidth(depth), fadeCurve.pixel * 0.5);
  // The picture only ever carried the depth, so the colour is the area's own tint.
  color = vec4(fadeCurve.tint, fade * smoothstep(0.0, edge, depth));
`,
  },
  uniformTypes: {
    start: 'f32',
    end: 'f32',
    pixel: 'f32',
    outside: 'f32',
    tint: 'vec3<f32>',
  },
} as const;

/**
 * Turns an area's distance field into its fill where it is drawn: the picture holds how deep
 * inside the outline each point is, and this applies the fade curve and softens the outline in
 * the shader, so the edge stays sharp at any zoom.
 */
export class FadeCurveExtension extends LayerExtension {
  static extensionName = 'FadeCurveExtension';
  static defaultProps = { fadeCurve: null };

  getShaders() {
    return { modules: [fadeCurveModule] };
  }

  draw(this: Layer<FadeCurveProps>) {
    const self = this as unknown as {
      props: FadeCurveProps;
      setShaderModuleProps(props: { fadeCurve: FadeCurveUniforms }): void;
    };
    const { fadeCurve } = self.props;
    if (!fadeCurve) return;
    self.setShaderModuleProps({
      fadeCurve: {
        start: fadeCurve.start,
        end: fadeCurve.end,
        pixel: fadeCurve.pixel,
        outside: OUTSIDE,
        tint: fadeCurve.tint,
      },
    });
  }
}
