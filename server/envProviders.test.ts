import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMonitoringStationsCached } from './envProviders';

const originalOpenAqKey = process.env.OPENAQ_API_KEY;

afterEach(() => {
  if (originalOpenAqKey === undefined) {
    delete process.env.OPENAQ_API_KEY;
  } else {
    process.env.OPENAQ_API_KEY = originalOpenAqKey;
  }
  vi.unstubAllGlobals();
});

describe('OpenAQ monitoring station timestamps', () => {
  it('does not replace a missing measurement timestamp with the current time', async () => {
    process.env.OPENAQ_API_KEY = 'test-key';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/locations?')) {
        return new Response(JSON.stringify({
          results: [{
            id: 123,
            name: 'Test station',
            coordinates: { latitude: 28.6, longitude: 77.2 },
            sensors: [{ id: 456, parameter: { name: 'pm25' } }],
          }],
        }), { status: 200 });
      }

      return new Response(JSON.stringify({
        results: [{ sensorsId: 456, value: 24.5 }],
      }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await getMonitoringStationsCached(12.321, 80.123);

    expect(result.stations).toHaveLength(1);
    expect(result.stations[0]).toMatchObject({
      measurementStatus: 'measured',
      pm25: 24.5,
      timestamp: '',
      pm25Timestamp: '',
    });
  });

  it('preserves the timestamp belonging to each pollutant reading', async () => {
    process.env.OPENAQ_API_KEY = 'test-key';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/locations?')) {
        return new Response(JSON.stringify({
          results: [{
            id: 124,
            name: 'Test station',
            coordinates: { latitude: 28.6, longitude: 77.2 },
            sensors: [
              { id: 457, parameter: { name: 'pm25' } },
              { id: 458, parameter: { name: 'pm10' } },
            ],
          }],
        }), { status: 200 });
      }

      return new Response(JSON.stringify({
        results: [
          { sensorsId: 457, value: 24.5, datetime: { utc: '2026-11-23T09:00:00.000Z' } },
          { sensorsId: 458, value: 31, datetime: { utc: '2026-11-23T11:00:00.000Z' } },
        ],
      }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await getMonitoringStationsCached(12.326, 80.123);

    expect(result.stations[0]).toMatchObject({
      pm25Timestamp: '2026-11-23T09:00:00.000Z',
      pm10Timestamp: '2026-11-23T11:00:00.000Z',
      timestamp: '2026-11-23T11:00:00.000Z',
    });
  });
});
