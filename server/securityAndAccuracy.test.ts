import http from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server.ts';
import { createAuthMiddleware, createRateLimiter } from './authAndRateLimit';
import { sanitizePublicAreaLabel, validateAlertExplainRequest } from './aiService';
import {
  IntermediateRouteEval,
  MAX_ROUTE_WAYPOINTS,
  MIN_ROUTE_WAYPOINTS,
  normalizeGeocodeQuery,
  pickAdaptiveWaypoints,
  selectAndScoreSmogAwareRoutes,
  summarizeWaypointsWithScaleCheck,
} from './envProviders';

async function startTestServer(app: ReturnType<typeof createApiApp>): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('1. Server Auth, Protected Endpoints & Rate Limiting', () => {
  const mockVerifier = vi.fn(async (token: string) => {
    if (token === 'valid_verified_token_1234567890') {
      return { uid: 'uid_verified_1', emailVerified: true };
    }
    if (token === 'valid_unverified_token_1234567890') {
      return { uid: 'uid_unverified_1', emailVerified: false };
    }
    throw new Error('Invalid token');
  });

  const testAuthMiddleware = createAuthMiddleware(mockVerifier);

  const testLimiters = {
    ai: createRateLimiter({ name: 'test_ai', windowMs: 60_000, maxPerUser: 2, maxPerIp: 10 }),
    recommendations: createRateLimiter({ name: 'test_rec', windowMs: 60_000, maxPerUser: 3, maxPerIp: 10 }),
    routes: createRateLimiter({ name: 'test_routes', windowMs: 60_000, maxPerUser: 3, maxPerIp: 10 }),
    geocode: createRateLimiter({ name: 'test_geo', windowMs: 60_000, maxPerUser: 3, maxPerIp: 10 }),
    env: createRateLimiter({ name: 'test_env', windowMs: 60_000, maxPerUser: 5, maxPerIp: 10 }),
    tiles: createRateLimiter({ name: 'test_tiles', windowMs: 60_000, maxPerUser: 5, maxPerIp: 10 }),
  };

  let baseUrl = '';
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const app = createApiApp({ authMiddleware: testAuthMiddleware, limiters: testLimiters });
    const started = await startTestServer(app);
    baseUrl = started.baseUrl;
    closeServer = started.close;
  });

  afterAll(async () => {
    await closeServer();
  });

  it('keeps /api/health public while rejecting unauthenticated requests across all protected endpoints', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);

    const protectedChecks: Array<{ method: 'GET' | 'POST'; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/aqi/current?lat=28.61&lng=77.21' },
      { method: 'GET', path: '/api/aqi/forecast?lat=28.61&lng=77.21' },
      { method: 'GET', path: '/api/aqi/stations?lat=28.61&lng=77.21' },
      { method: 'GET', path: '/api/aqi/tile/IND_CPCB/10/1/1' },
      { method: 'GET', path: '/api/weather/visibility?lat=28.61&lng=77.21' },
      { method: 'GET', path: '/api/places/search?q=Noida' },
      { method: 'POST', path: '/api/routes/smog-aware', body: {} },
      { method: 'POST', path: '/api/ai/assistant', body: { message: 'Explain AQI' } },
      { method: 'POST', path: '/api/recommendations', body: { lat: 28.61, lng: 77.21 } },
      { method: 'POST', path: '/api/ai/alert-explain', body: {} },
    ];

    for (const check of protectedChecks) {
      const res = await fetch(`${baseUrl}${check.path}`, {
        method: check.method,
        headers: check.body ? { 'Content-Type': 'application/json' } : undefined,
        body: check.body ? JSON.stringify(check.body) : undefined,
      });
      expect(res.status, `${check.method} ${check.path}`).toBe(401);
    }
  });

  it('rejects unverified email users with 403', async () => {
    const res = await fetch(`${baseUrl}/api/places/search?q=Delhi`, {
      headers: { Authorization: 'Bearer valid_unverified_token_1234567890' },
    });
    expect(res.status).toBe(403);
    const json = (await res.json()) as { code?: string };
    expect(json.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('enforces sliding-window per-user rate limit with HTTP 429 and Retry-After header', async () => {
    // 1st and 2nd hit on /api/ai/alert-explain pass auth & limiter (fail payload validation -> 400)
    const r1 = await fetch(`${baseUrl}/api/ai/alert-explain`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_verified_token_1234567890',
      },
      body: JSON.stringify({ triggerType: 'invalid' }),
    });
    expect(r1.status).toBe(400);

    const r2 = await fetch(`${baseUrl}/api/ai/alert-explain`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_verified_token_1234567890',
      },
      body: JSON.stringify({ triggerType: 'invalid' }),
    });
    expect(r2.status).toBe(400);

    // 3rd request exceeds maxPerUser: 2 -> must return 429 with Retry-After
    const r3 = await fetch(`${baseUrl}/api/ai/alert-explain`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_verified_token_1234567890',
      },
      body: JSON.stringify({ triggerType: 'invalid' }),
    });
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
  });

  it('rejects malformed or short place search queries with 400 before external lookup', async () => {
    const res = await fetch(`${baseUrl}/api/places/search?q=%20a%20`, {
      headers: { Authorization: 'Bearer valid_verified_token_1234567890' },
    });
    expect(res.status).toBe(400);
  });
});

