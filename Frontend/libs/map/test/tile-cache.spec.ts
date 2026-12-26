// SPDX-License-Identifier: GPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const url = (n: number) =>
  `http://localhost/api/v1/map/tile/vector/basemap/14/${n}/0`;
const bytesOf = (response: Response) =>
  response.arrayBuffer().then((b) => [...new Uint8Array(b)]);

let fetchWithTiles: typeof import('../src/tile-cache.ts').fetchWithTiles;
let limits: Pick<
  typeof import('../src/tile-cache.ts'),
  'MAX_TILES' | 'MAX_BYTES'
>;
const fetchStub = vi.fn();

beforeEach(async () => {
  // The cache lives as long as the module, so each test starts with a fresh one.
  vi.resetModules();
  ({ fetchWithTiles, ...limits } = await import('../src/tile-cache.ts'));
  fetchStub.mockReset();
  fetchStub.mockImplementation(
    async () =>
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'application/x-protobuf' },
      }),
  );
  vi.stubGlobal('fetch', fetchStub);
});
afterEach(() => vi.unstubAllGlobals());

describe('fetchWithTiles', () => {
  it('answers a tile it has loaded from memory, with the same bytes, status and headers', async () => {
    const first = await fetchWithTiles(url(1));
    const again = await fetchWithTiles(url(1));
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(await bytesOf(first)).toEqual([1, 2, 3]);
    expect(await bytesOf(again)).toEqual([1, 2, 3]);
    expect(again.status).toBe(200);
    expect(again.headers.get('content-type')).toBe('application/x-protobuf');
  });

  it('gives each caller a response of its own', async () => {
    await fetchWithTiles(url(1));
    const [a, b] = [await fetchWithTiles(url(1)), await fetchWithTiles(url(1))];
    expect(await bytesOf(a)).toEqual([1, 2, 3]);
    expect(await bytesOf(b)).toEqual([1, 2, 3]);
  });

  it('fetches an empty tile again next time', async () => {
    fetchStub.mockResolvedValue(new Response(null, { status: 204 }));
    await fetchWithTiles(url(1));
    const again = await fetchWithTiles(url(1));
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(again.status).toBe(204);
  });

  it('fetches once for callers asking for the same tile at the same time', async () => {
    const [a, b] = await Promise.all([
      fetchWithTiles(url(1)),
      fetchWithTiles(url(1)),
    ]);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(await bytesOf(a)).toEqual([1, 2, 3]);
    expect(await bytesOf(b)).toEqual([1, 2, 3]);
  });

  it('fetches a failed response again next time', async () => {
    fetchStub.mockResolvedValueOnce(new Response('no', { status: 500 }));
    expect((await fetchWithTiles(url(1))).status).toBe(500);
    expect((await fetchWithTiles(url(1))).status).toBe(200);
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it('fetches again after a request that rejected', async () => {
    fetchStub.mockRejectedValueOnce(new TypeError('offline'));
    await expect(fetchWithTiles(url(1))).rejects.toThrow('offline');
    await fetchWithTiles(url(1));
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it('stops waiting for a caller that aborts, and keeps the tile for the next', async () => {
    const abort = new AbortController();
    const waiting = fetchWithTiles(url(1), { signal: abort.signal });
    abort.abort(new Error('scrolled away'));
    await expect(waiting).rejects.toThrow('scrolled away');
    await fetchWithTiles(url(1));
    expect(fetchStub).toHaveBeenCalledTimes(1);
    // A load that fails after its only caller has gone is not an unhandled rejection.
    fetchStub.mockRejectedValue(new Error('offline'));
    const gone = new AbortController();
    gone.abort(new Error('gone'));
    await expect(
      fetchWithTiles(url(2), { signal: gone.signal }),
    ).rejects.toThrow('gone');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('drops the least recently used tile once there are more than MAX_TILES', async () => {
    for (let n = 0; n < limits.MAX_TILES; n++) await fetchWithTiles(url(n));
    await fetchWithTiles(url(0));
    await fetchWithTiles(url(limits.MAX_TILES));
    expect(fetchStub).toHaveBeenCalledTimes(limits.MAX_TILES + 1);
    await fetchWithTiles(url(0));
    expect(fetchStub).toHaveBeenCalledTimes(limits.MAX_TILES + 1);
    await fetchWithTiles(url(1));
    expect(fetchStub).toHaveBeenCalledTimes(limits.MAX_TILES + 2);
  });

  it('drops the least recently used tile once they add up to more than MAX_BYTES', async () => {
    const size = Math.floor(limits.MAX_BYTES / 2) + 1;
    fetchStub.mockImplementation(
      async () => new Response(new Uint8Array(size)),
    );
    await fetchWithTiles(url(1));
    await fetchWithTiles(url(2));
    expect(fetchStub).toHaveBeenCalledTimes(2);
    await fetchWithTiles(url(2));
    expect(fetchStub).toHaveBeenCalledTimes(2);
    await fetchWithTiles(url(1));
    expect(fetchStub).toHaveBeenCalledTimes(3);
  });

  it('passes other URLs straight through, every time', async () => {
    const init = { headers: { accept: 'x' } };
    await fetchWithTiles(
      'http://localhost/api/v1/map/attribution/satellite',
      init,
    );
    await fetchWithTiles(
      'http://localhost/api/v1/map/attribution/satellite',
      init,
    );
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(fetchStub).toHaveBeenCalledWith(
      'http://localhost/api/v1/map/attribution/satellite',
      init,
    );
  });
});
