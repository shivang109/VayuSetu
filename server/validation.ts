export interface Coordinates {
  lat: number;
  lng: number;
}

/**
 * Operating region for routing. VayuSetu serves India / South Asia, so routing requests outside this
 * box are rejected rather than triggering long-distance, high-fan-out upstream calls.
 */
export const SERVICE_REGION = {
  minLat: 6.0,
  maxLat: 38.0,
  minLng: 68.0,
  maxLng: 98.0,
} as const;

export function parseValidCoords(rawLat: unknown, rawLng: unknown): Coordinates | null {
  if (rawLat === undefined || rawLat === null || rawLat === '' || rawLng === undefined || rawLng === null || rawLng === '') {
    return null;
  }
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}

export function isWithinServiceRegion(lat: number, lng: number): boolean {
  return (
    lat >= SERVICE_REGION.minLat &&
    lat <= SERVICE_REGION.maxLat &&
    lng >= SERVICE_REGION.minLng &&
    lng <= SERVICE_REGION.maxLng
  );
}
