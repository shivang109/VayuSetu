import {
  AirQualityForecastResponse,
  ForecastDailySummary,
  ForecastHourPoint,
  GeocodedPlace,
  NormalizedAirQualityResponse,
  PollutantPayload,
  RouteWaypointSample,
  SmogAwareRouteOption,
  SmogAwareRouteResponse,
  StationsGridResponse,
  MonitoringStationPayload,
  VisibilityConditionsResponse,
  VisibilityHourlyForecast,
  VisibilityLevel,
} from './types';
import { BoundedTtlCache } from './boundedCache';
import { normalizeAqiScale, type AqiScaleFamily } from '../shared/aqiScales';

export const MAPS_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

// Every cache is bounded (LRU + TTL) so random coordinate probing cannot grow process memory.
const GEO_CACHE_MAX_ENTRIES = 1000;
const aqiCache = new BoundedTtlCache<NormalizedAirQualityResponse>(GEO_CACHE_MAX_ENTRIES);
const stationsCache = new BoundedTtlCache<StationsGridResponse>(GEO_CACHE_MAX_ENTRIES);
const forecastCache = new BoundedTtlCache<AirQualityForecastResponse>(GEO_CACHE_MAX_ENTRIES);
const visibilityCache = new BoundedTtlCache<VisibilityConditionsResponse>(GEO_CACHE_MAX_ENTRIES);
const geocodeCache = new BoundedTtlCache<GeocodedPlace[]>(500);

// Concurrent requests for the same grid cell share one upstream call.
const inflightAqi = new Map<string, Promise<{ data?: NormalizedAirQualityResponse; quotaExceeded?: boolean }>>();
const inflightForecast = new Map<string, Promise<{ data?: AirQualityForecastResponse; quotaExceeded?: boolean }>>();
const inflightVisibility = new Map<string, Promise<VisibilityConditionsResponse | null>>();

/** Server-side key for Google Maps Platform web services. Deliberately never falls back to a browser-exposed (Vite-prefixed) key. */
export function getMapsApiKey(): string | undefined {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key || key === 'MY_GOOGLE_MAPS_API_KEY' || !key.trim()) return undefined;
  return key.trim();
}

/** Headers for Google Maps Platform REST calls. The key travels in a header, never in the URL. */
export function googleMapsHeaders(
  apiKey: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    'X-Goog-Api-Key': apiKey,
    'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID,
    ...extra,
  };
}

function coordinateLabel(lat: number, lng: number): string {
  return `Coordinates ${lat.toFixed(3)}°N, ${lng.toFixed(3)}°E`;
}

/**
 * Caches hold objective telemetry only. Anything tied to a specific requester (their coordinates,
 * derived location id, and display label) is applied per response, so one user's coordinates or
 * label can never be served to another user who hits the same ~1 km grid cell.
 */
function personalizeForRequester<
  T extends { locationName: string; latitude: number; longitude: number; locationId?: string }
>(data: T, lat: number, lng: number, label?: string): T {
  const out: T = {
    ...data,
    latitude: lat,
    longitude: lng,
    locationName: label || coordinateLabel(lat, lng),
  };
  if (typeof data.locationId === 'string') {
    const prefix = data.locationId.split('_')[0] || 'loc';
    out.locationId = `${prefix}_${lat.toFixed(3)}_${lng.toFixed(3)}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  }
  return out;
}

export function getOpenAqApiKey(): string | undefined {
  const key = process.env.OPENAQ_API_KEY;
  if (!key || !key.trim()) return undefined;
  return key.trim();
}

export function classifyAqiByIndex(aqi: number, indexCode: string): string {
  const code = indexCode.toLowerCase();
  if (code === 'usa_epa' || code === 'us_aqi') {
    if (aqi <= 50) return 'Good';
    if (aqi <= 100) return 'Moderate';
    if (aqi <= 150) return 'Unhealthy for Sensitive Groups';
    if (aqi <= 200) return 'Unhealthy';
    if (aqi <= 300) return 'Very Unhealthy';
    return 'Hazardous';
  }
  if (code === 'eaqi') {
    if (aqi <= 20) return 'Good';
    if (aqi <= 40) return 'Fair';
    if (aqi <= 60) return 'Moderate';
    if (aqi <= 80) return 'Poor';
    if (aqi <= 100) return 'Very Poor';
    return 'Extremely Poor';
  }
  if (code === 'uaqi') {
    if (aqi >= 80) return 'Excellent';
    if (aqi >= 60) return 'Good';
    if (aqi >= 40) return 'Moderate';
    if (aqi >= 20) return 'Low';
    return 'Poor';
  }
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Satisfactory';
  if (aqi <= 200) return 'Moderate';
  if (aqi <= 300) return 'Poor';
  if (aqi <= 400) return 'Very Poor';
  return 'Severe';
}

function buildEmptyPollutants(): PollutantPayload[] {
  return [
    { code: 'pm25', displayName: 'PM2.5', fullName: 'Fine particulate matter (<2.5µm)', value: null, units: null, measurementStatus: 'unavailable' },
    { code: 'pm10', displayName: 'PM10', fullName: 'Inhalable particulate matter (<10µm)', value: null, units: null, measurementStatus: 'unavailable' },
    { code: 'no2', displayName: 'NO2', fullName: 'Nitrogen dioxide', value: null, units: null, measurementStatus: 'unavailable' },
    { code: 'so2', displayName: 'SO2', fullName: 'Sulfur dioxide', value: null, units: null, measurementStatus: 'unavailable' },
    { code: 'co', displayName: 'CO', fullName: 'Carbon monoxide', value: null, units: null, measurementStatus: 'unavailable' },
    { code: 'o3', displayName: 'O3', fullName: 'Ozone', value: null, units: null, measurementStatus: 'unavailable' },
  ];
}

// -----------------------------------------------------------------------------
// 1. Current Air Quality (Google AQ Primary -> Open-Meteo CAMS Secondary)
// -----------------------------------------------------------------------------
async function fetchGoogleAirQuality(
  lat: number,
  lng: number
): Promise<{ data?: NormalizedAirQualityResponse; quotaExceeded?: boolean; error?: string }> {
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    return { error: 'Google Maps API key not configured on server.' };
  }

  const url = 'https://airquality.googleapis.com/v1/currentConditions:lookup';
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: googleMapsHeaders(apiKey, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        universalAqi: true,
        location: { latitude: lat, longitude: lng },
        extraComputations: [
          'HEALTH_RECOMMENDATIONS',
          'DOMINANT_POLLUTANT_CONCENTRATION',
          'POLLUTANT_CONCENTRATION',
          'LOCAL_AQI',
          'POLLUTANT_ADDITIONAL_INFO',
        ],
        languageCode: 'en',
      }),
    });

    if (response.status === 429) {
      return { quotaExceeded: true, error: 'Google Maps Air Quality API quota exceeded (429).' };
    }

    const json = await response.json();
    if (!response.ok) {
      if (json?.error?.status === 'RESOURCE_EXHAUSTED') {
        return { quotaExceeded: true, error: 'Google Maps Air Quality API resource exhausted.' };
      }
      return { error: json?.error?.message || `Google Air Quality API returned HTTP ${response.status}` };
    }

    const indexes = Array.isArray(json.indexes) ? json.indexes : [];
    const preferredIndex =
      indexes.find((idx: { code?: string }) => idx.code === 'ind_cpcb') ||
      indexes.find((idx: { code?: string }) => idx.code === 'usa_epa') ||
      indexes[0];

    const basePollutants = buildEmptyPollutants();
    const rawPollutants = Array.isArray(json.pollutants) ? json.pollutants : [];

    let hasAnyPollutant = false;
    for (const p of basePollutants) {
      const match = rawPollutants.find((rp: { code?: string }) => rp.code === p.code);
      if (match && typeof match.concentration?.value === 'number' && Number.isFinite(match.concentration.value)) {
        p.value = Number(match.concentration.value.toFixed(2));
        p.units =
          match.concentration.units === 'MICROGRAMS_PER_CUBIC_METER'
            ? 'µg/m³'
            : match.concentration.units === 'PARTS_PER_BILLION'
              ? 'ppb'
              : match.concentration.units || null;
        p.measurementStatus = 'measured';
        p.sources = match.additionalInfo?.sources;
        p.effects = match.additionalInfo?.effects;
        hasAnyPollutant = true;
      }
    }

    const aqiVal =
      typeof preferredIndex?.aqi === 'number' && Number.isFinite(preferredIndex.aqi)
        ? Math.round(preferredIndex.aqi)
        : null;

    if (aqiVal === null && !hasAnyPollutant) {
      return { error: 'Google Maps Air Quality API returned no usable measurements for this location.' };
    }

    const indexCode = preferredIndex?.code || 'uaqi';

    return {
      data: {
        locationId: `gmp_${lat.toFixed(3)}_${lng.toFixed(3)}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
        locationName: coordinateLabel(lat, lng),
        latitude: lat,
        longitude: lng,
        aqi: aqiVal,
        aqiIndexCode: indexCode,
        aqiDisplayName: preferredIndex?.displayName || (indexCode === 'ind_cpcb' ? 'India CPCB AQI' : 'Universal AQI'),
        category: preferredIndex?.category || (aqiVal !== null ? classifyAqiByIndex(aqiVal, indexCode) : 'Unavailable'),
        dominantPollutant: preferredIndex?.dominantPollutant ? String(preferredIndex.dominantPollutant).toUpperCase() : null,
        timestamp: typeof json.dateTime === 'string' && json.dateTime ? json.dateTime : new Date().toISOString(),
        source: 'Google Maps Air Quality API',
        measurementStatus: aqiVal !== null ? 'measured' : 'unavailable',
        quotaExceeded: false,
        pollutants: basePollutants,
        healthRecommendations: json.healthRecommendations || null,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Network error calling Google Air Quality API' };
  }
}

