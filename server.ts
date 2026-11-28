import 'dotenv/config';
import express, { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  computeSmogAwareRoutes,
  getAirQualityForecastCached,
  getCurrentAirQualityCached,
  getMapsApiKey,
  getMonitoringStationsCached,
  getVisibilityConditionsCached,
  googleMapsHeaders,
  normalizeGeocodeQuery,
  searchGeocodePlaces,
} from './server/envProviders';
import {
  AssistantChatTurn,
  buildServerEnvironmentalContext,
  generatePersonalizedRecommendations,
  generatePollutionAssistantReply,
  generateAlertExplanation,
  sanitizePublicAreaLabel,
  parseAssistantGroupContext,
  validateAlertExplainRequest,
  verifyAlertAgainstServerTelemetry,
} from './server/aiService';
import {
  rateLimiters,
  requireAuthenticatedUser,
  resolveTrustProxy,
} from './server/authAndRateLimit';
import { persistEnvironmentalSnapshotServer } from './server/snapshotStore';
import { GeocodedPlace, UserSafetyPreferencesPayload } from './server/types';
import { isWithinServiceRegion, parseValidCoords } from './server/validation';

export { parseValidCoords };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
let hasWarnedMissingAqiTileKey = false;

const PORT = Number(process.env.PORT) || 3000;

/** Applies a sanitised, public-safe display label to a client-supplied `locationName` (or none). */
function parseClientAreaLabel(raw: unknown, lat: number, lng: number): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  return sanitizePublicAreaLabel(raw, Number(lat.toFixed(2)), Number(lng.toFixed(2)));
}

const OUT_OF_REGION_MESSAGE =
  'Location is outside the supported region (India and neighbouring South Asia).';

async function resolveRouteEndpoint(
  input: unknown
): Promise<GeocodedPlace | { error: string; status: number }> {
  if (!input || typeof input !== 'object') {
    return { error: 'Origin and destination must be valid location objects.', status: 400 };
  }
  const obj = input as {
    lat?: unknown;
    lng?: unknown;
    label?: unknown;
    query?: unknown;
  };

  if (obj.lat !== undefined && obj.lng !== undefined) {
    const coords = parseValidCoords(obj.lat, obj.lng);
    if (!coords) {
      return { error: 'Invalid numeric coordinates provided.', status: 400 };
    }
    if (!isWithinServiceRegion(coords.lat, coords.lng)) {
      return { error: OUT_OF_REGION_MESSAGE, status: 400 };
    }
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim().slice(0, 140)
        : `Coordinates ${coords.lat.toFixed(3)}°N, ${coords.lng.toFixed(3)}°E`;
    return {
      label,
      latitude: coords.lat,
      longitude: coords.lng,
      provider: 'Coordinates',
    };
  }

  if (typeof obj.query === 'string') {
    const normalized = normalizeGeocodeQuery(obj.query);
    if (normalized.length >= 2) {
      const matches = await searchGeocodePlaces(normalized);
      if (matches.length === 0) {
        return {
          error: `Could not locate "${normalized.slice(0, 80)}". Try a clearer area/city name in India.`,
          status: 404,
        };
      }
      const best = matches[0];
      if (!isWithinServiceRegion(best.latitude, best.longitude)) {
        return { error: OUT_OF_REGION_MESSAGE, status: 400 };
      }
      return best;
    }
  }

  return { error: 'Provide either coordinates or a searchable place name (min 2 characters).', status: 400 };
}

export interface ApiAppDependencies {
  authMiddleware?: RequestHandler;
  limiters?: Partial<typeof rateLimiters>;
}

