import { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import {
  CombinedUserProfile,
  NotificationPreferences,
  UserPrivateProfile,
  UserPublicProfile,
  UserSafetyPreferences,
} from '../types/domain';
import { BLUEPRINT_LIMITS, getCityCoordinates } from '../utils/aqiCalculator';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  high_aqi: true,
  severe_warning: true,
  hotspot_nearby: true,
  community_report: true,
  aqi_threshold: 200,
};

export const DEFAULT_SAFETY_PREFS: UserSafetyPreferences = {
  commute_mode: 'car',
  outdoor_exposure_window: 'moderate',
  household_profile: 'general',
  preferred_activity: 'commute',
  forecast_alerts: true,
  visibility_alerts: true,
};

export function normalizeSafetyPrefs(
  raw?: Partial<UserSafetyPreferences> | null
): UserSafetyPreferences {
  const commute = ['walking', 'two_wheeler', 'car', 'public_transit', 'remote'].includes(
    String(raw?.commute_mode)
  )
    ? (raw?.commute_mode as UserSafetyPreferences['commute_mode'])
    : DEFAULT_SAFETY_PREFS.commute_mode;

  const exposure = ['minimal', 'moderate', 'extended'].includes(
    String(raw?.outdoor_exposure_window)
  )
    ? (raw?.outdoor_exposure_window as UserSafetyPreferences['outdoor_exposure_window'])
    : DEFAULT_SAFETY_PREFS.outdoor_exposure_window;

  const household = ['general', 'children_elderly', 'extra_caution'].includes(
    String(raw?.household_profile)
  )
    ? (raw?.household_profile as UserSafetyPreferences['household_profile'])
    : DEFAULT_SAFETY_PREFS.household_profile;

  const activity = ['indoors', 'light_walk', 'exercise', 'commute'].includes(
    String(raw?.preferred_activity)
  )
    ? (raw?.preferred_activity as UserSafetyPreferences['preferred_activity'])
    : DEFAULT_SAFETY_PREFS.preferred_activity;

  return {
    commute_mode: commute,
    outdoor_exposure_window: exposure,
    household_profile: household,
    preferred_activity: activity,
    forecast_alerts: raw?.forecast_alerts ?? DEFAULT_SAFETY_PREFS.forecast_alerts,
    visibility_alerts: raw?.visibility_alerts ?? DEFAULT_SAFETY_PREFS.visibility_alerts,
  };
}

export async function ensureUserProfileInitialized(
  user: User,
  defaultCity?: string,
  overrideName?: string
): Promise<CombinedUserProfile | null> {
  if (!user.emailVerified) {
    return null;
  }

  const publicRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'profile');

  try {
    const [pubSnap, privSnap] = await Promise.all([getDoc(publicRef), getDoc(privateRef)]);

    if (!pubSnap.exists()) {
      const safeName = (overrideName || user.displayName || user.email?.split('@')[0] || 'Resident')
        .trim()
        .slice(0, BLUEPRINT_LIMITS.NAME_MAX);
      const safeCity = defaultCity && defaultCity.trim()
        ? defaultCity.trim().slice(0, BLUEPRINT_LIMITS.CITY_MAX)
        : 'India';
      const safePhoto = user.photoURL ? user.photoURL.slice(0, BLUEPRINT_LIMITS.PROFILE_IMAGE_MAX) : undefined;

      const publicPayload: Record<string, unknown> = {
        user_id: user.uid,
        name: safeName,
        city: safeCity,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      };
      if (safePhoto) {
        publicPayload.profile_image = safePhoto;
      }

      await setDoc(publicRef, publicPayload);

      // Initialize location record OFF by default (privacy invariant)
      const cityCoords = getCityCoordinates(safeCity);
      const locationRef = doc(db, 'locations', user.uid);
      const locSnap = await getDoc(locationRef);
      if (!locSnap.exists()) {
        await setDoc(locationRef, {
          user_id: user.uid,
          display_name: safeName,
          latitude: cityCoords.lat,
          longitude: cityCoords.lng,
          sharing_status: 'off',
          authorized_viewer_ids: [],
          timestamp: serverTimestamp(),
        });
      }
    }

    if (!privSnap.exists()) {
      await setDoc(privateRef, {
        user_id: user.uid,
        email: (user.email || 'user@vayusetu.local').slice(0, 254),
        notification_preferences: DEFAULT_NOTIFICATION_PREFS,
        safety_preferences: DEFAULT_SAFETY_PREFS,
        updated_at: serverTimestamp(),
      });
    }

    const [finalPub, finalPriv] = await Promise.all([getDoc(publicRef), getDoc(privateRef)]);
    return {
      publicProfile: finalPub.data() as UserPublicProfile,
      privateProfile: finalPriv.data() as UserPrivateProfile,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function fetchUserProfile(userId: string): Promise<CombinedUserProfile | null> {
  try {
    const [pubSnap, privSnap] = await Promise.all([
      getDoc(doc(db, 'users', userId)),
      getDoc(doc(db, 'users', userId, 'private', 'profile')),
    ]);
    if (!pubSnap.exists() || !privSnap.exists()) return null;
    return {
      publicProfile: pubSnap.data() as UserPublicProfile,
      privateProfile: privSnap.data() as UserPrivateProfile,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${userId}`);
  }
}

export async function updateUserProfile(
  userId: string,
  updates: {
    name: string;
    city: string;
    profile_image?: string;
    notification_preferences: NotificationPreferences;
    safety_preferences?: UserSafetyPreferences;
  }
): Promise<void> {
  const safeName = updates.name.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
  const safeCity = updates.city.trim().slice(0, BLUEPRINT_LIMITS.CITY_MAX);
  const safeImage = updates.profile_image?.trim().slice(0, BLUEPRINT_LIMITS.PROFILE_IMAGE_MAX);

  if (!safeName || !safeCity) {
    throw new Error('Full name and city are required.');
  }

  try {
    const publicUpdate: Record<string, unknown> = {
      name: safeName,
      city: safeCity,
      updated_at: serverTimestamp(),
    };
    if (safeImage) {
      publicUpdate.profile_image = safeImage;
    }

    const privateUpdate: Record<string, unknown> = {
      notification_preferences: {
        high_aqi: Boolean(updates.notification_preferences.high_aqi),
        severe_warning: Boolean(updates.notification_preferences.severe_warning),
        hotspot_nearby: Boolean(updates.notification_preferences.hotspot_nearby),
        community_report: Boolean(updates.notification_preferences.community_report),
        aqi_threshold: Math.min(
          500,
          Math.max(50, Number(updates.notification_preferences.aqi_threshold) || 200)
        ),
      },
      updated_at: serverTimestamp(),
    };

    if (updates.safety_preferences) {
      privateUpdate.safety_preferences = normalizeSafetyPrefs(updates.safety_preferences);
    }

    await updateDoc(doc(db, 'users', userId), publicUpdate);
    await updateDoc(doc(db, 'users', userId, 'private', 'profile'), privateUpdate);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
  }
}

export async function updateSafetyPreferences(
  userId: string,
  prefs: Partial<UserSafetyPreferences>
): Promise<UserSafetyPreferences> {
  const normalized = normalizeSafetyPrefs(prefs);
  try {
    await updateDoc(doc(db, 'users', userId, 'private', 'profile'), {
      safety_preferences: normalized,
      updated_at: serverTimestamp(),
    });
    return normalized;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${userId}/private/profile`);
  }
}

