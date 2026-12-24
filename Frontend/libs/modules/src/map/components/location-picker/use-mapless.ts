// SPDX-License-Identifier: GPL-3.0-only
import { useState, useSyncExternalStore } from 'react';

import { supportsWebGL2 } from '../vector-map-canvas/webgl2';

const subscribe = () => () => undefined;

/** True once this browser is known to lack WebGL 2, probed once per mount; false on the server and before mount. */
export function useMapless() {
  const [read] = useState(() => {
    let answer: boolean | undefined;
    return () => (answer ??= !supportsWebGL2());
  });

  return useSyncExternalStore(subscribe, read, () => false);
}