describe('2. Alert Request Validation & Zero-PII Server Grounding', () => {
  it('accepts all 5 allow-listed trigger types and rejects unknown triggers or bad coordinates', () => {
    for (const trig of ['high_aqi', 'severe_warning', 'pm25_spike', 'forecast_warning', 'low_visibility'] as const) {
      const ok = validateAlertExplainRequest({ triggerType: trig, lat: 28.61, lng: 77.21 });
      expect('data' in ok, trig).toBe(true);
    }

    expect('error' in validateAlertExplainRequest({ triggerType: 'fabricated_hazard', lat: 28.61, lng: 77.21 })).toBe(true);
    expect('error' in validateAlertExplainRequest({ triggerType: 'high_aqi' })).toBe(true);
    expect('error' in validateAlertExplainRequest({ triggerType: 'high_aqi', lat: 123, lng: 77.21 })).toBe(true);
    expect('error' in validateAlertExplainRequest(null)).toBe(true);
  });

  it('never carries client-supplied telemetry through validation', () => {
    const validated = validateAlertExplainRequest({
      triggerType: 'severe_warning',
      lat: 28.61,
      lng: 77.21,
      aqi: 999,
      pollutantSummary: 'Chemical hazard',
      severity: 'severe',
      fallbackExplanation: 'Fabricated catastrophe',
    });
    expect('data' in validated).toBe(true);
    if ('data' in validated) {
      expect(Object.keys(validated.data).sort()).toEqual(['lat', 'lng', 'locationHint', 'triggerType']);
    }
  });

  it('strips personal identifiers from area labels for zero-PII AI grounding', () => {
    expect(sanitizePublicAreaLabel("Asha's Home", 28.6139, 77.209)).toBe('Area near 28.61°N, 77.21°E');
    expect(sanitizePublicAreaLabel('Current GPS Location', 28.5355, 77.391)).toBe(
      'Area near 28.54°N, 77.39°E'
    );
    expect(sanitizePublicAreaLabel('Connaught Place, New Delhi', 28.63, 77.22)).toBe(
      'Connaught Place, New Delhi'
    );
  });
});

