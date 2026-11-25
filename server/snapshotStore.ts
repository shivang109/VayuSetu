import { FieldValue } from 'firebase-admin/firestore';
import { getAdminFirestore, hasAdminWriteCredentialsHint } from './authAndRateLimit';
import { BoundedTtlCache } from './boundedCache';
import { NormalizedAirQualityResponse } from './types';

export const SNAPSHOT_COOLDOWN_MS = 60 * 1000;
const MAX_TRACKED_LOCATIONS = 5000;
// Presence of a key means "this location was written within the cooldown window".
const recentWrites = new BoundedTtlCache<true>(MAX_TRACKED_LOCATIONS);
let loggedMissingCredentials = false;

export function getCanonicalLocationId(lat: number, lng: number): string {
  const safeLat = Number.isFinite(lat) ? lat : 28.614;
  const safeLng = Number.isFinite(lng) ? lng : 77.209;
  const latStr = safeLat.toFixed(3).replace('-', 'n').replace('.', '_');
  const lngStr = safeLng.toFixed(3).replace('-', 'w').replace('.', '_');
  return `loc_${latStr}_${lngStr}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
}

/** Test helper: forget all cooldown state. */
export function resetSnapshotCooldownsForTests(): void {
  recentWrites.clear();
}

/**
 * Trusted server-only persistence for /airQuality/{locationId} and snapshots.
 * Client writes to environmental collections are blocked in firestore.rules.
 *
 * The per-location cooldown is enforced unconditionally (no caller can bypass it) and covers
 * every Firestore write, so request volume can never translate into write volume. The caller
 * must pass a report whose locationName is server-derived, never a client-supplied label.
 */
export async function persistEnvironmentalSnapshotServer(
  report: NormalizedAirQualityResponse
): Promise<{ persisted: boolean; reason?: string }> {
  if (report.aqi === null || !Number.isFinite(report.aqi)) {
    return { persisted: false, reason: 'No finite AQI value to persist.' };
  }

  const db = getAdminFirestore();
  if (!db) {
    return { persisted: false, reason: 'Admin Firestore client unavailable.' };
  }

  // Avoid noisy failing RPCs in local environments that lack ADC or a service account
  if (!hasAdminWriteCredentialsHint()) {
    if (!loggedMissingCredentials) {
      loggedMissingCredentials = true;
      console.info(
        'Server-side Firestore snapshot persistence skipped: no Application Default Credentials or FIREBASE_SERVICE_ACCOUNT_JSON configured.'
      );
    }
    return { persisted: false, reason: 'Server Firestore write credentials not configured.' };
  }

  const canonicalId = getCanonicalLocationId(report.latitude, report.longitude);
  const safeLocationName =
    (report.locationName || 'Monitored Location').trim().slice(0, 120) || 'Monitored Location';
  const safeSource =
    (report.source || 'Environmental Monitor').trim().slice(0, 120) || 'Environmental Monitor';
  const clampedAqi = Math.min(1000, Math.max(0, Number(report.aqi)));

  const readingPayload: Record<string, unknown> = {
    location_id: canonicalId,
    location_name: safeLocationName,
    AQI: clampedAqi,
    source: safeSource,
    timestamp: FieldValue.serverTimestamp(),
  };

  let pm25Value: number | null = null;
  for (const p of report.pollutants) {
    if (p.value === null || !Number.isFinite(p.value)) continue;
    if (p.code === 'pm25') {
      pm25Value = Math.min(2000, Math.max(0, Number(p.value)));
      readingPayload.PM2_5 = pm25Value;
    } else if (p.code === 'pm10') {
      readingPayload.PM10 = Math.max(0, Number(p.value));
    } else if (p.code === 'no2') {
      readingPayload.NO2 = Math.max(0, Number(p.value));
    } else if (p.code === 'so2') {
      readingPayload.SO2 = Math.max(0, Number(p.value));
    } else if (p.code === 'co') {
      readingPayload.CO = Math.max(0, Number(p.value));
    } else if (p.code === 'o3') {
      readingPayload.O3 = Math.max(0, Number(p.value));
    }
  }

  const now = Date.now();
  if (recentWrites.get(canonicalId, now)) {
    return { persisted: false, reason: 'Location written recently; cooldown active.' };
  }
  // Reserve the slot before awaiting so concurrent requests cannot all pass the check.
  recentWrites.set(canonicalId, true, SNAPSHOT_COOLDOWN_MS, now);

  try {
    if (pm25Value === null) {
      await db.doc(`airQuality/${canonicalId}`).set(readingPayload);
      return { persisted: true };
    }

    const snapshotId = `snap_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const snapshotPayload = {
      snapshot_id: snapshotId,
      location_id: canonicalId,
      location_name: safeLocationName,
      AQI: clampedAqi,
      PM2_5: pm25Value,
      source: safeSource,
      timestamp: FieldValue.serverTimestamp(),
    };

    const batch = db.batch();
    batch.set(db.doc(`airQuality/${canonicalId}`), readingPayload);
    batch.set(db.doc(`airQuality/${canonicalId}/snapshots/${snapshotId}`), snapshotPayload);
    await batch.commit();
    return { persisted: true };
  } catch (err) {
    if (!loggedMissingCredentials) {
      loggedMissingCredentials = true;
      console.warn(
        'Server-side Firestore snapshot write could not complete:',
        err instanceof Error ? err.message : 'Unknown Firestore Admin error'
      );
    }
    return { persisted: false, reason: 'Firestore Admin write failed.' };
  }
}
