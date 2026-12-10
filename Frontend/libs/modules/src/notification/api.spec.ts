// SPDX-License-Identifier: GPL-3.0-only
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rest = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../session/site-clients', () => ({ siteRestClient: rest }));

import {
  getUnreadNotificationCountAsync,
  listNotificationsAsync,
  NOTIFICATION_PAGE_SIZE,
} from './api';

beforeEach(() => {
  rest.GET.mockReset();
  rest.GET.mockResolvedValue({
    data: {
      items: [],
      total: 0,
      page: 1,
      page_size: NOTIFICATION_PAGE_SIZE,
      has_more: false,
    },
  });
});

function sentQuery(): Record<string, unknown> {
  return rest.GET.mock.calls[0][1].params.query;
}

describe('listNotificationsAsync', () => {
  it('asks for no type at all when `types` is empty, without reaching the backend', async () => {
    await expect(
      listNotificationsAsync({ page: 2, types: [] }),
    ).resolves.toEqual({
      items: [],
      total: 0,
      page: 2,
      page_size: NOTIFICATION_PAGE_SIZE,
      has_more: false,
    });

    expect(rest.GET).not.toHaveBeenCalled();
  });

  it('sends the requested types', async () => {
    await listNotificationsAsync({ types: ['announcement_published'] });

    expect(sentQuery().types).toEqual(['announcement_published']);
  });

  it('sends no `types` when none are requested, which asks for every type', async () => {
    await listNotificationsAsync();

    expect(sentQuery()).not.toHaveProperty('types');
  });
});

describe('getUnreadNotificationCountAsync', () => {
  it('counts nothing when `types` is empty, without reaching the backend', async () => {
    await expect(getUnreadNotificationCountAsync([])).resolves.toEqual({
      unread_count: 0,
      has_urgent: false,
    });

    expect(rest.GET).not.toHaveBeenCalled();
  });

  it('sends the requested types', async () => {
    rest.GET.mockResolvedValue({
      data: { unread_count: 3, has_urgent: true },
    });

    await expect(
      getUnreadNotificationCountAsync(['announcement_published']),
    ).resolves.toEqual({ unread_count: 3, has_urgent: true });
    expect(sentQuery().types).toEqual(['announcement_published']);
  });
});
