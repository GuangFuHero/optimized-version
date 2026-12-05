// SPDX-License-Identifier: GPL-3.0-only
/**
 * The curves the tutorial overlays move along, as plain functions of time.
 *
 * ffmpeg's own filter expressions cannot call into this file, so nothing here is handed to
 * ffmpeg as a string: `filtergraph.mjs` samples these per frame and writes the numbers it gets
 * into the filtergraph. That is why a curve may be any shape at all, including one that
 * overshoots past its target and settles back.
 */

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * A spring settling from 0 to 1, sampled at `frame`.
 *
 * A spring is a damped harmonic oscillator, and for a step input from rest it has a closed form,
 * so a frame's value is read straight off the curve rather than stepped towards from frame 0.
 * With the damping ratio `zeta` below 1 the spring is underdamped: it crosses 1 and comes back,
 * which is the overshoot that makes a spotlight land with some weight instead of easing in. At
 * `zeta` of 1 or above it approaches 1 without crossing it.
 *
 * `damping` and `stiffness` keep the meaning they have in the spring helpers of animation
 * libraries, so a curve tuned against one of those keeps its feel here.
 */
export function spring({ frame, fps, config }) {
  const { damping, stiffness, mass = 1 } = config;
  const t = Math.max(0, frame) / fps;
  const naturalFrequency = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));

  if (zeta < 1) {
    const dampedFrequency = naturalFrequency * Math.sqrt(1 - zeta * zeta);
    return (
      1 -
      Math.exp(-zeta * naturalFrequency * t) *
        (Math.cos(dampedFrequency * t) +
          ((zeta * naturalFrequency) / dampedFrequency) * Math.sin(dampedFrequency * t))
    );
  }
  return 1 - Math.exp(-naturalFrequency * t) * (1 + naturalFrequency * t);
}

/**
 * Maps `input` from one range onto another, clamped at both ends.
 *
 * Both ends are always clamped: every caller here reads a value for one frame, and a frame
 * outside the range wants the range's end, never a value extrapolated past it.
 */
export function interpolate(input, [inFrom, inTo], [outFrom, outTo], { easing } = {}) {
  const span = inTo - inFrom;
  const progress = clamp(span === 0 ? 1 : (input - inFrom) / span, 0, 1);
  return outFrom + (outTo - outFrom) * (easing ? easing(progress) : progress);
}
