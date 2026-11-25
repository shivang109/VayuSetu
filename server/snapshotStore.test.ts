import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => {
  const commit = vi.fn(async () => undefined);
  const batchSet = vi.fn();
  const docSet = vi.fn(async () => undefined);
  const db = {
    doc: vi.fn((docPath: string) => ({ path: docPath, set: docSet })),
    batch: vi.fn(() => ({ set: batchSet, commit })),
  };
  return { commit, batchSet, docSet, db };
});

vi.mock('./authAndRateLimit', () => ({
  getAdminFirestore: () => fakes.db,
  hasAdminWriteCredentialsHint: () => true,
}));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}));

import {
  getCanonicalLocationId,
  persistEnvironmentalSnapshotServer,
  resetSnapshotCooldownsForTests,
  SNAPSHOT_COOLDOWN_MS,
} from './snapshotStore';
import type { NormalizedAirQualityResponse } from './types';

function makeReport(lat: number, lng: number, name = 'Coordinates test'): NormalizedAirQualityResponse {
  return {
    locationId: 'x',
    locationName: name,
    latitude: lat,
    longitude: lng,
    aqi: 180,
    source: 'Test Provider',
    pollutants: [{ code: 'pm25', value: 90, units: 'µg/m³' }],
  } as unknown as NormalizedAirQualityResponse;
}

describe('Critical 2 · snapshot write amplification', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    resetSnapshotCooldownsForTests();
    fakes.commit.mockClear();
    fakes.docSet.mockClear();
    fakes.batchSet.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes once per location per cooldown window, no matter how many requests arrive', async () => {
    const report = makeReport(28.614, 77.209);
    const first = await persistEnvironmentalSnapshotServer(report);
    expect(first.persisted).toBe(true);

    for (let i = 0; i < 25; i++) {
      const again = await persistEnvironmentalSnapshotServer(report);
      expect(again.persisted).toBe(false);
    }
    expect(fakes.commit).toHaveBeenCalledTimes(1);
    expect(fakes.docSet).not.toHaveBeenCalled();
  });

  it('cannot be bypassed by passing a force flag from a caller', async () => {
    const report = makeReport(19.076, 72.877);
    await persistEnvironmentalSnapshotServer(report);
    const bypass = persistEnvironmentalSnapshotServer as unknown as (
      r: NormalizedAirQualityResponse,
      o: { force: boolean }
    ) => Promise<{ persisted: boolean }>;
    const forced = await bypass(report, { force: true });
    expect(forced.persisted).toBe(false);
    expect(fakes.commit).toHaveBeenCalledTimes(1);
  });

  it('lets only one of many simultaneous requests win the write slot', async () => {
    const report = makeReport(12.9716, 77.5946);
    const results = await Promise.all(Array.from({ length: 10 }, () => persistEnvironmentalSnapshotServer(report)));
    expect(results.filter((r) => r.persisted)).toHaveLength(1);
    expect(fakes.commit).toHaveBeenCalledTimes(1);
  });

  it('writes again after the cooldown and tracks locations independently', async () => {
    const report = makeReport(22.5726, 88.3639);
    await persistEnvironmentalSnapshotServer(report);
    expect((await persistEnvironmentalSnapshotServer(makeReport(13.0827, 80.2707))).persisted).toBe(true);

    vi.setSystemTime(Date.now() + SNAPSHOT_COOLDOWN_MS + 1);
    expect((await persistEnvironmentalSnapshotServer(report)).persisted).toBe(true);
    expect(fakes.commit).toHaveBeenCalledTimes(3);
  });

  it('writes only the server-derived location name it was given', async () => {
    const report = makeReport(26.9124, 75.7873, 'Coordinates 26.912°N, 75.787°E');
    await persistEnvironmentalSnapshotServer(report);
    const payloads = fakes.batchSet.mock.calls.map((c) => (c as unknown[])[1] as {
      location_id: string;
      location_name: string;
      PM2_5: number;
      snapshot_id?: string;
      timestamp: string;
    });
    expect(payloads.length).toBe(2);
    const snapshot = payloads.find((p) => p.snapshot_id !== undefined);
    expect(snapshot).toMatchObject({
      location_id: getCanonicalLocationId(report.latitude, report.longitude),
      PM2_5: 90,
      timestamp: 'SERVER_TS',
    });
  });
});
