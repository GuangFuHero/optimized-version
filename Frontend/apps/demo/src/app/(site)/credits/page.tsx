// SPDX-License-Identifier: GPL-3.0-only
import { CREDITS_WORDING, CreditsPage } from '@rescue-frontend/modules';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: `${CREDITS_WORDING.title} - 島嶼守望`,
};

export default function Page() {
  return <CreditsPage />;
}