async function fetchOpenMeteoAirQuality(
  lat: number,
  lng: number,
  quotaExceeded = false,
  fallbackReason?: string
): Promise<NormalizedAirQualityResponse | null> {
  const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lng)}&current=pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,us_aqi,european_aqi&timezone=UTC`;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const json = await response.json();
    const cur = json?.current;
    if (!cur) return null;

    const hasUsAqi = typeof cur.us_aqi === 'number' && Number.isFinite(cur.us_aqi);
    const hasEaqi = typeof cur.european_aqi === 'number' && Number.isFinite(cur.european_aqi);
    const aqiVal = hasUsAqi ? Math.round(cur.us_aqi) : hasEaqi ? Math.round(cur.european_aqi) : null;
    const indexCode = hasUsAqi ? 'usa_epa' : hasEaqi ? 'eaqi' : 'unavailable';
    const indexDisplayName = hasUsAqi
      ? 'US EPA AQI (Open-Meteo CAMS)'
      : hasEaqi
        ? 'European AQI (Open-Meteo CAMS)'
        : 'Unavailable';

    const pollutants = buildEmptyPollutants();
    const fieldMap: Record<PollutantPayload['code'], number | undefined> = {
      pm25: cur.pm2_5,
      pm10: cur.pm10,
      no2: cur.nitrogen_dioxide,
      so2: cur.sulphur_dioxide,
      co: cur.carbon_monoxide,
      o3: cur.ozone,
    };

    let hasAnyPollutant = false;
    for (const p of pollutants) {
      const val = fieldMap[p.code];
      if (typeof val === 'number' && Number.isFinite(val)) {
        p.value = Number(val.toFixed(2));
        p.units = 'µg/m³';
        p.measurementStatus = 'estimated';
        hasAnyPollutant = true;
      }
    }

    if (aqiVal === null && !hasAnyPollutant) {
      return null;
    }

    let dominant: string | null = null;
    if (typeof cur.pm2_5 === 'number' && typeof cur.pm10 === 'number') {
      dominant = cur.pm2_5 >= cur.pm10 ? 'PM2.5' : 'PM10';
    } else if (typeof cur.pm2_5 === 'number') {
      dominant = 'PM2.5';
    } else if (typeof cur.pm10 === 'number') {
      dominant = 'PM10';
    }

    const isoTime =
      typeof cur.time === 'string' && cur.time
        ? new Date(cur.time.endsWith('Z') ? cur.time : `${cur.time}:00Z`).toISOString()
        : new Date().toISOString();

    return {
      locationId: `cams_${lat.toFixed(3)}_${lng.toFixed(3)}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      locationName: coordinateLabel(lat, lng),
      latitude: lat,
      longitude: lng,
      aqi: aqiVal,
      aqiIndexCode: indexCode,
      aqiDisplayName: indexDisplayName,
      category: aqiVal !== null ? classifyAqiByIndex(aqiVal, indexCode) : 'Unavailable',
      dominantPollutant: dominant,
      timestamp: isoTime,
      source: 'Open-Meteo CAMS Atmospheric Model',
      measurementStatus: aqiVal !== null ? 'estimated' : 'unavailable',
      quotaExceeded,
      pollutants,
      healthRecommendations: null,
      fallbackReason,
    };
  } catch {
    return null;
  }
}

async function loadCurrentAirQuality(
  lat: number,
  lng: number,
  cacheKey: string
): Promise<{ data?: NormalizedAirQualityResponse; quotaExceeded?: boolean }> {
  const googleResult = await fetchGoogleAirQuality(lat, lng);
  if (googleResult.data) {
    aqiCache.set(cacheKey, googleResult.data, 10 * 60 * 1000);
    return { data: googleResult.data };
  }

  const fallbackReason = googleResult.quotaExceeded
    ? 'Google Maps Air Quality API quota reached; displaying Open-Meteo CAMS atmospheric model estimates.'
    : 'Primary Google Air Quality API unavailable; displaying Open-Meteo CAMS atmospheric model estimates.';
  const camsResult = await fetchOpenMeteoAirQuality(
    lat,
    lng,
    Boolean(googleResult.quotaExceeded),
    fallbackReason
  );
  if (camsResult) {
    aqiCache.set(cacheKey, camsResult, 10 * 60 * 1000);
    return { data: camsResult };
  }

  return { quotaExceeded: Boolean(googleResult.quotaExceeded) };
}

/**
 * Current air quality for a ~1 km grid cell. The cache stores objective telemetry only;
 * `locationName` (already sanitised by the caller) is applied to this response alone.
 */
export async function getCurrentAirQualityCached(
  lat: number,
  lng: number,
  locationName?: string
): Promise<{ data?: NormalizedAirQualityResponse; quotaExceeded?: boolean }> {
  const cacheKey = `${lat.toFixed(2)}_${lng.toFixed(2)}`;
  const cached = aqiCache.get(cacheKey);
  if (cached) {
    return { data: personalizeForRequester(cached, lat, lng, locationName) };
  }

  let pending = inflightAqi.get(cacheKey);
  if (!pending) {
    pending = loadCurrentAirQuality(lat, lng, cacheKey).finally(() => inflightAqi.delete(cacheKey));
    inflightAqi.set(cacheKey, pending);
  }
  const result = await pending;
  return result.data
    ? { data: personalizeForRequester(result.data, lat, lng, locationName) }
    : result;
}

export async function getMonitoringStationsCached(lat: number, lng: number): Promise<StationsGridResponse> {
  const cacheKey = `${lat.toFixed(2)}_${lng.toFixed(2)}`;
  const cached = stationsCache.get(cacheKey);
  if (cached) return cached;

  const result = await fetchOpenAqStations(lat, lng);
  stationsCache.set(cacheKey, result, 5 * 60 * 1000);
  return result;
}

async function fetchOpenAqStations(lat: number, lng: number): Promise<StationsGridResponse> {
  const apiKey = getOpenAqApiKey();
  if (!apiKey) {
    return {
      source: 'Unavailable',
      stationFeedAvailable: false,
      message:
        'No external monitoring station API key (OPENAQ_API_KEY) is configured. Inspect live coordinate readings using the map or dashboard.',
      timestamp: new Date().toISOString(),
      stations: [],
    };
  }

  try {
    const locUrl = `https://api.openaq.org/v3/locations?coordinates=${encodeURIComponent(
      `${lat.toFixed(4)},${lng.toFixed(4)}`
    )}&radius=25000&limit=10`;
    const locRes = await fetch(locUrl, {
      headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
    });

    if (!locRes.ok) {
      return {
        source: 'OpenAQ v3 Monitoring Network',
        stationFeedAvailable: false,
        message: `OpenAQ station lookup returned HTTP ${locRes.status}.`,
        timestamp: new Date().toISOString(),
        stations: [],
      };
    }

    const locJson = (await locRes.json()) as {
      results?: Array<{
        id: number;
        name?: string;
        locality?: string;
        country?: { name?: string };
        coordinates?: { latitude?: number; longitude?: number };
        sensors?: Array<{ id: number; parameter?: { name?: string } }>;
      }>;
    };

    const rawLocations = Array.isArray(locJson.results) ? locJson.results : [];
    if (rawLocations.length === 0) {
      return {
        source: 'OpenAQ v3 Monitoring Network',
        stationFeedAvailable: true,
        message: 'No OpenAQ monitoring stations found within 25 km of these coordinates.',
        timestamp: new Date().toISOString(),
        stations: [],
      };
    }

    const stationList = await Promise.all(
      rawLocations.map(async (loc): Promise<MonitoringStationPayload | null> => {
        const sLat = loc.coordinates?.latitude;
        const sLng = loc.coordinates?.longitude;
        if (typeof sLat !== 'number' || typeof sLng !== 'number') return null;

        const sensorParamById = new Map<number, string>();
        for (const s of loc.sensors || []) {
          if (typeof s.id === 'number' && s.parameter?.name) {
            sensorParamById.set(s.id, s.parameter.name.toLowerCase());
          }
        }

        let pm25: number | null = null;
        let pm10: number | null = null;
        let pm25Timestamp = '';
        let pm10Timestamp = '';
        let latestTimestamp: string | null = null;

        try {
          const latestRes = await fetch(`https://api.openaq.org/v3/locations/${loc.id}/latest`, {
            headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
          });
          if (latestRes.ok) {
            const latestJson = (await latestRes.json()) as {
              results?: Array<{
                sensorsId?: number;
                value?: number;
                datetime?: { utc?: string };
              }>;
            };
            for (const entry of latestJson.results || []) {
              const param = typeof entry.sensorsId === 'number' ? sensorParamById.get(entry.sensorsId) : undefined;
              if (typeof entry.value !== 'number' || !Number.isFinite(entry.value)) continue;
              const entryTimestamp =
                typeof entry.datetime?.utc === 'string' &&
                Number.isFinite(Date.parse(entry.datetime.utc))
                  ? entry.datetime.utc
                  : '';
              if (param === 'pm25' && (!pm25Timestamp || (entryTimestamp && entryTimestamp > pm25Timestamp))) {
                pm25 = Number(entry.value.toFixed(1));
                pm25Timestamp = entryTimestamp;
              }
              if (param === 'pm10' && (!pm10Timestamp || (entryTimestamp && entryTimestamp > pm10Timestamp))) {
                pm10 = Number(entry.value.toFixed(1));
                pm10Timestamp = entryTimestamp;
              }
              if (entry.datetime?.utc && (!latestTimestamp || entry.datetime.utc > latestTimestamp)) {
                latestTimestamp = entry.datetime.utc;
              }
            }
          }
        } catch {
          // Leave measurements null
        }

        return {
          id: `openaq_${loc.id}`,
          name: loc.name || `Station #${loc.id}`,
          city: loc.locality || '',
          region: loc.country?.name || 'Monitoring Network',
          latitude: sLat,
          longitude: sLng,
          aqi: null,
          category: pm25 !== null || pm10 !== null ? 'Measured Sensor Feed' : 'Unavailable',
          pm25,
          pm25Timestamp,
          pm10,
          pm10Timestamp,
          measurementStatus: pm25 !== null || pm10 !== null ? 'measured' : 'unavailable',
          source: 'OpenAQ v3 Monitoring Network',
          timestamp: latestTimestamp || '',
        };
      })
    );

    return {
      source: 'OpenAQ v3 Monitoring Network',
      stationFeedAvailable: true,
      timestamp: new Date().toISOString(),
      stations: stationList.filter((s): s is MonitoringStationPayload => s !== null),
    };
  } catch {
    return {
      source: 'OpenAQ v3 Monitoring Network',
      stationFeedAvailable: false,
      message: 'Unable to reach OpenAQ monitoring station network.',
      timestamp: new Date().toISOString(),
      stations: [],
    };
  }
}

