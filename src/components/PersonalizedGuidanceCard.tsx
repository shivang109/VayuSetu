import React, { useState } from 'react';
import { RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react';
import {
  AppRoute,
  PersonalizedRecommendation,
  UserSafetyPreferences,
} from '../types/domain';
import { formatReadingTimestamp } from '../utils/aqiCalculator';

interface PersonalizedGuidanceCardProps {
  recommendation: PersonalizedRecommendation | null;
  loading: boolean;
  error: string | null;
  safetyPrefs: UserSafetyPreferences;
  locationPermitted: boolean;
  savingPrefs: boolean;
  onUpdateSafetyPrefs: (next: UserSafetyPreferences) => Promise<void>;
  onRefresh: () => void;
  onNavigate: (route: AppRoute) => void;
}

export const PersonalizedGuidanceCard: React.FC<PersonalizedGuidanceCardProps> = ({
  recommendation,
  loading,
  error,
  safetyPrefs,
  locationPermitted,
  savingPrefs,
  onUpdateSafetyPrefs,
  onRefresh,
  onNavigate,
}) => {
  const [editingPrefs, setEditingPrefs] = useState(false);

  return (
    <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 flex flex-col justify-between">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#642D3D] shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-[#302F2C]">
                Personalized Environmental Recommendations
              </h2>
              <p className="text-xs text-[#85877F]">
                Tailored to your{' '}
                {locationPermitted ? 'GPS / live coordinates' : 'city profile'}, local AQI,
                time of day, forecast &amp; commute profile
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setEditingPrefs((v) => !v)}
              className="text-xs font-medium text-[#642D3D] hover:underline inline-flex items-center gap-1"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{editingPrefs ? 'Done' : 'Customize Context'}</span>
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh personalized guidance"
              className="text-xs text-[#85877F] hover:text-[#642D3D] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {editingPrefs && (
          <div className="mb-5 p-4 rounded-xl bg-[#F1E8D8]/70 border border-[#DED7CA] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-medium text-[#302F2C] mb-1" htmlFor="rec-commute">
                Commute Mode
              </label>
              <select
                id="rec-commute"
                disabled={savingPrefs}
                value={safetyPrefs.commute_mode}
                onChange={(e) =>
                  void onUpdateSafetyPrefs({
                    ...safetyPrefs,
                    commute_mode: e.target.value as UserSafetyPreferences['commute_mode'],
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-[#302F2C]"
              >
                <option value="car">Car / Cab</option>
                <option value="two_wheeler">Two-Wheeler</option>
                <option value="public_transit">Metro / Bus</option>
                <option value="walking">Walking</option>
                <option value="remote">Indoors / Remote</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-[#302F2C] mb-1" htmlFor="rec-activity">
                Planned Activity
              </label>
              <select
                id="rec-activity"
                disabled={savingPrefs}
                value={safetyPrefs.preferred_activity}
                onChange={(e) =>
                  void onUpdateSafetyPrefs({
                    ...safetyPrefs,
                    preferred_activity: e.target.value as UserSafetyPreferences['preferred_activity'],
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-[#302F2C]"
              >
                <option value="commute">Daily Commute</option>
                <option value="indoors">Indoor Work</option>
                <option value="light_walk">Light Errands</option>
                <option value="exercise">Outdoor Exercise</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-[#302F2C] mb-1" htmlFor="rec-exposure">
                Outdoor Exposure
              </label>
              <select
                id="rec-exposure"
                disabled={savingPrefs}
                value={safetyPrefs.outdoor_exposure_window}
                onChange={(e) =>
                  void onUpdateSafetyPrefs({
                    ...safetyPrefs,
                    outdoor_exposure_window: e.target.value as UserSafetyPreferences['outdoor_exposure_window'],
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-[#302F2C]"
              >
                <option value="minimal">Minimal (&lt;30 min)</option>
                <option value="moderate">Moderate (1–2 hr)</option>
                <option value="extended">Extended (2+ hr)</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-[#302F2C] mb-1" htmlFor="rec-household">
                Household Caution
              </label>
              <select
                id="rec-household"
                disabled={savingPrefs}
                value={safetyPrefs.household_profile}
                onChange={(e) =>
                  void onUpdateSafetyPrefs({
                    ...safetyPrefs,
                    household_profile: e.target.value as UserSafetyPreferences['household_profile'],
                  })
                }
                className="w-full px-2.5 py-2 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-[#302F2C]"
              >
                <option value="general">General Adult</option>
                <option value="children_elderly">With Children / Elderly</option>
                <option value="extra_caution">Extra Precaution Preferred</option>
              </select>
            </div>
          </div>
        )}

        {loading && !recommendation ? (
          <div className="py-8 space-y-3">
            <div className="h-5 w-64 bg-[#DED7CA]/40 rounded animate-pulse" />
            <div className="h-4 w-full bg-[#DED7CA]/40 rounded animate-pulse" />
            <div className="h-4 w-3/4 bg-[#DED7CA]/40 rounded animate-pulse" />
          </div>
        ) : error || !recommendation ? (
          <div className="py-5 space-y-3">
            <p className="text-sm font-medium text-[#302F2C]">
              {error || 'Personalized recommendations could not be generated right now.'}
            </p>
            <button
              type="button"
              onClick={onRefresh}
              className="px-3.5 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors"
            >
              Retry Guidance
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-medium text-[#642D3D]">
                {recommendation.timeOfDayLabel} ·{' '}
                {recommendation.generatedBy === 'ai' ? 'AI-Synthesized Guidance' : 'Environmental Rules'}
              </p>
              <h3 className="text-base font-semibold text-[#302F2C] mt-0.5">
                {recommendation.headline}
              </h3>
              <p className="text-sm text-[#302F2C] leading-relaxed mt-1.5">
                {recommendation.summary}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 py-3.5 border-y border-[#DED7CA] text-xs">
              <div>
                <span className="font-semibold text-[#642D3D] block mb-1">Mask Protection</span>
                <p className="text-[#302F2C] leading-relaxed">{recommendation.maskGuidance}</p>
              </div>
              <div>
                <span className="font-semibold text-[#642D3D] block mb-1">Timing Window</span>
                <p className="text-[#302F2C] leading-relaxed">{recommendation.recommendedWindow}</p>
              </div>
              <div>
                <span className="font-semibold text-[#642D3D] block mb-1">Commute Advisory</span>
                <p className="text-[#302F2C] leading-relaxed">{recommendation.commuteNote}</p>
              </div>
            </div>

            <ul className="space-y-2">
              {recommendation.actions.map((step, idx) => (
                <li key={idx} className="text-sm text-[#302F2C] leading-relaxed flex gap-2.5">
                  <span className="text-xs font-mono text-[#642D3D] pt-0.5">0{idx + 1}.</span>
                  <span>{step}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {recommendation && (
        <div className="mt-4 pt-3 border-t border-[#DED7CA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#85877F]">
          <span>
            {recommendation.disclaimer} Updated {formatReadingTimestamp(recommendation.generatedAt)}
          </span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('navigation')}
              className="font-medium text-[#642D3D] hover:underline whitespace-nowrap"
            >
              Plan Lower-Smog Route →
            </button>
            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="font-medium text-[#642D3D] hover:underline whitespace-nowrap"
            >
              Ask AI Assistant →
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
