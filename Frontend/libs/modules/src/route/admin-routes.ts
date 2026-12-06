// SPDX-License-Identifier: GPL-3.0-only
/**
 * Every back-office route and the search params it reads. Pages pass `ADMIN_ROUTE_PARSERS[route]`
 * to `useQueryStates` (or `useBoardSearchParams(route)`), and every other module links to them
 * with `adminHref(route, params)` so paths, param names, and value types stay checked at compile time.
 */
import {
  createSerializer,
  parseAsString,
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
  },
  '/users': {},
  '/audit': {
    pair: parseAsString,
  },
  '/briefings': {},
  '/settings': {},
} as const;

export type AdminRoute = keyof typeof ADMIN_ROUTE_PARSERS;

export type AdminRouteParams<R extends AdminRoute> = Partial<
  inferParserType<(typeof ADMIN_ROUTE_PARSERS)[R]>
>;

type AdminRouteParamsArgs<R extends AdminRoute> =
  keyof (typeof ADMIN_ROUTE_PARSERS)[R] extends never
    ? []
    : [params?: AdminRouteParams<R>];

/** Builds a back-office URL from a known route and its typed query parameters. */
export function adminHref(
  ...args:
    | [route: AdminRoute]
    | {
        [R in AdminRoute]: [route: R, ...params: AdminRouteParamsArgs<R>];
      }[AdminRoute]
): string;
export function adminHref<R extends AdminRoute>(
  route: R,
  ...rest: AdminRouteParamsArgs<R>
): string {
  const [params] = rest;

  return params
    ? createSerializer(ADMIN_ROUTE_PARSERS[route])(route, params)
    : route;
}
