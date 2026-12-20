// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import { noticeLanding } from './admin-notice-landing';

const ADMIN: string[] = [];
const SUPER = ['rbac.assign'];

const join = { team_name: '慈濟', team_uuid: 't1', request_uuid: 'r1' };

function request(
  params: Record<string, unknown> | null,
  ref: { ref_type?: string | null; ref_uuid?: string | null } = {},
) {
  return {
    type: 'role_request_submitted',
    ref_type: ref.ref_type ?? null,
    ref_uuid: ref.ref_uuid ?? null,
    params,
  };
}

function added(
  params: Record<string, unknown> | null,
  ref: { ref_type?: string | null; ref_uuid?: string | null } = {},
) {
  return {
    type: 'team_member_added',
    ref_type: ref.ref_type ?? null,
    ref_uuid: ref.ref_uuid ?? null,
    params,
  };
}

describe('noticeLanding: role_request_submitted', () => {
  it('sends a team admin to that team’s queue, on the request', () => {
    expect(noticeLanding(request(join), ADMIN)).toBe(
      '/teams?team=t1&tab=queue&request=r1',
    );
  });

  it('sends a super admin to 成員與權限 for a join request', () => {
    expect(noticeLanding(request(join), SUPER)).toBe(
      '/users?tab=queue&request=r1',
    );
  });

  it.each([
    [
      'a platform role',
      { team_name: null, requested_role: 'data_auditor', request_uuid: 'r1' },
    ],
    ['a new team', { team_name: null, new_team_name: 'N', request_uuid: 'r1' }],
  ])('sends %s to 成員與權限 whoever reads it', (_, params) => {
    expect(noticeLanding(request(params), ADMIN)).toBe(
      '/users?tab=queue&request=r1',
    );
    expect(noticeLanding(request(params), SUPER)).toBe(
      '/users?tab=queue&request=r1',
    );
  });

  it('reads an empty team_name as no team', () => {
    expect(noticeLanding(request({ ...join, team_name: '' }), ADMIN)).toBe(
      '/users?tab=queue&request=r1',
    );
  });

  it('falls back to ref_uuid for the request, when ref_type fits', () => {
    const params = { team_name: '慈濟', team_uuid: 't1' };

    expect(
      noticeLanding(
        request(params, { ref_type: 'role_request', ref_uuid: 'r9' }),
        ADMIN,
      ),
    ).toBe('/teams?team=t1&tab=queue&request=r9');
    expect(
      noticeLanding(
        request(params, { ref_type: 'team', ref_uuid: 'r9' }),
        ADMIN,
      ),
    ).toBe('/teams?team=t1&tab=queue');
  });

  it('falls back to the tab alone for the oldest notices', () => {
    expect(noticeLanding(request({ team_name: '慈濟' }), ADMIN)).toBe(
      '/teams?tab=queue',
    );
    expect(noticeLanding(request(null), SUPER)).toBe('/users?tab=queue');
  });
});

describe('noticeLanding: team_member_added', () => {
  it('opens the team for an admin', () => {
    expect(
      noticeLanding(added({ role: 'admin', team_uuid: 't1' }), ADMIN),
    ).toBe('/teams?team=t1');
  });

  it('falls back to ref_uuid, then to the page', () => {
    expect(
      noticeLanding(
        added({ role: 'admin' }, { ref_type: 'team', ref_uuid: 't2' }),
        ADMIN,
      ),
    ).toBe('/teams?team=t2');
    expect(
      noticeLanding(
        added({ role: 'admin' }, { ref_type: 'station', ref_uuid: 't2' }),
        ADMIN,
      ),
    ).toBe('/teams');
  });

  it('has no link for another role, or none', () => {
    expect(
      noticeLanding(added({ role: 'member', team_uuid: 't1' }), ADMIN),
    ).toBeNull();
    expect(noticeLanding(added({ team_uuid: 't1' }), ADMIN)).toBeNull();
    expect(noticeLanding(added(null), ADMIN)).toBeNull();
  });
});

describe('noticeLanding: other types', () => {
  it('leaves them to their page', () => {
    expect(
      noticeLanding(
        { type: 'team_suspended', ref_type: null, ref_uuid: null },
        ADMIN,
      ),
    ).toBeUndefined();
  });
});