export function createApiApp(deps: ApiAppDependencies = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  // Client IPs come only from Express's proxy-validated req.ip; see resolveTrustProxy / TRUST_PROXY.
  app.set('trust proxy', resolveTrustProxy());

  const requireAuth = deps.authMiddleware || requireAuthenticatedUser;
  const limits = {
    preAuth: deps.limiters?.preAuth || rateLimiters.preAuth,
    ai: deps.limiters?.ai || rateLimiters.ai,
    aiHourly: deps.limiters?.aiHourly || rateLimiters.aiHourly,
    recommendations: deps.limiters?.recommendations || rateLimiters.recommendations,
    routes: deps.limiters?.routes || rateLimiters.routes,
    geocode: deps.limiters?.geocode || rateLimiters.geocode,
    env: deps.limiters?.env || rateLimiters.env,
    tiles: deps.limiters?.tiles || rateLimiters.tiles,
  };

  // Intentionally public liveness probe (no secrets or PII)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'vayusetu-phase2',
      timestamp: new Date().toISOString(),
    });
  });

  // Throttle by network address BEFORE body parsing and token verification, so floods of junk or
  // forged credentials cannot burn CPU on JSON parsing or signature checks.
  app.use('/api', limits.preAuth);
  app.use(express.json({ limit: '64kb' }));

  // Phase 1: Current Air Quality + Server-Side Snapshot Persistence
  app.get('/api/aqi/current', requireAuth, limits.env, async (req: Request, res: Response) => {
    const coords = parseValidCoords(req.query.lat, req.query.lng);
    if (!coords) {
      res.status(400).json({ error: 'Valid numeric lat (-90..90) and lng (-180..180) query parameters are required.' });
      return;
    }
    const locationName = parseClientAreaLabel(req.query.locationName, coords.lat, coords.lng);

    // Fetch WITHOUT the client label: what we persist must be objective, server-derived data.
    const result = await getCurrentAirQualityCached(coords.lat, coords.lng);
    if (result.data) {
      // Persist (rate-limited server-side per location) without blocking the client response
      void persistEnvironmentalSnapshotServer(result.data);
      res.json(locationName ? { ...result.data, locationName } : result.data);
      return;
    }

    res.status(503).json({
      error: 'Air quality data currently unavailable for this location.',
      quotaExceeded: Boolean(result.quotaExceeded),
    });
  });

  // Phase 2: Air Quality Forecast (72h Predicted)
  app.get('/api/aqi/forecast', requireAuth, limits.env, async (req: Request, res: Response) => {
    const coords = parseValidCoords(req.query.lat, req.query.lng);
    if (!coords) {
      res.status(400).json({ error: 'Valid numeric lat (-90..90) and lng (-180..180) query parameters are required.' });
      return;
    }
    const locationName = parseClientAreaLabel(req.query.locationName, coords.lat, coords.lng);

    const result = await getAirQualityForecastCached(coords.lat, coords.lng, locationName);
    if (result.data) {
      res.json(result.data);
      return;
    }

    res.status(503).json({
      error: 'Pollution forecast data currently unavailable for this location.',
      quotaExceeded: Boolean(result.quotaExceeded),
    });
  });

  // Phase 1: Monitoring Stations Grid
  app.get('/api/aqi/stations', requireAuth, limits.env, async (req: Request, res: Response) => {
    const rawLat = req.query.lat !== undefined ? req.query.lat : 28.6139;
    const rawLng = req.query.lng !== undefined ? req.query.lng : 77.209;
    const coords = parseValidCoords(rawLat, rawLng);
    if (!coords) {
      res.status(400).json({ error: 'Valid numeric lat (-90..90) and lng (-180..180) parameters are required.' });
      return;
    }

    const result = await getMonitoringStationsCached(coords.lat, coords.lng);
    res.json(result);
  });

  // Phase 1: Authenticated Air Quality Heatmap Tile Proxy
  app.get('/api/aqi/tile/:mapType/:z/:x/:y', requireAuth, limits.tiles, async (req: Request, res: Response) => {
    const allowedTypes = ['IND_CPCB', 'UAQI_RED_GREEN', 'US_AQI', 'PM25_INDIGO_PERSIAN'];
    const { mapType, z, x, y } = req.params;
    const zoom = Number(z);
    const tileX = Number(x);
    const tileY = Number(y);

    if (
      !allowedTypes.includes(mapType) ||
      !Number.isInteger(zoom) ||
      zoom < 0 ||
      zoom > 15 ||
      !Number.isInteger(tileX) ||
      !Number.isInteger(tileY) ||
      tileX < 0 ||
      tileY < 0 ||
      tileX >= 1 << zoom ||
      tileY >= 1 << zoom
    ) {
      res.status(400).json({ error: 'Invalid heatmap tile parameters.' });
      return;
    }

    const apiKey = getMapsApiKey();
    if (!apiKey) {
      if (!hasWarnedMissingAqiTileKey) {
        hasWarnedMissingAqiTileKey = true;
        console.error(
          '[aqi-tile] configuration failure: GOOGLE_MAPS_API_KEY is missing, blank, or a placeholder.'
        );
      }
      res.status(503).json({ error: 'Heatmap tile service is not configured.' });
      return;
    }
    hasWarnedMissingAqiTileKey = false;

    const url = `https://airquality.googleapis.com/v1/mapTypes/${mapType}/heatmapTiles/${zoom}/${tileX}/${tileY}`;
    let tileRes: globalThis.Response;
    try {
      tileRes = await fetch(url, {
        method: 'GET',
        headers: googleMapsHeaders(apiKey),
      });
    } catch (error) {
      console.error('[aqi-tile] network failure contacting the upstream provider.', {
        errorType: error instanceof Error ? error.name : 'UnknownError',
      });
      res.status(502).json({ error: 'Unable to reach the heatmap tile provider.' });
      return;
    }

    if (tileRes.status === 429) {
      console.warn('[aqi-tile] upstream provider rate limited the request.', {
        status: tileRes.status,
        mapType,
      });
      res.status(429).json({ error: 'Air quality heatmap tile quota exceeded.' });
      return;
    }
    if (!tileRes.ok) {
      console.warn('[aqi-tile] upstream provider returned an unsuccessful response.', {
        status: tileRes.status,
        mapType,
      });
      res.status(tileRes.status >= 500 ? 502 : tileRes.status).json({
        error: 'Heatmap tile unavailable for this coordinate.',
      });
      return;
    }

    let arrayBuf: ArrayBuffer;
    try {
      arrayBuf = await tileRes.arrayBuffer();
    } catch (error) {
      console.error('[aqi-tile] failed to read the upstream tile response.', {
        errorType: error instanceof Error ? error.name : 'UnknownError',
      });
      res.status(502).json({ error: 'Unable to read the heatmap tile provider response.' });
      return;
    }

    try {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.send(Buffer.from(arrayBuf));
    } catch (error) {
      console.error('[aqi-tile] server failed to send the tile response.', {
        errorType: error instanceof Error ? error.name : 'UnknownError',
      });
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({ error: 'Unable to return the heatmap tile.' });
      }
    }
  });

  // Phase 2: Weather Visibility & Fog Advisories
  app.get('/api/weather/visibility', requireAuth, limits.env, async (req: Request, res: Response) => {
    const coords = parseValidCoords(req.query.lat, req.query.lng);
    if (!coords) {
      res.status(400).json({ error: 'Valid numeric lat (-90..90) and lng (-180..180) query parameters are required.' });
      return;
    }
    const locationName = parseClientAreaLabel(req.query.locationName, coords.lat, coords.lng);

    const result = await getVisibilityConditionsCached(coords.lat, coords.lng, locationName);
    if (!result) {
      res.status(503).json({
        error: 'Visibility and weather conditions are currently unavailable for this location.',
      });
      return;
    }

    res.json(result);
  });

  // Phase 2: Authenticated & Normalized Place Search / Geocoding Proxy
  app.get('/api/places/search', requireAuth, limits.geocode, async (req: Request, res: Response) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q : '';
    const q = normalizeGeocodeQuery(rawQ);
    if (q.length < 2) {
      res.status(400).json({ error: 'Search query must contain at least 2 printable characters.' });
      return;
    }

    const places = await searchGeocodePlaces(q);
    res.json({ query: q, places: places.slice(0, 5) });
  });

  // Phase 2: Smog-Aware Route Comparison
  app.post('/api/routes/smog-aware', requireAuth, limits.routes, async (req: Request, res: Response) => {
    const body = req.body as {
      origin?: unknown;
      destination?: unknown;
      travelMode?: unknown;
    };

    const allowedModes = ['DRIVE', 'TWO_WHEELER', 'BICYCLE', 'WALK'] as const;
    const travelMode = allowedModes.includes(body?.travelMode as (typeof allowedModes)[number])
      ? (body.travelMode as (typeof allowedModes)[number])
      : 'DRIVE';

    const [originResolved, destResolved] = await Promise.all([
      resolveRouteEndpoint(body?.origin),
      resolveRouteEndpoint(body?.destination),
    ]);

    if ('error' in originResolved) {
      res.status(originResolved.status).json({ error: `Origin: ${originResolved.error}` });
      return;
    }
    if ('error' in destResolved) {
      res.status(destResolved.status).json({ error: `Destination: ${destResolved.error}` });
      return;
    }

    const dLat = Math.abs(originResolved.latitude - destResolved.latitude);
    const dLng = Math.abs(originResolved.longitude - destResolved.longitude);
    if (dLat < 0.001 && dLng < 0.001) {
      res.status(400).json({
        error: 'Origin and destination are too close or identical. Choose two distinct locations.',
      });
      return;
    }

    const routePlan = await computeSmogAwareRoutes({
      origin: originResolved,
      destination: destResolved,
      travelMode,
    });

    if (!routePlan) {
      res.status(503).json({
        error: 'Smog-aware routing service is currently unavailable for this corridor. Please retry shortly.',
      });
      return;
    }

    res.json(routePlan);
  });

  // Phase 2: AI Pollution Assistant (Server-side Grounding + Zero PII + Verified Auth)
  app.post('/api/ai/assistant', requireAuth, limits.ai, limits.aiHourly, async (req: Request, res: Response) => {
    const body = req.body as {
      message?: unknown;
      history?: unknown;
      lat?: unknown;
      lng?: unknown;
      locationHint?: unknown;
      groups?: unknown;
      // Intentionally ignore any client-supplied `context` environmental telemetry
      context?: unknown;
    };

    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'Please enter a pollution or air quality question.' });
      return;
    }
    if (message.length > 1000) {
      res.status(400).json({ error: 'Question must be 1000 characters or fewer.' });
      return;
    }

    // Without coordinates there is no live reading to ground on. Never substitute another city's
    // conditions: the assistant is told that no live reading is attached instead.
    let coords: { lat: number; lng: number } | null = null;
    if (body?.lat !== undefined || body?.lng !== undefined) {
      coords = parseValidCoords(body?.lat, body?.lng);
      if (!coords) {
        res.status(400).json({ error: 'Invalid numeric coordinates provided for AI grounding.' });
        return;
      }
    }

    const rawHistory = Array.isArray(body?.history) ? body.history : [];
    const history: AssistantChatTurn[] = rawHistory
      .filter(
        (item): item is { role: 'user' | 'assistant'; text: string } =>
          Boolean(item) &&
          typeof item === 'object' &&
          (item.role === 'user' || item.role === 'assistant') &&
          typeof item.text === 'string' &&
          item.text.trim().length > 0
      )
      .slice(-8);

    try {
      // Derive grounded environmental snapshot strictly on the server (zero PII, zero client-trusted telemetry)
      const grounded = coords
        ? await buildServerEnvironmentalContext({
            lat: coords.lat,
            lng: coords.lng,
            locationHint: body?.locationHint,
          })
        : {
            snapshot: undefined,
            summary: {
              areaLabel: 'No location attached',
              aqi: null,
              aqiDisplayName: null,
              forecastTrend: null,
              forecastPeakAqi: null,
              visibilityMeters: null,
              visibilityLevelLabel: null,
            },
          };

      const userGroups = parseAssistantGroupContext(body?.groups);

      const result = await generatePollutionAssistantReply({
        message,
        history,
        context: grounded.snapshot,
        userGroups,
      });

      res.json({
        ...result,
        groundedContextSummary: grounded.summary,
      });
    } catch (err) {
      console.error('[AI Assistant Route Error]:', err);
      const rawMsg = err instanceof Error ? err.message : String(err);
      const status = (err && typeof err === 'object' && 'status' in err) ? Number((err as Record<string, unknown>).status) : 0;
      let userFacingError = 'AI Pollution Assistant is temporarily unavailable. Please retry shortly.';

      if (rawMsg.includes('GEMINI_API_KEY')) {
        userFacingError = 'AI assistant is currently unavailable because GEMINI_API_KEY is not configured on the server. Please set GEMINI_API_KEY in Render environment settings.';
      } else if (status === 429 || rawMsg.includes('429') || rawMsg.toLowerCase().includes('quota') || rawMsg.toLowerCase().includes('rate limit')) {
        userFacingError = 'Gemini API quota or rate limit reached. Please wait a moment before asking again.';
      } else if (status === 503 || status === 504 || rawMsg.includes('503') || rawMsg.includes('504') || rawMsg.toLowerCase().includes('high demand') || rawMsg.toLowerCase().includes('capacity') || rawMsg.toLowerCase().includes('unavailable')) {
        userFacingError = 'Google Gemini service is experiencing high demand right now. Please retry in a few moments.';
      } else if (status === 401 || status === 403 || rawMsg.toLowerCase().includes('api key') || rawMsg.toLowerCase().includes('api_key') || rawMsg.toLowerCase().includes('permission denied')) {
        userFacingError = 'AI assistant authentication failed: Invalid Gemini API key. Please verify server environment variables.';
      } else if (status === 404 || (rawMsg.toLowerCase().includes('model') && (rawMsg.includes('404') || rawMsg.toLowerCase().includes('not found') || rawMsg.toLowerCase().includes('no longer available')))) {
        userFacingError = 'Configured Gemini model is unavailable or deprecated. Please verify GEMINI_MODEL.';
      } else if (rawMsg.includes('AI assistant')) {
        userFacingError = rawMsg;
      }

      res.status(503).json({
        error: userFacingError,
        code: 'AI_UNAVAILABLE',
      });
    }
  });

  // Phase 2: Personalized Safety Recommendations (Verified Auth + Server-Side Telemetry)
  app.post('/api/recommendations', requireAuth, limits.recommendations, limits.aiHourly, async (req: Request, res: Response) => {
    const body = req.body as {
      lat?: unknown;
      lng?: unknown;
      locationName?: unknown;
      locationPermitted?: unknown;
      safetyPreferences?: Partial<UserSafetyPreferencesPayload>;
    };

    const coords = parseValidCoords(body?.lat, body?.lng);
    if (!coords) {
      res.status(400).json({ error: 'Valid numeric lat and lng are required for recommendations.' });
      return;
    }

    // Coarsen coordinates & strip personal names before AI synthesis
    const coarseLat = Number(coords.lat.toFixed(2));
    const coarseLng = Number(coords.lng.toFixed(2));
    const publicAreaName = sanitizePublicAreaLabel(body?.locationName, coarseLat, coarseLng);

    const rawPrefs = body?.safetyPreferences || {};
    const safetyPreferences: UserSafetyPreferencesPayload = {
      commute_mode: ['walking', 'two_wheeler', 'car', 'public_transit', 'remote'].includes(
        String(rawPrefs.commute_mode)
      )
        ? (rawPrefs.commute_mode as UserSafetyPreferencesPayload['commute_mode'])
        : 'car',
      outdoor_exposure_window: ['minimal', 'moderate', 'extended'].includes(
        String(rawPrefs.outdoor_exposure_window)
      )
        ? (rawPrefs.outdoor_exposure_window as UserSafetyPreferencesPayload['outdoor_exposure_window'])
        : 'moderate',
      household_profile: ['general', 'children_elderly', 'extra_caution'].includes(
        String(rawPrefs.household_profile)
      )
        ? (rawPrefs.household_profile as UserSafetyPreferencesPayload['household_profile'])
        : 'general',
      preferred_activity: ['indoors', 'light_walk', 'exercise', 'commute'].includes(
        String(rawPrefs.preferred_activity)
      )
        ? (rawPrefs.preferred_activity as UserSafetyPreferencesPayload['preferred_activity'])
        : 'commute',
      forecast_alerts: rawPrefs.forecast_alerts !== false,
      visibility_alerts: rawPrefs.visibility_alerts !== false,
    };

    // A failed upstream lookup must degrade to the rules-based "data unavailable" guidance, not an
    // unhandled rejection.
    const [aqiRes, forecastRes, visibilityRes] = await Promise.all([
      getCurrentAirQualityCached(coarseLat, coarseLng, publicAreaName).catch(() => ({ data: undefined })),
      getAirQualityForecastCached(coarseLat, coarseLng, publicAreaName).catch(() => ({ data: undefined })),
      getVisibilityConditionsCached(coarseLat, coarseLng, publicAreaName).catch(() => null),
    ]);

    const recommendation = await generatePersonalizedRecommendations({
      report: aqiRes?.data || null,
      forecast: forecastRes?.data || null,
      visibility: visibilityRes || null,
      safetyPreferences,
      locationPermitted: Boolean(body?.locationPermitted),
    });

    res.json(recommendation);
  });

  // Phase 2: AI explanation for an alert. The client names only the trigger type and location;
  // every measurement is fetched and verified on the server, and unsupported alerts are rejected.
  app.post('/api/ai/alert-explain', requireAuth, limits.ai, limits.aiHourly, async (req: Request, res: Response) => {
    const validated = validateAlertExplainRequest(req.body);
    if ('error' in validated) {
      res.status(400).json({
        error: validated.error,
        code: 'INVALID_ALERT_PAYLOAD',
      });
      return;
    }

    const verified = await verifyAlertAgainstServerTelemetry(validated.data);
    if ('error' in verified) {
      res.status(verified.status).json({ error: verified.error, code: verified.code });
      return;
    }

    const result = await generateAlertExplanation(verified.data);
    res.json(result);
  });

  // Safe JSON error handler for malformed JSON bodies or unexpected internal errors
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.', code: 'INVALID_JSON' });
      return;
    }
    res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VayuSetu server running on http://0.0.0.0:${PORT}`);
  });
}

// Only start listening when executed directly (allows integration tests to import createApiApp cleanly)
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  void startServer();
}
