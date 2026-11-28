import http from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server.ts';
import { isWithinServiceRegion, parseValidCoords, SERVICE_REGION } from './validation';
import { INDIAN_CITIES, NORTHERN_INDIA_CITIES, getCityCoordinates } from '../src/utils/aqiCalculator';
import type { NormalizedAirQualityResponse } from './types';

const realFetch = globalThis.fetch;

function openMeteoPayload(overrides: Record<string, number> = {}) {
  return {
    current: {
      time: '2026-11-23T10:00',
      pm2_5: 55,
      pm10: 110,
      carbon_monoxide: 400,
      nitrogen_dioxide: 25,
      sulphur_dioxide: 8,
      ozone: 35,
      us_aqi: 151,
      european_aqi: 60,
      ...overrides,
    },
  };
}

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

async function startTestServer(app: ReturnType<typeof createApiApp>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('India-Wide Geographic Coverage Expansion & Validation', () => {
  const testAuth = { Authorization: 'Bearer test_token_india_coverage_1234567890' };
  let baseUrl = '';
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const app = createApiApp({
      authMiddleware: async (req, _res, next) => {
        (req as any).user = { uid: 'test_geo_user', emailVerified: true };
        next();
      },
    });
    const started = await startTestServer(app);
    baseUrl = started.baseUrl;
    closeServer = started.close;
  });

  afterAll(async () => {
    await closeServer();
  });

  beforeEach(() => {
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');
  });

  describe('1. Geographic Boundary Validation (SERVICE_REGION)', () => {
    it('defines boundary limits that fully encompass the entire Indian territory including islands', () => {
      expect(SERVICE_REGION.minLat).toBeLessThanOrEqual(6.0); // Indira Point is ~6.75°N
      expect(SERVICE_REGION.maxLat).toBeGreaterThanOrEqual(37.5); // Indira Col is ~37.1°N
      expect(SERVICE_REGION.minLng).toBeLessThanOrEqual(68.0); // Sir Creek / Ghuar Mota is ~68.12°E
      expect(SERVICE_REGION.maxLng).toBeGreaterThanOrEqual(97.5); // Kibithu is ~97.4°E
    });

    it('accepts extreme territorial points across North, South, East, West and Island territories', () => {
      // Northernmost: Indira Col
      expect(isWithinServiceRegion(37.1, 74.7)).toBe(true);
      // Southernmost mainland: Kanyakumari
      expect(isWithinServiceRegion(8.08, 77.55)).toBe(true);
      // Southernmost territorial: Indira Point (Great Nicobar)
      expect(isWithinServiceRegion(6.75, 93.85)).toBe(true);
      // Westernmost: Ghuar Mota / Sir Creek (Gujarat)
      expect(isWithinServiceRegion(23.71, 68.12)).toBe(true);
      // Easternmost: Kibithu (Arunachal Pradesh)
      expect(isWithinServiceRegion(28.01, 97.4)).toBe(true);
      // Island territory: Kavaratti (Lakshadweep)
      expect(isWithinServiceRegion(10.57, 72.64)).toBe(true);
      // Island territory: Port Blair (Andaman & Nicobar)
      expect(isWithinServiceRegion(11.62, 92.73)).toBe(true);
    });

    it('rejects international locations outside the supported Indian subcontinent region', () => {
      expect(isWithinServiceRegion(51.5074, -0.1278)).toBe(false); // London
      expect(isWithinServiceRegion(40.7128, -74.006)).toBe(false); // New York
      expect(isWithinServiceRegion(-37.8136, 144.9631)).toBe(false); // Melbourne
      expect(isWithinServiceRegion(35.6762, 139.6503)).toBe(false); // Tokyo
      expect(isWithinServiceRegion(-33.8688, 151.2093)).toBe(false); // Sydney
      expect(isWithinServiceRegion(1.3521, 103.8198)).toBe(false); // Singapore (lat < 6.0)
      expect(isWithinServiceRegion(55.7558, 37.6173)).toBe(false); // Moscow
      expect(isWithinServiceRegion(-26.2041, 28.0473)).toBe(false); // Johannesburg
    });

    it('rejects invalid or unparseable coordinates', () => {
      expect(parseValidCoords('abc', 'def')).toBeNull();
      expect(parseValidCoords(null, 77.2)).toBeNull();
      expect(parseValidCoords(28.6, undefined)).toBeNull();
      expect(parseValidCoords(95, 77.2)).toBeNull(); // lat > 90
      expect(parseValidCoords(28.6, 200)).toBeNull(); // lng > 180
      expect(parseValidCoords(NaN, 77.2)).toBeNull();
    });
  });

  describe('2. All 28 States and 8 Union Territories Coverage', () => {
    const representativeStatesAndUTs = [
      // 28 States
      { name: 'Amaravati', region: 'Andhra Pradesh', lat: 16.5131, lng: 80.5165 },
      { name: 'Itanagar', region: 'Arunachal Pradesh', lat: 27.0844, lng: 93.6053 },
      { name: 'Guwahati', region: 'Assam', lat: 26.1445, lng: 91.7362 },
      { name: 'Patna', region: 'Bihar', lat: 25.5941, lng: 85.1376 },
      { name: 'Raipur', region: 'Chhattisgarh', lat: 21.2514, lng: 81.6296 },
      { name: 'Panaji', region: 'Goa', lat: 15.4909, lng: 73.8278 },
      { name: 'Gandhinagar', region: 'Gujarat', lat: 23.2156, lng: 72.6369 },
      { name: 'Chandigarh', region: 'Haryana/Punjab', lat: 30.7333, lng: 76.7794 },
      { name: 'Shimla', region: 'Himachal Pradesh', lat: 31.1048, lng: 77.1734 },
      { name: 'Ranchi', region: 'Jharkhand', lat: 23.3441, lng: 85.3096 },
      { name: 'Bengaluru', region: 'Karnataka', lat: 12.9716, lng: 77.5946 },
      { name: 'Thiruvananthapuram', region: 'Kerala', lat: 8.5241, lng: 76.9366 },
      { name: 'Bhopal', region: 'Madhya Pradesh', lat: 23.2599, lng: 77.4126 },
      { name: 'Mumbai', region: 'Maharashtra', lat: 19.076, lng: 72.8777 },
      { name: 'Imphal', region: 'Manipur', lat: 24.817, lng: 93.9368 },
      { name: 'Shillong', region: 'Meghalaya', lat: 25.5788, lng: 91.8933 },
      { name: 'Aizawl', region: 'Mizoram', lat: 23.7271, lng: 92.7176 },
      { name: 'Kohima', region: 'Nagaland', lat: 25.6751, lng: 94.1086 },
      { name: 'Bhubaneswar', region: 'Odisha', lat: 20.2961, lng: 85.8245 },
      { name: 'Amritsar', region: 'Punjab', lat: 31.634, lng: 74.8723 },
      { name: 'Jaipur', region: 'Rajasthan', lat: 26.9124, lng: 75.7873 },
      { name: 'Gangtok', region: 'Sikkim', lat: 27.3389, lng: 88.6065 },
      { name: 'Chennai', region: 'Tamil Nadu', lat: 13.0827, lng: 80.2707 },
      { name: 'Hyderabad', region: 'Telangana', lat: 17.385, lng: 78.4867 },
      { name: 'Agartala', region: 'Tripura', lat: 23.8315, lng: 91.2868 },
      { name: 'Lucknow', region: 'Uttar Pradesh', lat: 26.8467, lng: 80.9462 },
      { name: 'Dehradun', region: 'Uttarakhand', lat: 30.3165, lng: 78.0322 },
      { name: 'Kolkata', region: 'West Bengal', lat: 22.5726, lng: 88.3639 },
      // 8 Union Territories
      { name: 'Port Blair', region: 'Andaman & Nicobar', lat: 11.6234, lng: 92.7265 },
      { name: 'Daman', region: 'Dadra and Nagar Haveli and Daman and Diu', lat: 20.3974, lng: 72.8328 },
      { name: 'New Delhi', region: 'Delhi NCR', lat: 28.6139, lng: 77.209 },
      { name: 'Srinagar', region: 'Jammu & Kashmir', lat: 34.0837, lng: 74.7973 },
      { name: 'Leh', region: 'Ladakh', lat: 34.1526, lng: 77.5771 },
      { name: 'Kavaratti', region: 'Lakshadweep', lat: 10.5667, lng: 72.6417 },
      { name: 'Puducherry', region: 'Puducherry', lat: 11.9416, lng: 79.8083 },
    ];

    it('verifies that every state and union territory location is recognized as within service bounds', () => {
      for (const loc of representativeStatesAndUTs) {
        expect(
          isWithinServiceRegion(loc.lat, loc.lng),
          `Location ${loc.name} (${loc.region}) should be within service region`
        ).toBe(true);
      }
    });

    it('ensures INDIAN_CITIES and getCityCoordinates resolve locations across all regions', () => {
      expect(INDIAN_CITIES.length).toBeGreaterThanOrEqual(70);
      expect(NORTHERN_INDIA_CITIES).toBe(INDIAN_CITIES);

      // Verify specific diverse cities
      const blr = getCityCoordinates('Bengaluru');
      expect(blr.lat).toBeCloseTo(12.9716, 2);

      const mum = getCityCoordinates('Mumbai');
      expect(mum.lat).toBeCloseTo(19.076, 2);

      const kol = getCityCoordinates('Kolkata');
      expect(kol.lng).toBeCloseTo(88.3639, 2);

      const srinagar = getCityCoordinates('Srinagar');
      expect(srinagar.lat).toBeCloseTo(34.0837, 2);

      const portBlair = getCityCoordinates('Port Blair');
      expect(portBlair.lat).toBeCloseTo(11.6234, 2);

      const unknown = getCityCoordinates('NonExistentPlace');
      expect(unknown.lat).toBe(28.6139); // safe default
    });
  });

  describe('3. API Endpoints across Expanded Indian Geography', () => {
    it('retrieves current AQI for Southern, Western, Eastern and Island locations', async () => {
      stubUpstreamFetch((url) => {
        if (url.includes('air-quality-api.open-meteo.com')) {
          return openMeteoPayload({ us_aqi: 85, pm2_5: 28 });
        }
        return {};
      });

      const locations = [
        { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
        { name: 'Mumbai', lat: 19.076, lng: 72.8777 },
        { name: 'Guwahati', lat: 26.1445, lng: 91.7362 },
        { name: 'Port Blair', lat: 11.6234, lng: 92.7265 },
      ];

      for (const loc of locations) {
        const res = await fetch(
          `${baseUrl}/api/aqi/current?lat=${loc.lat}&lng=${loc.lng}&locationName=${encodeURIComponent(loc.name)}`,
          { headers: testAuth }
        );
        expect(res.status).toBe(200);
        const data = (await res.json()) as NormalizedAirQualityResponse;
        expect(data.latitude).toBe(loc.lat);
        expect(data.longitude).toBe(loc.lng);
        expect(data.locationName).toBe(loc.name);
        expect(data.aqi).toBe(85);
        expect(Array.isArray(data.pollutants)).toBe(true);
      }
    });

    it('retrieves 72h forecast for pan-India locations', async () => {
      const nowIso = new Date().toISOString().slice(0, 13) + ':00';
      const nextIso = new Date(Date.now() + 3600000).toISOString().slice(0, 13) + ':00';
      stubUpstreamFetch((url) => {
        if (url.includes('air-quality-api.open-meteo.com')) {
          return {
            hourly: {
              time: [nowIso, nextIso],
              pm2_5: [30, 35],
              pm10: [60, 70],
              us_aqi: [88, 95],
              european_aqi: [35, 40],
            },
          };
        }
        return {};
      });

      const res = await fetch(
        `${baseUrl}/api/aqi/forecast?lat=13.0827&lng=80.2707&locationName=${encodeURIComponent('Chennai')}`,
        { headers: testAuth }
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.latitude).toBe(13.0827);
      expect(data.longitude).toBe(80.2707);
      expect(Array.isArray(data.hourlyPoints)).toBe(true);
    });

    it('retrieves weather visibility conditions for pan-India locations', async () => {
      stubUpstreamFetch((url) => {
        if (url.includes('api.open-meteo.com/v1/forecast')) {
          return {
            current: {
              time: '2026-11-23T10:00',
              visibility: 6500,
              weather_code: 2,
            },
          };
        }
        return {};
      });

      const res = await fetch(
        `${baseUrl}/api/weather/visibility?lat=19.076&lng=72.8777&locationName=${encodeURIComponent('Mumbai')}`,
        { headers: testAuth }
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.visibilityMeters).toBe(6500);
      expect(data.level).toBe('adequate');
    });
  });

  describe('4. Pan-India Smog-Aware Route Validation', () => {
    it('accepts routes across newly supported Indian regions (e.g. Mumbai to Pune)', async () => {
      stubUpstreamFetch((url) => {
        if (url.includes('router.project-osrm.org')) {
          return {
            code: 'Ok',
            routes: [
              {
                geometry: 'mock_geometry',
                duration: 10800,
                distance: 148000,
                legs: [{ summary: 'Mumbai-Pune Expressway' }],
              },
            ],
          };
        }
        if (url.includes('air-quality-api.open-meteo.com')) {
          return openMeteoPayload();
        }
        return {};
      });

      const res = await fetch(`${baseUrl}/api/routes/smog-aware`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...testAuth,
        },
        body: JSON.stringify({
          origin: { lat: 19.076, lng: 72.8777, label: 'Mumbai, Maharashtra' },
          destination: { lat: 18.5204, lng: 73.8567, label: 'Pune, Maharashtra' },
          travelMode: 'DRIVE',
        }),
      });

      expect(res.status).toBe(200);
      const plan = await res.json();
      expect(plan.routes).toBeDefined();
      expect(plan.routes.length).toBeGreaterThan(0);
      expect(plan.origin.latitude).toBe(19.076);
      expect(plan.destination.latitude).toBe(18.5204);
    });

    it('rejects routes where origin or destination is outside the Indian service boundary', async () => {
      const res = await fetch(`${baseUrl}/api/routes/smog-aware`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...testAuth,
        },
        body: JSON.stringify({
          origin: { lat: 12.9716, lng: 77.5946, label: 'Bengaluru, India' },
          destination: { lat: 48.8566, lng: 2.3522, label: 'Paris, France' },
          travelMode: 'DRIVE',
        }),
      });

      expect(res.status).toBe(400);
      const err = await res.json();
      expect(err.error).toContain('outside the supported region');
    });
  });

  describe('5. Place Geocode Lookup Scoping for India', () => {
    it('returns geocoded places constrained to Indian country code', async () => {
      stubUpstreamFetch((url) => {
        if (url.includes('nominatim.openstreetmap.org')) {
          expect(url).toContain('countrycodes=in');
          return [
            {
              display_name: 'Bengaluru, Karnataka, India',
              lat: '12.9716',
              lon: '77.5946',
            },
          ];
        }
        return [];
      });

      const res = await fetch(`${baseUrl}/api/places/search?q=Bengaluru`, {
        headers: testAuth,
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.places.length).toBe(1);
      expect(data.places[0].label).toContain('Bengaluru');
      expect(data.places[0].latitude).toBeCloseTo(12.9716, 2);
    });
  });
});
