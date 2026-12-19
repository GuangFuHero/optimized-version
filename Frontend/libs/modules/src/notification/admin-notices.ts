// SPDX-License-Identifier: GPL-3.0-only
/**
 * The back office's inbox: what the top bar's bell lists for a coordinator, gov or team account.
 * The site's bell (`site-notices.ts`) keeps what is about the viewer's own needs; this one keeps
 * what asks for the back office's attention, or tells it what changed on its team. Both read the
 * same `GET /notifications`, and each shows only the types it knows.
 */

import { adminHref, type AdminRoute } from '../route/admin-routes';
import { timeAgo } from '../time';
import { noticeLanding } from './admin-notice-landing';
import { adminNoticeText } from './admin-notice-text';
import type { NotificationRow } from './site-notices';

/** The kinds of notice the back office shows, each with its own icon. */
export type AdminNoticeKind =
  | 'suggestion'
  | 'dedup'
  | 'role'
  | 'assign'
  | 'team'
  | 'station';

/** 等你處理: something to do. 你的團隊: something that happened. */
export type AdminNoticeGroup = 'act' | 'team';

export const ADMIN_NOTICE_GROUPS: Record<
  AdminNoticeGroup,
  { title: string; hint: string }
> = {
  act: { title: '等你處理', hint: '點一下直接去處理' },
  team: { title: '你的團隊', hint: '跟你的團隊有關的動態' },
};

type AdminNoticeTarget = 'station' | 'zone';

type AdminNoticeDestination =
  | {
      page: AdminRoute;
      opens?: never;
    }
  | {
      /** Opens the station or zone the notice names, or its route when none is named. */
      opens: AdminNoticeTarget;
      page?: never;
    };

type AdminNoticeEntry = AdminNoticeDestination & {
  kind: AdminNoticeKind;
  group: AdminNoticeGroup;
  /** Whether it adds to the bell's number. A station's data changing is news, not a task. */
  countsOnBell?: false;
};

/**
 * The backend's event types the back office shows, how each reads, and what it opens. A list of
 * what to show rather than of what to hide, so an event added later stays out until someone
 * decides it is for the back office.
 */
const ADMIN_NOTICE_TYPES: Partial<Record<string, AdminNoticeEntry>> = {
  // Opens the station to review it. A notice sent before the backend reffed the station (it reffed
  // the suggestion, which no route reads) opens the list.
  station_suggestion_created: {
    kind: 'suggestion',
    group: 'act',
    opens: 'station',
  },
  dedup_review_pending: { kind: 'dedup', group: 'act', page: '/audit' },
  // A platform role, or a new team, is the super admin's to decide (成員與權限); joining a team is
  // that team's admins' (團隊), who get the notice too. `noticeLanding` picks the page and the row.
  role_request_submitted: { kind: 'role', group: 'act', page: '/users' },
  station_assigned: {
    kind: 'assign',
    group: 'team',
    opens: 'station',
  },
  station_unassigned: {
    kind: 'assign',
    group: 'team',
    opens: 'station',
  },
  zone_assigned: { kind: 'assign', group: 'team', opens: 'zone' },
  zone_unassigned: {
    kind: 'assign',
    group: 'team',
    opens: 'zone',
  },
  team_member_added: { kind: 'team', group: 'team', page: '/teams' },
  team_suspended: { kind: 'team', group: 'team', page: '/teams' },
  resource_station_updated: {
    kind: 'station',
    group: 'team',
    opens: 'station',
    countsOnBell: false,
  },
};

/**
 * The page a notice opens, or null for a type that is not the back office's, or for a notice
 * with nowhere to go. A notice that names a station or zone opens it; a team or role request
 * opens the tab and row `noticeLanding` names for the viewer's `capabilities`; one that names
 * anything else, a suggestion included, opens the page.
 */
export function adminNoticeHref(
  row: Pick<NotificationRow, 'type' | 'ref_type' | 'ref_uuid' | 'params'>,
  capabilities: readonly string[] = [],
): string | null {
  const entry = ADMIN_NOTICE_TYPES[row.type];

  return entry ? hrefOf(entry, row, capabilities) : null;
}

