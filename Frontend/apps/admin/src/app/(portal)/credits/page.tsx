// SPDX-License-Identifier: GPL-3.0-only
import { CreditsPage } from '@rescue-frontend/modules';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: '地圖資料來源 - 島嶼守望管理平台',
};

export default function Page() {
  return <CreditsPage />;
}
