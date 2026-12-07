// SPDX-License-Identifier: GPL-3.0-only
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  ADMIN_ROUTE_PARSERS,
  adminHref,
  type AdminRoute,
} from './admin-routes';
import { ADMIN_PATHS, type PageHref } from './paths';

describe('adminHref', () => {
  it('returns the bare path for param-less routes and empty params', () => {
    expect(adminHref('/dashboard')).toBe('/dashboard');
    expect(adminHref('/users')).toBe('/users');
    expect(adminHref('/tickets')).toBe('/tickets');
    expect(adminHref('/tickets', {})).toBe('/tickets');
  });

  it('serializes typed query params and drops nullish values', () => {
    expect(adminHref('/teams', { team: 't-1', member: 'u-2' })).toBe(
      '/teams?team=t-1&member=u-2',
    );
    expect(adminHref('/teams', { team: 't-1', member: null })).toBe(
      '/teams?team=t-1',
    );
    expect(adminHref('/stations', { station: undefined })).toBe('/stations');
  });

  it('encodes values with nuqs serializer semantics and round-trips via URLSearchParams', () => {
    expect(adminHref('/tickets', { ticket: 'a b' })).toBe(
      '/tickets?ticket=a+b',
    );

    const href = adminHref('/tickets', { ticket: 'a b&c=d' });
    expect(new URLSearchParams(href.split('?')[1]).get('ticket')).toBe(
      'a b&c=d',
    );
  });

  it('stays in lockstep with ADMIN_PATHS and the ESLint route list', async () => {
    const parserRoutes = Object.keys(ADMIN_ROUTE_PARSERS).sort();
    const pathRoutes = Object.values(ADMIN_PATHS).sort();
    const configPath = fileURLToPath(
      new URL('../../../../eslint.config.mjs', import.meta.url),
    );
    const eslintConfig: { ADMIN_GUARDED_ROUTES: string[] } = await import(
      configPath
    );

    expect(pathRoutes).toEqual(parserRoutes);
    expect([...eslintConfig.ADMIN_GUARDED_ROUTES].sort()).toEqual(parserRoutes);
  });

  it('enforces route-param typing including union routes', () => {
    const validUnionCalls = (
      anyRoute: AdminRoute,
      boardRoute: '/tickets' | '/stations',
    ) => {
      const bare: PageHref = adminHref(anyRoute);
      const shared: PageHref = adminHref(boardRoute, { team: 't-1' });
      const sharedVar = { team: 't-1' };
      const sharedFromVar: PageHref = adminHref(boardRoute, sharedVar);
      return [bare, shared, sharedFromVar];
    };

    expect(validUnionCalls('/dashboard', '/tickets')).toEqual([
      '/dashboard',
      '/tickets?team=t-1',
      '/tickets?team=t-1',
    ]);

    const invalidUnionCalls = (
      boardRoute: '/tickets' | '/stations',
      mapOrAudit: '/map' | '/audit',
    ) => {
      // @ts-expect-error param-less route does not accept a params object
      adminHref('/users', {});
      // @ts-expect-error union route rejects params not shared by every member
      adminHref(boardRoute, { ticket: '1' });
      const mixed = { zone: 'z', pair: 'p' };
      // @ts-expect-error union route rejects a variable carrying route-specific keys
      adminHref(mapOrAudit, mixed);
    };

    expect(invalidUnionCalls).toBeTypeOf('function');
  });
});
