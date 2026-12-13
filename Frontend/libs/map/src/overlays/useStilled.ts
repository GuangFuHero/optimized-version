// SPDX-License-Identifier: GPL-3.0-only
import { useEffect, useState } from 'react';

const LESS_MOTION = '(prefers-reduced-motion: reduce)';

/**
 * Whether the viewer asked their system for less motion. The pulse holds still at its fullest
 * when they have, and follows the setting if they change it while the map is open.
 */
export function useStilled(): boolean {
  const [stilled, setStilled] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.(LESS_MOTION);
    if (!query) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStilled(query.matches);
    const onChange = (event: MediaQueryListEvent) => setStilled(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return stilled;
}
