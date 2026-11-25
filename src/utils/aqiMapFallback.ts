import { MonitoringStation } from '../types/domain';

export const MAX_LIVE_STATION_READING_AGE_MS = 3 * 60 * 60 * 1000;

export type MeasuredStationReading =
  | { kind: 'aqi'; value: number; timestampMs: number }
  | { kind: 'pm25'; value: number; timestampMs: number }
  | { kind: 'pm10'; value: number; timestampMs: number };

export interface AqiMapOverlayState {
  enabled: boolean;
  unavailable: boolean;
}

export type AqiMapOverlayAction =
  | { type: 'toggle' }
  | { type: 'tile-unavailable' };

export const initialAqiMapOverlayState: AqiMapOverlayState = {
  enabled: true,
  unavailable: false,
};

export function aqiMapOverlayReducer(
  state: AqiMapOverlayState,
  action: AqiMapOverlayAction
): AqiMapOverlayState {
  if (action.type === 'tile-unavailable') {
    return { enabled: false, unavailable: true };
  }

  return { enabled: !state.enabled, unavailable: false };
}

export function getRecentMeasuredStationReading(
  station: MonitoringStation,
  nowMs: number = Date.now()
): MeasuredStationReading | null {
  if (station.measurementStatus !== 'measured') return null;
  if (
    !Number.isFinite(station.latitude) ||
    station.latitude < -90 ||
    station.latitude > 90 ||
    !Number.isFinite(station.longitude) ||
    station.longitude < -180 ||
    station.longitude > 180
  ) {
    return null;
  }

  const recentTimestamp = (timestamp: string | undefined): number | null => {
    if (!timestamp) return null;
    const timestampMs = Date.parse(timestamp);
    const ageMs = nowMs - timestampMs;
    return Number.isFinite(timestampMs) &&
      ageMs >= 0 &&
      ageMs <= MAX_LIVE_STATION_READING_AGE_MS
      ? timestampMs
      : null;
  };

  if (typeof station.aqi === 'number' && Number.isFinite(station.aqi) && station.aqi >= 0) {
    const timestampMs = recentTimestamp(station.timestamp);
    if (timestampMs !== null) return { kind: 'aqi', value: station.aqi, timestampMs };
  }
  if (typeof station.pm25 === 'number' && Number.isFinite(station.pm25) && station.pm25 >= 0) {
    const timestampMs = recentTimestamp(station.pm25Timestamp);
    if (timestampMs !== null) return { kind: 'pm25', value: station.pm25, timestampMs };
  }
  if (typeof station.pm10 === 'number' && Number.isFinite(station.pm10) && station.pm10 >= 0) {
    const timestampMs = recentTimestamp(station.pm10Timestamp);
    if (timestampMs !== null) return { kind: 'pm10', value: station.pm10, timestampMs };
  }

  return null;
}
