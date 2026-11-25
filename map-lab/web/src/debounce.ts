/** Runs the latest `call` once `delayMs` has passed with no newer call; `flush` runs at once. */
export function createDebouncer(delayMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    call(fn: () => void) {
      clear();
      timer = setTimeout(() => {
        timer = undefined;
        fn();
      }, delayMs);
    },
    flush(fn: () => void) {
      clear();
      fn();
    },
    cancel: clear,
  };
}
