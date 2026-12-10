// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { useQuery } from '@tanstack/react-query';

import { siteNotificationKeys, unreadNotificationCountQuery } from './api';
import { SITE_NOTICE_TYPE_LIST } from './site-notices';

/**
 * The bell's count. The desktop and the phone top bars are both mounted, one hidden by CSS, and each
 * holds a bell: under one key the two share a single poll. TanStack holds the interval while the tab
 * is hidden and reads at once when it comes back. A bell is there only for a signed-in viewer, and
 * signing out reloads the page.
 */
export function useUnreadSiteNotices(): number {
  const { data } = useQuery({
    ...unreadNotificationCountQuery(
      siteNotificationKeys.unread,
      SITE_NOTICE_TYPE_LIST,
    ),
    select: (summary) => summary.unread_count,
  });

  return data ?? 0;
}