describe('3. Adaptive Route Sampling, Scale Non-Mixing, Exposure Proxy & Geocode Normalization', () => {
  it('samples a bounded number of checkpoints evenly by cumulative route km even with clustered vertices', () => {
    // 10 clustered points near origin (first 100 m) + 1 long 40 km highway segment
    const skewedPath: Array<{ lat: number; lng: number }> = [];
    for (let i = 0; i < 10; i++) {
      skewedPath.push({ lat: 28.6, lng: 77.2 + i * 0.0001 });
    }
    skewedPath.push({ lat: 28.96, lng: 77.2 }); // ~40 km north

    const sampled = pickAdaptiveWaypoints(skewedPath, 40_000);
    expect(sampled.length).toBeGreaterThanOrEqual(MIN_ROUTE_WAYPOINTS);
    expect(sampled.length).toBeLessThanOrEqual(MAX_ROUTE_WAYPOINTS);
    expect(sampled.length).toBe(MAX_ROUTE_WAYPOINTS); // ~40 km * 0.75 = 30 -> clamped at the maximum

    // Distances should increase monotonically across the ~40 km span, not cluster near 0 km
    expect(sampled[0].distanceKmFromStart).toBe(0);
    expect(sampled[Math.floor(sampled.length / 2)].distanceKmFromStart).toBeGreaterThan(18);
    expect(sampled[sampled.length - 1].distanceKmFromStart).toBeGreaterThan(35);

    // Short 2 km route samples at the minimum number of checkpoints
    const shortSampled = pickAdaptiveWaypoints(
      [
        { lat: 28.61, lng: 77.21 },
        { lat: 28.628, lng: 77.21 },
      ],
      2000
    );
    expect(shortSampled.length).toBe(MIN_ROUTE_WAYPOINTS);
  });

  it('refuses to average mixed AQI scales while computing scale-invariant PM2.5 averages', () => {
    const mixedPoints = [
      {
        latitude: 28.61,
        longitude: 77.21,
        distanceKmFromStart: 0,
        aqi: 320,
        aqiIndexCode: 'ind_cpcb',
        aqiDisplayName: 'India CPCB AQI',
        pm25: 150,
        source: 'Google Maps Air Quality API',
        measurementStatus: 'measured' as const,
        timestamp: new Date().toISOString(),
      },
      {
        latitude: 28.65,
        longitude: 77.25,
        distanceKmFromStart: 6,
        aqi: 180,
        aqiIndexCode: 'usa_epa',
        aqiDisplayName: 'US EPA AQI',
        pm25: 110,
        source: 'Open-Meteo CAMS',
        measurementStatus: 'estimated' as const,
        timestamp: new Date().toISOString(),
      },
    ];

    const mixedSummary = summarizeWaypointsWithScaleCheck(mixedPoints);
    expect(mixedSummary.aqiScaleCompatible).toBe(false);
    expect(mixedSummary.aqiIndexCode).toBe('mixed');
    expect(mixedSummary.averageAqi).toBeNull();
    expect(mixedSummary.peakAqi).toBeNull();
    expect(mixedSummary.averagePm25).toBe(130); // Physical µg/m³ still valid

    const compatibleSummary = summarizeWaypointsWithScaleCheck([
      { ...mixedPoints[1], aqi: 180, aqiIndexCode: 'usa_epa' },
      { ...mixedPoints[1], aqi: 140, aqiIndexCode: 'us_aqi' },
    ]);
    expect(compatibleSummary.aqiScaleCompatible).toBe(true);
    expect(compatibleSummary.aqiIndexCode).toBe('usa_epa');
    expect(compatibleSummary.averageAqi).toBe(160);
    expect(compatibleSummary.peakAqi).toBe(180);
  });

  it('uses PM2.5 concentration x time proxy across routes and guards drastic slow detours', () => {
    const nowIso = new Date().toISOString();
    const makeEval = (opts: {
      id: string;
      durationSeconds: number;
      avgPm25: number;
      aqiScale: string;
      avgAqi: number | null;
      compatible: boolean;
    }): IntermediateRouteEval => ({
      routeId: opts.id,
      label: opts.id,
      description: opts.id,
      routeProvider: 'Test Router',
      distanceMeters: 15000,
      distanceKm: 15,
      durationSeconds: opts.durationSeconds,
      durationText: `${Math.round(opts.durationSeconds / 60)} min`,
      encodedPolyline: '',
      path: [],
      averageAqi: opts.avgAqi,
      peakAqi: opts.avgAqi,
      averagePm25: opts.avgPm25,
      aqiIndexCode: opts.aqiScale,
      aqiDisplayName: opts.aqiScale,
      aqiScaleCompatible: opts.compatible,
      validPm25Count: 6,
      sampledWaypoints: Array.from({ length: 6 }, (_, i) => ({
        latitude: 28.6 + i * 0.01,
        longitude: 77.2,
        distanceKmFromStart: i * 3,
        aqi: opts.avgAqi,
        aqiIndexCode: opts.aqiScale === 'mixed' ? (i % 2 === 0 ? 'ind_cpcb' : 'usa_epa') : opts.aqiScale,
        aqiDisplayName: opts.aqiScale,
        pm25: opts.avgPm25,
        source: 'Test',
        measurementStatus: 'estimated' as const,
        timestamp: nowIso,
      })),
      coverage: {
        sampledCount: 6,
        validCount: 6,
        coverageRatio: 1,
        samplingStrategy: 'Adaptive distance-spaced (6 points)',
        providers: ['Test'],
        oldestTimestamp: nowIso,
        newestTimestamp: nowIso,
        sparseOrOutdated: false,
        limitationNote: 'Full coverage',
      },
    });

    // Case A: Lower PM2.5 corridor saves significant cumulative exposure -> wins
    const lowerDoseResult = selectAndScoreSmogAwareRoutes([
      makeEval({
        id: 'route_fast_high_smog',
        durationSeconds: 1800, // 0.5 h
        avgPm25: 200, // exposure = 100.0
        aqiScale: 'ind_cpcb',
        avgAqi: 360,
        compatible: true,
      }),
      makeEval({
        id: 'route_clean_mixed_scale',
        durationSeconds: 1980, // 0.55 h (+3 min)
        avgPm25: 90, // exposure = 49.5
        aqiScale: 'mixed',
        avgAqi: null,
        compatible: false,
      }),
    ]);

    expect(lowerDoseResult.recommendedRouteId).toBe('route_clean_mixed_scale');
    expect(lowerDoseResult.scalesConsistent).toBe(false);
    expect(lowerDoseResult.scaleNotice).toContain('different AQI standards');

    // Case B: Drastically slower route (>25% & >10 min slower) for <12% gain -> guarded back to fastest
    const guardedResult = selectAndScoreSmogAwareRoutes([
      makeEval({
        id: 'route_fast',
        durationSeconds: 1800, // 30 min -> 0.5 h * 100 = 50.0
        avgPm25: 100,
        aqiScale: 'ind_cpcb',
        avgAqi: 220,
        compatible: true,
      }),
      makeEval({
        id: 'route_tiny_gain_huge_detour',
        durationSeconds: 3600, // 60 min (+30 min, +100% slower) -> 1.0 h * 48 = 48.0 (4% gain)
        avgPm25: 48,
        aqiScale: 'ind_cpcb',
        avgAqi: 100,
        compatible: true,
      }),
    ]);

    expect(guardedResult.recommendedRouteId).toBe('route_fast');
    expect(guardedResult.comparisonReason).toContain('>25% travel time');
  });

  it('normalizes geocode queries cleanly by stripping control characters and extra whitespace', () => {
    expect(normalizeGeocodeQuery('  Connaught\nPlace,\t New   Delhi \x07 ')).toBe(
      'Connaught Place, New Delhi'
    );
    expect(normalizeGeocodeQuery('x'.repeat(200)).length).toBe(120);
  });
});
