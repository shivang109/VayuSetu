import { PersonalizedRecommendation, UserSafetyPreferences } from '../types/domain';
import { authFetch } from './apiClient';

export async function fetchPersonalizedRecommendations(params: {
  lat: number;
  lng: number;
  locationName?: string;
  locationPermitted: boolean;
  safetyPreferences: UserSafetyPreferences;
}): Promise<PersonalizedRecommendation> {
  const res = await authFetch('/api/recommendations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  let payload: (PersonalizedRecommendation & { error?: string }) | null = null;
  try {
    payload = (await res.json()) as PersonalizedRecommendation & { error?: string };
  } catch {
    payload = null;
  }

  if (!res.ok || !payload?.headline) {
    throw new Error(payload?.error || 'Unable to generate personalized recommendations right now.');
  }

  return payload;
}