function hrefOf(
  entry: AdminNoticeEntry,
  row: Pick<NotificationRow, 'type' | 'ref_type' | 'ref_uuid' | 'params'>,
  capabilities: readonly string[],
): string | null {
  const { ref_type, ref_uuid } = row;
  if (entry.opens) {
    if (entry.opens === 'station') {
      return ref_type === 'station' && ref_uuid
        ? adminHref('/stations', { station: ref_uuid })
        : adminHref('/stations');
    }
    return ref_type === 'work_zone' && ref_uuid
      ? adminHref('/map', { zone: ref_uuid })
      : adminHref('/map');
  }

  const landing = noticeLanding(row, capabilities);

  return landing === undefined ? adminHref(entry.page) : landing;
}

/** Pages whose link replaces the query there: a leftover `request`, `member` or `tab` would mislead. */
const REPLACES_QUERY = new Set<string>(['/teams', '/users', '/audit']);

/**
 * Where a notice's link goes from the page the viewer is on. Already on the page it links to, its
 * query is laid over the one there, so a station opens on 資源站點管理 without resetting the
 * filters or the view, as the prototype opens it in place. 團隊, 成員與權限 and 重複審核 are not
 * laid over: their link replaces the query. A link without a query opens as it is.
 */
export function noticeHrefFrom(
  href: string,
  pathname: string,
  search: string,
): string {
  const [path, query] = href.split('?', 2);

  if (path !== pathname || !query || REPLACES_QUERY.has(path)) {
    return href;
  }

  const merged = new URLSearchParams(search);

  for (const [key, value] of new URLSearchParams(query)) {
    merged.set(key, value);
  }

  return `${path}?${merged.toString()}`;
}

/** A notice as the bell shows it. */
export interface AdminNotice {
  uuid: string;
  kind: AdminNoticeKind;
  group: AdminNoticeGroup;
  summary: string;
  detail: string | null;
  read: boolean;
  createdAt: string | null;
  /** 「25 分鐘前」, or null for a notice with no time on it. */
  ago: string | null;
  /** Where it opens, or null for a notice with nowhere to go: clicking it only marks it read. */
  href: string | null;
  countsOnBell: boolean;
  /** The application it is about has been decided; the backend has marked it read too. */
  resolved: boolean;
}

/** Still waiting on the viewer: not read, and not about an application someone has decided. */
export function isUnreadNotice(notice: Pick<AdminNotice, 'read' | 'resolved'>) {
  return !notice.read && !notice.resolved;
}

/**
 * The notices the back office shows, in the order the server sends them. The viewer's
 * `capabilities` decide where a request notice lands (a super admin reviews on 成員與權限).
 */
export function readAdminNotices(
  rows: readonly NotificationRow[],
  now: Date = new Date(),
  capabilities: readonly string[] = [],
): AdminNotice[] {
  return rows.flatMap((row) => {
    const entry = ADMIN_NOTICE_TYPES[row.type];

    if (!entry) {
      return [];
    }

    const text = adminNoticeText(row);

    return [
      {
        uuid: row.uuid,
        kind: entry.kind,
        group: entry.group,
        summary: text.summary,
        detail: text.detail,
        read: row.read,
        createdAt: row.created_at ?? null,
        ago: timeAgo(row.created_at, now),
        href: hrefOf(entry, row, capabilities),
        countsOnBell: entry.countsOnBell !== false,
        resolved: row.resolved,
      },
    ];
  });
}

/** The notices under their headings, 等你處理 first, each with its unread count; an empty one is left out. */
export function groupAdminNotices(
  notices: readonly AdminNotice[],
): { group: AdminNoticeGroup; notices: AdminNotice[]; unread: number }[] {
  return (['act', 'team'] as const)
    .map((group) => {
      const inGroup = notices.filter((notice) => notice.group === group);

      return {
        group,
        notices: inGroup,
        unread: inGroup.filter(isUnreadNotice).length,
      };
    })
    .filter(({ notices: inGroup }) => inGroup.length > 0);
}
