// SPDX-License-Identifier: GPL-3.0-only
import { fetchWithSprites } from './sprites.ts';

const TILE_URL = /\/api\/v1\/map\/tile\//;
/** The most tiles kept, and the most bytes they may add up to; the least recently used go first. */
export const MAX_TILES = 300;
export const MAX_BYTES = 5 * 1024 * 1024;

interface Kept {
  body: ArrayBuffer;
  init: ResponseInit;
}
// A Map keeps insertion order, so its first key is the least recently used tile.
const kept = new Map<string, Kept>();
const loading = new Map<string, Promise<Kept | Response>>();
let bytes = 0;

const answer = ({ body, init }: Kept) =>
  new Response(body.byteLength ? body.slice(0) : null, init);

function keep(url: string, tile: Kept) {
  if (tile.body.byteLength > MAX_BYTES) return;
  kept.set(url, tile);
  bytes += tile.body.byteLength;
  for (const [oldest, old] of kept) {
    if (kept.size <= MAX_TILES && bytes <= MAX_BYTES) break;
    kept.delete(oldest);
    bytes -= old.body.byteLength;
  }
}

/** Rejects as soon as `signal` aborts, whatever `promise` does. */
function until<T>(promise: Promise<T>, signal?: AbortSignal | null) {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * A `fetch` that answers tile URLs from memory once loaded and shares one request per tile; other URLs go to `fetchWithSprites`. Only a response with content is kept, and a caller that aborts stops waiting while the request goes on.
 */
export async function fetchWithTiles(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  if (typeof input !== 'string' || !TILE_URL.test(input))
    return fetchWithSprites(input, init);
  const hit = kept.get(input);
  if (hit) {
    kept.delete(input);
    kept.set(input, hit);
    return answer(hit);
  }
  let request = loading.get(input);
  if (!request) {
    request = fetchWithSprites(input, { ...init, signal: undefined })
      .then(async (response) => {
        if (!response.ok || response.status === 204) return response;
        const tile = {
          body: await response.arrayBuffer(),
          init: {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          },
        };
        keep(input, tile);
        return tile;
      })
      .finally(() => loading.delete(input));
    loading.set(input, request);
    // Callers that stopped waiting leave nobody to handle a failure; each waiter still sees its own.
    request.catch(() => undefined);
  }
  const result = await until(request, init?.signal);
  return result instanceof Response ? result.clone() : answer(result);
}
