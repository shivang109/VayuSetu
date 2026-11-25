import React, { useState, useMemo } from 'react';
import { MapPin, Save, Shield } from 'lucide-react';
import {
  CombinedUserProfile,
  NotificationPreferences,
  UserSafetyPreferences,
} from '../types/domain';
import { normalizeSafetyPrefs, updateUserProfile } from '../services/userService';
import { BLUEPRINT_LIMITS } from '../utils/aqiCalculator';
import {
  INDIA_STATES,
  getDistrictsForState,
  findDistrictByName,
} from '../data/indiaDistricts';

interface ProfileViewProps {
  profile: CombinedUserProfile;
  onProfileUpdated: () => Promise<void>;
  onLocationSelected?: (state: string, district: string) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  profile,
  onProfileUpdated,
  onLocationSelected,
}) => {
  const [name, setName] = useState(profile.publicProfile.name);

  // Initialize state and district from profile or parsing city
  const initialGeo = useMemo(() => {
    const rawCity = profile.publicProfile.city || 'New Delhi';
    if (rawCity.includes(',')) {
      const [distPart, statePart] = rawCity.split(',').map((s) => s.trim());
      const stateMatch = INDIA_STATES.find(
        (s) => s.toLowerCase() === statePart.toLowerCase()
      );
      if (stateMatch) {
        const districts = getDistrictsForState(stateMatch);
        const distMatch = districts.find(
          (d) => d.name.toLowerCase() === distPart.toLowerCase()
        );
        if (distMatch) {
          return { state: stateMatch, district: distMatch.name };
        }
      }
    }
    // Also try finding district directly by name
    const directMatch = findDistrictByName(rawCity);
    if (directMatch) {
      return { state: directMatch.state, district: directMatch.district.name };
    }
    return { state: '', district: '' };
  }, [profile.publicProfile.city]);

  const [selectedState, setSelectedState] = useState<string>(initialGeo.state);
  const [selectedDistrict, setSelectedDistrict] = useState<string>(initialGeo.district);

  // Available districts for the currently selected state
  const availableDistricts = useMemo(() => {
    if (!selectedState) return [];
    return getDistrictsForState(selectedState);
  }, [selectedState]);

  const [profileImage, setProfileImage] = useState(profile.publicProfile.profile_image || '');
  const [prefs, setPrefs] = useState<NotificationPreferences>(
    profile.privateProfile.notification_preferences
  );
  const [safetyPrefs, setSafetyPrefs] = useState<UserSafetyPreferences>(
    normalizeSafetyPrefs(profile.privateProfile.safety_preferences)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const handleStateChange = (newState: string) => {
    setSelectedState(newState);
    const validDistricts = getDistrictsForState(newState);
    const nextDistrict = validDistricts.some(
      (d) => d.name.toLowerCase() === selectedDistrict.toLowerCase()
    )
      ? selectedDistrict
      : '';
    setSelectedDistrict(nextDistrict);
    onLocationSelected?.(newState, nextDistrict);
  };

  const handleDistrictChange = (newDistrict: string) => {
    setSelectedDistrict(newDistrict);
    if (selectedState) {
      onLocationSelected?.(selectedState, newDistrict);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMsg(null);
    setSaving(true);
    try {
      // Store formatted District, State or District as city to maintain 100% schema compliance with firestore.rules
      const effectiveCity = selectedDistrict && selectedState
        ? `${selectedDistrict}, ${selectedState}`
        : selectedDistrict || profile.publicProfile.city || 'New Delhi';

      await updateUserProfile(profile.publicProfile.user_id, {
        name,
        city: effectiveCity,
        profile_image: profileImage || undefined,
        notification_preferences: prefs,
        safety_preferences: safetyPrefs,
      });
      await onProfileUpdated();
      setSavedMsg('Profile, location preferences, and alert settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <form
        onSubmit={handleSave}
        className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 md:p-8 space-y-6"
      >
        <div className="flex items-center gap-4 pb-5 border-b border-[#DED7CA]">
          {profileImage ? (
            <img
              src={profileImage}
              alt={name}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-full object-cover border border-[#DED7CA]"
            />
          ) : (
            <div className="w-14 h-14 rounded-full bg-[#642D3D] text-[#FAF7F0] font-semibold text-lg flex items-center justify-center">
              {name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <h2 className="text-lg font-semibold text-[#302F2C]">{name}</h2>
            <p className="text-xs text-[#85877F]">
              Private Email: {profile.privateProfile.email} (visible only to you)
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-lg bg-[#B63838]/10 border border-[#B63838]/30 text-xs text-[#B63838]">
            {error}
          </div>
        )}
        {savedMsg && (
          <div className="p-3.5 rounded-lg bg-[#66836B]/10 border border-[#66836B]/30 text-xs text-[#66836B]">
            {savedMsg}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="prof-name">
              Full Name
            </label>
            <input
              id="prof-name"
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
            />
          </div>
        </div>

        {/* Location Preferences Section */}
        <div className="pt-5 border-t border-[#DED7CA] space-y-4">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#642D3D]" />
            <h3 className="text-base font-semibold text-[#302F2C]">Location Preferences</h3>
          </div>
          <p className="text-xs text-[#85877F]">
            Select your monitoring state and district. All 28 Indian States are supported.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="prof-state">
                State
              </label>
              <select
                id="prof-state"
                value={selectedState}
                onChange={(e) => handleStateChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
              >
                <option value="">-- Select State --</option>
                {INDIA_STATES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="prof-district">
                District
              </label>
              <select
                id="prof-district"
                disabled={!selectedState}
                value={selectedDistrict}
                onChange={(e) => handleDistrictChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <option value="">
                  {selectedState ? '-- Select District --' : '-- Select a State First --'}
                </option>
                {availableDistricts.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="prof-img">
            Profile Image URL (Optional)
          </label>
          <input
            id="prof-img"
            type="url"
            maxLength={BLUEPRINT_LIMITS.PROFILE_IMAGE_MAX}
            value={profileImage}
            onChange={(e) => setProfileImage(e.target.value)}
            placeholder="https://..."
            className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
          />
        </div>

        {/* Notification Preferences */}
        <div className="pt-5 border-t border-[#DED7CA] space-y-4">
          <h3 className="text-base font-semibold text-[#302F2C]">Notification Preferences</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                { key: 'high_aqi', label: 'High AQI Threshold Alerts' },
                { key: 'severe_warning', label: 'Severe Pollution Warnings (301+)' },
                { key: 'hotspot_nearby', label: 'Nearby Pollution Hotspot Alerts' },
                { key: 'community_report', label: 'Family & Community Reports' },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between p-3.5 rounded-xl bg-[#F1E8D8]/60 border border-[#DED7CA] cursor-pointer"
              >
                <span className="text-xs font-medium text-[#302F2C]">{item.label}</span>
                <input
                  type="checkbox"
                  checked={prefs[item.key]}
                  onChange={(e) =>
                    setPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="accent-[#642D3D] w-4 h-4"
                />
              </label>
            ))}
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-medium text-[#302F2C]">Personal AQI Alert Threshold</span>
              <span className="font-mono font-semibold text-[#642D3D] tabular-nums">
                AQI {prefs.aqi_threshold}+
              </span>
            </div>
            <input
              type="range"
              min={50}
              max={450}
              step={25}
              value={prefs.aqi_threshold}
              onChange={(e) =>
                setPrefs((prev) => ({ ...prev, aqi_threshold: Number(e.target.value) }))
              }
              className="w-full accent-[#642D3D]"
            />
            <div className="flex justify-between text-[11px] text-[#85877F] mt-1">
              <span>50 (Strict)</span>
              <span>200 (Moderate)</span>
              <span>300 (Very Poor)</span>
              <span>450 (Severe)</span>
            </div>
          </div>
        </div>

        {/* Phase 2 Personalization & Forecast/Visibility Alert Toggles */}
        <div className="pt-5 border-t border-[#DED7CA] space-y-4">
          <div>
            <h3 className="text-base font-semibold text-[#302F2C]">
              Commute &amp; Environmental Personalization
            </h3>
            <p className="text-xs text-[#85877F] mt-0.5">
              Optional non-medical preferences used to tailor daily winter smog guidance.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="prof-commute">
                Primary Commute Mode
              </label>
              <select
                id="prof-commute"
                value={safetyPrefs.commute_mode}
                onChange={(e) =>
                  setSafetyPrefs((prev) => ({
                    ...prev,
                    commute_mode: e.target.value as UserSafetyPreferences['commute_mode'],
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C]"
              >
                <option value="car">Car / Cab</option>
                <option value="two_wheeler">Two-Wheeler</option>
                <option value="public_transit">Metro / Bus</option>
                <option value="walking">Walking</option>
                <option value="remote">Indoors / Remote</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="prof-activity">
                Typical Outdoor Activity
              </label>
              <select
                id="prof-activity"
                value={safetyPrefs.preferred_activity}
                onChange={(e) =>
                  setSafetyPrefs((prev) => ({
                    ...prev,
                    preferred_activity: e.target.value as UserSafetyPreferences['preferred_activity'],
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C]"
              >
                <option value="commute">Daily Commute</option>
                <option value="indoors">Mostly Indoors</option>
                <option value="light_walk">Light Errands / Walks</option>
                <option value="exercise">Outdoor Exercise</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="prof-exposure">
                Typical Daily Outdoor Duration
              </label>
              <select
                id="prof-exposure"
                value={safetyPrefs.outdoor_exposure_window}
                onChange={(e) =>
                  setSafetyPrefs((prev) => ({
                    ...prev,
                    outdoor_exposure_window: e.target.value as UserSafetyPreferences['outdoor_exposure_window'],
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C]"
              >
                <option value="minimal">Minimal (&lt; 30 mins)</option>
                <option value="moderate">Moderate (1–2 hours)</option>
                <option value="extended">Extended (2+ hours)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="prof-household">
                Household Precaution Level
              </label>
              <select
                id="prof-household"
                value={safetyPrefs.household_profile}
                onChange={(e) =>
                  setSafetyPrefs((prev) => ({
                    ...prev,
                    household_profile: e.target.value as UserSafetyPreferences['household_profile'],
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C]"
              >
                <option value="general">General Adult</option>
                <option value="children_elderly">Household with Children / Elderly</option>
                <option value="extra_caution">Extra Precaution Preferred</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-center justify-between p-3.5 rounded-xl bg-[#F1E8D8]/60 border border-[#DED7CA] cursor-pointer">
              <span className="text-xs font-medium text-[#302F2C]">
                Worsening Forecast Spike Warnings
              </span>
              <input
                type="checkbox"
                checked={safetyPrefs.forecast_alerts}
                onChange={(e) =>
                  setSafetyPrefs((prev) => ({ ...prev, forecast_alerts: e.target.checked }))
                }
                className="accent-[#642D3D] w-4 h-4"
              />
            </label>

            <label className="flex items-center justify-between p-3.5 rounded-xl bg-[#F1E8D8]/60 border border-[#DED7CA] cursor-pointer">
              <span className="text-xs font-medium text-[#302F2C]">
                Dense Winter Fog / Low Visibility Alerts
              </span>
              <input
                type="checkbox"
                checked={safetyPrefs.visibility_alerts}
                onChange={(e) =>
                  setSafetyPrefs((prev) => ({ ...prev, visibility_alerts: e.target.checked }))
                }
                className="accent-[#642D3D] w-4 h-4"
              />
            </label>
          </div>
        </div>

        <div className="pt-4 border-t border-[#DED7CA] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-[#85877F]">
            <Shield className="w-4 h-4 text-[#66836B]" />
            <span>Minimal personal data collected. Location sharing is controlled per group.</span>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-2 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save Changes'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
