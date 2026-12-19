// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import {
  bellLabel,
  countUnreadSiteNotices,
  notMarkedRead,
  PAGES_READ_UNASKED,
  readSiteNotices,
  readsNextPageUnasked,
  ticketOfNeed,
  withReadState,
  type NotificationRow,
} from './site-notices';

function row(overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    uuid: 'notice-1',
    recipient_uuid: 'viewer',
    actor_uuid: 'volunteer',
    type: 'task_claimed',
    priority: 'high',
    ref_type: 'ticket_task',
    ref_uuid: 'need-1',
    title: '林佩珊 承接了你的「分送志工」',
    body: '大進村獨居長者物資配送　目前 2/6 人',
    read: false,
    read_at: null,
    resolved: false,
    resolved_at: null,
    created_at: '2026-10-21T06:05:00Z',
    ...overrides,
  };
}

describe('readSiteNotices', () => {
  it('keeps what is about the viewer and leaves out a site-wide announcement', () => {
    const announcement = row({
      uuid: 'notice-2',
      type: 'announcement_published',
      ref_type: 'announcement',
      title: '📢 全站重要公告',
    });

    expect(
      readSiteNotices([row(), announcement]).map((notice) => notice.uuid),
    ).toEqual(['notice-1']);
  });

  it('reads each of the site’s events as its kind of notice', () => {
    const events = {
      task_claimed: 'claimed',
      task_assignment_created: 'assigned',
      task_full: 'need-full',
      task_recruiting_stopped: 'need-full',
      task_assignment_removed: 'called-off',
      task_deleted: 'called-off',
      ticket_deleted: 'called-off',
      dedup_task_merged: 'merged',
      dedup_task_canceled: 'called-off',
      dedup_ticket_contact_changed: 'merged',
      dedup_ticket_merged: 'merged',
      dedup_ticket_updated: 'merged',
      ticket_audit_issue: 'audit-issue',
      role_request_approved: 'role-approved',
      role_request_rejected: 'role-rejected',
    };
    const rows = Object.keys(events).map((type) => row({ uuid: type, type }));

    expect(
      Object.fromEntries(
        readSiteNotices(rows).map((notice) => [notice.uuid, notice.kind]),
      ),
    ).toEqual(events);
  });

  it('leaves the back office’s notices for its own bell, for a viewer who works there too', () => {
    const backOffice = [
      'zone_assigned',
      'zone_unassigned',
      'team_member_added',
      'resource_station_updated',
      'station_assigned',
      'station_suggestion_created',
      'dedup_flag_ticket',
      'role_request_submitted',
    ].map((type) => row({ uuid: type, type }));

    expect(readSiteNotices(backOffice)).toEqual([]);
  });

  it('reads what the drawer shows: the words, whether it was read, and when, in Taiwan time', () => {
    expect(readSiteNotices([row()])).toEqual([
      {
        uuid: 'notice-1',
        kind: 'claimed',
        title: '林佩珊 承接了你的「分送志工」',
        body: '大進村獨居長者物資配送　目前 2/6 人',
        read: false,
        at: '10/21 14:05',
        needUuid: 'need-1',
        ticketUuid: null,
        opensStationReports: false,
        suggestionUuid: null,
        opensBackOffice: false,
        opensApplication: false,
      },
    ]);
  });

  it('points to the need of every notice about one, and to none for a ticket deleted whole', () => {
    const open = [
      'task_claimed',
      'task_assignment_created',
      'task_full',
      'task_recruiting_stopped',
      // Off the list, or the need is gone: the ticket is still there to read.
      'task_assignment_removed',
      'task_deleted',
    ];
    const needOf = (type: string) =>
      readSiteNotices([row({ type })])[0].needUuid;

    expect(open.map(needOf)).toEqual(Array(6).fill('need-1'));
    expect(needOf('ticket_deleted'), 'the ticket is gone').toBeNull();
    expect(
      needOf('role_request_approved'),
      'an application is not a need',
    ).toBeNull();
  });

  it('opens the ticket a notice about a need names, without looking the need up', () => {
    const params = { ticket_uuid: 'ticket-1', task_uuid: 'need-1' };
    const ticketOf = (type: string) =>
      readSiteNotices([row({ type, params })])[0].ticketUuid;

    expect(
      [
        'task_claimed',
        'task_assignment_created',
        'task_full',
        'task_recruiting_stopped',
        'task_assignment_removed',
        'task_deleted',
      ].map(ticketOf),
    ).toEqual(Array(6).fill('ticket-1'));
  });

  it('names no ticket for a notice sent before the backend named it', () => {
    const ticketOf = (params: NotificationRow['params']) =>
      readSiteNotices([row({ params })])[0].ticketUuid;

    expect(ticketOf(null)).toBeNull();
    expect(ticketOf({ task_name: '分送志工' })).toBeNull();
    expect(ticketOf({ ticket_uuid: null })).toBeNull();
  });

  it('opens the ticket a duplicate review kept, which each of its notices names (Spec 028 §6)', () => {
    const dedup = [
      'dedup_task_merged',
      'dedup_task_canceled',
      'dedup_ticket_contact_changed',
      'dedup_ticket_merged',
      'dedup_ticket_updated',
    ].map((type) =>
      row({ uuid: type, type, ref_type: 'ticket', ref_uuid: 'kept-ticket' }),
    );

    expect(
      readSiteNotices(dedup).map(({ ticketUuid, needUuid }) => [
        ticketUuid,
        needUuid,
      ]),
    ).toEqual(Array(5).fill(['kept-ticket', null]));
  });

  it('does not open the ticket a deletion names, which is gone', () => {
    const [deleted] = readSiteNotices([
      row({ type: 'ticket_deleted', ref_type: 'ticket', ref_uuid: 'gone' }),
    ]);

    expect(deleted.ticketUuid).toBeNull();
  });

  it('does not open a ticket deleted whole, though the notice names it', () => {
    const [deleted] = readSiteNotices([
      row({
        type: 'ticket_deleted',
        ref_type: 'ticket',
        ref_uuid: 'gone',
        params: { ticket_title: '大進村物資配送', ticket_uuid: 'gone' },
      }),
    ]);

    expect(deleted).toMatchObject({ ticketUuid: null, needUuid: null });
  });

  it('sends an approval to the back office and a rejection to the application drawer', () => {
    const [approved, rejected, claimed] = readSiteNotices([
      row({ type: 'role_request_approved', ref_type: 'role_request' }),
      row({ type: 'role_request_rejected', ref_type: 'role_request' }),
      row(),
    ]);

    expect(approved).toMatchObject({
      opensBackOffice: true,
      opensApplication: false,
    });
    expect(rejected).toMatchObject({
      opensBackOffice: false,
      opensApplication: true,
    });
    expect(claimed).toMatchObject({
      opensBackOffice: false,
      opensApplication: false,
    });
  });

  it('opens the ticket a data check found something wrong with, for the requester to put right', () => {
    const [issue] = readSiteNotices([
      row({
        type: 'ticket_audit_issue',
        ref_type: 'ticket',
        ref_uuid: 'checked-ticket',
        title: '求助單內容待確認：大進村獨居長者物資配送',
      }),
    ]);

    expect(issue).toMatchObject({
      kind: 'audit-issue',
      title: '求助單內容待確認：大進村獨居長者物資配送',
      ticketUuid: 'checked-ticket',
      needUuid: null,
    });
  });
});

