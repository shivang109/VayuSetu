import { authFetch } from './apiClient';

export interface GroundedContextSummary {
  areaLabel: string;
  aqi: number | null;
  aqiDisplayName: string | null;
  forecastTrend: string | null;
  forecastPeakAqi: number | null;
  visibilityMeters: number | null;
  visibilityLevelLabel: string | null;
}

/**
 * Calls the server-side AI Pollution Assistant.
 * Environmental telemetry is fetched and grounded strictly on the backend from verified coordinates—
 * never sent or trusted from the client and never containing PII.
 */
export async function askPollutionAssistant(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  lat: number;
  lng: number;
  locationHint?: string;
}): Promise<{
  reply: string;
  model: string;
  generatedAt: string;
  groundedContextSummary?: GroundedContextSummary;
}> {
  const res = await authFetch('/api/ai/assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: params.message,
      history: params.history.slice(-8),
      lat: params.lat,
      lng: params.lng,
      locationHint: params.locationHint,
    }),
  });

  type AssistantApiPayload = {
    reply?: string;
    model?: string;
    generatedAt?: string;
    groundedContextSummary?: GroundedContextSummary;
    error?: string;
  };

  let payload: AssistantApiPayload | null = null;

  try {
    payload = (await res.json()) as AssistantApiPayload;
  } catch {
    payload = null;
  }

  if (!res.ok || !payload?.reply) {
    throw new Error(
      payload?.error || 'AI Pollution Assistant is temporarily unavailable. Please retry.'
    );
  }

  return {
    reply: payload.reply,
    model: payload.model || 'gemini-4-hydrogen',
    generatedAt: payload.generatedAt || new Date().toISOString(),
    groundedContextSummary: payload.groundedContextSummary,
  };
}
