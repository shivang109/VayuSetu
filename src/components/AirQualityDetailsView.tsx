import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, RefreshCw, ShieldCheck, TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { auth } from '../firebase/config';
import { subscribeToPm25History24h } from '../services/environmentalService';
import {
  AirQualityForecast,
  AirQualityReport,
  MonitoringStation,
  Pm25TrendPoint,
} from '../types/domain';
import { categorizeAqi, formatReadingTimestamp } from '../utils/aqiCalculator';

interface AirQualityDetailsViewProps {
  report: AirQualityReport | null;
  loading: boolean;
  reportError: string | null;
  forecast: AirQualityForecast | null;
  forecastLoading: boolean;
  forecastError: string | null;
  stations: MonitoringStation[];
  onRefresh: () => void;
  onRetryForecast: () => void;
  onSelectStation: (station: MonitoringStation) => void;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: Pm25TrendPoint }>;
}

const Pm25Tooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;

  return (
    <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-xl px-3.5 py-2.5 shadow-sm text-xs">
      <p className="font-medium text-[#302F2C] mb-1">{point.fullTimeLabel}</p>
      <div className="space-y-0.5 tabular-nums">
        <p className="text-[#642D3D] font-mono font-semibold">
          PM2.5: {point.pm25} µg/m³
        </p>
        <p className="text-[#302F2C]">AQI: {point.aqi}</p>
        <p className="text-[#85877F]">{point.source}</p>
      </div>
    </div>
  );
};

interface ForecastChartRow {
  timestamp: string;
  shortLabel: string;
  fullLabel: string;
  aqi: number | null;
  pm25: number | null;
  category: string;
  dominantPollutant: string | null;
}

const ForecastTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ payload: ForecastChartRow }>;
  scaleLabel: string;
}> = ({ active, payload, scaleLabel }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;

  return (
    <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-xl px-3.5 py-2.5 shadow-sm text-xs">
      <p className="text-[11px] font-semibold text-[#C18B4A] mb-0.5">PREDICTED FORECAST</p>
      <p className="font-medium text-[#302F2C] mb-1">{point.fullLabel}</p>
      <div className="space-y-0.5 tabular-nums">
        {point.aqi !== null && (
          <p className="text-[#642D3D] font-mono font-semibold">
            Predicted AQI: {point.aqi} ({scaleLabel})
          </p>
        )}
        {point.pm25 !== null && (
          <p className="text-[#302F2C] font-mono">Predicted PM2.5: {point.pm25} µg/m³</p>
        )}
        <p className="text-[#85877F]">{point.category}</p>
      </div>
    </div>
  );
};