describe('ticketOfNeed', () => {
  // As 我的任務 reads them: 我建立的 (`myTickets`) and 我承接的 (`myTaskAssignments`).
  const lists = {
    requests: [
      { uuid: 'my-ticket', tasks: [{ uuid: 'filed-need' }, { uuid: 'other' }] },
    ],
    claims: [
      { task: { uuid: 'claimed-need' }, ticket: { uuid: 'their-ticket' } },
    ],
  };

  it('finds the ticket of a need the viewer filed — someone is coming to it', () => {
    expect(ticketOfNeed('filed-need', lists)).toBe('my-ticket');
  });

  it('finds the ticket of a need the viewer is on — it filled, or recruiting stopped', () => {
    expect(ticketOfNeed('claimed-need', lists)).toBe('their-ticket');
  });

  it('finds nothing for a need on neither list, given back or deleted since', () => {
    expect(ticketOfNeed('gone-need', lists)).toBeNull();
  });
});

describe('readsNextPageUnasked', () => {
  const nothingShown = {
    shown: 0,
    pagesRead: 1,
    hasNextPage: true,
    nextPageFailed: false,
  };

  it('reads on while the pages read show nothing and another follows', () => {
    expect(readsNextPageUnasked(nothingShown)).toBe(true);
  });

  it('stops once something shows, at the last page, or after a read that failed', () => {
    expect(readsNextPageUnasked({ ...nothingShown, shown: 1 })).toBe(false);
    expect(readsNextPageUnasked({ ...nothingShown, hasNextPage: false })).toBe(
      false,
    );
    expect(
      readsNextPageUnasked({ ...nothingShown, nextPageFailed: true }),
    ).toBe(false);
  });

  it('waits for a tap after each round of pages, then reads another round', () => {
    const after = (pagesRead: number) =>
      readsNextPageUnasked({ ...nothingShown, pagesRead });

    expect(after(PAGES_READ_UNASKED - 1)).toBe(true);
    expect(after(PAGES_READ_UNASKED)).toBe(false);
    expect(after(PAGES_READ_UNASKED + 1)).toBe(true);
  });
});