// -----------------------------------------------------------------------------
// 2. Pollution Forecast (Google AQ Forecast API -> Open-Meteo Forecast Model)
// -----------------------------------------------------------------------------
function summarizeForecastStats(
  points: ForecastHourPoint[],
  indexCode: string
): {
  dailySummaries: ForecastDailySummary[];
  trendDirection: 'worsening' | 'improving' | 'steady';
  peakAqi: number | null;
  peakTimestamp: string | null;
} {
  const byDay = new Map<string, ForecastHourPoint[]>();
  let peakAqi: number | null = null;
  let peakTimestamp: string | null = null;

  for (const pt of points) {
    const dayKey = pt.timestamp.slice(0, 10);
    const list = byDay.get(dayKey) || [];
    list.push(pt);
    byDay.set(dayKey, list);

    if (pt.aqi !== null && (peakAqi === null || pt.aqi > peakAqi)) {
      peakAqi = pt.aqi;
      peakTimestamp = pt.timestamp;
    }
  }

  const dailySummaries: ForecastDailySummary[] = [];
  for (const [dateKey, list] of byDay.entries()) {
    const aqis = list.map((p) => p.aqi).filter((v): v is number => v !== null);
    let minAqi: number | null = null;
    let maxAqi: number | null = null;
    let avgAqi: number | null = null;
    let dayPeakTs: string | null = null;
    let peakPm25: number | null = null;

    if (aqis.length > 0) {
      minAqi = Math.min(...aqis);
      maxAqi = Math.max(...aqis);
      avgAqi = Math.round(aqis.reduce((s, v) => s + v, 0) / aqis.length);
      const peakEntry = list.find((p) => p.aqi === maxAqi);
      dayPeakTs = peakEntry?.timestamp ?? null;
    }

    for (const p of list) {
      if (p.pm25 !== null && (peakPm25 === null || p.pm25 > peakPm25)) {
        peakPm25 = p.pm25;
      }
    }

    let dayLabel = dateKey;
    try {
      dayLabel = new Intl.DateTimeFormat('en-IN', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        timeZone: 'Asia/Kolkata',
      }).format(new Date(`${dateKey}T06:00:00Z`));
    } catch {
      // Keep ISO date fallback
    }

    dailySummaries.push({
      dateKey,
      dayLabel,
      minAqi,
      maxAqi,
      avgAqi,
      peakPm25,
      peakTimestamp: dayPeakTs,
      dominantCategory: maxAqi !== null ? classifyAqiByIndex(maxAqi, indexCode) : 'Unavailable',
    });
  }

  const validAqis = points.map((p) => p.aqi).filter((v): v is number => v !== null);
  let trendDirection: 'worsening' | 'improving' | 'steady' = 'steady';
  if (validAqis.length >= 6) {
    const firstSlice = validAqis.slice(0, Math.min(6, Math.floor(validAqis.length / 2)));
    const nextSlice = validAqis.slice(Math.min(6, Math.floor(validAqis.length / 2)), 24);
    const firstAvg = firstSlice.reduce((s, v) => s + v, 0) / firstSlice.length;
    const nextAvg = nextSlice.length > 0 ? nextSlice.reduce((s, v) => s + v, 0) / nextSlice.length : firstAvg;
    const delta = nextAvg - firstAvg;
    const inverted = indexCode.toLowerCase() === 'uaqi';
    if ((!inverted && delta >= 15) || (inverted && delta <= -8)) {
      trendDirection = 'worsening';
    } else if ((!inverted && delta <= -15) || (inverted && delta >= 8)) {
      trendDirection = 'improving';
    }
  }

  return { dailySummaries: dailySummaries.slice(0, 4), trendDirection, peakAqi, peakTimestamp };
}

