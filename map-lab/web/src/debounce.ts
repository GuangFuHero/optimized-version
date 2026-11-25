/**
 * Runs the latest `call` once `delayMs` has passed with no newer call, but at most `maxWaitMs`
 * after the first call of a burst; `flush` runs at once.
 */
export function createDebouncer(delayMs: number, maxWaitMs = Infinity) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let burstStart = 0;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    call(fn: () => void) {
      const now = Date.now();
      if (timer === undefined) burstStart = now;
      clear();
      timer = setTimeout(
        () => {
          timer = undefined;
          fn();
        },
        Math.max(0, Math.min(delayMs, burstStart + maxWaitMs - now)),
      );
    },
    flush(fn: () => void) {
      clear();
      fn();
    },
    cancel: clear,
  };
}
