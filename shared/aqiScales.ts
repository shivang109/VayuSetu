/**
 * AQI scale knowledge shared by the server and the client, so alert and advisory thresholds can never
 * drift apart. Index values are NOT comparable across scales: a flat "201 = bad" cut-off is right for
 * India CPCB but would label clearly polluted US EPA or European EAQI readings as acceptable.
 */
export type AqiScaleFamily = 'ind_cpcb' | 'usa_epa' | 'eaqi' | 'uaqi' | 'unknown';
export type AqiTier = 'low' | 'moderate' | 'high' | 'severe';

export function normalizeAqiScale(code?: string | null): AqiScaleFamily {
  const c = (code || '').trim().toLowerCase();
  if (c === 'ind_cpcb') return 'ind_cpcb';
  if (c === 'usa_epa' || c === 'us_aqi') return 'usa_epa';
  if (c === 'eaqi') return 'eaqi';
  if (c === 'uaqi') return 'uaqi';
  return 'unknown';
}

/** First index value of each tier on the ascending (higher = worse) scales. Unknown scales use CPCB. */
const ASCENDING_TIER_STARTS = {
  ind_cpcb: { moderate: 101, high: 201, severe: 301 },
  usa_epa: { moderate: 101, high: 151, severe: 201 },
  eaqi: { moderate: 41, high: 61, severe: 81 },
} as const;

function tierStarts(scale: AqiScaleFamily) {
  return scale === 'usa_epa' || scale === 'eaqi' ? ASCENDING_TIER_STARTS[scale] : ASCENDING_TIER_STARTS.ind_cpcb;
}

/** Universal AQI is inverted (higher = cleaner): below 25 severe, below 40 high, below 60 moderate. */
export function aqiTier(aqi: number, scale: AqiScaleFamily): AqiTier {
  if (scale === 'uaqi') return aqi < 25 ? 'severe' : aqi < 40 ? 'high' : aqi < 60 ? 'moderate' : 'low';
  const t = tierStarts(scale);
  return aqi >= t.severe ? 'severe' : aqi >= t.high ? 'high' : aqi >= t.moderate ? 'moderate' : 'low';
}

/** First index value that counts as "high" on an ascending scale. */
export function highTierStart(scale: AqiScaleFamily): number {
  return tierStarts(scale).high;
}

/**
 * The user's alert threshold is a plain number (default 200). On the European scale, whose values rarely
 * pass ~100, a threshold above the "high" band could never fire, so it is capped there. Other scales
 * keep the number the user chose.
 */
export function effectiveAlertThreshold(userThreshold: number, scale: AqiScaleFamily): number {
  return scale === 'eaqi' ? Math.min(userThreshold, highTierStart('eaqi')) : userThreshold;
}
