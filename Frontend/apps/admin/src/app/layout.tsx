// SPDX-License-Identifier: GPL-3.0-only
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import { DocumentLayout } from '@rescue-frontend/modules/document';
import type { ReactNode } from 'react';

import { Providers } from './providers';

export const metadata = {
  title: '島嶼守望管理平台',
  description: '任務與資源站點管理',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <DocumentLayout>
      <Providers>{children}</Providers>
    </DocumentLayout>
  );
}
