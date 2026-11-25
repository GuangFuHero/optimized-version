import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDebouncer } from "./debounce.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createDebouncer", () => {
  it("runs after the delay with no further call", () => {
    const fn = vi.fn();
    createDebouncer(3000).call(fn);
    vi.advanceTimersByTime(2999);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("restarts the wait on every call and runs only the last", () => {
    const first = vi.fn();
    const last = vi.fn();
    const debouncer = createDebouncer(3000);
    debouncer.call(first);
    vi.advanceTimersByTime(2000);
    debouncer.call(last);
    vi.advanceTimersByTime(2000);
    expect(last).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(first).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledOnce();
  });

  it("flush runs at once and cancels the pending call", () => {
    const pending = vi.fn();
    const now = vi.fn();
    const debouncer = createDebouncer(3000);
    debouncer.call(pending);
    debouncer.flush(now);
    expect(now).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(5000);
    expect(pending).not.toHaveBeenCalled();
  });

  it("cancel drops the pending call", () => {
    const fn = vi.fn();
    const debouncer = createDebouncer(3000);
    debouncer.call(fn);
    debouncer.cancel();
    vi.advanceTimersByTime(5000);
    expect(fn).not.toHaveBeenCalled();
  });

  it("runs at most the longest wait after the first call of a burst", () => {
    const fn = vi.fn();
    const debouncer = createDebouncer(1000, 1500);
    debouncer.call(fn);
    vi.advanceTimersByTime(800);
    debouncer.call(fn);
    vi.advanceTimersByTime(600);
    debouncer.call(fn);
    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("starts a new burst after a run", () => {
    const fn = vi.fn();
    const debouncer = createDebouncer(1000, 1500);
    debouncer.call(fn);
    vi.advanceTimersByTime(1000);
    debouncer.call(fn);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
