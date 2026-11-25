import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Compass,
  MapPin,
  Navigation,
  RefreshCw,
  Users,
} from 'lucide-react';
import {
  AirQualityForecast,
  AirQualityReport,
  AppNotification,
  AppRoute,
  Community,
  MonitoringStation,
  PersonalizedRecommendation,
  UserLocation,
  UserSafetyPreferences,
  VisibilityConditions,
} from '../types/domain';
import { categorizeAqi, formatReadingTimestamp } from '../utils/aqiCalculator';
import { VisibilityWarningCard } from './VisibilityWarningCard';
import { PersonalizedGuidanceCard } from './PersonalizedGuidanceCard';

interface DashboardViewProps {
  currentReport: AirQualityReport | null;
  loadingReport: boolean;
  reportError: string | null;
  forecast: AirQualityForecast | null;
  forecastLoading: boolean;
  visibility: VisibilityConditions | null;
  visibilityLoading: boolean;
  visibilityError: string | null;
  recommendation: PersonalizedRecommendation | null;
  recommendationLoading: boolean;
  recommendationError: string | null;
  safetyPrefs: UserSafetyPreferences;
  savingSafetyPrefs: boolean;
  locationPermitted: boolean;
  stations: MonitoringStation[];
  stationsSource: string;
  stationsMessage?: string;
  communities: Community[];
  memberLocations: UserLocation[];
  ownLocation: UserLocation | null;
  notifications: AppNotification[];
  userCity: string;
  onRefresh: () => void;
  onRetryVisibility: () => void;
  onRefreshRecommendation: () => void;
  onUpdateSafetyPrefs: (next: UserSafetyPreferences) => Promise<void>;
  onNavigate: (route: AppRoute) => void;
  onInspectStation: (station: MonitoringStation) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  currentReport,
  loadingReport,
  reportError,
  forecast,
  forecastLoading,
  visibility,
  visibilityLoading,
  visibilityError,
  recommendation,
  recommendationLoading,
  recommendationError,
  safetyPrefs,
  savingSafetyPrefs,
  locationPermitted,
  stations,
  stationsSource,
  stationsMessage,
  communities,
  memberLocations,
  ownLocation,
  notifications,
  userCity,
  onRefresh,
  onRetryVisibility,
  onRefreshRecommendation,
  onUpdateSafetyPrefs,
  onNavigate,
  onInspectStation,
}) => {
  const category = categorizeAqi(currentReport?.aqi ?? null, currentReport?.aqiIndexCode);
  const unreadAlerts = notifications.filter((n) => n.read_status === 'unread').slice(0, 3);
  const recentAlerts = unreadAlerts.length > 0 ? unreadAlerts : notifications.slice(0, 3);

  const pm25 = currentReport?.pollutants.find((p) => p.code === 'pm25');
  const pm10 = currentReport?.pollutants.find((p) => p.code === 'pm10');

  return (
    <div className="space-y-6">
      {/* Primary Environmental Focal Card + Connected Circle Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-8 bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 md:p-7 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div className="flex items-center gap-2 text-xs text-[#85877F]">
                <MapPin className="w-3.5 h-3.5 text-[#642D3D]" />
                <span className="font-medium text-[#302F2C]">
                  {currentReport?.locationName || userCity}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {currentReport
                    ? formatReadingTimestamp(currentReport.timestamp)
                    : reportError
                      ? 'Reading unavailable'
                      : 'Loading reading'}
                </span>
              </div>
              <button
                type="button"
                onClick={onRefresh}
                disabled={loadingReport}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#642D3D] hover:underline disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingReport ? 'animate-spin' : ''}`} />
                <span>Refresh Telemetry</span>
              </button>
            </div>

            {loadingReport && !currentReport ? (
              <div className="py-10 space-y-3">
                <div className="h-12 w-36 bg-[#DED7CA]/40 rounded-lg animate-pulse" />
                <div className="h-4 w-72 bg-[#DED7CA]/40 rounded-lg animate-pulse" />
              </div>
            ) : !currentReport || reportError ? (
              <div className="py-6 space-y-3">
                <p className="text-base font-medium text-[#302F2C]">
                  {reportError || 'Air quality data currently unavailable for this location.'}
                </p>
                <p className="text-xs text-[#85877F]">
                  No cached or simulated readings are substituted when environmental providers cannot be reached.
                </p>
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loadingReport}
                  className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingReport ? 'animate-spin' : ''}`} />
                  <span>Retry</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
                <div className="sm:col-span-5">
                  <p className="text-xs font-semibold text-[#642D3D] mb-1">
                    {currentReport.aqiDisplayName}{' '}
                    <span className="font-normal text-[#85877F]">({category.rangeLabel})</span>
                  </p>
                  <div className="flex items-baseline gap-3">
                    <span
                      className="text-6xl font-semibold tracking-tight tabular-nums"
                      style={{ color: category.textColor }}
                    >
                      {currentReport.aqi ?? '--'}
                    </span>
                    <div>
                      <p
                        className="text-lg font-semibold"
                        style={{ color: category.textColor }}
                      >
                        {currentReport.category || category.label}
                      </p>
                      <p className="text-xs text-[#85877F]">
                        {currentReport.dominantPollutant
                          ? `Dominant: ${currentReport.dominantPollutant}`
                          : 'Dominant pollutant unavailable'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="sm:col-span-7 sm:border-l sm:border-[#DED7CA] sm:pl-6 space-y-3">
                  <p className="text-sm text-[#302F2C] leading-relaxed">{category.summary}</p>
                  <div className="grid grid-cols-2 gap-4 pt-1">
                    <div>
                      <p className="text-xs text-[#85877F]">PM2.5</p>
                      <p className="text-base font-mono font-medium text-[#302F2C] tabular-nums">
                        {pm25?.value !== null && pm25?.value !== undefined
                          ? `${pm25.value} ${pm25.units || 'µg/m³'}`
                          : 'Unavailable'}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[#85877F]">PM10</p>
                      <p className="text-base font-mono font-medium text-[#302F2C] tabular-nums">
                        {pm10?.value !== null && pm10?.value !== undefined
                          ? `${pm10.value} ${pm10.units || 'µg/m³'}`
                          : 'Unavailable'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 pt-5 border-t border-[#DED7CA] flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-[#85877F]">
              Source:{' '}
              <span className="text-[#302F2C]">
                {currentReport?.source || (reportError ? 'Unavailable' : 'Connecting...')}
              </span>
              {currentReport?.measurementStatus && (
                <>
                  {' '}
                  ·{' '}
                  <span>
                    {currentReport.measurementStatus === 'measured'
                      ? 'Measured'
                      : currentReport.measurementStatus === 'estimated'
                        ? 'Estimated Model'
                        : 'Unavailable'}
                  </span>
                </>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('air-quality')}
                className="text-xs font-medium text-[#642D3D] hover:underline whitespace-nowrap"
              >
                72h Forecast &amp; Breakdown
              </button>
              <button
                type="button"
                onClick={() => onNavigate('navigation')}
                className="px-3.5 py-2 rounded-lg bg-[#F1E8D8] border border-[#DED7CA] text-xs font-medium text-[#302F2C] hover:border-[#642D3D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Navigation className="w-3.5 h-3.5 text-[#642D3D]" />
                <span>Smog-Aware Route</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('map')}
                className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Community Map</span>
              </button>
            </div>
          </div>
        </section>

        {/* Family & Location Sharing Summary */}
        <section className="lg:col-span-4 bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#302F2C]">Family Safety Circle</h2>
              <Users className="w-4 h-4 text-[#642D3D]" />
            </div>

            <div className="space-y-4">
              <div className="pb-3 border-b border-[#DED7CA]">
                <p className="text-xs text-[#85877F]">Your Location Sharing Status</p>
                <p
                  className={`text-sm font-medium mt-0.5 ${
                    ownLocation?.sharing_status === 'active'
                      ? 'text-[#66836B]'
                      : 'text-[#85877F]'
                  }`}
                >
                  {ownLocation?.sharing_status === 'active'
                    ? `Active · Shared with ${ownLocation.authorized_viewer_ids.length} member(s)`
                    : 'Off by default (private)'}
                </p>
              </div>

              <div>
                <p className="text-xs text-[#85877F] mb-2">
                  Connected Members Sharing Live ({memberLocations.length})
                </p>
                {memberLocations.length === 0 ? (
                  <p className="text-xs text-[#85877F] leading-relaxed">
                    {communities.length === 0
                      ? 'Create or join a family group to connect with trusted members.'
                      : 'No family members are currently broadcasting their live location.'}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {memberLocations.slice(0, 4).map((loc) => (
                      <li
                        key={loc.user_id}
                        className="flex items-center justify-between text-sm py-1"
                      >
                        <span className="font-medium text-[#302F2C] truncate">{loc.display_name}</span>
                        <span className="text-xs font-mono text-[#66836B] tabular-nums">
                          {loc.latitude.toFixed(2)}°N, {loc.longitude.toFixed(2)}°E
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('groups')}
            className="mt-5 w-full py-2.5 px-4 rounded-lg bg-[#F1E8D8] border border-[#DED7CA] text-xs font-medium text-[#302F2C] hover:border-[#642D3D]/50 transition-colors inline-flex items-center justify-center gap-1.5"
          >
            <span>Manage Groups ({communities.length})</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>
      </div>

      {/* Compact Predicted Forecast Outlook Bar */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <CalendarClock className="w-4 h-4 text-[#C18B4A] shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-semibold text-[#302F2C]">
              72-Hour Predicted Forecast Outlook{' '}
              <span className="text-[#C18B4A] font-medium">· Prediction (Not Measured)</span>
            </p>
            {forecastLoading && !forecast ? (
              <p className="text-xs text-[#85877F] mt-0.5">Loading forecast trajectory...</p>
            ) : forecast ? (
              <p className="text-xs text-[#85877F] mt-0.5 tabular-nums">
                Trend:{' '}
                <strong className="text-[#302F2C] capitalize">{forecast.trendDirection}</strong>
                {forecast.peakAqi !== null && (
                  <>
                    {' '}
                    · Peak up to{' '}
                    <strong className="font-mono text-[#642D3D]">
                      {forecast.peakAqi} ({forecast.aqiDisplayName})
                    </strong>
                    {forecast.peakTimestamp
                      ? ` near ${formatReadingTimestamp(forecast.peakTimestamp)}`
                      : ''}
                  </>
                )}{' '}
                · Source: {forecast.source}
              </p>
            ) : (
              <p className="text-xs text-[#85877F] mt-0.5">
                Forecast telemetry currently unavailable for this coordinate.
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('air-quality')}
          className="text-xs font-medium text-[#642D3D] hover:underline inline-flex items-center gap-1 self-start md:self-auto shrink-0"
        >
          <span>Open 72h Forecast Chart</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </section>

      {/* Personalized Recommendations + Weather Visibility Advisory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 flex flex-col [&>section]:flex-1">
          <PersonalizedGuidanceCard
            recommendation={recommendation}
            loading={recommendationLoading}
            error={recommendationError}
            safetyPrefs={safetyPrefs}
            locationPermitted={locationPermitted}
            savingPrefs={savingSafetyPrefs}
            onUpdateSafetyPrefs={onUpdateSafetyPrefs}
            onRefresh={onRefreshRecommendation}
            onNavigate={onNavigate}
          />
        </div>

        <div className="lg:col-span-5 flex flex-col [&>section]:flex-1">
          <VisibilityWarningCard
            visibility={visibility}
            loading={visibilityLoading}
            error={visibilityError}
            onRetry={onRetryVisibility}
          />
        </div>
      </div>

      {/* Recent Smart Pollution Alerts */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-[#302F2C]">Recent Pollution &amp; Fog Alerts</h2>
            <AlertTriangle className="w-4 h-4 text-[#C18B4A]" />
          </div>

          {recentAlerts.length === 0 ? (
            <p className="text-sm text-[#85877F] py-3">
              No active pollution or fog alerts recorded yet. Automated smart alerts trigger when live AQI, PM2.5 spikes, worsening forecasts, or low winter visibility cross safety thresholds.
            </p>
          ) : (
            <ul className="divide-y divide-[#DED7CA]">
              {recentAlerts.map((alert) => (
                <li key={alert.notification_id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-[#302F2C]">{alert.title}</p>
                      <p className="text-xs text-[#85877F] mt-0.5 line-clamp-2">
                        {alert.ai_explanation || alert.message}
                      </p>
                    </div>
                    <span className="text-xs text-[#85877F] shrink-0">
                      {alert.read_status === 'unread' ? 'Unread' : 'Read'}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('notifications')}
          className="mt-4 text-xs font-medium text-[#642D3D] hover:underline self-start"
        >
          View all smart alerts &amp; precautions →
        </button>
      </section>

      {/* Nearby Ground Monitoring Stations (Genuine Station Feed Only) */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#302F2C]">
              Nearby Ground Monitoring Stations
            </h2>
            <p className="text-xs text-[#85877F] mt-0.5">
              Source: {stationsSource}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('map')}
            className="text-xs font-medium text-[#642D3D] hover:underline self-start sm:self-auto"
          >
            Inspect any coordinates on map →
          </button>
        </div>

        {stations.length === 0 ? (
          <div className="rounded-xl bg-[#F1E8D8]/60 border border-[#DED7CA] p-5 text-xs text-[#85877F] leading-relaxed">
            {stationsMessage ||
              'No live monitoring station network feed is currently connected. Use the Interactive Map to inspect genuine coordinate-level AQI anywhere across India.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DED7CA] text-xs text-[#85877F]">
                  <th className="py-2.5 pr-4 font-medium">Station</th>
                  <th className="py-2.5 pr-4 font-medium">Region</th>
                  <th className="py-2.5 pr-4 font-medium text-right">PM2.5 (µg/m³)</th>
                  <th className="py-2.5 pr-4 font-medium text-right">PM10 (µg/m³)</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 pr-4 font-medium">Updated</th>
                  <th className="py-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DED7CA]/60 text-sm">
                {stations.map((st) => (
                  <tr key={st.id} className="hover:bg-[#F1E8D8]/40 transition-colors">
                    <td className="py-3 pr-4 font-medium text-[#302F2C]">
                      {st.name}
                      {st.city ? `, ${st.city}` : ''}
                    </td>
                    <td className="py-3 pr-4 text-xs text-[#85877F]">{st.region}</td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#302F2C]">
                      {st.pm25 ?? '--'}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#302F2C]">
                      {st.pm10 ?? '--'}
                    </td>
                    <td className="py-3 pr-4 text-xs font-medium text-[#66836B] capitalize">
                      {st.measurementStatus}
                    </td>
                    <td className="py-3 pr-4 text-xs text-[#85877F]">
                      {formatReadingTimestamp(st.timestamp)}
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectStation(st)}
                        className="text-xs font-medium text-[#642D3D] hover:underline whitespace-nowrap"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

