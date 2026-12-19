// SPDX-License-Identifier: GPL-3.0-only
/**
 * Where a back-office notice about a team or a role request lands: the page, the tab and the row
 * the person has to act on. Pure, so the rules are testable without the bell. A notice sent before
 * the backend put `team_uuid` and `request_uuid` in `params` falls back to `ref_uuid` (when
 * `ref_type` fits), then to the tab alone.
 */

import { adminHref } from '../route/admin-routes';
import type { NotificationRow } from './site-notices';

type LandingRow = Pick<
  NotificationRow,
  'type' | 'ref_type' | 'ref_uuid' | 'params'
>;

/** A non-empty string param, or null. */
function text(row: LandingRow, key: string): string | null {
  const value = row.params?.[key];

  return typeof value === 'string' && value !== '' ? value : null;
}

/** `ref_uuid` when it names the kind of thing asked for, else null. */
function refOf(row: LandingRow, refType: string): string | null {
  return row.ref_type === refType && row.ref_uuid ? row.ref_uuid : null;
}

/**
 * Where 「申請」 lands. The applicant's team (the join case) is reviewed by that team's admins on
 * 團隊, and by a super admin (`rbac.assign`) on 成員與權限, whose queue holds every request; a
 * platform role or a new team is the super admin's alone.
 */
function roleRequestLanding(row: LandingRow, canAssign: boolean): string {
  const request = text(row, 'request_uuid') ?? refOf(row, 'role_request');
  const joinsTeam = text(row, 'team_name') !== null;

  if (joinsTeam && !canAssign) {
    return adminHref('/teams', {
      team: text(row, 'team_uuid'),
      tab: 'queue',
      request,
    });
  }

  return adminHref('/users', { tab: 'queue', request });
}

/** 你已加入團隊: only an admin has a team page to open; a member has nowhere to go. */
function teamMemberAddedLanding(row: LandingRow): string | null {
  if (text(row, 'role') !== 'admin') {
    return null;
  }

  return adminHref('/teams', {
    team: text(row, 'team_uuid') ?? refOf(row, 'team'),
  });
}

/**
 * The landing of a notice type that has its own rules: a link, or null for a notice that only
 * marks itself read. `undefined` for any other type, which keeps the page it is listed under.
 */
export function noticeLanding(
  row: LandingRow,
  capabilities: readonly string[],
): string | null | undefined {
  switch (row.type) {
    case 'role_request_submitted':
      return roleRequestLanding(row, capabilities.includes('rbac.assign'));
    case 'team_member_added':
      return teamMemberAddedLanding(row);
    default:
      return undefined;
  }
}