export const AirQualityDetailsView: React.FC<AirQualityDetailsViewProps> = ({
  report,
  loading,
  reportError,
  forecast,
  forecastLoading,
  forecastError,
  stations,
  onRefresh,
  onRetryForecast,
  onSelectStation,
}) => {
  const category = categorizeAqi(report?.aqi ?? null, report?.aqiIndexCode);
  const [trendPoints, setTrendPoints] = useState<Pm25TrendPoint[]>([]);
  const [trendLoading, setTrendLoading] = useState(false);
  const [trendError, setTrendError] = useState<string | null>(null);
  const [forecastMetric, setForecastMetric] = useState<'aqi' | 'pm25'>('aqi');

  const reportLat = report?.latitude;
  const reportLng = report?.longitude;

  useEffect(() => {
    if (
      typeof reportLat !== 'number' ||
      typeof reportLng !== 'number' ||
      !Number.isFinite(reportLat) ||
      !Number.isFinite(reportLng) ||
      !auth.currentUser?.emailVerified
    ) {
      setTrendPoints([]);
      setTrendLoading(false);
      return;
    }

    setTrendLoading(true);
    setTrendError(null);

    const unsubscribe = subscribeToPm25History24h(
      reportLat,
      reportLng,
      (points) => {
        setTrendPoints(points);
        setTrendLoading(false);
      },
      (errMessage) => {
        setTrendError(errMessage);
        setTrendLoading(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [reportLat, reportLng]);

  const trendStats = useMemo(() => {
    if (trendPoints.length === 0) return null;
    let min = trendPoints[0].pm25;
    let max = trendPoints[0].pm25;
    for (const p of trendPoints) {
      if (p.pm25 < min) min = p.pm25;
      if (p.pm25 > max) max = p.pm25;
    }
    const latest = trendPoints[trendPoints.length - 1].pm25;
    return { min, max, latest, count: trendPoints.length };
  }, [trendPoints]);

  const forecastRows: ForecastChartRow[] = useMemo(() => {
    if (!forecast) return [];
    return forecast.hourlyPoints.map((pt) => {
      let shortLabel = '';
      let fullLabel = pt.timestamp;
      try {
        const d = new Date(pt.timestamp);
        shortLabel = new Intl.DateTimeFormat('en-IN', {
          weekday: 'short',
          hour: '2-digit',
          hour12: false,
        }).format(d);
        fullLabel = formatReadingTimestamp(pt.timestamp);
      } catch {
        shortLabel = pt.timestamp.slice(11, 16);
      }
      return {
        timestamp: pt.timestamp,
        shortLabel,
        fullLabel,
        aqi: pt.aqi,
        pm25: pt.pm25,
        category: pt.category,
        dominantPollutant: pt.dominantPollutant,
      };
    });
  }, [forecast]);

  if (!loading && (!report || reportError)) {
    return (
      <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-8 text-center space-y-4">
        <p className="text-lg font-semibold text-[#302F2C]">
          {reportError || 'Air quality data currently unavailable for this location.'}
        </p>
        <p className="text-sm text-[#85877F] max-w-md mx-auto">
          Unable to retrieve current readings from configured environmental data providers. No simulated fallback readings are shown.
        </p>
        <button
          type="button"
          onClick={onRefresh}
          className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Location Switcher & Refresh */}
      <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[#85877F]">Selected Monitoring Location</p>
          <h2 className="text-xl font-semibold text-[#302F2C]">
            {report?.locationName || 'Loading location...'}
          </h2>
          <p className="text-xs text-[#85877F] mt-1">
            Source: {report?.source || '--'} · Updated{' '}
            {report ? formatReadingTimestamp(report.timestamp) : '--'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {stations.length > 0 && (
            <select
              aria-label="Switch monitoring station"
              onChange={(e) => {
                const found = stations.find((s) => s.id === e.target.value);
                if (found) onSelectStation(found);
              }}
              defaultValue=""
              className="px-3.5 py-2 rounded-lg bg-[#F1E8D8] border border-[#DED7CA] text-xs font-medium text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
            >
              <option value="" disabled>
                Switch Monitoring Station...
              </option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.city ? `, ${s.city}` : ''}
                  {s.pm25 !== null ? ` (${s.pm25} µg/m³ PM2.5)` : ''}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Summary Banner */}
      <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 md:p-7 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
        <div className="md:col-span-4">
          <p className="text-xs font-semibold text-[#642D3D] mb-1">
            {report?.aqiDisplayName || 'Air Quality Index'}
          </p>
          <div className="flex items-baseline gap-3">
            <span
              className="text-6xl font-semibold tabular-nums"
              style={{ color: category.textColor }}
            >
              {report?.aqi ?? '--'}
            </span>
            <div>
              <p className="text-lg font-semibold" style={{ color: category.textColor }}>
                {report?.category || category.label}
              </p>
              <p className="text-xs text-[#85877F]">
                Band {category.rangeLabel} ·{' '}
                {report?.measurementStatus === 'measured'
                  ? 'Measured'
                  : report?.measurementStatus === 'estimated'
                    ? 'Estimated Model'
                    : 'Unavailable'}
              </p>
            </div>
          </div>
        </div>

        <div className="md:col-span-8 md:border-l md:border-[#DED7CA] md:pl-6 space-y-2">
          <p className="text-sm text-[#302F2C] leading-relaxed">{category.summary}</p>
          {report?.fallbackReason && (
            <p className="text-xs text-[#C18B4A]">{report.fallbackReason}</p>
          )}
        </div>
      </div>

      {/* 24-Hour PM2.5 Trend from Cached Firestore Snapshots */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div>
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#642D3D]" />
              <h3 className="text-base font-semibold text-[#302F2C]">
                24-Hour PM2.5 Trend
              </h3>
            </div>
            <p className="text-xs text-[#85877F] mt-1">
              Server-persisted Firestore snapshots recorded for this coordinate over the past 24 hours
            </p>
          </div>

          {trendStats && (
            <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
              <div>
                <span className="text-[#85877F]">Latest </span>
                <span className="font-mono font-semibold text-[#642D3D]">
                  {trendStats.latest} µg/m³
                </span>
              </div>
              <div>
                <span className="text-[#85877F]">24h Range </span>
                <span className="font-mono font-semibold text-[#302F2C]">
                  {trendStats.min}–{trendStats.max} µg/m³
                </span>
              </div>
              <div className="text-[#85877F]">
                {trendStats.count} {trendStats.count === 1 ? 'snapshot' : 'snapshots'}
              </div>
            </div>
          )}
        </div>

        {trendLoading ? (
          <div className="h-[280px] flex items-center justify-center text-xs text-[#85877F]">
            Loading 24-hour cached snapshots...
          </div>
        ) : trendError ? (
          <div className="h-[280px] flex flex-col items-center justify-center text-center px-4">
            <p className="text-sm font-medium text-[#B63838]">{trendError}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="mt-3 px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors"
            >
              Retry
            </button>
          </div>
        ) : trendPoints.length === 0 ? (
          <div className="h-[280px] rounded-xl bg-[#F1E8D8]/60 border border-[#DED7CA] flex flex-col items-center justify-center text-center px-6">
            <p className="text-sm font-medium text-[#302F2C]">
              No cached PM2.5 snapshots recorded in the past 24 hours
            </p>
            <p className="text-xs text-[#85877F] mt-1.5 max-w-md">
              Genuine readings retrieved for this coordinate are saved automatically to build your 24-hour PM2.5 trend line.
            </p>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="mt-4 px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Record Snapshot Now</span>
            </button>
          </div>
        ) : (
          <div>
            <div className="w-full min-w-0 h-[280px]">
              <ResponsiveContainer width="100%" height={280}>
                <LineChart
                  data={trendPoints}
                  margin={{ top: 12, right: 16, left: 0, bottom: 8 }}
                >
                  <CartesianGrid stroke="#DED7CA" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="timeLabel"
                    stroke="#85877F"
                    tick={{ fill: '#85877F', fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: '#DED7CA' }}
                    minTickGap={24}
                  />
                  <YAxis
                    stroke="#85877F"
                    tick={{ fill: '#85877F', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={44}
                    domain={[0, (dataMax: number) => Math.max(80, Math.ceil(dataMax * 1.15))]}
                  />
                  <Tooltip content={<Pm25Tooltip />} />
                  <ReferenceLine
                    y={60}
                    stroke="#66836B"
                    strokeDasharray="4 4"
                    label={{
                      value: 'CPCB 24h Standard (60 µg/m³)',
                      position: 'insideTopRight',
                      fill: '#66836B',
                      fontSize: 11,
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="pm25"
                    name="PM2.5"
                    stroke="#642D3D"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: '#FAF7F0', stroke: '#642D3D', strokeWidth: 2 }}
                    activeDot={{ r: 5.5, fill: '#642D3D', stroke: '#FAF7F0', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            {trendPoints.length === 1 && (
              <p className="text-xs text-[#85877F] mt-3">
                One snapshot recorded in the past 24 hours. Refresh or check back later to plot the
                continuous trend line.
              </p>
            )}
          </div>
        )}
      </section>

      {/* 72-Hour Predicted Pollution Forecast */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#C18B4A]" />
              <h3 className="text-base font-semibold text-[#302F2C]">
                72-Hour Pollution Risk Forecast
              </h3>
              <span className="text-xs font-semibold text-[#C18B4A]">
                · PREDICTED FORECAST (NOT MEASURED)
              </span>
            </div>
            {forecast && (
              <p className="text-xs text-[#85877F] mt-1">
                Provider: {forecast.source} · Generated {formatReadingTimestamp(forecast.updatedAt)} · Window{' '}
                {formatReadingTimestamp(forecast.forecastStart)} to{' '}
                {formatReadingTimestamp(forecast.forecastEnd)}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            {forecast && (
              <div className="flex p-0.5 rounded-lg bg-[#F1E8D8] border border-[#DED7CA] text-xs">
                <button
                  type="button"
                  onClick={() => setForecastMetric('aqi')}
                  className={`px-3 py-1 rounded-md font-medium transition-colors ${
                    forecastMetric === 'aqi'
                      ? 'bg-[#642D3D] text-[#FAF7F0]'
                      : 'text-[#85877F] hover:text-[#302F2C]'
                  }`}
                >
                  Predicted AQI
                </button>
                <button
                  type="button"
                  onClick={() => setForecastMetric('pm25')}
                  className={`px-3 py-1 rounded-md font-medium transition-colors ${
                    forecastMetric === 'pm25'
                      ? 'bg-[#642D3D] text-[#FAF7F0]'
                      : 'text-[#85877F] hover:text-[#302F2C]'
                  }`}
                >
                  Predicted PM2.5
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onRetryForecast}
              disabled={forecastLoading}
              className="px-3 py-1.5 rounded-lg border border-[#DED7CA] text-xs font-medium text-[#642D3D] hover:bg-[#F1E8D8] disabled:opacity-50 inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${forecastLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {forecastLoading && !forecast ? (
          <div className="h-[260px] flex items-center justify-center text-xs text-[#85877F]">
            Loading predicted hourly air quality forecast...
          </div>
        ) : forecastError || !forecast || forecastRows.length === 0 ? (
          <div className="rounded-xl bg-[#F1E8D8]/60 border border-[#DED7CA] p-6 text-center space-y-3">
            <p className="text-sm font-medium text-[#302F2C]">
              {forecastError || 'Pollution forecast data currently unavailable for this location.'}
            </p>
            <p className="text-xs text-[#85877F]">
              VayuSetu never fabricates future pollution numbers when forecast providers are unreachable.
            </p>
            <button
              type="button"
              onClick={onRetryForecast}
              className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Forecast</span>
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-3 border-y border-[#DED7CA] text-xs tabular-nums">
              <div>
                <span className="text-[#85877F] block">Predicted Trend</span>
                <span
                  className={`text-sm font-semibold capitalize ${
                    forecast.trendDirection === 'worsening'
                      ? 'text-[#B63838]'
                      : forecast.trendDirection === 'improving'
                        ? 'text-[#66836B]'
                        : 'text-[#302F2C]'
                  }`}
                >
                  {forecast.trendDirection}
                </span>
              </div>
              <div>
                <span className="text-[#85877F] block">Predicted Peak AQI</span>
                <span className="text-sm font-mono font-semibold text-[#302F2C]">
                  {forecast.peakAqi !== null
                    ? `${forecast.peakAqi} (${forecast.aqiDisplayName})`
                    : 'Unavailable'}
                </span>
              </div>
              <div>
                <span className="text-[#85877F] block">Peak Expected Near</span>
                <span className="text-sm font-medium text-[#302F2C]">
                  {forecast.peakTimestamp
                    ? formatReadingTimestamp(forecast.peakTimestamp)
                    : 'Unavailable'}
                </span>
              </div>
            </div>

            <div className="w-full min-w-0 h-[260px]">
              <ResponsiveContainer width="100%" height={260}>
                <AreaChart
                  data={forecastRows}
                  margin={{ top: 12, right: 16, left: 0, bottom: 8 }}
                >
                  <CartesianGrid stroke="#DED7CA" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    stroke="#85877F"
                    tick={{ fill: '#85877F', fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: '#DED7CA' }}
                    minTickGap={34}
                  />
                  <YAxis
                    stroke="#85877F"
                    tick={{ fill: '#85877F', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={44}
                  />
                  <Tooltip
                    content={<ForecastTooltip scaleLabel={forecast.aqiDisplayName} />}
                  />
                  <Area
                    type="monotone"
                    dataKey={forecastMetric}
                    name={forecastMetric === 'aqi' ? 'Predicted AQI' : 'Predicted PM2.5'}
                    stroke="#C18B4A"
                    strokeDasharray="5 3"
                    strokeWidth={2}
                    fill="#C18B4A"
                    fillOpacity={0.14}
                    isAnimationActive={false}
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {forecast.dailySummaries.length > 0 && (
              <div className="overflow-x-auto pt-2">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#DED7CA] text-xs text-[#85877F]">
                      <th className="py-2 pr-4 font-medium">Forecast Day</th>
                      <th className="py-2 pr-4 font-medium">Expected Band</th>
                      <th className="py-2 pr-4 font-medium text-right">AQI Range</th>
                      <th className="py-2 pr-4 font-medium text-right">Avg AQI</th>
                      <th className="py-2 font-medium text-right">Peak PM2.5</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DED7CA]/60 text-xs tabular-nums">
                    {forecast.dailySummaries.map((day) => (
                      <tr key={day.dateKey}>
                        <td className="py-2.5 pr-4 font-medium text-[#302F2C]">{day.dayLabel}</td>
                        <td className="py-2.5 pr-4 text-[#85877F]">{day.dominantCategory}</td>
                        <td className="py-2.5 pr-4 text-right font-mono text-[#302F2C]">
                          {day.minAqi ?? '--'}–{day.maxAqi ?? '--'}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono font-semibold text-[#642D3D]">
                          {day.avgAqi ?? '--'}
                        </td>
                        <td className="py-2.5 text-right font-mono text-[#302F2C]">
                          {day.peakPm25 !== null ? `${day.peakPm25} µg/m³` : '--'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      {/* 6 Pollutant Grid — Distinguishing Measured vs Estimated vs Unavailable */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold text-[#302F2C]">Pollutant Concentrations</h3>
          <span className="text-xs text-[#85877F]">
            Only provider-supported parameters are displayed
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(report?.pollutants || []).map((p) => (
            <div
              key={p.code}
              className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-5 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-sm font-semibold text-[#302F2C]">{p.displayName}</span>
                  <span
                    className={`text-xs font-medium ${
                      p.measurementStatus === 'measured'
                        ? 'text-[#66836B]'
                        : p.measurementStatus === 'estimated'
                          ? 'text-[#C18B4A]'
                          : 'text-[#85877F]'
                    }`}
                  >
                    {p.measurementStatus === 'measured'
                      ? 'Measured'
                      : p.measurementStatus === 'estimated'
                        ? 'Estimated'
                        : 'Unavailable'}
                  </span>
                </div>
                <p className="text-xs text-[#85877F] mb-3">{p.fullName}</p>
              </div>

              <div>
                <p className="text-2xl font-mono font-semibold text-[#302F2C] tabular-nums">
                  {p.value !== null ? p.value : '--'}
                  {p.value !== null && p.units && (
                    <span className="text-xs font-sans font-normal text-[#85877F] ml-1.5">
                      {p.units}
                    </span>
                  )}
                </p>
                {p.sources && (
                  <p className="text-xs text-[#85877F] mt-2 line-clamp-2">{p.sources}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Health Recommendations */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <ShieldCheck className="w-4 h-4 text-[#66836B]" />
          <h3 className="text-base font-semibold text-[#302F2C]">
            Pollution Health &amp; Safety Recommendations
          </h3>
        </div>

        {report?.healthRecommendations ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {report.healthRecommendations.generalPopulation && (
              <div>
                <p className="text-xs font-semibold text-[#642D3D] mb-1">General Population</p>
                <p className="text-sm text-[#302F2C] leading-relaxed">
                  {report.healthRecommendations.generalPopulation}
                </p>
              </div>
            )}
            {report.healthRecommendations.children && (
              <div>
                <p className="text-xs font-semibold text-[#642D3D] mb-1">Children</p>
                <p className="text-sm text-[#302F2C] leading-relaxed">
                  {report.healthRecommendations.children}
                </p>
              </div>
            )}
            {report.healthRecommendations.elderly && (
              <div>
                <p className="text-xs font-semibold text-[#642D3D] mb-1">Elderly Adults</p>
                <p className="text-sm text-[#302F2C] leading-relaxed">
                  {report.healthRecommendations.elderly}
                </p>
              </div>
            )}
            {report.healthRecommendations.lungDiseasePopulation && (
              <div>
                <p className="text-xs font-semibold text-[#642D3D] mb-1">
                  Respiratory &amp; Sensitive Groups
                </p>
                <p className="text-sm text-[#302F2C] leading-relaxed">
                  {report.healthRecommendations.lungDiseasePopulation}
                </p>
              </div>
            )}
          </div>
        ) : (
          <ul className="space-y-2.5">
            {category.precautions.map((p, i) => (
              <li key={i} className="text-sm text-[#302F2C] flex gap-2.5">
                <span className="text-xs font-mono text-[#642D3D]">0{i + 1}.</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
