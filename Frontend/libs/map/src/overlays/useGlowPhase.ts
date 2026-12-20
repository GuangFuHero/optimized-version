// SPDX-License-Identifier: GPL-3.0-only
import { useEffect, useState } from 'react';
import { pings } from './glow.ts';
import { GLOW_LEVELS } from './h3.ts';
import type { OverlayStyle } from './style.ts';

/** How often the pulse is redrawn: eight times a second is smooth for a slow glow and light for the page. */
const PULSE_TICK_MS = 125;

/**
 * Where the glow's pulse is, 0 to 1 around one period. With no pulse on, or with reduced motion asked for, there is no timer and the glow stays still; with a pulse on, the page re-renders every `PULSE_TICK_MS` while its tab is visible.
 */
export function useGlowPhase(style: OverlayStyle | null): number {
  const [phase, setPhase] = useState(0);
  const pulse =
    !!style &&
    GLOW_LEVELS.some((level) => style.glow[level].pulse || pings(style, level));
  const period = style?.glow.pulsePeriod ?? 2.5;
  useEffect(() => {
    if (
      !pulse ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPhase(0);
      return;
    }
    const start = performance.now();
    const timer = window.setInterval(() => {
      if (!document.hidden)
        setPhase(((performance.now() - start) / 1000 / period) % 1);
    }, PULSE_TICK_MS);
    return () => window.clearInterval(timer);
  }, [pulse, period]);
  return phase;
}
