import { GeocodedPlace, SmogAwareRoutePlan } from '../types/domain';
import { authFetch } from './apiClient';

export interface RouteEndpointInput {
  lat?: number;
  lng?: number;
  label?: string;
  query?: string;
}

export async function searchPlaces(queryText: string): Promise<GeocodedPlace[]> {
  const trimmed = queryText.trim();
  if (trimmed.length < 2) return [];

  const params = new URLSearchParams({ q: trimmed });
  const res = await authFetch(`/api/places/search?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Place lookup failed (${res.status}).`);
  }
  const data = (await res.json()) as { places?: GeocodedPlace[] };
  return Array.isArray(data.places) ? data.places : [];
}

export async function fetchSmogAwareRoutes(params: {
  origin: RouteEndpointInput;
  destination: RouteEndpointInput;
  travelMode: 'DRIVE' | 'TWO_WHEELER' | 'BICYCLE' | 'WALK';
}): Promise<SmogAwareRoutePlan> {
  const res = await authFetch('/api/routes/smog-aware', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  let payload: (SmogAwareRoutePlan & { error?: string }) | null = null;
  try {
    payload = (await res.json()) as SmogAwareRoutePlan & { error?: string };
  } catch {
    payload = null;
  }

  if (!res.ok || !payload || !Array.isArray(payload.routes)) {
    throw new Error(
      payload?.error || 'Smog-aware route computation is currently unavailable for this corridor.'
    );
  }

  return payload;
}
