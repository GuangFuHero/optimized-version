// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import { adminHref } from './admin-routes';

describe('adminHref', () => {
  it('returns the bare path for routes without params or with empty params', () => {
    expect(adminHref('/dashboard')).toBe('/dashboard');
    expect(adminHref('/users')).toBe('/users');
    expect(adminHref('/tickets')).toBe('/tickets');
    expect(adminHref('/tickets', {})).toBe('/tickets');
  });

  it('serializes typed query params and omits nullish values', () => {
    expect(adminHref('/teams', { team: 't-1', member: 'u-2' })).toBe(
      '/teams?team=t-1&member=u-2',
    );
    expect(adminHref('/teams', { team: 't-1', member: null })).toBe(
      '/teams?team=t-1',
    );
    expect(adminHref('/stations', { station: undefined })).toBe('/stations');
  });

  it('round-trips encoded query values', () => {
    const href = adminHref('/tickets', { ticket: 'a b&c=d' });
    const [path, query] = href.split('?');

    expect(path).toBe('/tickets');
    expect(new URLSearchParams(query).get('ticket')).toBe('a b&c=d');
  });
});
