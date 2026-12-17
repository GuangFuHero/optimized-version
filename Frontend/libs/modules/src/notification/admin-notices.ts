// SPDX-License-Identifier: GPL-3.0-only
import { z } from 'zod';

import { AnnouncementPlacement } from '@rescue-frontend/data-access/admin';

import { adminHref } from '../route/admin-routes';
import type { PageHref } from '../route/paths';
import { timeAgo } from '../time';
import { adminNoticeText } from './admin-notice-text';
import type { NotificationRow } from './site-notices';

export type AdminNoticeKind =
  | 'suggestion'
  | 'dedup'
  | 'role'
  | 'assign'
  | 'team'
  | 'station'
  | 'announcement';

export const ADMIN_NOTICE_GROUPS = {
  act: { title: '等你處理', hint: '點一下直接去處理' },
  team: { title: '你的團隊', hint: '跟你的團隊有關的動態' },
};

export type AdminNoticeGroup = keyof typeof ADMIN_NOTICE_GROUPS;

type AdminNoticeRow = Pick<
  NotificationRow,
  'type' | 'ref_type' | 'ref_uuid' | 'params'
>;

export interface AdminNotice
  extends Pick<NotificationRow, 'uuid' | 'read'>,
    ReturnType<typeof adminNoticeText> {
  kind: AdminNoticeKind;
  group: AdminNoticeGroup;
  createdAt: string | null;
  ago: string | null;
  href: PageHref;
  countsOnBell: boolean;
}

const noticeId = z.string().trim().min(1).nullish();
const teamName = z.string().min(1);

function adminNoticeTarget({
  type,
  params,
  ref_type,
  ref_uuid,
}: AdminNoticeRow): Pick<AdminNotice, 'kind' | 'group' | 'href'> | null {
  const referenceId = (entity: string) =>
    ref_type === entity ? ref_uuid || null : null;
  const stationHref = () =>
    adminHref('/stations', { station: referenceId('station') });

  switch (type) {
    case 'station_suggestion_created':
      return { kind: 'suggestion', group: 'act', href: stationHref() };
    case 'dedup_review_pending':
      return { kind: 'dedup', group: 'act', href: adminHref('/audit') };
    case 'role_request_submitted': {
      const joiningTeam = teamName.safeParse(params?.['team_name']).success;
      return {
        kind: 'role',
        group: 'act',
        href: adminHref(joiningTeam ? '/teams' : '/users'),
      };
    }
    case 'station_assigned':
    case 'station_unassigned':
      return { kind: 'assign', group: 'team', href: stationHref() };
    case 'zone_assigned':
    case 'zone_unassigned': {
      const zone =
        noticeId.safeParse(params?.['zone_uuid']).data ??
        referenceId('work_zone');
      return {
        kind: 'assign',
        group: 'team',
        href: adminHref('/map', { zone }),
      };
    }
    case 'team_member_added':
    case 'team_suspended':
      return { kind: 'team', group: 'team', href: adminHref('/teams') };
    case 'resource_station_updated':
      return { kind: 'station', group: 'team', href: stationHref() };
    case 'announcement_published': {
      if (params?.['placement'] !== AnnouncementPlacement.AdminPage)
        return null;
      const announcement =
        noticeId.safeParse(params['announcement_uuid']).data ??
        referenceId('announcement');
      return {
        kind: 'announcement',
        group: 'team',
        href: adminHref('/announcements', { announcement }),
      };
    }
    default:
      return null;
  }
}

export function adminNoticeHref(row: AdminNoticeRow) {
  return adminNoticeTarget(row)?.href ?? null;
}

export function noticeHrefFrom(
  href: string,
  pathname: string,
  search: string,
): string {
  const [path, query] = href.split('?', 2);

  if (path !== pathname || !query) {
    return href;
  }

  const merged = new URLSearchParams(search);
  const original = merged.toString();

  for (const [key, value] of new URLSearchParams(query)) {
    merged.set(key, value);
  }

  const next = merged.toString();
  return next === original ? pathname + search : `${path}?${next}`;
}

export function readAdminNotices(
  rows: readonly NotificationRow[],
  now: Date = new Date(),
): AdminNotice[] {
  return rows.flatMap((row) => {
    const target = adminNoticeTarget(row);
    if (!target) return [];

    return [
      {
        ...target,
        ...adminNoticeText(row),
        uuid: row.uuid,
        read: row.read,
        createdAt: row.created_at ?? null,
        ago: timeAgo(row.created_at, now),
        countsOnBell: row.type !== 'resource_station_updated',
      },
    ];
  });
}

export function groupAdminNotices(
  notices: readonly AdminNotice[],
): { group: AdminNoticeGroup; notices: AdminNotice[]; unread: number }[] {
  return (['act', 'team'] as const)
    .map((group) => {
      const inGroup = notices.filter((notice) => notice.group === group);

      return {
        group,
        notices: inGroup,
        unread: inGroup.filter((notice) => !notice.read).length,
      };
    })
    .filter(({ notices: inGroup }) => inGroup.length > 0);
}
