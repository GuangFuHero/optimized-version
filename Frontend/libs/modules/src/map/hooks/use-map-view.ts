// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { useEffect, useState } from 'react';

import type { RescueMapHandle, RescueMapHandleView } from '../types';

/** The view of a vector map as the page reads it: at once, then each settled one, `settleMs` after the last when given. */
export function useMapView(
  handle: RescueMapHandle | null,
  { settleMs }: { settleMs?: number } = {},
) {
  const [read, setRead] = useState<{
    handle: RescueMapHandle | null;
    view: RescueMapHandleView | null;
  }>({ handle: null, view: null });
  if (read.handle !== handle) setRead({ handle, view: handle?.view() ?? null });
  useEffect(() => {
    if (!handle) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = handle.subscribe((view) => {
      clearTimeout(timer);
      if (settleMs)
        timer = setTimeout(() => setRead({ handle, view }), settleMs);
      else setRead({ handle, view });
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [handle, settleMs]);
  return read.view;
}
