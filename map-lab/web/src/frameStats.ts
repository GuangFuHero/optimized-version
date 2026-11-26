export interface FrameStats {
  frames: number;
  fps: number;
  medianMs: number;
  /** The frame time that 95% of frames beat; its inverse is the 5th-percentile frame rate. */
  p95Ms: number;
}

/** Frame time statistics from the timestamps (in ms) at which successive frames were drawn. */
export function frameStats(timestamps: number[]): FrameStats {
  const gaps = timestamps.slice(1).map((time, i) => time - timestamps[i]);
  if (gaps.length === 0) throw new Error("need at least two frames");
  const sorted = [...gaps].sort((a, b) => a - b);
  const at = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
  const seconds = (timestamps.at(-1)! - timestamps[0]) / 1000;
  return { frames: gaps.length, fps: gaps.length / seconds, medianMs: at(0.5), p95Ms: at(0.95) };
}
