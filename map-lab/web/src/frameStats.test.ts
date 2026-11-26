import { describe, expect, it } from "vitest";
import { frameStats, summarizeRuns } from "./frameStats.ts";

describe("frameStats", () => {
  it("gives the median and 95th-percentile frame time and the average rate", () => {
    // 19 frames of 10 ms, then one of 100 ms.
    const times = [0];
    for (let i = 0; i < 19; i++) times.push(times.at(-1)! + 10);
    times.push(times.at(-1)! + 100);
    const stats = frameStats(times);
    expect(stats.frames).toBe(20);
    expect(stats.medianMs).toBe(10);
    expect(stats.p95Ms).toBe(10);
    expect(stats.fps).toBeCloseTo(20 / 0.29, 5);
  });

  it("shows a slow tail once more than 5% of frames are slow", () => {
    const times = [0];
    for (const gap of [...Array(18).fill(10), 100, 100]) times.push(times.at(-1)! + gap);
    expect(frameStats(times).p95Ms).toBe(100);
  });

  it("needs two timestamps", () => {
    expect(() => frameStats([5])).toThrow();
  });
});

describe("summarizeRuns", () => {
  const run = (fps: number) => ({ frames: 100, fps, medianMs: 1000 / fps, p95Ms: 2000 / fps });

  it("picks the run with the median fps and reports the spread", () => {
    const summary = summarizeRuns([run(30), run(10), run(20)]);
    expect(summary.median.fps).toBe(20);
    expect([summary.minFps, summary.maxFps]).toEqual([10, 30]);
  });
  it("takes the only run as it is", () => {
    expect(summarizeRuns([run(42)]).median.fps).toBe(42);
  });
  it("needs a run", () => {
    expect(() => summarizeRuns([])).toThrow();
  });
});
