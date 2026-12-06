// SPDX-License-Identifier: GPL-3.0-only
/**
 * Every back-office route and the search params it reads. Pages pass `ADMIN_ROUTE_PARSERS[route]`
 * to `useQueryStates` (or `useBoardSearchParams(route)`), and every other module links to them
 * with `adminHref(route, params)` so paths, param names, and value types stay checked at compile time.
 */
import {
  createSerializer,
  parseAsString,
  parseAsStringLiteral,
  type inferParserType,
} from 'nuqs/server';

export const ADMIN_ROUTE_PARSERS = {
  '/dashboard': {},
  '/map': {
    zone: parseAsString,
  },
  '/announcements': {},
  '/tickets': {
    view: parseAsString,
    page: parseAsString,
    q: parseAsString,
    status: parseAsString,
    priority: parseAsString,
    task: parseAsString,
    county: parseAsString,
    town: parseAsString,
    team: parseAsString,
    time: parseAsString,
    ticket: parseAsString,
    space: parseAsString,
  },
  '/stations': {
    view: parseAsString,
    q: parseAsString,
    type: parseAsString,
    status: parseAsString,
    area: parseAsString,
    team: parseAsString,
    official: parseAsString,
    est: parseAsString,
    fresh: parseAsString,
    station: parseAsString,
  },
  '/teams': {
    team: parseAsString,
    member: parseAsString,
    tab: parseAsStringLiteral(['members', 'queue'] as const),
  },
  '/users': {
    tab: parseAsStringLiteral(['staff', 'queue', 'all'] as const),
  },
  '/audit': {
    pair: parseAsString,
    tab: parseAsStringLiteral(['ticket', 'station'] as const),
  },
  '/briefings': {},
  '/settings': {},
} as const;

export type AdminRoute = keyof typeof ADMIN_ROUTE_PARSERS;

export type AdminRouteParams<R extends AdminRoute> = Partial<
  inferParserType<(typeof ADMIN_ROUTE_PARSERS)[R]>
>;

const ADMIN_ROUTE_SERIALIZERS = {
  '/dashboard': createSerializer(ADMIN_ROUTE_PARSERS['/dashboard']),
  '/map': createSerializer(ADMIN_ROUTE_PARSERS['/map']),
  '/announcements': createSerializer(ADMIN_ROUTE_PARSERS['/announcements']),
  '/tickets': createSerializer(ADMIN_ROUTE_PARSERS['/tickets']),
  '/stations': createSerializer(ADMIN_ROUTE_PARSERS['/stations']),
  '/teams': createSerializer(ADMIN_ROUTE_PARSERS['/teams']),
  '/users': createSerializer(ADMIN_ROUTE_PARSERS['/users']),
  '/audit': createSerializer(ADMIN_ROUTE_PARSERS['/audit']),
  '/briefings': createSerializer(ADMIN_ROUTE_PARSERS['/briefings']),
  '/settings': createSerializer(ADMIN_ROUTE_PARSERS['/settings']),
} as const;

type AdminRouteArgs = {
  [R in AdminRoute]: keyof (typeof ADMIN_ROUTE_PARSERS)[R] extends never
    ? [route: R]
    : [route: R, params?: AdminRouteParams<R>];
}[AdminRoute];

/** Builds a back-office URL from a known route and its typed query parameters. */
export function adminHref(...args: AdminRouteArgs): string {
  switch (args[0]) {
    case '/dashboard':
    case '/announcements':
    case '/briefings':
    case '/settings':
      return args[0];
    case '/map':
      return args[1]
        ? ADMIN_ROUTE_SERIALIZERS['/map']('/map', args[1])
        : '/map';
    case '/tickets':
      return args[1]
        ? ADMIN_ROUTE_SERIALIZERS['/tickets']('/tickets', args[1])
        : '/tickets';
    case '/stations':
      return args[1]
        ? ADMIN_ROUTE_SERIALIZERS['/stations']('/stations', args[1])
        : '/stations';
    case '/teams':
      return args[1]
        ? ADMIN_ROUTE_SERIALIZERS['/teams']('/teams', args[1])
        : '/teams';
    case '/users':
      return args[1]
        ? ADMIN_ROUTE_SERIALIZERS['/users']('/users', args[1])
        : '/users';
    case '/audit':
      return args[1]
        ? ADMIN_ROUTE_SERIALIZERS['/audit']('/audit', args[1])
        : '/audit';
    default: {
      const _exhaustive: never = args;
      return _exhaustive;
    }
  }
}
