import fs from 'fs';
import http from 'http';
import path from 'path';
import { AddressInfo } from 'net';
import { fileURLToPath } from 'url';
import type { Request } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The snapshot store is exercised in snapshotStore.test.ts; here we only observe how the API calls it.
const { persistSpy } = vi.hoisted(() => ({
  persistSpy: vi.fn(async (..._args: unknown[]) => ({ persisted: true })),
}));
vi.mock('./snapshotStore', () => ({
  persistEnvironmentalSnapshotServer: persistSpy,
}));

import { createApiApp } from '../server.ts';
import { evaluateAlertFacts } from './aiService';
import { createAuthMiddleware, createRateLimiter, normalizeClientIp, resolveTrustProxy } from './authAndRateLimit';
import { BoundedTtlCache } from './boundedCache';
import {
  computeSmogAwareRoutes,
  getCurrentAirQualityCached,
  getMapsApiKey,
  MAX_ROUTE_ALTERNATIVES,
  MAX_ROUTE_WAYPOINTS,
} from './envProviders';
import { isWithinServiceRegion } from './validation';
import type {
  AirQualityForecastResponse,
  NormalizedAirQualityResponse,
  VisibilityConditionsResponse,
} from './types';

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------
const realFetch = globalThis.fetch;
const testDir = path.dirname(fileURLToPath(import.meta.url));

/** Routes calls to this machine through to the real fetch and every other host to `upstream`. */
function stubUpstreamFetch(upstream: (url: string) => Promise<unknown> | unknown) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
    const body = await upstream(url);
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

function stubAqiTileUpstreamFetch(upstream: () => Promise<Response> | Response) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
    return upstream();
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

function openMeteoPayload(overrides: Record<string, number> = {}) {
  return {
    current: {
      time: '2026-11-20T10:00',
      pm2_5: 120,
      pm10: 200,
      carbon_monoxide: 500,
      nitrogen_dioxide: 40,
      sulphur_dioxide: 10,
      ozone: 30,
      us_aqi: 210,
      european_aqi: 100,
      ...overrides,
    },
  };
}

function isAirQualityUrl(url: string): boolean {
  return url.includes('air-quality-api.open-meteo.com') && url.includes('current=');
}

async function startTestServer(app: ReturnType<typeof createApiApp>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

function fakeReq(ip: string, headers: Record<string, string> = {}): Request {
  return { ip, headers, socket: { remoteAddress: ip } } as unknown as Request;
}

function fakeRes() {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) {
      res.headers[k] = v;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json() {
      return res;
    },
  };
  return res;
}

function encodePolyline(points: Array<{ lat: number; lng: number }>): string {
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    let out = '';
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    return out + String.fromCharCode(n + 63);
  };
  let prevLat = 0;
  let prevLng = 0;
  let result = '';
  for (const p of points) {
    const la = Math.round(p.lat * 1e5);
    const lo = Math.round(p.lng * 1e5);
    result += enc(la - prevLat) + enc(lo - prevLng);
    prevLat = la;
    prevLng = lo;
  }
  return result;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// -----------------------------------------------------------------------------