async function fetchGoogleAirQualityForecast(
  lat: number,
  lng: number
): Promise<{ data?: AirQualityForecastResponse; quotaExceeded?: boolean; error?: string }> {
  const apiKey = getMapsApiKey();
  if (!apiKey) return { error: 'Google Maps API key not configured on server.' };

  const startMs = Date.now() + 60 * 60 * 1000;
  const endMs = startMs + 71 * 60 * 60 * 1000;
  const startTime = new Date(startMs).toISOString();
  const endTime = new Date(endMs).toISOString();

  const allEntries: Array<{
    dateTime?: string;
    indexes?: Array<{ code?: string; displayName?: string; aqi?: number; category?: string; dominantPollutant?: string }>;
    pollutants?: Array<{ code?: string; concentration?: { value?: number } }>;
  }> = [];

  let pageToken: string | undefined;
  let pages = 0;

  try {
    do {
      const url = 'https://airquality.googleapis.com/v1/forecast:lookup';
      const bodyPayload: Record<string, unknown> = {
        universalAqi: true,
        location: { latitude: lat, longitude: lng },
        period: { startTime, endTime },
        pageSize: 48,
        languageCode: 'en',
        extraComputations: [
          'DOMINANT_POLLUTANT_CONCENTRATION',
          'POLLUTANT_CONCENTRATION',
          'LOCAL_AQI',
        ],
      };
      if (pageToken) bodyPayload.pageToken = pageToken;

      const res = await fetch(url, {
        method: 'POST',
        headers: googleMapsHeaders(apiKey, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(bodyPayload),
      });

      if (res.status === 429) {
        return { quotaExceeded: true, error: 'Google Air Quality Forecast quota exceeded (429).' };
      }
      const json = await res.json();
      if (!res.ok) {
        if (json?.error?.status === 'RESOURCE_EXHAUSTED') {
          return { quotaExceeded: true, error: 'Google Air Quality Forecast quota exhausted.' };
        }
        return { error: json?.error?.message || `Google AQ Forecast HTTP ${res.status}` };
      }

      if (Array.isArray(json.hourlyForecasts)) {
        allEntries.push(...json.hourlyForecasts);
      }
      pageToken = typeof json.nextPageToken === 'string' && json.nextPageToken ? json.nextPageToken : undefined;
      pages++;
    } while (pageToken && pages < 3);

    if (allEntries.length === 0) {
      return { error: 'Google Air Quality Forecast returned no hourly entries.' };
    }

    let resolvedIndexCode = 'ind_cpcb';
    let resolvedIndexDisplay = 'India CPCB AQI (Predicted)';

    const firstIndexes = allEntries[0]?.indexes || [];
    const firstPref =
      firstIndexes.find((i) => i.code === 'ind_cpcb') ||
      firstIndexes.find((i) => i.code === 'usa_epa') ||
      firstIndexes[0];
    if (firstPref?.code) {
      resolvedIndexCode = firstPref.code;
      resolvedIndexDisplay = `${firstPref.displayName || resolvedIndexCode} (Predicted)`;
    }

    const hourlyPoints: ForecastHourPoint[] = [];
    for (const entry of allEntries) {
      if (typeof entry.dateTime !== 'string') continue;
      const indexes = Array.isArray(entry.indexes) ? entry.indexes : [];
      const pref =
        indexes.find((i) => i.code === resolvedIndexCode) ||
        indexes.find((i) => i.code === 'ind_cpcb') ||
        indexes[0];
      const aqi = typeof pref?.aqi === 'number' && Number.isFinite(pref.aqi) ? Math.round(pref.aqi) : null;
      const polls = Array.isArray(entry.pollutants) ? entry.pollutants : [];
      const getVal = (code: string) => {
        const found = polls.find((p) => p.code === code);
        return typeof found?.concentration?.value === 'number' && Number.isFinite(found.concentration.value)
          ? Number(found.concentration.value.toFixed(1))
          : null;
      };

      hourlyPoints.push({
        timestamp: entry.dateTime,
        aqi,
        category: pref?.category || (aqi !== null ? classifyAqiByIndex(aqi, resolvedIndexCode) : 'Unavailable'),
        dominantPollutant: pref?.dominantPollutant ? String(pref.dominantPollutant).toUpperCase() : null,
        pm25: getVal('pm25'),
        pm10: getVal('pm10'),
        no2: getVal('no2'),
        o3: getVal('o3'),
        predictedStatus: 'predicted',
      });
    }

    if (hourlyPoints.length === 0) {
      return { error: 'Google Air Quality Forecast entries lacked valid timestamps.' };
    }

    const stats = summarizeForecastStats(hourlyPoints, resolvedIndexCode);
    return {
      data: {
        locationName: coordinateLabel(lat, lng),
        latitude: lat,
        longitude: lng,
        source: 'Google Maps Air Quality Forecast API',
        isPrediction: true,
        dataKind: 'predicted_forecast',
        aqiIndexCode: resolvedIndexCode,
        aqiDisplayName: resolvedIndexDisplay,
        updatedAt: new Date().toISOString(),
        forecastStart: hourlyPoints[0].timestamp,
        forecastEnd: hourlyPoints[hourlyPoints.length - 1].timestamp,
        trendDirection: stats.trendDirection,
        peakAqi: stats.peakAqi,
        peakTimestamp: stats.peakTimestamp,
        hourlyPoints,
        dailySummaries: stats.dailySummaries,
        quotaExceeded: false,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Network error fetching Google AQ Forecast.' };
  }
}

async function fetchOpenMeteoForecast(
  lat: number,
  lng: number,
  quotaExceeded = false,
  fallbackReason?: string
): Promise<AirQualityForecastResponse | null> {
  const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${encodeURIComponent(
    lat
  )}&longitude=${encodeURIComponent(
    lng
  )}&hourly=pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,us_aqi,european_aqi&forecast_days=4&timezone=UTC`;

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    const hourly = json?.hourly;
    const times: string[] = Array.isArray(hourly?.time) ? hourly.time : [];
    if (times.length === 0) return null;

    const nowCutoff = Date.now() - 30 * 60 * 1000;
    const hourlyPoints: ForecastHourPoint[] = [];

    const hasAnyUsAqi =
      Array.isArray(hourly.us_aqi) &&
      hourly.us_aqi.some((v: unknown) => typeof v === 'number' && Number.isFinite(v));
    const chosenIndexCode = hasAnyUsAqi ? 'usa_epa' : 'eaqi';
    const chosenIndexDisplay = hasAnyUsAqi ? 'US EPA AQI (Predicted)' : 'European AQI (Predicted)';

    for (let i = 0; i < times.length; i++) {
      const rawT = times[i];
      if (typeof rawT !== 'string') continue;
      const iso = new Date(rawT.endsWith('Z') ? rawT : `${rawT}:00Z`).toISOString();
      const ms = new Date(iso).getTime();
      if (!Number.isFinite(ms) || ms < nowCutoff) continue;

      const rawIndexVal = chosenIndexCode === 'usa_epa' ? hourly.us_aqi?.[i] : hourly.european_aqi?.[i];
      const aqi =
        typeof rawIndexVal === 'number' && Number.isFinite(rawIndexVal)
          ? Math.round(rawIndexVal)
          : null;
      const pm25 = typeof hourly.pm2_5?.[i] === 'number' && Number.isFinite(hourly.pm2_5[i])
        ? Number(hourly.pm2_5[i].toFixed(1))
        : null;
      const pm10 = typeof hourly.pm10?.[i] === 'number' && Number.isFinite(hourly.pm10[i])
        ? Number(hourly.pm10[i].toFixed(1))
        : null;
      const no2 = typeof hourly.nitrogen_dioxide?.[i] === 'number' && Number.isFinite(hourly.nitrogen_dioxide[i])
        ? Number(hourly.nitrogen_dioxide[i].toFixed(1))
        : null;
      const o3 = typeof hourly.ozone?.[i] === 'number' && Number.isFinite(hourly.ozone[i])
        ? Number(hourly.ozone[i].toFixed(1))
        : null;

      if (aqi === null && pm25 === null) continue;

      const dominant = pm25 !== null && pm10 !== null ? (pm25 >= pm10 ? 'PM2.5' : 'PM10') : pm25 !== null ? 'PM2.5' : null;

      hourlyPoints.push({
        timestamp: iso,
        aqi,
        category: aqi !== null ? classifyAqiByIndex(aqi, chosenIndexCode) : 'Unavailable',
        dominantPollutant: dominant,
        pm25,
        pm10,
        no2,
        o3,
        predictedStatus: 'predicted',
      });

      if (hourlyPoints.length >= 72) break;
    }

    if (hourlyPoints.length === 0) return null;

    const stats = summarizeForecastStats(hourlyPoints, chosenIndexCode);

    return {
      locationName: coordinateLabel(lat, lng),
      latitude: lat,
      longitude: lng,
      source: 'Open-Meteo CAMS Atmospheric Forecast Model',
      isPrediction: true,
      dataKind: 'predicted_forecast',
      aqiIndexCode: chosenIndexCode,
      aqiDisplayName: chosenIndexDisplay,
      updatedAt: new Date().toISOString(),
      forecastStart: hourlyPoints[0].timestamp,
      forecastEnd: hourlyPoints[hourlyPoints.length - 1].timestamp,
      trendDirection: stats.trendDirection,
      peakAqi: stats.peakAqi,
      peakTimestamp: stats.peakTimestamp,
      hourlyPoints,
      dailySummaries: stats.dailySummaries,
      fallbackReason,
      quotaExceeded,
    };
  } catch {
    return null;
  }
}

async function loadAirQualityForecast(
  lat: number,
  lng: number,
  cacheKey: string
): Promise<{ data?: AirQualityForecastResponse; quotaExceeded?: boolean }> {
  const googleRes = await fetchGoogleAirQualityForecast(lat, lng);
  if (googleRes.data) {
    forecastCache.set(cacheKey, googleRes.data, 20 * 60 * 1000);
    return { data: googleRes.data };
  }

  const fallbackReason = googleRes.quotaExceeded
    ? 'Google Air Quality Forecast quota reached; showing Open-Meteo CAMS predicted atmospheric forecast.'
    : 'Google Air Quality Forecast unavailable; showing Open-Meteo CAMS predicted atmospheric forecast.';
  const openMeteoForecast = await fetchOpenMeteoForecast(
    lat,
    lng,
    Boolean(googleRes.quotaExceeded),
    fallbackReason
  );
  if (openMeteoForecast) {
    forecastCache.set(cacheKey, openMeteoForecast, 20 * 60 * 1000);
    return { data: openMeteoForecast };
  }

  return { quotaExceeded: Boolean(googleRes.quotaExceeded) };
}

export async function getAirQualityForecastCached(
  lat: number,
  lng: number,
  locationName?: string
): Promise<{ data?: AirQualityForecastResponse; quotaExceeded?: boolean }> {
  const cacheKey = `${lat.toFixed(2)}_${lng.toFixed(2)}`;
  const cached = forecastCache.get(cacheKey);
  if (cached) {
    return { data: personalizeForRequester(cached, lat, lng, locationName) };
  }

  let pending = inflightForecast.get(cacheKey);
  if (!pending) {
    pending = loadAirQualityForecast(lat, lng, cacheKey).finally(() => inflightForecast.delete(cacheKey));
    inflightForecast.set(cacheKey, pending);
  }
  const result = await pending;
  return result.data
    ? { data: personalizeForRequester(result.data, lat, lng, locationName) }
    : result;
}

// -----------------------------------------------------------------------------
// 3. Weather Visibility & Fog Advisories (Google Weather -> Open-Meteo Weather)
// -----------------------------------------------------------------------------
export const VISIBILITY_THRESHOLDS = [
  {
    level: 'dense_fog' as VisibilityLevel,
    rangeLabel: '< 200 m',
    meaning: 'Dense fog / severe low visibility (IMD Very Dense/Dense Fog band)',
  },
  {
    level: 'fog' as VisibilityLevel,
    rangeLabel: '200 m – 999 m',
    meaning: 'Fog / low visibility (IMD Moderate-to-Shallow Fog band)',
  },
  {
    level: 'mist_haze' as VisibilityLevel,
    rangeLabel: '1,000 m – 3,999 m',
    meaning: 'Reduced visibility / winter mist or haze',
  },
  {
    level: 'adequate' as VisibilityLevel,
    rangeLabel: '≥ 4,000 m',
    meaning: 'Adequate surface visibility for normal road travel',
  },
];

export function classifyVisibilityMeters(meters: number): {
  level: VisibilityLevel;
  levelLabel: string;
  severity: 'normal' | 'moderate' | 'high' | 'severe';
  advisory: string;
} {
  if (meters < 200) {
    return {
      level: 'dense_fog',
      levelLabel: 'Dense Fog · Severe Low Visibility',
      severity: 'severe',
      advisory:
        'Visibility under 200 m. Avoid non-essential highway or expressway driving; if travel is unavoidable, reduce speed sharply, use low-beam fog lamps, and leave wide braking gaps.',
    };
  }
  if (meters < 1000) {
    return {
      level: 'fog',
      levelLabel: 'Low Visibility · Fog',
      severity: 'high',
      advisory:
        'Visibility below 1 km. Drive cautiously with low-beam headlights, avoid sudden lane changes, and allow extra morning/evening commute time.',
    };
  }
  if (meters < 4000) {
    return {
      level: 'mist_haze',
      levelLabel: 'Reduced Visibility · Mist / Haze',
      severity: 'moderate',
      advisory:
        'Visibility reduced between 1 km and 4 km. Stay alert near open corridors, river bridges, and suburban stretches where fog thickens quickly.',
    };
  }
  return {
    level: 'adequate',
    levelLabel: 'Adequate Visibility',
    severity: 'normal',
    advisory:
      'Surface visibility is 4 km or greater. Standard road precautions apply; watch evening temperature drops for fog onset.',
  };
}

function wmoWeatherCodeToText(code: number | null | undefined): string {
  if (typeof code !== 'number' || !Number.isFinite(code)) return 'Meteorological Observation';
  if (code === 0) return 'Clear Sky';
  if (code === 1 || code === 2) return 'Partly Cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Fog / Freezing Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Haze / Atmospheric Conditions';
}

function toVisibilityMeters(distance: number | undefined, unit: string | undefined): number | null {
  if (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 0) return null;
  if (unit === 'MILES') return Math.round(distance * 1609.344);
  if (unit === 'METERS') return Math.round(distance);
  return Math.round(distance * 1000); // KILOMETERS default
}

async function fetchGoogleWeatherVisibility(
  lat: number,
  lng: number
): Promise<{ data?: VisibilityConditionsResponse; error?: string }> {
  const apiKey = getMapsApiKey();
  if (!apiKey) return { error: 'Google Maps API key not configured on server.' };

  try {
    const curUrl = new URL('https://weather.googleapis.com/v1/currentConditions:lookup');
    curUrl.searchParams.set('location.latitude', String(lat));
    curUrl.searchParams.set('location.longitude', String(lng));

    const curRes = await fetch(curUrl.toString(), {
      headers: googleMapsHeaders(apiKey),
    });
    if (!curRes.ok) {
      return { error: `Google Weather API returned HTTP ${curRes.status}` };
    }
    const cur = await curRes.json();
    const visMeters = toVisibilityMeters(cur?.visibility?.distance, cur?.visibility?.unit);
    if (visMeters === null) {
      return { error: 'Google Weather API response omitted visibility distance.' };
    }

    const hourlyForecast: VisibilityHourlyForecast[] = [];
    try {
      const hrUrl = new URL('https://weather.googleapis.com/v1/forecast/hours:lookup');
      hrUrl.searchParams.set('location.latitude', String(lat));
      hrUrl.searchParams.set('location.longitude', String(lng));
      hrUrl.searchParams.set('hours', '24');
      const hrRes = await fetch(hrUrl.toString(), {
        headers: googleMapsHeaders(apiKey),
      });
      if (hrRes.ok) {
        const hrJson = await hrRes.json();
        for (const slot of hrJson.forecastHours || []) {
          const ts = slot?.interval?.startTime;
          const m = toVisibilityMeters(slot?.visibility?.distance, slot?.visibility?.unit);
          if (typeof ts === 'string' && m !== null) {
            const c = classifyVisibilityMeters(m);
            hourlyForecast.push({
              timestamp: ts,
              visibilityMeters: m,
              level: c.level,
              levelLabel: c.levelLabel,
              observationKind: 'forecast',
            });
          }
        }
      }
    } catch {
      // Optional hourly supplement
    }

    const cls = classifyVisibilityMeters(visMeters);
    const lowWin = hourlyForecast.find((h) => h.visibilityMeters < 1000) || null;

    return {
      data: {
        locationName: coordinateLabel(lat, lng),
        latitude: lat,
        longitude: lng,
        source: 'Google Maps Platform Weather API',
        observationKind: 'observed',
        timestamp: typeof cur.currentTime === 'string' ? cur.currentTime : new Date().toISOString(),
        visibilityMeters: visMeters,
        visibilityKm: Number((visMeters / 1000).toFixed(2)),
        level: cls.level,
        levelLabel: cls.levelLabel,
        severity: cls.severity,
        weatherConditionText: cur?.weatherCondition?.description?.text || 'Current Weather Conditions',
        temperatureC: typeof cur?.temperature?.degrees === 'number' ? Number(cur.temperature.degrees.toFixed(1)) : null,
        relativeHumidity: typeof cur?.relativeHumidity === 'number' ? Math.round(cur.relativeHumidity) : null,
        windSpeedKmh: typeof cur?.wind?.speed?.value === 'number' ? Math.round(cur.wind.speed.value) : null,
        travelAdvisory: cls.advisory,
        thresholdsDocumented: VISIBILITY_THRESHOLDS,
        upcomingLowVisibilityWindow: lowWin
          ? { timestamp: lowWin.timestamp, visibilityMeters: lowWin.visibilityMeters, levelLabel: lowWin.levelLabel }
          : null,
        hourlyForecast: hourlyForecast.slice(0, 24),
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Network error calling Google Weather API.' };
  }
}

async function fetchOpenMeteoVisibility(
  lat: number,
  lng: number,
  fallbackReason?: string
): Promise<VisibilityConditionsResponse | null> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
    lat
  )}&longitude=${encodeURIComponent(
    lng
  )}&current=visibility,weather_code,temperature_2m,relative_humidity_2m,wind_speed_10m&hourly=visibility,weather_code&forecast_days=2&timezone=UTC`;

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    const cur = json?.current;
    if (!cur || typeof cur.visibility !== 'number' || !Number.isFinite(cur.visibility)) {
      return null;
    }

    const visMeters = Math.max(0, Math.round(cur.visibility));
    const cls = classifyVisibilityMeters(visMeters);
    const currentIso =
      typeof cur.time === 'string' && cur.time
        ? new Date(cur.time.endsWith('Z') ? cur.time : `${cur.time}:00Z`).toISOString()
        : new Date().toISOString();

    const hourlyTimes: string[] = Array.isArray(json?.hourly?.time) ? json.hourly.time : [];
    const hourlyVis: number[] = Array.isArray(json?.hourly?.visibility) ? json.hourly.visibility : [];
    const nowMs = Date.now();
    const hourlyForecast: VisibilityHourlyForecast[] = [];

    for (let i = 0; i < hourlyTimes.length; i++) {
      const t = hourlyTimes[i];
      const v = hourlyVis[i];
      if (typeof t !== 'string' || typeof v !== 'number' || !Number.isFinite(v)) continue;
      const iso = new Date(t.endsWith('Z') ? t : `${t}:00Z`).toISOString();
      if (new Date(iso).getTime() < nowMs) continue;
      const m = Math.max(0, Math.round(v));
      const c = classifyVisibilityMeters(m);
      hourlyForecast.push({
        timestamp: iso,
        visibilityMeters: m,
        level: c.level,
        levelLabel: c.levelLabel,
        observationKind: 'forecast',
      });
      if (hourlyForecast.length >= 24) break;
    }

    const lowWin = hourlyForecast.find((h) => h.visibilityMeters < 1000) || null;

    return {
      locationName: coordinateLabel(lat, lng),
      latitude: lat,
      longitude: lng,
      source: 'Open-Meteo Meteorological Weather Model',
      observationKind: 'current_model',
      timestamp: currentIso,
      visibilityMeters: visMeters,
      visibilityKm: Number((visMeters / 1000).toFixed(2)),
      level: cls.level,
      levelLabel: cls.levelLabel,
      severity: cls.severity,
      weatherConditionText: wmoWeatherCodeToText(cur.weather_code),
      temperatureC: typeof cur.temperature_2m === 'number' ? Number(cur.temperature_2m.toFixed(1)) : null,
      relativeHumidity: typeof cur.relative_humidity_2m === 'number' ? Math.round(cur.relative_humidity_2m) : null,
      windSpeedKmh: typeof cur.wind_speed_10m === 'number' ? Number(cur.wind_speed_10m.toFixed(1)) : null,
      travelAdvisory: cls.advisory,
      thresholdsDocumented: VISIBILITY_THRESHOLDS,
      upcomingLowVisibilityWindow: lowWin
        ? { timestamp: lowWin.timestamp, visibilityMeters: lowWin.visibilityMeters, levelLabel: lowWin.levelLabel }
        : null,
      hourlyForecast,
      fallbackReason,
    };
  } catch {
    return null;
  }
}

async function loadVisibilityConditions(
  lat: number,
  lng: number,
  cacheKey: string
): Promise<VisibilityConditionsResponse | null> {
  const googleWeather = await fetchGoogleWeatherVisibility(lat, lng);
  if (googleWeather.data) {
    visibilityCache.set(cacheKey, googleWeather.data, 10 * 60 * 1000);
    return googleWeather.data;
  }

  const openMeteo = await fetchOpenMeteoVisibility(
    lat,
    lng,
    'Google Weather API unavailable; displaying Open-Meteo meteorological visibility model.'
  );
  if (openMeteo) {
    visibilityCache.set(cacheKey, openMeteo, 10 * 60 * 1000);
    return openMeteo;
  }

  return null;
}

export async function getVisibilityConditionsCached(
  lat: number,
  lng: number,
  locationName?: string
): Promise<VisibilityConditionsResponse | null> {
  const cacheKey = `${lat.toFixed(2)}_${lng.toFixed(2)}`;
  const cached = visibilityCache.get(cacheKey);
  if (cached) {
    return personalizeForRequester(cached, lat, lng, locationName);
  }

  let pending = inflightVisibility.get(cacheKey);
  if (!pending) {
    pending = loadVisibilityConditions(lat, lng, cacheKey).finally(() => inflightVisibility.delete(cacheKey));
    inflightVisibility.set(cacheKey, pending);
  }
  const result = await pending;
  return result ? personalizeForRequester(result, lat, lng, locationName) : null;
}

// -----------------------------------------------------------------------------
// 4. Geocoding & Smog-Aware Route Comparison
// -----------------------------------------------------------------------------
const NOMINATIM_MIN_SPACING_MS = 1000;
let lastNominatimCallAt = 0;

export function normalizeGeocodeQuery(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export async function searchGeocodePlaces(queryText: string): Promise<GeocodedPlace[]> {
  const clean = normalizeGeocodeQuery(queryText);
  if (clean.length < 2) return [];

  const cacheKey = clean.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached) return cached;

  const apiKey = getMapsApiKey();
  if (apiKey) {
    try {
      const url = `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(
        clean
      )}?regionCode=in&languageCode=en`;
      const res = await fetch(url, {
        headers: googleMapsHeaders(apiKey, {
          'X-Goog-FieldMask': 'results.location,results.formattedAddress',
        }),
      });
      if (res.ok) {
        const json = await res.json();
        const results = Array.isArray(json.results) ? json.results : [];
        const mapped: GeocodedPlace[] = [];
        for (const r of results.slice(0, 5)) {
          const lat = r?.location?.latitude;
          const lng = r?.location?.longitude;
          if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
            mapped.push({
              label: typeof r.formattedAddress === 'string' && r.formattedAddress ? r.formattedAddress.slice(0, 180) : clean,
              latitude: lat,
              longitude: lng,
              provider: 'Google Maps Geocoding API',
            });
          }
        }
        if (mapped.length > 0) {
          geocodeCache.set(cacheKey, mapped, 30 * 60 * 1000);
          return mapped;
        }
      }
    } catch {
      // Fall back cleanly to OpenStreetMap Nominatim
    }
  }

  // Polite spacing before querying public Nominatim API
  const now = Date.now();
  if (now - lastNominatimCallAt < NOMINATIM_MIN_SPACING_MS) {
    await new Promise((r) => setTimeout(r, NOMINATIM_MIN_SPACING_MS - (now - lastNominatimCallAt)));
  }
  lastNominatimCallAt = Date.now();

  try {
    const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
    nomUrl.searchParams.set('format', 'jsonv2');
    nomUrl.searchParams.set('countrycodes', 'in');
    nomUrl.searchParams.set('limit', '5');
    nomUrl.searchParams.set('addressdetails', '0');
    nomUrl.searchParams.set('q', clean);

    const res = await fetch(nomUrl.toString(), {
      headers: {
        'User-Agent': 'VayuSetu/2.0 (environmental-navigation-india)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];
    const list = (await res.json()) as Array<{
      display_name?: string;
      lat?: string;
      lon?: string;
    }>;
    if (!Array.isArray(list)) return [];
    const mapped = list
      .slice(0, 5)
      .map((item) => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return {
          label: typeof item.display_name === 'string' && item.display_name ? item.display_name.slice(0, 180) : clean,
          latitude: lat,
          longitude: lng,
          provider: 'OpenStreetMap Nominatim Geocoder',
        };
      })
      .filter((x): x is GeocodedPlace => x !== null);

    if (mapped.length > 0) {
      geocodeCache.set(cacheKey, mapped, 30 * 60 * 1000);
    }
    return mapped;
  } catch {
    return [];
  }
}

export function decodeEncodedPolyline(encoded: string): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let b = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dlat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) break;
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dlng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function downsamplePath(path: Array<{ lat: number; lng: number }>, maxPoints = 180): Array<{ lat: number; lng: number }> {
  if (path.length <= maxPoints) return path;
  const out: Array<{ lat: number; lng: number }> = [];
  const step = (path.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    out.push(path[Math.round(i * step)]);
  }
  return out;
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLng * sinDLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Upstream-cost guardrails for smog-aware routing. Each distinct ~1 km grid cell costs one air-quality
 * lookup, so a request is bounded by MAX_ROUTE_ALTERNATIVES x MAX_ROUTE_WAYPOINTS (= 15) lookups,
 * and fewer in practice because alternatives share cells and concurrent lookups are de-duplicated.
 */
export const MAX_ROUTE_ALTERNATIVES = 3;
export const MIN_ROUTE_WAYPOINTS = 3;
export const MAX_ROUTE_WAYPOINTS = 5;

export interface AdaptiveWaypointTarget {
  lat: number;
  lng: number;
  distanceKmFromStart: number;
}

/**
 * Adaptive distance-based route sampling (MIN_ROUTE_WAYPOINTS to MAX_ROUTE_WAYPOINTS evenly spaced
 * checkpoints by cumulative route km).
 * Avoids vertex-density bias on straight highway segments vs curvy city junctions.
 */
export function pickAdaptiveWaypoints(
  path: Array<{ lat: number; lng: number }>,
  distanceMeters?: number
): AdaptiveWaypointTarget[] {
  if (path.length === 0) return [];
  if (path.length === 1) {
    return [{ lat: path[0].lat, lng: path[0].lng, distanceKmFromStart: 0 }];
  }

  const cumulativeKm: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    const seg = haversineKm(path[i - 1], path[i]);
    cumulativeKm.push(cumulativeKm[i - 1] + (Number.isFinite(seg) ? seg : 0));
  }

  const polyTotalKm = cumulativeKm[cumulativeKm.length - 1];
  const declaredKm =
    typeof distanceMeters === 'number' && Number.isFinite(distanceMeters) && distanceMeters > 0
      ? distanceMeters / 1000
      : polyTotalKm;
  const effectiveKm = polyTotalKm > 0.05 ? polyTotalKm : declaredKm;

  const targetCount = Math.min(
    MAX_ROUTE_WAYPOINTS,
    Math.max(MIN_ROUTE_WAYPOINTS, Math.round(effectiveKm * 0.75))
  );
  if (polyTotalKm <= 0.01) {
    return path.slice(0, targetCount).map((p) => ({
      lat: p.lat,
      lng: p.lng,
      distanceKmFromStart: 0,
    }));
  }

  const targets: AdaptiveWaypointTarget[] = [];
  let segIdx = 0;

  for (let i = 0; i < targetCount; i++) {
    const targetKm = (i * polyTotalKm) / (targetCount - 1);
    while (segIdx < cumulativeKm.length - 2 && cumulativeKm[segIdx + 1] < targetKm) {
      segIdx++;
    }
    const startKm = cumulativeKm[segIdx];
    const endKm = cumulativeKm[segIdx + 1];
    const span = endKm - startKm;
    const t = span > 1e-6 ? Math.min(1, Math.max(0, (targetKm - startKm) / span)) : 0;

    const p1 = path[segIdx];
    const p2 = path[segIdx + 1] || p1;
    const lat = Number((p1.lat + (p2.lat - p1.lat) * t).toFixed(5));
    const lng = Number((p1.lng + (p2.lng - p1.lng) * t).toFixed(5));

    targets.push({
      lat,
      lng,
      distanceKmFromStart: Number(targetKm.toFixed(1)),
    });
  }

  return targets;
}

export type CanonicalAqiScale = AqiScaleFamily;
export const normalizeAqiScaleFamily = normalizeAqiScale;

export function getScaleDisplayLabel(scale: CanonicalAqiScale | string): string {
  if (scale === 'ind_cpcb') return 'India CPCB AQI';
  if (scale === 'usa_epa' || scale === 'us_aqi') return 'US EPA AQI';
  if (scale === 'eaqi') return 'European AQI';
  if (scale === 'uaqi') return 'Universal AQI';
  if (scale === 'mixed') return 'Mixed AQI Scales (Not Averaged)';
  return 'Unavailable';
}

export function summarizeWaypointsWithScaleCheck(sampledWaypoints: RouteWaypointSample[]): {
  averageAqi: number | null;
  peakAqi: number | null;
  averagePm25: number | null;
  aqiIndexCode: string;
  aqiDisplayName: string;
  aqiScaleCompatible: boolean;
  validAqiCount: number;
  validPm25Count: number;
  scalesDetected: CanonicalAqiScale[];
} {
  const validAqiPoints = sampledWaypoints.filter((w) => w.aqi !== null && Number.isFinite(w.aqi));
  const validPm25Points = sampledWaypoints.filter((w) => w.pm25 !== null && Number.isFinite(w.pm25));

  const scaleSet = new Set<CanonicalAqiScale>();
  for (const w of validAqiPoints) {
    const fam = normalizeAqiScaleFamily(w.aqiIndexCode);
    if (fam !== 'unknown') scaleSet.add(fam);
  }
  const scalesDetected = Array.from(scaleSet);

  const averagePm25 =
    validPm25Points.length > 0
      ? Number(
          (validPm25Points.reduce((s, w) => s + (w.pm25 || 0), 0) / validPm25Points.length).toFixed(1)
        )
      : null;

  if (validAqiPoints.length === 0) {
    return {
      averageAqi: null,
      peakAqi: null,
      averagePm25,
      aqiIndexCode: 'unavailable',
      aqiDisplayName: 'Unavailable',
      aqiScaleCompatible: false,
      validAqiCount: 0,
      validPm25Count: validPm25Points.length,
      scalesDetected,
    };
  }

  // Strictly refuse to average or compare AQI numbers across heterogeneous AQI standards
  if (scalesDetected.length !== 1) {
    return {
      averageAqi: null,
      peakAqi: null,
      averagePm25,
      aqiIndexCode: 'mixed',
      aqiDisplayName: 'Mixed AQI Scales (Not Averaged)',
      aqiScaleCompatible: false,
      validAqiCount: validAqiPoints.length,
      validPm25Count: validPm25Points.length,
      scalesDetected,
    };
  }

  const singleScale = scalesDetected[0];
  const averageAqi = Math.round(
    validAqiPoints.reduce((s, w) => s + (w.aqi || 0), 0) / validAqiPoints.length
  );
  const peakAqi =
    singleScale === 'uaqi'
      ? Math.min(...validAqiPoints.map((w) => w.aqi || 0))
      : Math.max(...validAqiPoints.map((w) => w.aqi || 0));

  return {
    averageAqi,
    peakAqi,
    averagePm25,
    aqiIndexCode: singleScale,
    aqiDisplayName: getScaleDisplayLabel(singleScale),
    aqiScaleCompatible: true,
    validAqiCount: validAqiPoints.length,
    validPm25Count: validPm25Points.length,
    scalesDetected,
  };
}

function formatDurationSeconds(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

function classifyRouteExposure(params: {
  averagePm25: number | null;
  averageAqi: number | null;
  indexCode: string;
  aqiScaleCompatible: boolean;
  exposureScore: number | null;
  allExposureScores: number[];
}): SmogAwareRouteOption['exposureLevel'] {
  const { averagePm25, averageAqi, indexCode, aqiScaleCompatible, exposureScore, allExposureScores } = params;

  if (exposureScore === null && averagePm25 === null && (!aqiScaleCompatible || averageAqi === null)) {
    return 'Insufficient Exposure Data';
  }

  // Prefer physical PM2.5 thresholds when available (scale-invariant across CPCB / EPA / CAMS)
  if (averagePm25 !== null) {
    const minScore = allExposureScores.length > 0 ? Math.min(...allExposureScores) : exposureScore;
    if (allExposureScores.length > 1 && exposureScore !== null && exposureScore === minScore && averagePm25 <= 120) {
      return 'Lower Relative Exposure';
    }
    if (averagePm25 >= 250) return 'Severe Exposure';
    if (averagePm25 >= 120) return 'Elevated Exposure';
    if (averagePm25 >= 60) return 'Moderate Exposure';
    return 'Lower Relative Exposure';
  }

  if (!aqiScaleCompatible || averageAqi === null) {
    return 'Insufficient Exposure Data';
  }

  if (indexCode === 'uaqi') {
    if (averageAqi < 25) return 'Severe Exposure';
    if (averageAqi < 45) return 'Elevated Exposure';
    if (averageAqi < 70) return 'Moderate Exposure';
    return 'Lower Relative Exposure';
  }

  const severeThreshold = indexCode === 'usa_epa' ? 201 : indexCode === 'eaqi' ? 81 : 301;
  const elevatedThreshold = indexCode === 'usa_epa' ? 151 : indexCode === 'eaqi' ? 61 : 201;
  const moderateThreshold = indexCode === 'usa_epa' ? 101 : indexCode === 'eaqi' ? 41 : 101;

  if (averageAqi >= severeThreshold) return 'Severe Exposure';
  if (averageAqi >= elevatedThreshold) return 'Elevated Exposure';
  if (averageAqi >= moderateThreshold) return 'Moderate Exposure';
  return 'Lower Relative Exposure';
}

export interface IntermediateRouteEval {
  routeId: string;
  label: string;
  description: string;
  routeProvider: string;
  distanceMeters: number;
  distanceKm: number;
  durationSeconds: number;
  durationText: string;
  encodedPolyline: string;
  path: Array<{ lat: number; lng: number }>;
  averageAqi: number | null;
  peakAqi: number | null;
  averagePm25: number | null;
  aqiIndexCode: string;
  aqiDisplayName: string;
  aqiScaleCompatible: boolean;
  validPm25Count: number;
  sampledWaypoints: RouteWaypointSample[];
  coverage: SmogAwareRouteOption['coverage'];
}

export function selectAndScoreSmogAwareRoutes(
  intermediateRoutes: IntermediateRouteEval[]
): {
  routes: SmogAwareRouteOption[];
  scalesPresent: string[];
  scalesConsistent: boolean;
  exposureMethodLabel: string;
  scaleNotice?: string;
  recommendedRouteId: string;
  fastestRouteId: string;
  comparisonReason: string;
} {
  const presentScaleLabels = Array.from(
    new Set(
      intermediateRoutes
        .flatMap((r) => r.sampledWaypoints.map((w) => normalizeAqiScaleFamily(w.aqiIndexCode)))
        .filter((s) => s !== 'unknown')
        .map((s) => getScaleDisplayLabel(s))
    )
  );

  const compatibleScaleCodes = Array.from(
    new Set(
      intermediateRoutes
        .filter((r) => r.aqiScaleCompatible && r.aqiIndexCode !== 'unavailable')
        .map((r) => r.aqiIndexCode)
    )
  );
  const scalesConsistent = compatibleScaleCodes.length <= 1 && intermediateRoutes.every((r) => r.aqiScaleCompatible || r.coverage.validCount === 0);

  // Use PM2.5 concentration * duration proxy whenever routes have >=50% PM2.5 coverage
  const allHaveSufficientPm25 = intermediateRoutes.every(
    (r) => r.averagePm25 !== null && r.validPm25Count >= Math.ceil(r.coverage.sampledCount * 0.5)
  );

  const canUseCompatibleAqiProxy =
    scalesConsistent &&
    compatibleScaleCodes.length === 1 &&
    compatibleScaleCodes[0] !== 'uaqi' &&
    intermediateRoutes.every(
      (r) =>
        r.aqiScaleCompatible &&
        r.averageAqi !== null &&
        r.coverage.validCount >= Math.ceil(r.coverage.sampledCount * 0.5)
    );

  const scoredPreliminary = intermediateRoutes.map((r) => {
    const durationHours = Math.max(1 / 60, r.durationSeconds / 3600);
    const hasPm25 = r.averagePm25 !== null && r.validPm25Count >= Math.ceil(r.coverage.sampledCount * 0.5);
    const hasCompatibleAqi =
      canUseCompatibleAqiProxy &&
      r.aqiScaleCompatible &&
      r.averageAqi !== null &&
      r.coverage.validCount >= Math.ceil(r.coverage.sampledCount * 0.5);

    let exposureScore: number | null = null;
    let exposureScoreUnit = 'Unavailable';
    let exposureScoreMethod: SmogAwareRouteOption['exposureScoreMethod'] = 'unavailable';

    if (allHaveSufficientPm25 || hasPm25) {
      exposureScore = Number(((r.averagePm25 as number) * durationHours).toFixed(1));
      exposureScoreUnit = 'PM2.5 µg·h/m³ (conc × time proxy)';
      exposureScoreMethod = 'pm25_time_proxy';
    } else if (hasCompatibleAqi) {
      const peakContrib = (r.peakAqi ?? r.averageAqi!) * 0.15 * Math.min(durationHours, 0.5);
      exposureScore = Number(((r.averageAqi as number) * durationHours + peakContrib).toFixed(1));
      exposureScoreUnit = `${r.aqiDisplayName}·h proxy`;
      exposureScoreMethod = 'compatible_aqi_time_proxy';
    }

    return {
      ...r,
      exposureScore,
      exposureScoreUnit,
      exposureScoreMethod,
    };
  });

  // Restrict comparative scoring to a common method across candidates
  const allUsePm25 = scoredPreliminary.every((r) => r.exposureScoreMethod === 'pm25_time_proxy');
  const allUseCompatibleAqi =
    !allUsePm25 && scoredPreliminary.every((r) => r.exposureScoreMethod === 'compatible_aqi_time_proxy');

  const validScores = scoredPreliminary
    .filter((r) =>
      allUsePm25
        ? r.exposureScoreMethod === 'pm25_time_proxy'
        : allUseCompatibleAqi
          ? r.exposureScoreMethod === 'compatible_aqi_time_proxy'
          : false
    )
    .map((r) => r.exposureScore)
    .filter((v): v is number => v !== null);

  const routes: SmogAwareRouteOption[] = scoredPreliminary.map((r) => {
    const { validPm25Count: _discard, ...rest } = r;
    const exposureLevel = classifyRouteExposure({
      averagePm25: r.averagePm25,
      averageAqi: r.averageAqi,
      indexCode: r.aqiIndexCode,
      aqiScaleCompatible: r.aqiScaleCompatible,
      exposureScore: r.exposureScore,
      allExposureScores: validScores,
    });
    return {
      ...rest,
      exposureLevel,
    };
  });

  const fastestRoute = [...routes].sort((a, b) => a.durationSeconds - b.durationSeconds)[0];

  const comparableRoutes = routes.filter((r) =>
    allUsePm25
      ? r.exposureScoreMethod === 'pm25_time_proxy' && r.exposureScore !== null && !r.coverage.sparseOrOutdated
      : allUseCompatibleAqi
        ? r.exposureScoreMethod === 'compatible_aqi_time_proxy' && r.exposureScore !== null && !r.coverage.sparseOrOutdated
        : false
  );

  // Relax sparseOrOutdated freshness filter ONLY for missing timestamps, never for <50% coverage
  const fallbackComparable =
    comparableRoutes.length > 0
      ? comparableRoutes
      : routes.filter((r) =>
          (allUsePm25 && r.exposureScoreMethod === 'pm25_time_proxy') ||
          (allUseCompatibleAqi && r.exposureScoreMethod === 'compatible_aqi_time_proxy')
        );

  let recommendedRoute = fastestRoute;
  let tradeoffGuarded = false;

  if (fallbackComparable.length > 0) {
    const bestExposureCandidate = [...fallbackComparable].sort((a, b) => {
      const diff = (a.exposureScore ?? Infinity) - (b.exposureScore ?? Infinity);
      if (Math.abs(diff) > 0.05) return diff;
      return a.durationSeconds - b.durationSeconds;
    })[0];

    if (
      bestExposureCandidate &&
      bestExposureCandidate.routeId !== fastestRoute.routeId &&
      fastestRoute.exposureScore !== null &&
      bestExposureCandidate.exposureScore !== null
    ) {
      const extraSeconds = bestExposureCandidate.durationSeconds - fastestRoute.durationSeconds;
      const extraPct = extraSeconds / Math.max(1, fastestRoute.durationSeconds);
      const reductionPct =
        (fastestRoute.exposureScore - bestExposureCandidate.exposureScore) /
        Math.max(0.1, fastestRoute.exposureScore);

      // Guard against recommending a drastically slower detour for marginal gains
      if (extraSeconds > 600 && extraPct > 0.25 && reductionPct < 0.12) {
        recommendedRoute = fastestRoute;
        tradeoffGuarded = true;
      } else {
        recommendedRoute = bestExposureCandidate;
      }
    } else if (bestExposureCandidate) {
      recommendedRoute = bestExposureCandidate;
    }
  }

  let scaleNotice: string | undefined;
  if (!scalesConsistent && presentScaleLabels.length > 1) {
    scaleNotice = allUsePm25
      ? `Checkpoints across candidate routes returned different AQI standards (${presentScaleLabels.join(' vs ')}). Incompatible AQI scales are never averaged together; route exposure comparison uses physical PM2.5 concentration × travel time (µg·h/m³).`
      : `Checkpoints returned different AQI standards (${presentScaleLabels.join(' vs ')}) and lacked uniform PM2.5 coverage, so cross-route AQI comparison is disabled to avoid mixing incompatible scales.`;
  } else if (presentScaleLabels.length === 1 && presentScaleLabels[0] === 'Universal AQI' && !allUsePm25) {
    scaleNotice = 'Readings use Universal AQI (higher = cleaner), which is not comparable numerically to CPCB or US EPA scales.';
  }

  const exposureMethodLabel = allUsePm25
    ? 'Concentration × Travel Time Proxy (PM2.5 µg·h/m³)'
    : allUseCompatibleAqi
      ? `Scale-Consistent AQI × Duration Proxy (${routes[0]?.aqiDisplayName})`
      : 'Travel-Time Fallback (Insufficient or Incomparable Exposure Data)';

  const routeProvider = routes[0]?.routeProvider || 'Routing Engine';
  let comparisonReason = '';
  if (routes.length === 1) {
    const r = routes[0];
    comparisonReason =
      r.exposureScore !== null
        ? `Only one road corridor was returned by ${routeProvider}, with estimated exposure proxy ${r.exposureScore} ${r.exposureScoreUnit} across ${r.coverage.validCount}/${r.coverage.sampledCount} distance checkpoints.`
        : `Only one road corridor was returned by ${routeProvider}; waypoint pollution data was insufficient for an exposure proxy.`;
  } else if (fallbackComparable.length < 2) {
    comparisonReason = `Computed ${routes.length} routes, but compatible corridor pollution coverage was insufficient to rank exposure reliably. Showing fastest route by travel duration (${fastestRoute.durationText}).`;
  } else if (tradeoffGuarded) {
    const fastestScore = fastestRoute.exposureScore ?? 0;
    comparisonReason = `${fastestRoute.label} (${fastestRoute.description}) remains recommended at ${fastestRoute.durationText} (${fastestScore} ${fastestRoute.exposureScoreUnit}); slower detours add >25% travel time for under 12% estimated exposure reduction.`;
  } else if (recommendedRoute.routeId === fastestRoute.routeId) {
    comparisonReason = `${recommendedRoute.label} (${recommendedRoute.description}) is both the fastest (${recommendedRoute.durationText}) and lowest estimated exposure proxy (${recommendedRoute.exposureScore} ${recommendedRoute.exposureScoreUnit}).`;
  } else {
    const fastestScore = fastestRoute.exposureScore ?? 0;
    const recScore = recommendedRoute.exposureScore ?? 0;
    const pctSaved = fastestScore > 0 ? Math.round(((fastestScore - recScore) / fastestScore) * 100) : 0;
    const extraMins = Math.max(0, Math.round((recommendedRoute.durationSeconds - fastestRoute.durationSeconds) / 60));
    comparisonReason =
      pctSaved > 0
        ? `${recommendedRoute.label} (${recommendedRoute.description}) lowers estimated concentration-duration exposure by ~${pctSaved}% (${recScore} vs ${fastestScore} ${recommendedRoute.exposureScoreUnit}) for +${extraMins} min travel time.`
        : `${recommendedRoute.label} and ${fastestRoute.label} have nearly identical estimated exposure proxies; choose based on current fog visibility and road conditions.`;
  }

  return {
    routes,
    scalesPresent: presentScaleLabels,
    scalesConsistent,
    exposureMethodLabel,
    scaleNotice,
    recommendedRouteId: recommendedRoute.routeId,
    fastestRouteId: fastestRoute.routeId,
    comparisonReason,
  };
}

interface RawComputedRoute {
  encodedPolyline: string;
  distanceMeters: number;
  durationSeconds: number;
  description: string;
  labels: string[];
  provider: string;
}

async function fetchGoogleRoutes(
  origin: GeocodedPlace,
  destination: GeocodedPlace,
  travelMode: 'DRIVE' | 'TWO_WHEELER' | 'BICYCLE' | 'WALK'
): Promise<{ routes?: RawComputedRoute[]; error?: string }> {
  const apiKey = getMapsApiKey();
  if (!apiKey) return { error: 'Google Maps API key not configured on server.' };

  try {
    const body: Record<string, unknown> = {
      origin: { location: { latLng: { latitude: origin.latitude, longitude: origin.longitude } } },
      destination: { location: { latLng: { latitude: destination.latitude, longitude: destination.longitude } } },
      travelMode,
      computeAlternativeRoutes: true,
      languageCode: 'en',
      units: 'METRIC',
    };
    if (travelMode === 'DRIVE' || travelMode === 'TWO_WHEELER') {
      body.routingPreference = 'TRAFFIC_AWARE';
    }

    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: googleMapsHeaders(apiKey, {
        'Content-Type': 'application/json',
        'X-Goog-FieldMask':
          'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.routeLabels,routes.description',
      }),
      body: JSON.stringify(body),
    });

    const json = await res.json();
    if (!res.ok || !Array.isArray(json.routes) || json.routes.length === 0) {
      return { error: json?.error?.message || `Google Routes API returned HTTP ${res.status}` };
    }

    const parsed: RawComputedRoute[] = [];
    for (const r of json.routes) {
      const poly = r?.polyline?.encodedPolyline;
      const dist = Number(r?.distanceMeters);
      const durStr = typeof r?.duration === 'string' ? r.duration : '0s';
      const durSec = Number(durStr.replace(/s$/, ''));
      if (typeof poly === 'string' && poly.length > 0 && Number.isFinite(dist) && Number.isFinite(durSec)) {
        parsed.push({
          encodedPolyline: poly,
          distanceMeters: dist,
          durationSeconds: Math.round(durSec),
          description: typeof r.description === 'string' && r.description ? r.description : 'Computed Road Corridor',
          labels: Array.isArray(r.routeLabels) ? r.routeLabels : [],
          provider: 'Google Maps Routes API',
        });
      }
    }

    return parsed.length > 0 ? { routes: parsed } : { error: 'No usable route geometry returned.' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Network error calling Google Routes API.' };
  }
}

async function fetchOsrmRoutes(
  origin: GeocodedPlace,
  destination: GeocodedPlace,
  travelMode: 'DRIVE' | 'TWO_WHEELER' | 'BICYCLE' | 'WALK'
): Promise<RawComputedRoute[]> {
  const profile = travelMode === 'WALK' ? 'foot' : travelMode === 'BICYCLE' ? 'bike' : 'driving';
  const url = `https://router.project-osrm.org/route/v1/${profile}/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?alternatives=true&overview=full&geometries=polyline&steps=false`;

  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const json = await res.json();
    if (json?.code !== 'Ok' || !Array.isArray(json.routes)) return [];

    return json.routes
      .slice(0, MAX_ROUTE_ALTERNATIVES)
      .map((r: { geometry?: string; distance?: number; duration?: number; legs?: Array<{ summary?: string }> }, idx: number) => {
        if (typeof r.geometry !== 'string' || typeof r.distance !== 'number' || typeof r.duration !== 'number') {
          return null;
        }
        const summary = r.legs?.[0]?.summary;
        return {
          encodedPolyline: r.geometry,
          distanceMeters: Math.round(r.distance),
          durationSeconds: Math.round(r.duration),
          description: summary && summary.trim() ? `Via ${summary}` : idx === 0 ? 'Primary Corridor' : `Alternative Corridor ${idx}`,
          labels: idx === 0 ? ['DEFAULT_ROUTE'] : ['DEFAULT_ROUTE_ALTERNATE'],
          provider: 'OpenStreetMap OSRM Routing Engine',
        };
      })
      .filter((x: RawComputedRoute | null): x is RawComputedRoute => x !== null);
  } catch {
    return [];
  }
}

export async function computeSmogAwareRoutes(params: {
  origin: GeocodedPlace;
  destination: GeocodedPlace;
  travelMode: 'DRIVE' | 'TWO_WHEELER' | 'BICYCLE' | 'WALK';
}): Promise<SmogAwareRouteResponse | null> {
  const { origin, destination, travelMode } = params;

  let fallbackReason: string | undefined;
  const googleRoutesRes = await fetchGoogleRoutes(origin, destination, travelMode);
  let rawRoutes = googleRoutesRes.routes || [];

  if (rawRoutes.length === 0) {
    rawRoutes = await fetchOsrmRoutes(origin, destination, travelMode);
    if (rawRoutes.length > 0) {
      fallbackReason =
        'Google Maps Routes API unavailable; displaying alternative corridors via OpenStreetMap OSRM.';
    }
  }

  if (rawRoutes.length === 0) {
    return null;
  }
  rawRoutes = rawRoutes.slice(0, MAX_ROUTE_ALTERNATIVES);

  const routeProvider = rawRoutes[0].provider;
  const aqiProviderSet = new Set<string>();

  const enrichedIntermediate: IntermediateRouteEval[] = await Promise.all(
    rawRoutes.map(async (raw, idx) => {
      const fullPath = decodeEncodedPolyline(raw.encodedPolyline);
      const compactPath = downsamplePath(fullPath, 160);
      const samplePoints = pickAdaptiveWaypoints(fullPath, raw.distanceMeters);

      const sampledWaypoints: RouteWaypointSample[] = await Promise.all(
        samplePoints.map(async (pt) => {
          const aqiRes = await getCurrentAirQualityCached(pt.lat, pt.lng);
          const d = aqiRes.data;
          if (!d) {
            return {
              latitude: pt.lat,
              longitude: pt.lng,
              distanceKmFromStart: pt.distanceKmFromStart,
              aqi: null,
              aqiIndexCode: null,
              aqiDisplayName: null,
              pm25: null,
              source: null,
              measurementStatus: 'unavailable' as const,
              timestamp: null,
            };
          }
          aqiProviderSet.add(d.source);
          const pm25Val = d.pollutants.find((p) => p.code === 'pm25')?.value ?? null;
          return {
            latitude: pt.lat,
            longitude: pt.lng,
            distanceKmFromStart: pt.distanceKmFromStart,
            aqi: d.aqi,
            aqiIndexCode: d.aqiIndexCode,
            aqiDisplayName: d.aqiDisplayName,
            pm25: pm25Val,
            source: d.source,
            measurementStatus: d.measurementStatus,
            timestamp: d.timestamp,
          };
        })
      );

      const scaleSummary = summarizeWaypointsWithScaleCheck(sampledWaypoints);
      const validPoints = sampledWaypoints.filter((w) => w.aqi !== null || w.pm25 !== null);

      const timestamps = validPoints
        .map((w) => w.timestamp)
        .filter((t): t is string => Boolean(t))
        .sort();
      const oldestTs = timestamps[0] || null;
      const newestTs = timestamps[timestamps.length - 1] || null;

      const isOld = oldestTs ? Date.now() - new Date(oldestTs).getTime() > 3 * 60 * 60 * 1000 : true;
      const isEstimatedOnly = validPoints.every((w) => w.measurementStatus !== 'measured');
      const coverageRatio =
        samplePoints.length > 0 ? Number((validPoints.length / samplePoints.length).toFixed(2)) : 0;
      const sparseOrOutdated =
        coverageRatio < 0.75 || isOld || validPoints.length === 0;

      const providersForRoute = Array.from(
        new Set(validPoints.map((w) => w.source).filter((s): s is string => Boolean(s)))
      );

      let limitationNote = '';
      if (validPoints.length === 0) {
        limitationNote = `Air quality sampling unavailable across ${samplePoints.length} distance checkpoints for this corridor.`;
      } else if (!scaleSummary.aqiScaleCompatible && scaleSummary.scalesDetected.length > 1) {
        limitationNote = `Mixed AQI standards encountered along corridor (${scaleSummary.scalesDetected.map(getScaleDisplayLabel).join(', ')}); AQI values are not averaged together.`;
      } else if (validPoints.length < samplePoints.length) {
        limitationNote = `Partial coverage (${validPoints.length}/${samplePoints.length} distance checkpoints had telemetry).`;
      } else if (isOld) {
        limitationNote = `Sampled across ${samplePoints.length} evenly spaced checkpoints; some readings are over 3 hours old.`;
      } else if (isEstimatedOnly) {
        limitationNote = `Estimated across ${samplePoints.length} atmospheric grid checkpoints; localized roadside exhaust spikes are not captured.`;
      } else {
        limitationNote = `Sampled across ${samplePoints.length} distance-spaced checkpoints (${Math.round(coverageRatio * 100)}% coverage).`;
      }

      return {
        routeId: `route_${idx + 1}`,
        label: raw.labels.includes('DEFAULT_ROUTE') ? `Route ${idx + 1} · Primary` : `Route ${idx + 1} · Alternative`,
        description: raw.description,
        routeProvider: raw.provider,
        distanceMeters: raw.distanceMeters,
        distanceKm: Number((raw.distanceMeters / 1000).toFixed(1)),
        durationSeconds: raw.durationSeconds,
        durationText: formatDurationSeconds(raw.durationSeconds),
        encodedPolyline: raw.encodedPolyline,
        path: compactPath,
        averageAqi: scaleSummary.averageAqi,
        peakAqi: scaleSummary.peakAqi,
        averagePm25: scaleSummary.averagePm25,
        aqiIndexCode: scaleSummary.aqiIndexCode,
        aqiDisplayName: scaleSummary.aqiDisplayName,
        aqiScaleCompatible: scaleSummary.aqiScaleCompatible,
        validPm25Count: scaleSummary.validPm25Count,
        sampledWaypoints,
        coverage: {
          sampledCount: samplePoints.length,
          validCount: validPoints.length,
          coverageRatio,
          samplingStrategy: `Adaptive distance-spaced (${samplePoints.length} points along ${(raw.distanceMeters / 1000).toFixed(1)} km)`,
          providers: providersForRoute,
          oldestTimestamp: oldestTs,
          newestTimestamp: newestTs,
          sparseOrOutdated,
          limitationNote,
        },
      };
    })
  );

  const selection = selectAndScoreSmogAwareRoutes(enrichedIntermediate);

  return {
    origin,
    destination,
    travelMode,
    routeProvider,
    aqiProviders: Array.from(aqiProviderSet),
    scalesPresent: selection.scalesPresent,
    scalesConsistent: selection.scalesConsistent,
    exposureMethodLabel: selection.exposureMethodLabel,
    scaleNotice: selection.scaleNotice,
    recommendedRouteId: selection.recommendedRouteId,
    fastestRouteId: selection.fastestRouteId,
    comparisonReason: selection.comparisonReason,
    safetyNote:
      'Exposure scores are estimated concentration-duration proxies (not inhaled dose or medical advice). Lower-exposure corridors are NOT pollution-free or guaranteed safe—always prioritize fog visibility, road safety, and N95 protection.',
    generatedAt: new Date().toISOString(),
    routes: selection.routes,
    fallbackReason,
  };
}
