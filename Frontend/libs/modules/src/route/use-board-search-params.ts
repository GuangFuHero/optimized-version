// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { useSearchParams } from 'next/navigation';
import { useQueryStates } from 'nuqs';

import { ADMIN_ROUTE_PARSERS } from './admin-routes';

type BoardRoute = '/tickets' | '/stations';
type StringParser = (typeof ADMIN_ROUTE_PARSERS)['/tickets']['view'];

/** Keeps the board URL contract per route while nuqs batches updates and follows browser history. */
export function useBoardSearchParams<R extends BoardRoute>(route: R) {
  const parsers: Record<string, StringParser> = ADMIN_ROUTE_PARSERS[route];
  const searchParams = useSearchParams();
  const [query, setQuery] = useQueryStates(parsers, { shallow: false });
  const params = new URLSearchParams(searchParams.toString());
  for (const [key, value] of Object.entries(query)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const setParam = (
    key: keyof (typeof ADMIN_ROUTE_PARSERS)[R],
    value: string | null,
  ) => {
    void setQuery({ [key]: value || null });
  };
  const replaceParams = (next: URLSearchParams) => {
    void setQuery(
      Object.fromEntries(
        Object.keys(parsers).map((key) => [key, next.get(key)]),
      ),
    );
  };
  return { params, setParam, replaceParams };
}
