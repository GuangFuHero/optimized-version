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
  type ParserMap,
  type inferParserType,
} from 'nuqs/server';

import { ADMIN_PATHS, sameSiteHref, type PageHref } from './paths';

type AdminPath = (typeof ADMIN_PATHS)[keyof typeof ADMIN_PATHS];

/** 團隊's tabs; the first is the default. */
export const TEAMS_TABS = ['members', 'queue', 'audit', 'all'] as const;
/** 成員與權限's tabs; the first is the default. */
export const USERS_TABS = ['platform', 'queue', 'directory', 'audit'] as const;
/** 重複審核's tabs; the first is the default. */
export const AUDIT_TABS = ['ticket', 'station'] as const;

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
    tab: parseAsStringLiteral(TEAMS_TABS),
    request: parseAsString,
  },
  '/users': {
    tab: parseAsStringLiteral(USERS_TABS),
    request: parseAsString,
  },
  '/audit': {
    pair: parseAsString,
    tab: parseAsStringLiteral(AUDIT_TABS),
  },
  '/briefings': {},
  '/settings': {},
} as const satisfies Record<AdminPath, ParserMap>;

export type AdminRoute = keyof typeof ADMIN_ROUTE_PARSERS;

export type AdminRouteParams<R extends AdminRoute> = Partial<
  inferParserType<(typeof ADMIN_ROUTE_PARSERS)[R]>
>;

type AllAdminParamKey = {
  [R in AdminRoute]: keyof (typeof ADMIN_ROUTE_PARSERS)[R];
}[AdminRoute];

type StrictAdminRouteParams<R extends AdminRoute> = AdminRouteParams<R> &
  Partial<
    Record<
      Exclude<AllAdminParamKey, keyof (typeof ADMIN_ROUTE_PARSERS)[R]>,
      never
    >
  >;

type AdminRouteParamsArgs<R extends AdminRoute> =
  keyof (typeof ADMIN_ROUTE_PARSERS)[R] extends never
    ? []
    : [params?: StrictAdminRouteParams<R>];

/** Builds a back-office URL from a known route and its typed query parameters. */
export function adminHref(
  ...args:
    | [route: AdminRoute]
    | {
        [R in AdminRoute]: [route: R, ...params: AdminRouteParamsArgs<R>];
      }[AdminRoute]
): PageHref;
export function adminHref<R extends AdminRoute>(
  route: R,
  ...rest: AdminRouteParamsArgs<R>
): PageHref {
  const [params] = rest;

  return params
    ? sameSiteHref(
        createSerializer(ADMIN_ROUTE_PARSERS[route])(route, params),
        route,
      )
    : route;
}
