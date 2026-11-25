import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import { authFetch } from './apiClient';
import { aqiTier, effectiveAlertThreshold, highTierStart, normalizeAqiScale } from '../../shared/aqiScales';
import {
  AirQualityForecast,
  AirQualityReport,
  AppNotification,
  NotificationPreferences,
  NotificationType,
  UserSafetyPreferences,
  VisibilityConditions,
} from '../types/domain';
import { formatReadingTimestamp } from '../utils/aqiCalculator';

export function subscribeToNotifications(
  userId: string,
  onUpdate: (items: AppNotification[]) => void
): () => void {
  const q = query(collection(db, 'notifications'), where('user_id', '==', userId));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => d.data() as AppNotification);
      items.sort((a, b) => {
        const ta = (a.timestamp as { toMillis?: () => number })?.toMillis?.() ?? 0;
        const tb = (b.timestamp as { toMillis?: () => number })?.toMillis?.() ?? 0;
        return tb - ta;
      });
      onUpdate(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'notifications');
    }
  );
}

export async function createNotification(params: {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  aiExplanation?: string;
  locationName?: string;
  aqiValue?: number;
  aqiScale?: string;
  pollutantSummary?: string;
  provider?: string;
  readingTimestamp?: string;
  precautions?: string[];
  severity?: 'info' | 'moderate' | 'high' | 'severe';
  alertSignature?: string;
}): Promise<void> {
  const id = `notif_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const payload: Record<string, unknown> = {
    notification_id: id,
    user_id: params.userId,
    notification_type: params.type,
    title: params.title.slice(0, 120),
    message: params.message.slice(0, 600),
    read_status: 'unread',
    timestamp: serverTimestamp(),
  };

  if (params.aiExplanation && params.aiExplanation.trim()) {
    payload.ai_explanation = params.aiExplanation.trim().slice(0, 600);
  }
  if (params.locationName && params.locationName.trim()) {
    payload.location_name = params.locationName.trim().slice(0, 120);
  }
  if (typeof params.aqiValue === 'number' && Number.isFinite(params.aqiValue)) {
    payload.aqi_value = params.aqiValue;
  }
  if (params.aqiScale && params.aqiScale.trim()) {
    payload.aqi_scale = params.aqiScale.trim().slice(0, 80);
  }
  if (params.pollutantSummary && params.pollutantSummary.trim()) {
    payload.pollutant_summary = params.pollutantSummary.trim().slice(0, 180);
  }
  if (params.provider && params.provider.trim()) {
    payload.provider = params.provider.trim().slice(0, 120);
  }
  if (params.readingTimestamp && params.readingTimestamp.trim()) {
    payload.reading_timestamp = params.readingTimestamp.trim().slice(0, 64);
  }
  if (Array.isArray(params.precautions) && params.precautions.length > 0) {
    const cleaned = params.precautions
      .map((s) => String(s).trim().slice(0, 240))
      .filter((s) => s.length > 0)
      .slice(0, 5);
    if (cleaned.length > 0) {
      payload.precautions = cleaned;
    }
  }
  if (params.severity) {
    payload.severity = params.severity;
  }
  if (params.alertSignature && params.alertSignature.trim()) {
    payload.alert_signature = params.alertSignature.trim().slice(0, 120);
  }

  try {
    await setDoc(doc(db, 'notifications', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read_status: 'read',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

const NOTIFICATION_WRITE_BATCH_SIZE = 450;
const markAllReadInFlight = new Map<string, Promise<void>>();

export function markAllNotificationsRead(items: AppNotification[]): Promise<void> {
  const unreadById = new Map(
    items
      .filter((item) => item.read_status === 'unread')
      .map((item) => [item.notification_id, item] as const)
  );
  const unread = Array.from(unreadById.values());
  if (unread.length === 0) return Promise.resolve();

  const userId = unread[0].user_id;
  const inFlight = markAllReadInFlight.get(userId);
  if (inFlight) return inFlight;

  const operation = markUnreadNotificationsInBatches(unread);
  let trackedOperation: Promise<void>;
  trackedOperation = operation.finally(() => {
    if (markAllReadInFlight.get(userId) === trackedOperation) {
      markAllReadInFlight.delete(userId);
    }
  });
  markAllReadInFlight.set(userId, trackedOperation);
  return trackedOperation;
}

async function markUnreadNotificationsInBatches(unread: AppNotification[]): Promise<void> {
  try {
    for (let start = 0; start < unread.length; start += NOTIFICATION_WRITE_BATCH_SIZE) {
      const batch = writeBatch(db);
      for (const item of unread.slice(start, start + NOTIFICATION_WRITE_BATCH_SIZE)) {
        batch.update(doc(db, 'notifications', item.notification_id), { read_status: 'read' });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications');
  }
}

export async function removeNotification(notificationId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notifications', notificationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `notifications/${notificationId}`);
  }
}

// Session + persisted deduplication helpers
const evaluatedKeys = new Set<string>();
const ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

function hasRecentSignature(
  existingNotifications: AppNotification[],
  signature: string
): boolean {
  if (evaluatedKeys.has(signature)) return true;
  const now = Date.now();
  return existingNotifications.some((n) => {
    if (n.alert_signature !== signature) return false;
    const ms = (n.timestamp as { toMillis?: () => number })?.toMillis?.() ?? 0;
    return ms === 0 || now - ms < ALERT_COOLDOWN_MS;
  });
}

/**
 * Asks the server for an AI explanation of an alert. The server independently fetches and verifies
 * the telemetry for this location and rejects alerts it cannot confirm, so only the trigger type
 * and place are sent; measurements are never trusted from the client. On any failure the local
 * deterministic explanation is used instead.
 */
async function fetchAiAlertExplanation(params: {
  triggerType: 'high_aqi' | 'severe_warning' | 'pm25_spike' | 'forecast_warning' | 'low_visibility';
  latitude: number;
  longitude: number;
  locationName: string;
  fallbackExplanation: string;
}): Promise<string> {
  try {
    const res = await authFetch('/api/ai/alert-explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        triggerType: params.triggerType,
        lat: params.latitude,
        lng: params.longitude,
        locationHint: params.locationName,
      }),
    });
    if (!res.ok) return params.fallbackExplanation;
    const data = (await res.json()) as { explanation?: string };
    return data.explanation?.trim() || params.fallbackExplanation;
  } catch {
    return params.fallbackExplanation;
  }
}

function buildPollutantSummary(report: AirQualityReport): string {
  const pm25 = report.pollutants.find((p) => p.code === 'pm25');
  const pm10 = report.pollutants.find((p) => p.code === 'pm10');
  const parts: string[] = [];
  if (pm25?.value !== null && pm25?.value !== undefined) {
    parts.push(`PM2.5 ${pm25.value} ${pm25.units || 'µg/m³'}`);
  }
  if (pm10?.value !== null && pm10?.value !== undefined) {
    parts.push(`PM10 ${pm10.value} ${pm10.units || 'µg/m³'}`);
  }
  if (report.dominantPollutant) {
    parts.push(`Dominant: ${report.dominantPollutant}`);
  }
  return parts.join(' · ') || 'No pollutant concentration breakdown provided';
}

export async function evaluateAqiAlert(params: {
  userId: string;
  report: AirQualityReport;
  prefs: NotificationPreferences;
}): Promise<void> {
  await evaluatePhase2SmartAlerts({
    userId: params.userId,
    report: params.report,
    prefs: params.prefs,
    existingNotifications: [],
  });
}

export async function evaluatePhase2SmartAlerts(params: {
  userId: string;
  report: AirQualityReport | null;
  forecast?: AirQualityForecast | null;
  visibility?: VisibilityConditions | null;
  prefs: NotificationPreferences;
  safetyPrefs?: UserSafetyPreferences;
  existingNotifications: AppNotification[];
}): Promise<void> {
  const { userId, report, forecast, visibility, prefs, safetyPrefs, existingNotifications } = params;

  // 1. Live AQI Threshold / Severe rules. Index values mean different things on different scales, so
  // severity comes from the report's own scale; the inverted Universal AQI is skipped.
  const scale = normalizeAqiScale(report?.aqiIndexCode);
  const alertThreshold = effectiveAlertThreshold(prefs.aqi_threshold, scale);
  if (report && report.aqi !== null && scale !== 'uaqi') {
    const pollutantSummary = buildPollutantSummary(report);
    const bandBucket = Math.floor(report.aqi / 25);

    if (aqiTier(report.aqi, scale) === 'severe' && prefs.severe_warning) {
      const sig = `${userId}_${report.locationId}_severe_${bandBucket}`;
      if (!hasRecentSignature(existingNotifications, sig)) {
        evaluatedKeys.add(sig);
        const fallback = `${report.locationName} recorded ${report.category} air quality (${report.aqi} on ${report.aqiDisplayName}). Stay indoors with filtered air and postpone outdoor activity.`;
        const aiExplanation = await fetchAiAlertExplanation({
          triggerType: 'severe_warning',
          latitude: report.latitude,
          longitude: report.longitude,
          locationName: report.locationName,
          fallbackExplanation: fallback,
        });
        await createNotification({
          userId,
          type: 'severe_warning',
          title: `Severe Smog Alert · ${report.aqi} (${report.aqiDisplayName})`,
          message: aiExplanation,
          aiExplanation,
          locationName: report.locationName,
          aqiValue: report.aqi,
          aqiScale: report.aqiDisplayName,
          pollutantSummary,
          provider: report.source,
          readingTimestamp: report.timestamp,
          severity: 'severe',
          alertSignature: sig,
          precautions: [
            'Stay indoors and keep exterior windows sealed during peak smog.',
            'Use a tight-fitting N95/FFP2 respirator for unavoidable brief trips.',
            'Run indoor HEPA air purification if available.',
          ],
        });
      }
    } else if (report.aqi >= alertThreshold && prefs.high_aqi) {
      const sig = `${userId}_${report.locationId}_high_${bandBucket}`;
      if (!hasRecentSignature(existingNotifications, sig)) {
        evaluatedKeys.add(sig);
        const fallback = `Air quality at ${report.locationName} reached ${report.aqi} (${report.category}, ${report.aqiDisplayName}), exceeding your ${alertThreshold} threshold.`;
        const aiExplanation = await fetchAiAlertExplanation({
          triggerType: 'high_aqi',
          latitude: report.latitude,
          longitude: report.longitude,
          locationName: report.locationName,
          fallbackExplanation: fallback,
        });
        await createNotification({
          userId,
          type: 'high_aqi',
          title: `High AQI Alert · ${report.aqi} (${report.aqiDisplayName})`,
          message: aiExplanation,
          aiExplanation,
          locationName: report.locationName,
          aqiValue: report.aqi,
          aqiScale: report.aqiDisplayName,
          pollutantSummary,
          provider: report.source,
          readingTimestamp: report.timestamp,
          severity: ['high', 'severe'].includes(aqiTier(report.aqi, scale)) ? 'high' : 'moderate',
          alertSignature: sig,
          precautions: [
            'Shift prolonged outdoor errands to mid-afternoon windows when dispersion improves.',
            'Wear an N95 mask near heavy traffic junctions.',
          ],
        });
      }
    }

  }

  // PM2.5 spike check. A concentration in µg/m³ does not depend on the AQI scale, so it also applies when
  // the index is inverted (Universal AQI) or missing. It is skipped only when the AQI alert above
  // already covers the situation.
  if (report) {
    const pollutantSummary = buildPollutantSummary(report);
    const pm25 = report.pollutants.find((p) => p.code === 'pm25')?.value ?? null;
    const aqiAlertCovers = report.aqi !== null && scale !== 'uaqi' && report.aqi >= alertThreshold;
    if (pm25 !== null && pm25 >= 150 && prefs.high_aqi && !aqiAlertCovers) {
      const pmBucket = Math.floor(pm25 / 30);
      const sig = `${userId}_${report.locationId}_pm25_${pmBucket}`;
      if (!hasRecentSignature(existingNotifications, sig)) {
        evaluatedKeys.add(sig);
        const fallback = `Fine particulate concentration (PM2.5) reached ${pm25} µg/m³ in ${report.locationName}. Fine particles penetrate deep indoors during stagnant winter winds.`;
        const aiExplanation = await fetchAiAlertExplanation({
          triggerType: 'pm25_spike',
          latitude: report.latitude,
          longitude: report.longitude,
          locationName: report.locationName,
          fallbackExplanation: fallback,
        });
        await createNotification({
          userId,
          type: 'pm25_spike',
          title: `PM2.5 Spike · ${pm25} µg/m³`,
          message: aiExplanation,
          aiExplanation,
          locationName: report.locationName,
          aqiValue: report.aqi ?? undefined,
          aqiScale: report.aqiDisplayName,
          pollutantSummary,
          provider: report.source,
          readingTimestamp: report.timestamp,
          severity: pm25 >= 250 ? 'severe' : 'high',
          alertSignature: sig,
          precautions: [
            'Avoid morning or late-evening outdoor exertion along arterial roads.',
            'Use N95 filtration outdoors and seal bedroom drafts overnight.',
          ],
        });
      }
    }
  }

  // 2. Worsening Pollution Forecast trigger (prediction)
  const forecastEnabled = safetyPrefs ? safetyPrefs.forecast_alerts : true;
  const forecastScale = normalizeAqiScale(forecast?.aqiIndexCode);
  if (
    forecast &&
    forecastEnabled &&
    forecastScale !== 'uaqi' &&
    forecast.trendDirection === 'worsening' &&
    forecast.peakAqi !== null &&
    forecast.peakAqi >= Math.max(highTierStart(forecastScale), effectiveAlertThreshold(prefs.aqi_threshold, forecastScale))
  ) {
    const peakBucket = Math.floor(forecast.peakAqi / 30);
    const sig = `${userId}_${forecast.locationName.slice(0, 32)}_fc_${peakBucket}`;
    if (!hasRecentSignature(existingNotifications, sig)) {
      evaluatedKeys.add(sig);
      const peakWhen = forecast.peakTimestamp
        ? formatReadingTimestamp(forecast.peakTimestamp)
        : 'upcoming hours';
      const fallback = `Predicted forecast indicates worsening pollution in ${forecast.locationName}, reaching up to ${forecast.peakAqi} (${forecast.aqiDisplayName}) around ${peakWhen}.`;
      const aiExplanation = await fetchAiAlertExplanation({
        triggerType: 'forecast_warning',
        latitude: forecast.latitude,
        longitude: forecast.longitude,
        locationName: forecast.locationName,
        fallbackExplanation: fallback,
      });
      await createNotification({
        userId,
        type: 'forecast_warning',
        title: `Worsening Smog Forecast · Peak ${forecast.peakAqi}`,
        message: aiExplanation,
        aiExplanation,
        locationName: forecast.locationName,
        aqiValue: forecast.peakAqi,
        aqiScale: `${forecast.aqiDisplayName} (Predicted Forecast)`,
        pollutantSummary: `Predicted peak near ${peakWhen}`,
        provider: forecast.source,
        readingTimestamp: forecast.updatedAt,
        severity: aqiTier(forecast.peakAqi, forecastScale) === 'severe' ? 'severe' : 'high',
        alertSignature: sig,
        precautions: [
          'Complete unavoidable outdoor travel before predicted evening stagnation.',
          'Check visibility and route exposure before commuting.',
        ],
      });
    }
  }

  // 3. Low Visibility / Winter Fog trigger (< 1000 m)
  const visibilityEnabled = safetyPrefs ? safetyPrefs.visibility_alerts : true;
  if (visibility && visibilityEnabled && visibility.visibilityMeters < 1000) {
    const visBucket = Math.floor(visibility.visibilityMeters / 200);
    const sig = `${userId}_${visibility.locationName.slice(0, 32)}_vis_${visBucket}`;
    if (!hasRecentSignature(existingNotifications, sig)) {
      evaluatedKeys.add(sig);
      const fallback = `${visibility.levelLabel} reported in ${visibility.locationName} with ${visibility.visibilityMeters} m (${visibility.visibilityKm} km) visibility. ${visibility.travelAdvisory}`;
      const aiExplanation = await fetchAiAlertExplanation({
        triggerType: 'low_visibility',
        latitude: visibility.latitude,
        longitude: visibility.longitude,
        locationName: visibility.locationName,
        fallbackExplanation: fallback,
      });
      await createNotification({
        userId,
        type: 'low_visibility',
        title: `${visibility.levelLabel} · ${visibility.visibilityMeters} m Visibility`,
        message: aiExplanation,
        aiExplanation,
        locationName: visibility.locationName,
        aqiScale: `${visibility.observationKind === 'observed' ? 'Observed' : 'Current Model'} Visibility`,
        pollutantSummary: `${visibility.visibilityMeters} m (${visibility.visibilityKm} km)`,
        provider: visibility.source,
        readingTimestamp: visibility.timestamp,
        severity: visibility.visibilityMeters < 200 ? 'severe' : 'high',
        alertSignature: sig,
        precautions: [
          'Use low-beam headlights and fog lamps; avoid high beams which reflect off fog.',
          'Increase following distance and allow extra winter travel margin.',
        ],
      });
    }
  }
}