describe('countUnreadSiteNotices', () => {
  it('counts only the unread notices the drawer shows, not an announcement or the back office’s', () => {
    const rows = [
      row({ uuid: 'unread' }),
      row({ uuid: 'read', read: true }),
      row({ uuid: 'announcement', type: 'announcement_published' }),
      row({ uuid: 'back-office', type: 'zone_assigned' }),
    ];

    expect(countUnreadSiteNotices(rows)).toBe(1);
  });
});

describe('withReadState', () => {
  const rows = [row({ uuid: 'a' }), row({ uuid: 'b' }), row({ uuid: 'c' })];

  it('marks only the notices named read, leaving the rest as they were', () => {
    expect(
      withReadState(rows, ['a', 'c'], true).map(({ uuid, read }) => [
        uuid,
        read,
      ]),
    ).toEqual([
      ['a', true],
      ['b', false],
      ['c', true],
    ]);
  });

  it('puts a notice back to unread', () => {
    const read = withReadState(rows, ['a', 'b'], true);

    expect(
      withReadState(read, ['b'], false).map(({ read: isRead }) => isRead),
    ).toEqual([true, false, false]);
  });
});

describe('notMarkedRead', () => {
  it('names the notices whose PATCH failed, so they go back to unread', () => {
    expect(
      notMarkedRead(
        ['a', 'b', 'c'],
        [
          { status: 'fulfilled', value: undefined },
          { status: 'rejected', reason: new Error('offline') },
          { status: 'fulfilled', value: undefined },
        ],
      ),
    ).toEqual(['b']);
  });

  it('names none when every PATCH went through', () => {
    expect(
      notMarkedRead(['a'], [{ status: 'fulfilled', value: undefined }]),
    ).toEqual([]);
  });
});

describe('bellLabel', () => {
  it('says how many are unread, for a screen reader that cannot see the badge', () => {
    expect(bellLabel(0)).toBe('通知');
    expect(bellLabel(12)).toBe('通知，12 則未讀');
    expect(bellLabel(3, '新通知')).toBe('通知，3 則新通知');
    expect(bellLabel(0, '新通知')).toBe('通知');
  });
});

describe('station suggestion notices', () => {
  const suggestion = (type: string, title: string, body: string) =>
    row({
      type,
      ref_type: 'station_suggestion',
      ref_uuid: 'suggestion-1',
      title,
      body,
    });

  it('shows the three results and opens 我回報的站點', () => {
    const notices = readSiteNotices([
      suggestion(
        'station_suggestion_adopted',
        '📝 站點修改建議已採用',
        '你對「光復國小加水站」的「營運狀態」的修改建議已採用。',
      ),
      suggestion(
        'station_suggestion_not_adopted',
        '📝 站點修改建議未採用',
        '你對「光復國小加水站」的「營運狀態」的修改建議未採用。',
      ),
    ]);

    expect(notices.map((notice) => notice.kind)).toEqual([
      'suggestion-adopted',
      'suggestion-not-adopted',
    ]);
    expect(notices.every((notice) => notice.opensStationReports)).toBe(true);
    expect(notices.every((notice) => notice.ticketUuid === null)).toBe(true);
  });

  it("keeps the backend's words for a value the reviewer wrote", () => {
    const [notice] = readSiteNotices([
      suggestion(
        'station_suggestion_adopted_edited',
        '📝 站點修改建議已納入參考',
        '「光復國小加水站」的「服務時間」已參考你的建議修改。',
      ),
    ]);

    expect(notice).toMatchObject({
      kind: 'suggestion-consulted',
      title: '📝 站點修改建議已納入參考',
      body: '「光復國小加水站」的「服務時間」已參考你的建議修改。',
      opensStationReports: true,
    });
  });

  it('names the suggestion 我回報的站點 opens at', () => {
    const [named, older, elsewhere] = readSiteNotices([
      row({
        type: 'station_suggestion_adopted',
        ref_type: 'station_suggestion',
        ref_uuid: 'suggestion-1',
        params: { suggestion_uuid: 'suggestion-2', station_uuid: 'station-1' },
      }),
      // Sent before the backend put the uuid in `params`: the one it reffed.
      suggestion('station_suggestion_not_adopted', '', ''),
      row({ type: 'station_suggestion_adopted', ref_type: 'station' }),
    ]);

    expect(named.suggestionUuid).toBe('suggestion-2');
    expect(older.suggestionUuid).toBe('suggestion-1');
    expect(elsewhere.suggestionUuid).toBeNull();
  });

  it('leaves other notices opening nothing new', () => {
    const [notice] = readSiteNotices([
      row({ params: { suggestion_uuid: 'suggestion-1' } }),
    ]);

    expect(notice.opensStationReports).toBe(false);
    expect(notice.suggestionUuid).toBeNull();
  });
});
