import React, { useState } from 'react';
import { CloudFog, Eye, Info, RefreshCw } from 'lucide-react';
import { VisibilityConditions } from '../types/domain';
import { formatReadingTimestamp } from '../utils/aqiCalculator';

interface VisibilityWarningCardProps {
  visibility: VisibilityConditions | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  compact?: boolean;
}

export const VisibilityWarningCard: React.FC<VisibilityWarningCardProps> = ({
  visibility,
  loading,
  error,
  onRetry,
  compact = false,
}) => {
  const [showThresholds, setShowThresholds] = useState(false);

  const severityColor =
    visibility?.severity === 'severe'
      ? '#B63838'
      : visibility?.severity === 'high'
        ? '#C18B4A'
        : visibility?.severity === 'moderate'
          ? '#A8793A'
          : '#66836B';

  const observationBadge =
    visibility?.observationKind === 'observed'
      ? 'Observed Weather'
      : 'Current Weather Model';

  return (
    <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 flex flex-col justify-between">
      <div>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            {visibility && visibility.visibilityMeters < 1000 ? (
              <CloudFog className="w-4 h-4 shrink-0" style={{ color: severityColor }} />
            ) : (
              <Eye className="w-4 h-4 text-[#642D3D] shrink-0" />
            )}
            <div>
              <h2 className="text-base font-semibold text-[#302F2C]">
                Winter Fog &amp; Visibility Advisory
              </h2>
              <p className="text-xs text-[#85877F]">
                Weather telemetry only (never estimated from AQI)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowThresholds((v) => !v)}
            className="text-xs text-[#642D3D] hover:underline inline-flex items-center gap-1 shrink-0"
          >
            <Info className="w-3.5 h-3.5" />
            <span>{showThresholds ? 'Hide Scale' : 'Fog Scale'}</span>
          </button>
        </div>

        {loading && !visibility ? (
          <div className="py-6 space-y-2.5">
            <div className="h-9 w-36 bg-[#DED7CA]/40 rounded-lg animate-pulse" />
            <div className="h-4 w-full bg-[#DED7CA]/40 rounded-lg animate-pulse" />
          </div>
        ) : !visibility || error ? (
          <div className="py-4 space-y-3">
            <p className="text-sm font-medium text-[#302F2C]">
              {error || 'Visibility data is currently unavailable for this location.'}
            </p>
            <p className="text-xs text-[#85877F]">
              VayuSetu never infers road visibility from PM2.5 or AQI readings when weather telemetry is unreachable.
            </p>
            <button
              type="button"
              onClick={onRetry}
              disabled={loading}
              className="px-3.5 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Retry Visibility</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <p className="text-xs text-[#85877F]">
                  {visibility.locationName} · {observationBadge}
                </p>
                <div className="flex items-baseline gap-2.5 mt-1">
                  <span
                    className="text-4xl font-semibold tracking-tight tabular-nums"
                    style={{ color: severityColor }}
                  >
                    {visibility.visibilityKm} km
                  </span>
                  <span className="text-xs font-mono text-[#85877F] tabular-nums">
                    ({visibility.visibilityMeters.toLocaleString('en-IN')} m)
                  </span>
                </div>
              </div>

              <div className="text-left sm:text-right">
                <p className="text-sm font-semibold" style={{ color: severityColor }}>
                  {visibility.levelLabel}
                </p>
                <p className="text-xs text-[#85877F]">{visibility.weatherConditionText}</p>
              </div>
            </div>

            {!compact && (
              <div className="grid grid-cols-3 gap-3 py-3 border-y border-[#DED7CA] text-xs tabular-nums">
                <div>
                  <span className="text-[#85877F] block">Temperature</span>
                  <span className="font-mono font-medium text-[#302F2C]">
                    {visibility.temperatureC !== null ? `${visibility.temperatureC}°C` : '--'}
                  </span>
                </div>
                <div>
                  <span className="text-[#85877F] block">Humidity</span>
                  <span className="font-mono font-medium text-[#302F2C]">
                    {visibility.relativeHumidity !== null ? `${visibility.relativeHumidity}%` : '--'}
                  </span>
                </div>
                <div>
                  <span className="text-[#85877F] block">Wind</span>
                  <span className="font-mono font-medium text-[#302F2C]">
                    {visibility.windSpeedKmh !== null ? `${visibility.windSpeedKmh} km/h` : '--'}
                  </span>
                </div>
              </div>
            )}

            <p className="text-sm text-[#302F2C] leading-relaxed">{visibility.travelAdvisory}</p>

            {visibility.upcomingLowVisibilityWindow && (
              <p className="text-xs font-medium text-[#C18B4A] pt-1">
                Forecast warning (Prediction): {visibility.upcomingLowVisibilityWindow.levelLabel} (
                {visibility.upcomingLowVisibilityWindow.visibilityMeters} m) expected around{' '}
                {formatReadingTimestamp(visibility.upcomingLowVisibilityWindow.timestamp)}.
              </p>
            )}

            {showThresholds && (
              <div className="pt-3 border-t border-[#DED7CA] space-y-1.5 text-xs">
                <p className="font-semibold text-[#302F2C]">
                  Documented WMO / IMD Winter Visibility Thresholds
                </p>
                {visibility.thresholdsDocumented.map((t) => (
                  <div
                    key={t.level}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-1 border-b border-[#DED7CA]/60 last:border-b-0"
                  >
                    <span className="font-mono font-medium text-[#642D3D]">{t.rangeLabel}</span>
                    <span className="text-[#85877F]">{t.meaning}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {visibility && !error && (
        <div className="mt-4 pt-3 border-t border-[#DED7CA] flex flex-wrap items-center justify-between gap-2 text-xs text-[#85877F]">
          <span>
            Source: {visibility.source} · {formatReadingTimestamp(visibility.timestamp)}
          </span>
          <button
            type="button"
            onClick={onRetry}
            disabled={loading}
            className="font-medium text-[#642D3D] hover:underline disabled:opacity-50"
          >
            {loading ? 'Updating...' : 'Refresh'}
          </button>
        </div>
      )}
    </section>
  );
};
