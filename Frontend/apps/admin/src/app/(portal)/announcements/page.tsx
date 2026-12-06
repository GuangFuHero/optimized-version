// SPDX-License-Identifier: GPL-3.0-only
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { AnnouncementPage } from '@rescue-frontend/modules';

export const metadata: Metadata = {
  title: '緊急公告 - 島嶼守望管理平台',
  description: '島嶼守望管理平台緊急公告',
};

// The page reads `?announcement=` with `useQueryStates`, which needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <AnnouncementPage />
    </Suspense>
  );
}
