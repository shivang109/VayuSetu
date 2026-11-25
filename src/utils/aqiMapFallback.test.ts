import { describe, expect, it } from 'vitest';
import { MonitoringStation } from '../types/domain';
import {
  aqiMapOverlayReducer,
  getRecentMeasuredStationReading,
  initialAqiMapOverlayState,
  MAX_LIVE_STATION_READING_AGE_MS,
} from './aqiMapFallback';

const nowMs = Date.parse('2026-11-23T12:00:00.000Z');

function station(overrides: Partial<MonitoringStation> = {}): MonitoringStation {
  return {
    id: 'station-1',
    name: 'Monitoring station',
    city: 'Delhi',
    region: 'India',
    latitude: 28.6,
    longitude: 77.2,
    aqi: null,
    category: 'Measured Sensor Feed',
    pm25: 24.5,
    pm25Timestamp: new Date(nowMs - 60_000).toISOString(),
    pm10: null,
    measurementStatus: 'measured',
    source: 'OpenAQ',
    timestamp: new Date(nowMs - 60_000).toISOString(),
    ...overrides,
  };
}

describe('AQI map fallback', () => {
  it('disables the heatmap on a tile failure and allows a deliberate retry', () => {
    const unavailable = aqiMapOverlayReducer(initialAqiMapOverlayState, {
      type: 'tile-unavailable',
    });
    expect(unavailable).toEqual({ enabled: false, unavailable: true });

    expect(aqiMapOverlayReducer(unavailable, { type: 'toggle' })).toEqual({
      enabled: true,
      unavailable: false,
    });
  });

  it('keeps directly measured, recent station AQI as AQI without deriving values', () => {
    const liveAqi = station({ aqi: 72, aqiIndexCode: 'ind_cpcb' });
    expect(getRecentMeasuredStationReading(liveAqi, nowMs)).toEqual({
      kind: 'aqi',
      value: 72,
      timestampMs: Date.parse(liveAqi.timestamp),
    });

    const measuredPm = station();
    expect(getRecentMeasuredStationReading(measuredPm, nowMs)).toEqual({
      kind: 'pm25',
      value: 24.5,
      timestampMs: Date.parse(measuredPm.timestamp),
    });
  });

  it('does not present estimated, missing-timestamp, stale, future, or invalid-location data as live', () => {
    expect(
      getRecentMeasuredStationReading(station({ measurementStatus: 'estimated' }), nowMs)
    ).toBeNull();
    expect(getRecentMeasuredStationReading(station({ pm25Timestamp: '' }), nowMs)).toBeNull();
    expect(
      getRecentMeasuredStationReading(
        station({
          timestamp: new Date(nowMs - 60_000).toISOString(),
          pm25Timestamp: new Date(nowMs - MAX_LIVE_STATION_READING_AGE_MS - 1).toISOString(),
        }),
        nowMs
      )
    ).toBeNull();
    expect(
      getRecentMeasuredStationReading(
        station({ pm25Timestamp: new Date(nowMs + 1).toISOString() }),
        nowMs
      )
    ).toBeNull();
    expect(getRecentMeasuredStationReading(station({ latitude: 91 }), nowMs)).toBeNull();
  });

  it('does not create an AQI value from measured pollutant data', () => {
    const measuredPmOnly = station({ aqi: null, pm25: 42 });
    expect(getRecentMeasuredStationReading(measuredPmOnly, nowMs)?.kind).toBe('pm25');
  });

  it('uses the timestamp for the specific pollutant instead of another newer station reading', () => {
    const mixedAgeReadings = station({
      timestamp: new Date(nowMs - 30_000).toISOString(),
      pm25Timestamp: new Date(nowMs - MAX_LIVE_STATION_READING_AGE_MS - 1).toISOString(),
      pm10: 31,
      pm10Timestamp: new Date(nowMs - 60_000).toISOString(),
    });

    expect(getRecentMeasuredStationReading(mixedAgeReadings, nowMs)).toEqual({
      kind: 'pm10',
      value: 31,
      timestampMs: Date.parse(mixedAgeReadings.pm10Timestamp!),
    });
  });
});
