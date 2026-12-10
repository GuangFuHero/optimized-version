// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { queryOptions } from '@tanstack/react-query';

import { responseData } from '@rescue-frontend/data-access';
import type { components, paths } from '@rescue-frontend/data-access/openapi';

import { siteRestClient } from '../session/site-clients';

/** One page of `GET /notifications`. */
export type NotificationPage =
  components['schemas']['NotificationListResponse'];

/** A bell's unread count and whether any of those notifications is urgent. */
export type NotificationUnreadCount =
  components['schemas']['UnreadCountResponse'];

/** Notification type values accepted by the backend `types` filter. */
export type NotificationTypeFilter = NonNullable<
  NonNullable<
    paths['/api/v1/notifications']['get']['parameters']['query']
  >['types']
>[number];

/**
 * Where TanStack keeps the viewer's notifications: the bell's count and the drawer's list, both
 * under `all`, which is invalidated once a notice is read.
 */
export const siteNotificationKeys = {
  all: ['site-notifications'],
  unread: ['site-notifications', 'unread'],
  list: ['site-notifications', 'list'],
} as const;

/** The back office's bell reads the same notifications under its own keys, so the two never share a cache. */
export const adminNotificationKeys = {
  all: ['admin-notifications'],
  unread: ['admin-notifications', 'unread'],
  list: ['admin-notifications', 'list'],
} as const;

/**
 * The most the backend sends in one page.
 */
export const NOTIFICATION_PAGE_SIZE = 100;

/**
 * The viewer's notifications, urgent first and then newest first, as the backend orders them. An
 * omitted `types` asks for every type; an empty one asks for no type at all, which a query string
 * cannot say, so it answers here instead of reaching the backend and being read as omitted.
 */
export function listNotificationsAsync({
  page = 1,
  unreadOnly = false,
  types,
}: {
  page?: number;
  unreadOnly?: boolean;
  types?: readonly NotificationTypeFilter[];
} = {}): Promise<NotificationPage> {
  if (types?.length === 0) {
    return Promise.resolve({
      items: [],
      total: 0,
      page,
      page_size: NOTIFICATION_PAGE_SIZE,
      has_more: false,
    });
  }

  return siteRestClient
    .GET('/api/v1/notifications', {
      params: {
        query: {
          page,
          page_size: NOTIFICATION_PAGE_SIZE,
          unread_only: unreadOnly,
          ...(types ? { types: [...types] } : {}),
        },
      },
    })
    .then(responseData);
}

/** Unread count for the requested notification types; an empty `types` counts no type at all. */
export function getUnreadNotificationCountAsync(
  types?: readonly NotificationTypeFilter[],
): Promise<NotificationUnreadCount> {
  if (types?.length === 0) {
    return Promise.resolve({ unread_count: 0, has_urgent: false });
  }

  return siteRestClient
    .GET('/api/v1/notifications/unread-count', {
      params: {
        query: {
          ...(types ? { types: [...types] } : {}),
        },
      },
    })
    .then(responseData);
}

/**
 * How often a bell asks again while the tab is in view: nothing is pushed, so it polls, and a
 * hidden tab waits for its return (`note/notification-spec-explained.md`, spec §6).
 */
export const NOTIFICATION_POLL_INTERVAL_MS = 60_000;

/**
 * A bell's read of the viewer's unread notifications, polled: the 100 newest at most of the
 * requested types, each bell keeping its own under its own key. A failed read keeps the last
 * answer and raises no error toast: nobody asked.
 */
export function unreadNotificationsQuery(
  queryKey:
    | typeof siteNotificationKeys.unread
    | typeof adminNotificationKeys.unread,
  types?: readonly NotificationTypeFilter[],
) {
  return queryOptions({
    queryKey: [...queryKey, types ?? null] as const,
    queryFn: () => listNotificationsAsync({ unreadOnly: true, types }),
    refetchInterval: NOTIFICATION_POLL_INTERVAL_MS,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    meta: { quietErrors: true },
  });
}

/**
 * A bell's polled unread count for the requested notification types.
 */
export function unreadNotificationCountQuery(
  queryKey:
    | typeof siteNotificationKeys.unread
    | typeof adminNotificationKeys.unread,
  types?: readonly NotificationTypeFilter[],
) {
  return queryOptions({
    queryKey: [...queryKey, types ?? null] as const,
    queryFn: () => getUnreadNotificationCountAsync(types),
    refetchInterval: NOTIFICATION_POLL_INTERVAL_MS,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    meta: { quietErrors: true },
  });
}

/** One notification read. `read-all` would mark the back office's too, which the site does not show. */
export function markNotificationReadAsync(uuid: string) {
  return siteRestClient
    .PATCH('/api/v1/notifications/{uuid}/read', {
      params: { path: { uuid } },
    })
    .then(() => undefined);
}