// Critical 1: client IP extraction and rate limiter robustness
// -----------------------------------------------------------------------------
describe('Critical 1 · client IP resolution and rate limiter', () => {
  it('ignores the client-controlled X-Forwarded-For header and uses req.ip', () => {
    const req = fakeReq('203.0.113.9', { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' });
    expect(normalizeClientIp(req)).toBe('203.0.113.9');
  });

  it('resolves trust proxy safely: no trust outside production, explicit hop counts, never "true"', () => {
    expect(resolveTrustProxy({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(false);
    expect(resolveTrustProxy({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe(1);
    expect(resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: '2' } as NodeJS.ProcessEnv)).toBe(2);
    expect(resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: '0' } as NodeJS.ProcessEnv)).toBe(false);
    expect(resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: 'loopback' } as NodeJS.ProcessEnv)).toBe('loopback');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(resolveTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: 'true' } as NodeJS.ProcessEnv)).toBe(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('cannot be bypassed by rotating X-Forwarded-For through the real HTTP stack', async () => {
    const limiter = createRateLimiter({ name: 'spoof_pre', windowMs: 60_000, maxPerUser: 1, maxPerIp: 3 });
    const app = createApiApp({
      authMiddleware: createAuthMiddleware(async () => ({ uid: 'u', emailVerified: true })),
      limiters: { preAuth: limiter },
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await fetch(`${baseUrl}/api/places/search?q=Delhi`, {
          headers: { 'X-Forwarded-For': `198.51.100.${i + 1}` },
        });
        statuses.push(res.status);
      }
      expect(statuses).toEqual([401, 401, 401, 429, 429, 429]);
    } finally {
      await close();
      limiter.dispose();
    }
  });

  it('throttles forged-token floods before any token verification happens (Medium 3)', async () => {
    const verify = vi.fn(async (): Promise<{ uid: string; emailVerified: boolean }> => {
      throw new Error('forged token');
    });
    const limiter = createRateLimiter({ name: 'verify_pre', windowMs: 60_000, maxPerUser: 1, maxPerIp: 2 });
    const app = createApiApp({
      authMiddleware: createAuthMiddleware(verify),
      limiters: { preAuth: limiter },
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      let rejected = 0;
      for (let i = 0; i < 10; i++) {
        const res = await fetch(`${baseUrl}/api/places/search?q=Delhi`, {
          headers: { Authorization: `Bearer forged_token_value_${i}_abcdefghijklmnop` },
        });
        if (res.status === 429) rejected++;
      }
      expect(rejected).toBe(8);
      // Only the two requests that passed the pre-auth limiter reached token verification
      expect(verify).toHaveBeenCalledTimes(2);
    } finally {
      await close();
      limiter.dispose();
    }
  });

  it('keeps the limiter bounded and fast when flooded with 20,000 unique client keys', () => {
    const limiter = createRateLimiter({ name: 'flood', windowMs: 60_000, maxPerUser: 5, maxPerIp: 5, maxKeys: 500 });
    const started = Date.now();
    for (let i = 0; i < 20_000; i++) {
      limiter(fakeReq(`10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`), fakeRes() as never, () => undefined);
    }
    const elapsedMs = Date.now() - started;
    expect(limiter.bucketCount()).toBeLessThanOrEqual(500);
    expect(elapsedMs).toBeLessThan(3000);
    limiter.dispose();
  });

  it('still blocks a single address once it exceeds the limit', () => {
    const limiter = createRateLimiter({ name: 'single', windowMs: 60_000, maxPerUser: 5, maxPerIp: 3 });
    const results: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = fakeRes();
      limiter(fakeReq('192.0.2.50'), res as never, () => undefined);
      results.push(res.statusCode);
    }
    expect(results).toEqual([200, 200, 200, 429, 429]);
    limiter.dispose();
  });
});

// -----------------------------------------------------------------------------
// Medium 1: bounded caches
// -----------------------------------------------------------------------------
describe('Medium 1 · bounded caches', () => {
  it('evicts least-recently-used entries and never exceeds its limit under 50,000 unique keys', () => {
    const cache = new BoundedTtlCache<number>(1000);
    for (let i = 0; i < 50_000; i++) cache.set(`k${i}`, i, 60_000);
    expect(cache.size).toBe(1000);
    expect(cache.get('k0')).toBeUndefined();
    expect(cache.get('k49999')).toBe(49_999);
  });

  it('keeps recently read keys and expires entries by TTL', () => {
    const cache = new BoundedTtlCache<string>(2);
    cache.set('a', 'A', 1000, 0);
    cache.set('b', 'B', 1000, 0);
    expect(cache.get('a', 10)).toBe('A'); // refresh a
    cache.set('c', 'C', 1000, 10); // evicts b (least recently used)
    expect(cache.get('b', 20)).toBeUndefined();
    expect(cache.get('a', 20)).toBe('A');
    expect(cache.get('a', 5000)).toBeUndefined(); // expired
  });
});

// -----------------------------------------------------------------------------
// Critical 2 / High 3: label handling, cache isolation and snapshot persistence
// -----------------------------------------------------------------------------
describe('High 3 · cache isolation between users', () => {
  it('never serves one requester label or coordinates to another user in the same grid cell', async () => {
    const fetchMock = stubUpstreamFetch((url) => (isAirQualityUrl(url) ? openMeteoPayload() : {}));
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');

    // Same ~1 km grid cell (19.08, 72.88), different 3-decimal positions
    const userA = await getCurrentAirQualityCached(19.076, 72.877, 'Apt 301 Pooja Residency');
    const userB = await getCurrentAirQualityCached(19.0768, 72.8778);

    expect(userA.data?.locationName).toBe('Apt 301 Pooja Residency');
    expect(userA.data?.locationId).toBe('cams_19_076_72_877');
    expect(userB.data?.locationName).toBe('Coordinates 19.077°N, 72.878°E');
    expect(userB.data?.latitude).toBe(19.0768);
    expect(userB.data?.longitude).toBe(72.8778);
    expect(userB.data?.locationId).toBe('cams_19_077_72_878');
    // Same grid cell: one upstream lookup served both users
    expect(fetchMock.mock.calls.filter(([u]) => isAirQualityUrl(String(u)))).toHaveLength(1);
  });

  it('de-duplicates concurrent lookups for the same cell into one upstream call', async () => {
    const fetchMock = stubUpstreamFetch(async (url) => {
      await new Promise((r) => setTimeout(r, 20));
      return isAirQualityUrl(url) ? openMeteoPayload() : {};
    });
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');

    await Promise.all(Array.from({ length: 8 }, () => getCurrentAirQualityCached(13.0827, 80.2707)));
    expect(fetchMock.mock.calls.filter(([u]) => isAirQualityUrl(String(u)))).toHaveLength(1);
  });
});

describe('Critical 2 / High 3 · API layer', () => {
  const mockVerifier = vi.fn(async (token: string) => {
    if (token === 'valid_user_a_token_1234567890') return { uid: 'uid_a', emailVerified: true };
    if (token === 'valid_user_b_token_1234567890') return { uid: 'uid_b', emailVerified: true };
    if (token === 'valid_unverified_user_token_1234567890') {
      return { uid: 'uid_unverified', emailVerified: false };
    }
    throw new Error('Invalid token');
  });

  let baseUrl = '';
  let close: () => Promise<void>;
  const authA = { Authorization: 'Bearer valid_user_a_token_1234567890' };
  const authB = { Authorization: 'Bearer valid_user_b_token_1234567890' };

  beforeAll(async () => {
    const app = createApiApp({ authMiddleware: createAuthMiddleware(mockVerifier) });
    const started = await startTestServer(app);
    baseUrl = started.baseUrl;
    close = started.close;
  });

  afterAll(async () => {
    await close();
  });

  beforeEach(() => {
    persistSpy.mockClear();
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');
  });

  it('keeps the AQI tile proxy bearer-authenticated and restricted to verified users', async () => {
    const path = '/api/aqi/tile/IND_CPCB/10/1/1';
    const configurationLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const anonymous = await fetch(`${baseUrl}${path}`);
    expect(anonymous.status).toBe(401);

    const unverified = await fetch(`${baseUrl}${path}`, {
      headers: { Authorization: 'Bearer valid_unverified_user_token_1234567890' },
    });
    expect(unverified.status).toBe(403);

    const verified = await fetch(`${baseUrl}${path}`, { headers: authA });
    expect(verified.status).toBe(503);
    expect(configurationLog).toHaveBeenCalledWith(
      '[aqi-tile] configuration failure: GOOGLE_MAPS_API_KEY is missing, blank, or a placeholder.'
    );
    expect(JSON.stringify(configurationLog.mock.calls)).not.toContain('valid_user_a_token');
    expect(JSON.stringify(configurationLog.mock.calls)).not.toContain('/10/1/1');
  });

  it('distinguishes upstream HTTP failures without logging request coordinates or credentials', async () => {
    vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test_server_maps_key');
    const providerLog = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    stubAqiTileUpstreamFetch(() => new Response('provider detail', { status: 503 }));

    const response = await realFetch(`${baseUrl}/api/aqi/tile/IND_CPCB/10/1/1`, { headers: authA });

    expect(response.status).toBe(502);
    expect(providerLog).toHaveBeenCalledWith(
      '[aqi-tile] upstream provider returned an unsuccessful response.',
      { status: 503, mapType: 'IND_CPCB' }
    );
    const logged = JSON.stringify(providerLog.mock.calls);
    expect(logged).not.toContain('test_server_maps_key');
    expect(logged).not.toContain('/10/1/1');
    expect(logged).not.toContain('provider detail');
  });

  it('distinguishes upstream network failures using only the safe error type', async () => {
    vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test_server_maps_key');
    const networkLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubAqiTileUpstreamFetch(() => {
      throw new TypeError('upstream request failure detail');
    });

    const response = await realFetch(`${baseUrl}/api/aqi/tile/IND_CPCB/10/1/1`, { headers: authA });

    expect(response.status).toBe(502);
    expect(networkLog).toHaveBeenCalledWith(
      '[aqi-tile] network failure contacting the upstream provider.',
      { errorType: 'TypeError' }
    );
    const logged = JSON.stringify(networkLog.mock.calls);
    expect(logged).not.toContain('test_server_maps_key');
    expect(logged).not.toContain('/10/1/1');
    expect(logged).not.toContain('upstream request failure detail');
  });

  it('logs server-side tile response failures without exposing request data', async () => {
    vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test_server_maps_key');
    const serverLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubAqiTileUpstreamFetch(() => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => ({}) as ArrayBuffer,
    } as Response));

    const response = await realFetch(`${baseUrl}/api/aqi/tile/IND_CPCB/10/1/1`, { headers: authA });

    expect(response.status).toBe(500);
    expect(serverLog).toHaveBeenCalledWith(
      '[aqi-tile] server failed to send the tile response.',
      { errorType: 'TypeError' }
    );
    const logged = JSON.stringify(serverLog.mock.calls);
    expect(logged).not.toContain('test_server_maps_key');
    expect(logged).not.toContain('/10/1/1');
  });

  it('sanitises client location labels and persists only server-derived data; forceSnapshot is gone', async () => {
    stubUpstreamFetch((url) => (isAirQualityUrl(url) ? openMeteoPayload() : {}));

    const res = await fetch(
      `${baseUrl}/api/aqi/current?lat=22.5726&lng=88.3639&forceSnapshot=true&locationName=${encodeURIComponent(
        'Apt 301 Pooja Residency'
      )}`,
      { headers: authA }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as NormalizedAirQualityResponse;
    // Private-looking labels are replaced by a public area label
    expect(body.locationName).toBe('Area near 22.57°N, 88.36°E');

    expect(persistSpy).toHaveBeenCalledTimes(1);
    const args = persistSpy.mock.calls[0] as unknown[];
    expect(args).toHaveLength(1); // no options such as { force } can be passed through
    const persisted = args[0] as NormalizedAirQualityResponse;
    expect(persisted.locationName).toBe('Coordinates 22.573°N, 88.364°E');
    expect(JSON.stringify(persisted)).not.toContain('Pooja');
  });

  it('does not leak a personal label to a second user for the same coordinates', async () => {
    stubUpstreamFetch((url) => (isAirQualityUrl(url) ? openMeteoPayload() : {}));

    await fetch(`${baseUrl}/api/aqi/current?lat=26.9124&lng=75.7873&locationName=${encodeURIComponent("Asha's Home")}`, {
      headers: authA,
    });
    const resB = await fetch(`${baseUrl}/api/aqi/current?lat=26.9124&lng=75.7873`, { headers: authB });
    const bodyB = (await resB.json()) as NormalizedAirQualityResponse;
    expect(bodyB.locationName).toBe('Coordinates 26.912°N, 75.787°E');
  });

  it('applies the same label sanitising to the forecast endpoint', async () => {
    stubUpstreamFetch((url) =>
      url.includes('air-quality-api.open-meteo.com')
        ? { hourly: { time: [], pm2_5: [], pm10: [], us_aqi: [], european_aqi: [] } }
        : {}
    );
    const res = await fetch(
      `${baseUrl}/api/aqi/forecast?lat=17.385&lng=78.4867&locationName=${encodeURIComponent('My House Kukatpally')}`,
      { headers: authA }
    );
    // Upstream may legitimately fail for this synthetic payload; a successful body must never echo the label.
    const text = await res.text();
    expect(text).not.toContain('My House');
  });
});

// -----------------------------------------------------------------------------
// High 1: alert explanations are verified against server data
// -----------------------------------------------------------------------------
describe('High 1 · alert-explain verifies server-side telemetry', () => {
  const report = (aqi: number, extras: Partial<NormalizedAirQualityResponse> = {}): NormalizedAirQualityResponse =>
    ({
      locationId: 'x',
      locationName: 'x',
      latitude: 28.6,
      longitude: 77.2,
      aqi,
      aqiIndexCode: 'ind_cpcb',
      aqiDisplayName: 'India CPCB AQI',
      category: 'Severe',
      dominantPollutant: 'PM2.5',
      timestamp: '2026-11-20T10:00:00.000Z',
      source: 'Test Provider',
      measurementStatus: 'measured',
      quotaExceeded: false,
      pollutants: [{ code: 'pm25', displayName: 'PM2.5', value: 180, units: 'µg/m³' }],
      ...extras,
    }) as unknown as NormalizedAirQualityResponse;

  const forecast = (trend: string, peak: number | null): AirQualityForecastResponse =>
    ({
      aqiIndexCode: 'ind_cpcb',
      aqiDisplayName: 'India CPCB AQI',
      trendDirection: trend,
      peakAqi: peak,
      peakTimestamp: '2026-11-21T18:00:00.000Z',
      source: 'Test Forecast',
      updatedAt: '2026-11-20T10:00:00.000Z',
    }) as unknown as AirQualityForecastResponse;

  const visibility = (meters: number): VisibilityConditionsResponse =>
    ({
      visibilityMeters: meters,
      visibilityKm: meters / 1000,
      levelLabel: 'Dense Fog',
      travelAdvisory: 'Avoid travel.',
      source: 'Test Weather',
      timestamp: '2026-11-20T10:00:00.000Z',
    }) as unknown as VisibilityConditionsResponse;

  const base = { areaLabel: 'Area near 28.61°N, 77.21°E', report: null, forecast: null, visibility: null };

  it('rejects alerts that the server cannot confirm and builds facts only from server data', () => {
    const notSevere = evaluateAlertFacts({ ...base, triggerType: 'severe_warning', report: report(150) });
    expect('error' in notSevere && notSevere.code).toBe('ALERT_NOT_VERIFIED');
    expect('error' in notSevere && notSevere.status).toBe(422);

    const severe = evaluateAlertFacts({ ...base, triggerType: 'severe_warning', report: report(350) });
    expect('data' in severe).toBe(true);
    if ('data' in severe) {
      expect(severe.data.aqi).toBe(350);
      expect(severe.data.severity).toBe('severe');
      expect(severe.data.locationName).toBe(base.areaLabel);
      expect(severe.data.fallbackExplanation).toContain('350');
    }

    expect('error' in evaluateAlertFacts({ ...base, triggerType: 'severe_warning', report: null })).toBe(true);
    expect(
      'error' in
        evaluateAlertFacts({
          ...base,
          triggerType: 'high_aqi',
          report: report(300, { aqiIndexCode: 'uaqi' }),
        })
    ).toBe(true);
  });

  it('verifies each trigger type against the matching telemetry', () => {
    expect('data' in evaluateAlertFacts({ ...base, triggerType: 'pm25_spike', report: report(100) })).toBe(true);
    const lowPm25 = report(100, {
      pollutants: [{ code: 'pm25', displayName: 'PM2.5', value: 60, units: 'µg/m³' }],
    } as unknown as Partial<NormalizedAirQualityResponse>);
    expect('error' in evaluateAlertFacts({ ...base, triggerType: 'pm25_spike', report: lowPm25 })).toBe(true);
    expect('data' in evaluateAlertFacts({ ...base, triggerType: 'high_aqi', report: report(120) })).toBe(true);

    expect('error' in evaluateAlertFacts({ ...base, triggerType: 'forecast_warning', forecast: forecast('improving', 400) })).toBe(true);
    expect('error' in evaluateAlertFacts({ ...base, triggerType: 'forecast_warning', forecast: forecast('worsening', 150) })).toBe(true);
    expect('data' in evaluateAlertFacts({ ...base, triggerType: 'forecast_warning', forecast: forecast('worsening', 320) })).toBe(true);

    expect('error' in evaluateAlertFacts({ ...base, triggerType: 'low_visibility', visibility: visibility(1500) })).toBe(true);
    const fog = evaluateAlertFacts({ ...base, triggerType: 'low_visibility', visibility: visibility(150) });
    expect('data' in fog && fog.data.severity).toBe('severe');
  });

  it('returns 422 over HTTP when the client claims a hazard the server data does not show', async () => {
    stubUpstreamFetch((url) => (isAirQualityUrl(url) ? openMeteoPayload({ us_aqi: 80, pm2_5: 20 }) : {}));
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');

    const app = createApiApp({
      authMiddleware: createAuthMiddleware(async () => ({ uid: 'uid_alert', emailVerified: true })),
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/ai/alert-explain`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_alert_token_1234567890',
        },
        body: JSON.stringify({
          triggerType: 'severe_warning',
          lat: 21.1458,
          lng: 79.0882,
          aqi: 999,
          pollutantSummary: 'Chemical release',
          fallbackExplanation: 'Catastrophic chemical release reported.',
        }),
      });
      expect(res.status).toBe(422);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe('ALERT_NOT_VERIFIED');
    } finally {
      await close();
    }
  });
});

// -----------------------------------------------------------------------------
// High 2 / Medium 5: route fan-out and geographic bounds
// -----------------------------------------------------------------------------
describe('High 2 · bounded upstream fan-out for smog-aware routes', () => {
  it('keeps outbound air-quality lookups within MAX_ROUTE_ALTERNATIVES x MAX_ROUTE_WAYPOINTS', async () => {
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');
    const corridor = (lngOffset: number) =>
      Array.from({ length: 40 }, (_, i) => ({ lat: 24.0 + i * 0.01, lng: 80.0 + lngOffset + i * 0.002 }));
    const routes = [0, 0.4, 0.8, 1.2].map((offset, idx) => ({
      geometry: encodePolyline(corridor(offset)),
      distance: 45_000 + idx * 1000,
      duration: 3600 + idx * 120,
      legs: [{ summary: `Corridor ${idx}` }],
    }));

    const fetchMock = stubUpstreamFetch((url) => {
      if (url.includes('router.project-osrm.org')) return { code: 'Ok', routes };
      if (isAirQualityUrl(url)) return openMeteoPayload();
      return {};
    });

    const plan = await computeSmogAwareRoutes({
      origin: { label: 'A', latitude: 24.0, longitude: 80.0, provider: 'Coordinates' },
      destination: { label: 'B', latitude: 24.39, longitude: 80.08, provider: 'Coordinates' },
      travelMode: 'DRIVE',
    });

    expect(plan).not.toBeNull();
    expect(plan!.routes.length).toBeLessThanOrEqual(MAX_ROUTE_ALTERNATIVES);
    const aqCalls = fetchMock.mock.calls.filter(([u]) => isAirQualityUrl(String(u))).length;
    expect(aqCalls).toBeGreaterThan(0);
    expect(aqCalls).toBeLessThanOrEqual(MAX_ROUTE_ALTERNATIVES * MAX_ROUTE_WAYPOINTS);
    expect(aqCalls).toBeLessThanOrEqual(15);
  });
});

describe('Medium 5 · geographic bounds on routing', () => {
  it('knows the supported operating region', () => {
    expect(isWithinServiceRegion(28.61, 77.21)).toBe(true); // Delhi
    expect(isWithinServiceRegion(-37.81, 144.96)).toBe(false); // Melbourne
    expect(isWithinServiceRegion(51.5, -0.12)).toBe(false); // London
  });

  it('rejects intercontinental routing requests with HTTP 400 before any upstream call', async () => {
    const app = createApiApp({
      authMiddleware: createAuthMiddleware(async () => ({ uid: 'uid_route', emailVerified: true })),
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/routes/smog-aware`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_route_token_1234567890',
        },
        body: JSON.stringify({
          origin: { lat: 28.61, lng: 77.21 },
          destination: { lat: -37.81, lng: 144.96 },
        }),
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain('outside the supported region');
    } finally {
      await close();
    }
  });
});

// -----------------------------------------------------------------------------
// High 4 / Medium 2: API key handling
// -----------------------------------------------------------------------------
describe('High 4 / Medium 2 · API key handling', () => {
  it('never falls back to a browser-exposed key', () => {
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'AIza_client_exposed_key');
    expect(getMapsApiKey()).toBeUndefined();
    vi.stubEnv('GOOGLE_MAPS_API_KEY', 'AIza_server_key');
    expect(getMapsApiKey()).toBe('AIza_server_key');
  });

  it('keeps browser-prefixed variables and URL-embedded keys out of server code', () => {
    const root = path.resolve(testDir, '..');
    const files = [
      path.join(root, 'server.ts'),
      ...fs
        .readdirSync(testDir)
        .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
        .map((f) => path.join(testDir, f)),
    ];
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf-8');
      const name = path.basename(file);
      expect(src, `${name} must not reference VITE_ variables`).not.toMatch(/VITE_/);
      expect(src, `${name} must not put keys in URLs`).not.toMatch(/[?&]key=/);
      expect(src, `${name} must not set a key query parameter`).not.toMatch(/searchParams\.set\(\s*['"]key['"]/);
    }
  });

  it('sends the Maps key in a header, not in the request URL', async () => {
    vi.stubEnv('GOOGLE_MAPS_API_KEY', 'AIza_server_key_for_header_test');
    const fetchMock = stubUpstreamFetch((url) => {
      if (url.includes('airquality.googleapis.com')) {
        return {
          dateTime: '2026-11-20T10:00:00Z',
          indexes: [{ code: 'ind_cpcb', displayName: 'AQI (CPCB)', aqi: 180, category: 'Poor', dominantPollutant: 'pm25' }],
          pollutants: [],
        };
      }
      return {};
    });

    await getCurrentAirQualityCached(23.2599, 77.4126);

    const googleCall = fetchMock.mock.calls.find(([u]) => String(u).includes('airquality.googleapis.com'));
    expect(googleCall).toBeDefined();
    expect(String(googleCall![0])).not.toContain('key=');
    expect(String(googleCall![0])).not.toContain('AIza_server_key_for_header_test');
    const headers = (googleCall![1] as RequestInit).headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('AIza_server_key_for_header_test');
  });
});
