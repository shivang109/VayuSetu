import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  currentUser: null as {
    emailVerified: boolean;
    getIdToken: (forceRefresh?: boolean) => Promise<string>;
    reload: () => Promise<void>;
  } | null,
  getIdToken: vi.fn<(forceRefresh?: boolean) => Promise<string>>(),
  fetch: vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(),
}));

vi.mock('../firebase/config', () => ({
  auth: {
    get currentUser() {
      return fakes.currentUser;
    },
  },
}));

import { authFetch } from './apiClient';

describe('authenticated API requests', () => {
  beforeEach(() => {
    fakes.getIdToken.mockReset().mockImplementation(async (forceRefresh?: boolean) =>
      forceRefresh ? 'fresh_id_token_for_tile_request' : 'cached_id_token_for_tile_request'
    );
    fakes.currentUser = {
      emailVerified: true,
      getIdToken: fakes.getIdToken,
      reload: vi.fn(async () => undefined),
    };
    fakes.fetch.mockReset();
    vi.stubGlobal('window', { location: { origin: 'https://vayusetu.test' } });
    vi.stubGlobal('fetch', fakes.fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('attaches the Firebase bearer token to same-origin AQI tile requests', async () => {
    fakes.fetch.mockResolvedValue(new Response('tile-bytes', { status: 200 }));

    const response = await authFetch('/api/aqi/tile/IND_CPCB/10/1/1');

    expect(response.ok).toBe(true);
    expect(fakes.fetch).toHaveBeenCalledTimes(1);
    const [, init] = fakes.fetch.mock.calls[0];
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      'Bearer cached_id_token_for_tile_request'
    );
    expect(fakes.getIdToken).toHaveBeenCalledWith(false);
  });

  it('refreshes an expired tile-request token and retries once', async () => {
    fakes.fetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'INVALID_TOKEN' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(new Response('tile-bytes', { status: 200 }));

    const response = await authFetch('/api/aqi/tile/IND_CPCB/10/1/1');

    expect(response.ok).toBe(true);
    expect(fakes.fetch).toHaveBeenCalledTimes(2);
    const [, firstInit] = fakes.fetch.mock.calls[0];
    const [, retryInit] = fakes.fetch.mock.calls[1];
    expect(new Headers(firstInit?.headers).get('Authorization')).toBe(
      'Bearer cached_id_token_for_tile_request'
    );
    expect(new Headers(retryInit?.headers).get('Authorization')).toBe(
      'Bearer fresh_id_token_for_tile_request'
    );
    expect(fakes.getIdToken.mock.calls).toEqual([[false], [true]]);
  });
});
