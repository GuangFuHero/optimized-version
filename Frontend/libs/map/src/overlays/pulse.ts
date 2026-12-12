// SPDX-License-Identifier: GPL-3.0-only
import { LayerExtension } from '@deck.gl/core';
import type { Layer } from '@deck.gl/core';

/**
 * How a layer's pulse is driven: `glow` fades a halo's opacity between `minOpacity` and 1,
 * `ping` grows a ring to `scale` times its size while it fades out from `opacity` to nothing.
 */
export type PulseKind = 'glow' | 'ping';

export interface PulseProps {
  /** The pulse this layer takes, or nothing for a layer that does not pulse. */
  pulse?: {
    kind: PulseKind;
    /** Seconds one pulse takes. */
    period: number;
    /** A glow's faintest opacity, as a share of its full strength. */
    minOpacity: number;
    /** A ping's widest spread, as a multiple of its own size. */
    scale: number;
    /** A ping's opacity where it starts. */
    opacity: number;
    /** Whether the viewer asked for less motion, which holds the pulse still at its fullest. */
    stilled: boolean;
  } | null;
}

interface PulseUniforms {
  /** Seconds since the page began drawing; the shader takes the phase from it. */
  time: number;
  period: number;
  minOpacity: number;
  scale: number;
  opacity: number;
  /** 0 for a glow, 1 for a ping. */
  kind: number;
  stilled: number;
}

const uniformBlock = /* glsl */ `\
layout(std140) uniform pulseUniforms {
  float time;
  float period;
  float minOpacity;
  float scale;
  float opacity;
  float kind;
  float stilled;
} pulse;
`;

// Matches glowOpacity() and pingLook() in glow.ts; the two must stay in step.
const shared = /* glsl */ `
float pulse_phase() {
  return pulse.stilled > 0.5 ? 0.0 : fract(pulse.time / max(pulse.period, 0.001));
}

float pulse_glowOpacity() {
  float phase = pulse_phase();
  return pulse.minOpacity
    + (1.0 - pulse.minOpacity) * (0.5 + 0.5 * cos(6.283185307179586 * phase));
}
`;

const pulseModule = {
  name: 'pulse',
  vs: uniformBlock + shared,
  fs: uniformBlock + shared,
  inject: {
    // A ping grows about its anchor, which is why the glow sprites anchor a ping at its own centre.
    'vs:DECKGL_FILTER_SIZE': /* glsl */ `
  if (pulse.kind > 0.5) {
    size *= 1.0 + (pulse.scale - 1.0) * pulse_phase();
  }
`,
    'fs:DECKGL_FILTER_COLOR': /* glsl */ `
  if (pulse.kind > 0.5) {
    color.a *= pulse.opacity * (1.0 - pulse_phase());
  } else {
    color.a *= pulse_glowOpacity();
  }
`,
  },
  uniformTypes: {
    time: 'f32',
    period: 'f32',
    minOpacity: 'f32',
    scale: 'f32',
    opacity: 'f32',
    kind: 'f32',
    stilled: 'f32',
  },
} as const;

/**
 * Pulses a glow or ping layer in the shader, from a clock the layer reads itself, so that the
 * animation never re-renders React or rebuilds the layers. A layer without `pulse` is left alone.
 */
export class PulseExtension extends LayerExtension {
  static extensionName = 'PulseExtension';
  static defaultProps = { pulse: null };

  getShaders() {
    return { modules: [pulseModule] };
  }

  draw(this: Layer<PulseProps>) {
    const self = this as unknown as {
      props: PulseProps;
      setShaderModuleProps(props: { pulse: PulseUniforms }): void;
      setNeedsRedraw(): void;
    };
    const { pulse } = self.props;
    if (!pulse) return;
    self.setShaderModuleProps({
      pulse: {
        time: performance.now() / 1000,
        period: pulse.period,
        minOpacity: pulse.minOpacity,
        scale: pulse.scale,
        opacity: pulse.opacity,
        kind: pulse.kind === 'ping' ? 1 : 0,
        stilled: pulse.stilled ? 1 : 0,
      },
    });
    // A still pulse never changes, so it does not ask for the next frame.
    if (!pulse.stilled) self.setNeedsRedraw();
  }
}
