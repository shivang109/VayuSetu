import {
  Timestamp,
  collection,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import { authFetch } from './apiClient';
import {
  AirQualityForecast,
  AirQualityReport,
  Pm25TrendPoint,
  StationsResponse,
  VisibilityConditions,
} from '../types/domain';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function getCanonicalLocationId(lat: number, lng: number): string {
  const safeLat = Number.isFinite(lat) ? lat : 28.614;
  const safeLng = Number.isFinite(lng) ? lng : 77.209;
  const latStr = safeLat.toFixed(3).replace('-', 'n').replace('.', '_');
  const lngStr = safeLng.toFixed(3).replace('-', 'w').replace('.', '_');
  return `loc_${latStr}_${lngStr}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
}

export async function fetchCurrentAirQuality(
  lat: number,
  lng: number,
  locationName?: string
): Promise<AirQualityReport> {
  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
  });
  if (locationName) {
    params.set('locationName', locationName);
  }

  const res = await authFetch(`/api/aqi/current?${params.toString()}`);
  if (res.status === 429) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }

  let payload: (AirQualityReport & { error?: string }) | null = null;
  try {
    payload = (await res.json()) as AirQualityReport & { error?: string };
  } catch {
    payload = null;
  }

  if (payload?.quotaExceeded) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }

  if (!res.ok || !payload || typeof payload.locationId !== 'string') {
    throw new Error(
      payload?.error || 'Air quality data currently unavailable for this location.'
    );
  }

  return payload;
}

export async function fetchMonitoringStations(lat: number, lng: number): Promise<StationsResponse> {
  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
  });
  const res = await authFetch(`/api/aqi/stations?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Station network request failed (${res.status}).`);
  }
  return (await res.json()) as StationsResponse;
}

export async function fetchAirQualityForecast(
  lat: number,
  lng: number,
  locationName?: string
): Promise<AirQualityForecast> {
  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
  });
  if (locationName) {
    params.set('locationName', locationName);
  }

  const res = await authFetch(`/api/aqi/forecast?${params.toString()}`);
  if (res.status === 429) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }

  let payload: (AirQualityForecast & { error?: string }) | null = null;
  try {
    payload = (await res.json()) as AirQualityForecast & { error?: string };
  } catch {
    payload = null;
  }

  if (payload?.quotaExceeded) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }

  if (!res.ok || !payload || !Array.isArray(payload.hourlyPoints)) {
    throw new Error(
      payload?.error || 'Pollution forecast data currently unavailable for this location.'
    );
  }

  return payload;
}

export async function fetchVisibilityConditions(
  lat: number,
  lng: number,
  locationName?: string
): Promise<VisibilityConditions> {
  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
  });
  if (locationName) {
    params.set('locationName', locationName);
  }

  const res = await authFetch(`/api/weather/visibility?${params.toString()}`);
  let payload: (VisibilityConditions & { error?: string }) | null = null;
  try {
    payload = (await res.json()) as VisibilityConditions & { error?: string };
  } catch {
    payload = null;
  }

  if (!res.ok || !payload || typeof payload.visibilityMeters !== 'number') {
    throw new Error(
      payload?.error || 'Visibility and weather conditions are currently unavailable for this location.'
    );
  }

  return payload;
}

function formatTrendAxisTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

function formatTrendFullTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

/**
 * Read-only subscription to server-persisted 24-hour PM2.5 snapshots in Firestore.
 */
export function subscribeToPm25History24h(
  lat: number,
  lng: number,
  onUpdate: (points: Pm25TrendPoint[]) => void,
  onError?: (message: string) => void
): () => void {
  const canonicalId = getCanonicalLocationId(lat, lng);
  const sinceTs = Timestamp.fromMillis(Date.now() - TWENTY_FOUR_HOURS_MS);
  const snapshotsRef = collection(db, 'airQuality', canonicalId, 'snapshots');
  const q = query(
    snapshotsRef,
    where('location_id', '==', canonicalId),
    where('timestamp', '>=', sinceTs),
    orderBy('timestamp', 'asc')
  );

  return onSnapshot(
    q,
    (snap) => {
      const cutoffMs = Date.now() - TWENTY_FOUR_HOURS_MS;
      const points: Pm25TrendPoint[] = [];

      for (const docSnap of snap.docs) {
        const data = docSnap.data({ serverTimestamps: 'estimate' }) as {
          snapshot_id?: string;
          location_id?: string;
          location_name?: string;
          AQI?: number;
          PM2_5?: number;
          source?: string;
          timestamp?: { toMillis?: () => number } | null;
        };

        if (typeof data.PM2_5 !== 'number' || !Number.isFinite(data.PM2_5)) continue;
        const tsMs = data.timestamp?.toMillis?.() ?? Date.now();
        if (tsMs < cutoffMs) continue;

        points.push({
          id: data.snapshot_id || docSnap.id,
          locationId: data.location_id || canonicalId,
          locationName: data.location_name || 'Monitored Location',
          pm25: Number(data.PM2_5.toFixed(1)),
          aqi: typeof data.AQI === 'number' && Number.isFinite(data.AQI) ? Math.round(data.AQI) : 0,
          source: data.source || 'Environmental Monitor',
          timestampMs: tsMs,
          timeLabel: formatTrendAxisTime(tsMs),
          fullTimeLabel: formatTrendFullTime(tsMs),
        });
      }

      onUpdate(points);
    },
    (error) => {
      onError?.('Unable to load cached PM2.5 snapshots from Firestore.');
      handleFirestoreError(error, OperationType.LIST, `airQuality/${canonicalId}/snapshots`);
    }
  );
}
