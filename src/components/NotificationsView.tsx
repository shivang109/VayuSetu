import React, { useState } from 'react';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import { AppNotification, AppRoute, NotificationType } from '../types/domain';
import {
  markAllNotificationsRead,
  markNotificationRead,
  removeNotification,
} from '../services/notificationService';
import { formatReadingTimestamp } from '../utils/aqiCalculator';

interface NotificationsViewProps {
  notifications: AppNotification[];
  onNavigate: (route: AppRoute) => void;
}

const TYPE_LABELS: Record<NotificationType, string> = {
  high_aqi: 'High AQI Alert',
  severe_warning: 'Severe Smog Warning',
  pm25_spike: 'PM2.5 Spike Alert',
  forecast_warning: 'Forecast Risk Warning',
  low_visibility: 'Low Visibility / Fog',
  hotspot_nearby: 'Nearby Hotspot',
  community_report: 'Community Report',
};

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  notifications,
  onNavigate,
}) => {
  const [filter, setFilter] = useState<'all' | NotificationType>('all');
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);
  const [markAllReadError, setMarkAllReadError] = useState<string | null>(null);

  const filtered =
    filter === 'all'
      ? notifications
      : notifications.filter((n) => n.notification_type === filter);

  const unreadCount = notifications.filter((n) => n.read_status === 'unread').length;

  const handleMarkAllRead = async () => {
    if (isMarkingAllRead) return;
    setIsMarkingAllRead(true);
    setMarkAllReadError(null);
    try {
      await markAllNotificationsRead(notifications);
    } catch {
      setMarkAllReadError('Some notifications could not be marked as read. Please try again.');
    } finally {
      setIsMarkingAllRead(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-[#302F2C]">Smart Alerts &amp; Notification Center</h2>
          <p className="text-xs text-[#85877F] mt-0.5">
            {unreadCount} unread alert(s) · Configure thresholds, forecast warnings &amp; fog alerts in{' '}
            <button
              type="button"
              onClick={() => onNavigate('profile')}
              className="text-[#642D3D] underline"
            >
              alert preferences
            </button>
          </p>
        </div>

        <button
          type="button"
          disabled={unreadCount === 0 || isMarkingAllRead}
          aria-busy={isMarkingAllRead}
          onClick={() => void handleMarkAllRead()}
          className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-40 self-start sm:self-auto"
        >
          <CheckCheck className="w-3.5 h-3.5" />
          <span>Mark All Read</span>
        </button>
      </div>
      {markAllReadError && (
        <p role="alert" className="text-sm text-[#B63838]">
          {markAllReadError}
        </p>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-[#FAF7F0] border border-[#DED7CA] rounded-xl w-fit">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'severe_warning', label: 'Severe' },
            { id: 'high_aqi', label: 'High AQI' },
            { id: 'pm25_spike', label: 'PM2.5 Spike' },
            { id: 'forecast_warning', label: 'Forecast' },
            { id: 'low_visibility', label: 'Low Visibility' },
            { id: 'community_report', label: 'Community' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              filter === tab.id
                ? 'bg-[#642D3D] text-[#FAF7F0]'
                : 'text-[#85877F] hover:text-[#302F2C]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-10 text-center">
          <Bell className="w-8 h-8 text-[#85877F] mx-auto mb-3" />
          <p className="text-base font-semibold text-[#302F2C] mb-1">No notifications to display</p>
          <p className="text-sm text-[#85877F]">
            Alerts appear here automatically when live AQI, PM2.5 levels, predicted forecasts, or dense winter fog cross safety thresholds.
          </p>
        </div>
      ) : (
        <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl divide-y divide-[#DED7CA]">
          {filtered.map((item) => {
            const ts = (item.timestamp as { toDate?: () => Date })?.toDate?.();
            const isSevere =
              item.severity === 'severe' || item.notification_type === 'severe_warning';
            const isHigh =
              item.severity === 'high' ||
              item.notification_type === 'high_aqi' ||
              item.notification_type === 'forecast_warning' ||
              item.notification_type === 'low_visibility';

            return (
              <div
                key={item.notification_id}
                className={`p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                  item.read_status === 'unread' ? 'bg-[#F1E8D8]/45' : ''
                }`}
              >
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#85877F]">
                    <span
                      className={`font-semibold ${
                        isSevere ? 'text-[#B63838]' : isHigh ? 'text-[#C18B4A]' : 'text-[#642D3D]'
                      }`}
                    >
                      {TYPE_LABELS[item.notification_type]}
                    </span>
                    {item.severity && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize font-medium text-[#302F2C]">
                          {item.severity} severity
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{ts ? formatReadingTimestamp(ts.toISOString()) : 'Just now'}</span>
                    {item.read_status === 'unread' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#642D3D]">Unread</span>
                      </>
                    )}
                  </div>

                  <h3 className="text-sm font-semibold text-[#302F2C]">{item.title}</h3>
                  <p className="text-sm text-[#302F2C] leading-relaxed">
                    {item.ai_explanation || item.message}
                  </p>

                  {/* Structured Telemetry Metadata */}
                  {(item.location_name ||
                    item.pollutant_summary ||
                    item.provider ||
                    item.reading_timestamp) && (
                    <div className="pt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#85877F]">
                      {item.location_name && (
                        <span>
                          Area: <strong className="text-[#302F2C]">{item.location_name}</strong>
                        </span>
                      )}
                      {item.pollutant_summary && (
                        <span>
                          Telemetry: <strong className="text-[#302F2C]">{item.pollutant_summary}</strong>
                        </span>
                      )}
                      {item.aqi_scale && (
                        <span>Scale: {item.aqi_scale}</span>
                      )}
                      {item.provider && (
                        <span>Provider: {item.provider}</span>
                      )}
                      {item.reading_timestamp && (
                        <span>Reading Time: {formatReadingTimestamp(item.reading_timestamp)}</span>
                      )}
                    </div>
                  )}

                  {item.precautions && item.precautions.length > 0 && (
                    <ul className="pt-1 space-y-1 text-xs text-[#302F2C]">
                      {item.precautions.map((step, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="font-mono text-[#642D3D]">0{i + 1}.</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {item.read_status === 'unread' && (
                    <button
                      type="button"
                      onClick={() => void markNotificationRead(item.notification_id)}
                      className="text-xs font-medium text-[#642D3D] hover:underline whitespace-nowrap"
                    >
                      Mark Read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void removeNotification(item.notification_id)}
                    aria-label="Delete notification"
                    className="p-1.5 text-[#85877F] hover:text-[#B63838] transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
