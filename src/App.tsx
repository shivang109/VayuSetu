import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { AuthView } from './components/AuthView';
import { AppShell } from './components/AppShell';
import { DashboardView } from './components/DashboardView';
import { InteractiveMapView } from './components/InteractiveMapView';
import { AirQualityDetailsView } from './components/AirQualityDetailsView';
import { SmogAwareNavigationView } from './components/SmogAwareNavigationView';
import { AIAssistantView } from './components/AIAssistantView';
import { CommunityGroupsView } from './components/CommunityGroupsView';
import { NotificationsView } from './components/NotificationsView';
import { ProfileView } from './components/ProfileView';
import { logoutUser, subscribeToAuth } from './services/authService';
import {
  ensureUserProfileInitialized,
  fetchUserProfile,
  normalizeSafetyPrefs,
  updateSafetyPreferences,
} from './services/userService';
import {
  subscribeToCommunityReports,
  subscribeToUserCommunities,
  subscribeToUserMemberships,
} from './services/communityService';
import {
  computeAuthorizedViewerIds,
  disableAllLocationSharing,
  publishLocationConsent,
  requestBrowserCoordinates,
  subscribeToAuthorizedMemberLocations,
  subscribeToOwnLocation,
  syncExistingCommunityLocationShares,
} from './services/locationService';
import {
  fetchAirQualityForecast,
  fetchCurrentAirQuality,
  fetchMonitoringStations,
  fetchVisibilityConditions,
} from './services/environmentalService';
import {
  createNotification,
  evaluatePhase2SmartAlerts,
  subscribeToNotifications,
} from './services/notificationService';
import { fetchPersonalizedRecommendations } from './services/recommendationService';
import {
  AirQualityForecast,
  AirQualityReport,
  AppNotification,
  AppRoute,
  CombinedUserProfile,
  Community,
  CommunityPollutionReport,
  MonitoringStation,
  PersonalizedRecommendation,
  UserLocation,
  UserMembership,
  UserSafetyPreferences,
  VisibilityConditions,
} from './types/domain';
import { getCityCoordinates } from './utils/aqiCalculator';
import { findDistrictByName } from './data/indiaDistricts';
import type { RouteGpsCoordinates } from './utils/navigationRouteOrigin';
import { getUnseenCommunityReports } from './utils/communityReportAlerts';
import type { CommunityReportAlertSession } from './utils/communityReportAlerts';
import {
  isCurrentEnvironmentalRequest,
  resolveActiveEnvironmentalLocation,
  useEnvironmentalLocationLoad,
} from './utils/environmentalLocation';

const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
const MAPS_MAP_ID = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || '';

function AppContent() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [route, setRoute] = useState<AppRoute>('landing');
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'signup'>('signup');
  const [signupCityHint, setSignupCityHint] = useState<string | undefined>(undefined);
  const [signupNameHint, setSignupNameHint] = useState<string | undefined>(undefined);

  const [profile, setProfile] = useState<CombinedUserProfile | null>(null);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [communityGroupsReady, setCommunityGroupsReady] = useState(false);
  const [communityGroupsError, setCommunityGroupsError] = useState<string | null>(null);
  const [memberships, setMemberships] = useState<UserMembership[]>([]);
  const [sharingStateReadyUid, setSharingStateReadyUid] = useState<string | null>(null);
  const [ownLocation, setOwnLocation] = useState<UserLocation | null>(null);
  const [memberLocations, setMemberLocations] = useState<UserLocation[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [communityReports, setCommunityReports] = useState<CommunityPollutionReport[]>([]);

  const [currentReport, setCurrentReport] = useState<AirQualityReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const [forecast, setForecast] = useState<AirQualityForecast | null>(null);
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastError, setForecastError] = useState<string | null>(null);

  const [visibility, setVisibility] = useState<VisibilityConditions | null>(null);
  const [visibilityLoading, setVisibilityLoading] = useState(false);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);

  const [recommendation, setRecommendation] = useState<PersonalizedRecommendation | null>(null);
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [savingSafetyPrefs, setSavingSafetyPrefs] = useState(false);

  const [stations, setStations] = useState<MonitoringStation[]>([]);
  const [stationsSource, setStationsSource] = useState('Checking station feed...');
  const [stationsMessage, setStationsMessage] = useState<string | undefined>(undefined);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  // Explicit location tracking: selected district vs GPS location
  const [selectedLocation, setSelectedLocation] = useState<{
    label: string;
    lat: number;
    lng: number;
  } | null>(null);
  const [isGpsActive, setIsGpsActive] = useState<boolean>(false);
  const [gpsLocationLabel, setGpsLocationLabel] = useState<string | null>(null);

  const activeEnvRequestIdRef = useRef<number>(0);
  const communityReportAlertSessionRef = useRef<CommunityReportAlertSession | null>(null);
  const initialCommunityShareSyncUidRef = useRef<string | null>(null);

  const notificationsRef = useRef<AppNotification[]>([]);
  useEffect(() => {
    notificationsRef.current = notifications;
  }, [notifications]);

  // Listen for global Google Maps quota events
  useEffect(() => {
    const handler = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  // Auth listener
  useEffect(() => {
    return subscribeToAuth((user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (!user?.emailVerified) {
        communityReportAlertSessionRef.current = null;
      }
      if (!user) {
        setSharingStateReadyUid(null);
        initialCommunityShareSyncUidRef.current = null;
        // Increment request token to invalidate any in-flight environmental/station loads
        activeEnvRequestIdRef.current += 1;
        setProfile(null);
        setCommunities([]);
        setCommunityGroupsReady(false);
        setCommunityGroupsError(null);
        setMemberships([]);
        setOwnLocation(null);
        setMemberLocations([]);
        setNotifications([]);
        setCommunityReports([]);
        setCurrentReport(null);
        setLoadingReport(false);
        setReportError(null);
        setStations([]);
        setStationsSource('Checking station feed...');
        setStationsMessage(undefined);
        setForecast(null);
        setForecastLoading(false);
        setForecastError(null);
        setVisibility(null);
        setVisibilityLoading(false);
        setVisibilityError(null);
        setRecommendation(null);
        setRecommendationLoading(false);
        setRecommendationError(null);
        setGpsError(null);
        setSelectedLocation(null);
        setIsGpsActive(false);
        setGpsLocationLabel(null);
        setRoute((prev) => (prev === 'auth' ? 'auth' : 'landing'));
      }
    });
  }, []);

  // Initialize user profile and real-time Firestore subscriptions ONLY when authUser is verified
  useEffect(() => {
    if (!authUser || !authUser.emailVerified) return;

    let active = true;
    let communitiesReady = false;
    let membershipsReady = false;
    let ownLocationReady = false;
    const uid = authUser.uid;
    setCommunityGroupsReady(false);
    setCommunityGroupsError(null);
    setSharingStateReadyUid(null);
    if (communityReportAlertSessionRef.current?.userId !== uid) {
      communityReportAlertSessionRef.current = {
        userId: uid,
        startedAtMs: Date.now(),
        seenReportIds: new Set<string>(),
      };
    }

    void ensureUserProfileInitialized(authUser, signupCityHint, signupNameHint).then((loaded) => {
      if (active && loaded) {
        setProfile(loaded);
        setRoute((prev) => (prev === 'landing' || prev === 'auth' ? 'dashboard' : prev));
      }
    });

    const markSharingStateReady = () => {
      if (active && communitiesReady && membershipsReady && ownLocationReady) {
        setSharingStateReadyUid(uid);
      }
    };
    const unsubCommunities = subscribeToUserCommunities(uid, (items) => {
      setCommunities(items);
      setCommunityGroupsReady(true);
      setCommunityGroupsError(null);
      communitiesReady = true;
      markSharingStateReady();
    }, () => {
      setCommunityGroupsReady(true);
      setCommunityGroupsError('Unable to load your current group list.');
    });
    const unsubMemberships = subscribeToUserMemberships(uid, (items) => {
      setMemberships(items);
      membershipsReady = true;
      markSharingStateReady();
    });
    const unsubOwnLoc = subscribeToOwnLocation(uid, (location) => {
      setOwnLocation(location);
      ownLocationReady = true;
      markSharingStateReady();
    });
    const unsubNotifications = subscribeToNotifications(uid, setNotifications);
    const unsubReports = subscribeToCommunityReports(uid, setCommunityReports);

    return () => {
      active = false;
      unsubCommunities();
      unsubMemberships();
      unsubOwnLoc();
      unsubNotifications();
      unsubReports();
    };
  }, [authUser, signupCityHint, signupNameHint]);

  useEffect(() => {
    if (!authUser?.emailVerified) {
      setMemberLocations([]);
      return;
    }
    return subscribeToAuthorizedMemberLocations(authUser.uid, communities, setMemberLocations);
  }, [authUser, communities]);

  useEffect(() => {
    if (
      !authUser?.emailVerified ||
      sharingStateReadyUid !== authUser.uid ||
      !ownLocation ||
      initialCommunityShareSyncUidRef.current === authUser.uid
    ) {
      return;
    }

    initialCommunityShareSyncUidRef.current = authUser.uid;
    const initialConsentedCommunityIds = new Set(
      memberships
        .filter(
          (membership) =>
            membership.membership_status === 'active' && membership.location_sharing_enabled
        )
        .map((membership) => membership.community_id)
    );
    void syncExistingCommunityLocationShares({
      userId: authUser.uid,
      location: ownLocation,
      communities,
      consentedCommunityIds: initialConsentedCommunityIds,
    }).catch((error: unknown) => {
      initialCommunityShareSyncUidRef.current = null;
      console.error('Unable to synchronize existing community location shares.', error);
    });
  }, [authUser, communities, memberships, ownLocation, sharingStateReadyUid]);

  const userCity = profile?.publicProfile.city || 'New Delhi';
  const userName = profile?.publicProfile.name || authUser?.displayName || 'Resident';

  // Effective location label and coordinates:
  // 1. If GPS is explicitly active and GPS location coordinates are available -> GPS
  // 2. If user manually selected a district or profile has a saved district -> Selected District
  // 3. Fallback to profile.city or default coords
  const activeEnvironmentalLocation = useMemo(
    () =>
      resolveActiveEnvironmentalLocation({
        isGpsActive,
        gpsLocationLabel,
        ownLocation,
        selectedLocation,
        userCity,
      }),
    [isGpsActive, gpsLocationLabel, ownLocation, selectedLocation, userCity]
  );
  const activeLocationLabel = activeEnvironmentalLocation.label;
  const activeCoords = useMemo(
    () => ({ lat: activeEnvironmentalLocation.lat, lng: activeEnvironmentalLocation.lng }),
    [activeEnvironmentalLocation.lat, activeEnvironmentalLocation.lng]
  );

  const locationStatus: 'resolving' | 'gps' | 'district' | 'fallback' = useMemo(() => {
    if (loadingReport && !currentReport) return 'resolving';
    if (isGpsActive) return 'gps';
    if (selectedLocation || userCity !== 'New Delhi') return 'district';
    return 'fallback';
  }, [loadingReport, currentReport, isGpsActive, selectedLocation, userCity]);

  const safetyPrefs = useMemo(
    () => normalizeSafetyPrefs(profile?.privateProfile.safety_preferences),
    [profile?.privateProfile.safety_preferences]
  );

  const locationPermitted = ownLocation?.sharing_status === 'active';

  const consentedCommunityIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of memberships) {
      if (m.membership_status === 'active' && m.location_sharing_enabled) {
        ids.add(m.community_id);
      }
    }
    return ids;
  }, [memberships]);

  const loadRecommendations = useCallback(
    async (lat: number, lng: number, label: string, nextSafetyPrefs?: UserSafetyPreferences) => {
      setRecommendationLoading(true);
      setRecommendationError(null);
      try {
        const rec = await fetchPersonalizedRecommendations({
          lat,
          lng,
          locationName: label,
          locationPermitted,
          safetyPreferences: nextSafetyPrefs || safetyPrefs,
        });
        setRecommendation(rec);
      } catch (err) {
        setRecommendation(null);
        setRecommendationError(
          err instanceof Error
            ? err.message
            : 'Unable to generate personalized recommendations right now.'
        );
      } finally {
        setRecommendationLoading(false);
      }
    },
    [locationPermitted, safetyPrefs]
  );

  const loadForecastData = useCallback(async (lat: number, lng: number, label: string) => {
    setForecastLoading(true);
    setForecastError(null);
    try {
      const fc = await fetchAirQualityForecast(lat, lng, label);
      setForecast(fc);
      return fc;
    } catch (err) {
      setForecast(null);
      setForecastError(
        err instanceof Error
          ? err.message
          : 'Pollution forecast data currently unavailable for this location.'
      );
      return null;
    } finally {
      setForecastLoading(false);
    }
  }, []);

  const loadVisibilityData = useCallback(async (lat: number, lng: number, label: string) => {
    setVisibilityLoading(true);
    setVisibilityError(null);
    try {
      const vis = await fetchVisibilityConditions(lat, lng, label);
      setVisibility(vis);
      return vis;
    } catch (err) {
      setVisibility(null);
      setVisibilityError(
        err instanceof Error
          ? err.message
          : 'Visibility and weather conditions are currently unavailable.'
      );
      return null;
    } finally {
      setVisibilityLoading(false);
    }
  }, []);

  // Load current location AQI, forecast, visibility, recommendations & stations
  const loadEnvironmentalData = useCallback(
    async (lat: number, lng: number, label: string) => {
      const requestId = (activeEnvRequestIdRef.current += 1);
      setLoadingReport(true);
      setReportError(null);
      setForecastLoading(true);
      setForecastError(null);
      setVisibilityLoading(true);
      setVisibilityError(null);

      try {
        const [reportResult, stationsResult, forecastResult, visibilityResult] =
          await Promise.allSettled([
            fetchCurrentAirQuality(lat, lng, label),
            fetchMonitoringStations(lat, lng),
            fetchAirQualityForecast(lat, lng, label),
            fetchVisibilityConditions(lat, lng, label),
          ]);

        // If request is obsolete or user signed out in-flight, discard results
        if (!isCurrentEnvironmentalRequest(requestId, activeEnvRequestIdRef.current)) return;

        let resolvedReport: AirQualityReport | null = null;
        if (reportResult.status === 'fulfilled') {
          resolvedReport = reportResult.value;
          setCurrentReport(resolvedReport);
          setReportError(null);
        } else {
          setCurrentReport(null);
          setReportError(
            reportResult.reason instanceof Error
              ? reportResult.reason.message
              : 'Air quality data currently unavailable for this location.'
          );
        }

        if (stationsResult.status === 'fulfilled') {
          const grid = stationsResult.value;
          setStations(grid.stations);
          setStationsSource(grid.source);
          setStationsMessage(grid.message);
        } else {
          setStations([]);
          setStationsSource('Unavailable');
          setStationsMessage('Monitoring station network is currently unreachable.');
        }

        let resolvedForecast: AirQualityForecast | null = null;
        if (forecastResult.status === 'fulfilled') {
          resolvedForecast = forecastResult.value;
          setForecast(resolvedForecast);
          setForecastError(null);
        } else {
          setForecast(null);
          setForecastError(
            forecastResult.reason instanceof Error
              ? forecastResult.reason.message
              : 'Pollution forecast data currently unavailable for this location.'
          );
        }
        setForecastLoading(false);

        let resolvedVisibility: VisibilityConditions | null = null;
        if (visibilityResult.status === 'fulfilled') {
          resolvedVisibility = visibilityResult.value;
          setVisibility(resolvedVisibility);
          setVisibilityError(null);
        } else {
          setVisibility(null);
          setVisibilityError(
            visibilityResult.reason instanceof Error
              ? visibilityResult.reason.message
              : 'Visibility and weather conditions are currently unavailable.'
          );
        }
        setVisibilityLoading(false);

        if (authUser?.emailVerified && profile) {
          void evaluatePhase2SmartAlerts({
            userId: authUser.uid,
            report: resolvedReport,
            forecast: resolvedForecast,
            visibility: resolvedVisibility,
            prefs: profile.privateProfile.notification_preferences,
            safetyPrefs: normalizeSafetyPrefs(profile.privateProfile.safety_preferences),
            existingNotifications: notificationsRef.current,
          });
        }

        void loadRecommendations(lat, lng, label);
      } finally {
        if (isCurrentEnvironmentalRequest(requestId, activeEnvRequestIdRef.current)) {
          setLoadingReport(false);
        }
      }
    },
    [authUser, profile, loadRecommendations]
  );

  useEnvironmentalLocationLoad(
    Boolean(authUser?.emailVerified && profile),
    {
      label: activeLocationLabel,
      lat: activeCoords.lat,
      lng: activeCoords.lng,
    },
    loadEnvironmentalData
  );

  // Sync incoming community pollution reports into user's notification center
  useEffect(() => {
    if (!authUser?.emailVerified || !profile) return;
    const alertSession = communityReportAlertSessionRef.current;
    if (!alertSession || alertSession.userId !== authUser.uid) return;

    const unseenReports = getUnseenCommunityReports(communityReports, alertSession);
    if (!profile.privateProfile.notification_preferences.community_report) return;

    for (const report of unseenReports) {
      if (report.author_id === authUser.uid) continue;
      void createNotification({
        userId: authUser.uid,
        type: 'community_report',
        title: `Community Report · ${report.location_name}`,
        message: `${report.author_name} reported ${report.severity} smog: ${report.description}`,
        locationName: report.location_name,
        severity: report.severity,
        provider: 'Family & Community Circle Report',
        alertSignature: `community_report_${report.report_id}`,
        precautions: ['Check area conditions on the interactive map before traveling nearby.'],
      });
    }
  }, [communityReports, authUser, profile]);

  const handleUpdateSafetyPrefs = async (nextPrefs: UserSafetyPreferences) => {
    if (!authUser) return;
    setSavingSafetyPrefs(true);
    try {
      const saved = await updateSafetyPreferences(authUser.uid, nextPrefs);
      const refreshed = await fetchUserProfile(authUser.uid);
      if (refreshed) setProfile(refreshed);
      const targetLat = currentReport?.latitude ?? activeCoords.lat;
      const targetLng = currentReport?.longitude ?? activeCoords.lng;
      const targetName = currentReport?.locationName ?? userCity;
      await loadRecommendations(targetLat, targetLng, targetName, saved);
    } finally {
      setSavingSafetyPrefs(false);
    }
  };

  const handleSyncSharingPermissions = async (nextMemberships: UserMembership[]) => {
    if (!authUser) return;
    const nextConsented = new Set<string>();
    for (const m of nextMemberships) {
      if (m.membership_status === 'active' && m.location_sharing_enabled) {
        nextConsented.add(m.community_id);
      }
    }
    const viewerIds = computeAuthorizedViewerIds(communities, nextConsented, authUser.uid);
    let coords = activeCoords;
    if (viewerIds.length > 0) {
      try {
        const gps = await requestBrowserCoordinates();
        coords = { lat: gps.latitude, lng: gps.longitude };
      } catch {
        // Fallback to saved coordinates if browser geolocation declined
      }
    }
    await publishLocationConsent({
      userId: authUser.uid,
      displayName: userName,
      latitude: coords.lat,
      longitude: coords.lng,
      sharingActive: viewerIds.length > 0,
      authorizedViewerIds: viewerIds,
      communities,
      consentedCommunityIds: nextConsented,
    });
  };

  const handleRequestGpsUpdate = async (): Promise<RouteGpsCoordinates> => {
    if (!authUser) {
      throw new Error('You must be signed in to use GPS location.');
    }
    setGpsError(null);
    try {
      const gps = await requestBrowserCoordinates();
      const coordinates = { lat: gps.latitude, lng: gps.longitude };
      const viewerIds = computeAuthorizedViewerIds(communities, consentedCommunityIds, authUser.uid);
      await publishLocationConsent({
        userId: authUser.uid,
        displayName: userName,
        latitude: coordinates.lat,
        longitude: coordinates.lng,
        sharingActive: viewerIds.length > 0,
        authorizedViewerIds: viewerIds,
        communities,
        consentedCommunityIds,
      });

      // Mark GPS active with clean privacy-preserving label
      setIsGpsActive(true);
      const gpsLabel = 'Current GPS Location';
      setGpsLocationLabel(gpsLabel);

      void loadEnvironmentalData(coordinates.lat, coordinates.lng, gpsLabel);
      return coordinates;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to retrieve your current location.';
      setGpsError(message);
      throw err;
    }
  };

  const handleSelectMonitoringDistrict = (state: string, district: string) => {
    activeEnvRequestIdRef.current += 1;
    setIsGpsActive(false);
    setGpsLocationLabel(null);
    if (!district) {
      setSelectedLocation(null);
      return;
    }

    const coords = getCityCoordinates(`${district}, ${state}`);
    setSelectedLocation({
      label: `${district}, ${state}`,
      lat: coords.lat,
      lng: coords.lng,
    });
  };

  const handleDisableSharing = async () => {
    if (!authUser) return;
    await disableAllLocationSharing(authUser.uid, userName, communities);
  };

  const handleLogout = async () => {
    // Invalidate any in-flight requests immediately
    activeEnvRequestIdRef.current += 1;
    setCurrentReport(null);
    setLoadingReport(false);
    setReportError(null);
    setStations([]);
    setStationsSource('Checking station feed...');
    setStationsMessage(undefined);
    setForecast(null);
    setForecastLoading(false);
    setForecastError(null);
    setVisibility(null);
    setVisibilityLoading(false);
    setVisibilityError(null);
    setRecommendation(null);
    setRecommendationLoading(false);
    setRecommendationError(null);
    setGpsError(null);
    await logoutUser();
    setRoute('landing');
  };

  const handleInspectStation = async (station: MonitoringStation) => {
    setRoute('air-quality');
    const label = station.city ? `${station.name}, ${station.city}` : station.name;
    await loadEnvironmentalData(station.latitude, station.longitude, label);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F1E8D8] flex items-center justify-center text-sm text-[#85877F]">
        Loading VayuSetu...
      </div>
    );
  }

  // Unauthenticated or unverified protected route gate
  if (!authUser || !authUser.emailVerified) {
    if (route === 'auth' || (authUser && !authUser.emailVerified)) {
      return (
        <AuthView
          initialMode={authInitialMode}
          pendingVerificationUser={authUser}
          onBackLanding={() => setRoute('landing')}
          onAuthenticated={(cityHint, nameHint) => {
            if (cityHint) setSignupCityHint(cityHint);
            if (nameHint) setSignupNameHint(nameHint);
          }}
          onLogout={handleLogout}
        />
      );
    }

    return (
      <LandingPage
        onNavigateAuth={(mode) => {
          setAuthInitialMode(mode);
          setRoute('auth');
        }}
      />
    );
  }

  const unreadCount = notifications.filter((n) => n.read_status === 'unread').length;
  const inspectedLat = currentReport?.latitude ?? activeCoords.lat;
  const inspectedLng = currentReport?.longitude ?? activeCoords.lng;
  const inspectedName = currentReport?.locationName ?? userCity;

  return (
    <AppShell
      currentRoute={route === 'landing' || route === 'auth' ? 'dashboard' : route}
      onNavigate={setRoute}
      userName={userName}
      userCity={userCity}
      activeLocationLabel={activeLocationLabel}
      locationStatus={locationStatus}
      unreadCount={unreadCount}
      onLogout={handleLogout}
      quotaExceeded={quotaExceeded}
    >
      {(route === 'dashboard' || route === 'landing' || route === 'auth') && (
        <div className="space-y-4">
          {gpsError && (
            <div className="p-3.5 rounded-xl bg-[#B63838]/10 border border-[#B63838]/30 text-xs text-[#B63838] flex items-center justify-between gap-3">
              <span>{gpsError}</span>
              <button
                type="button"
                onClick={() => setGpsError(null)}
                className="text-[#642D3D] font-medium hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
          <DashboardView
            currentReport={currentReport}
            loadingReport={loadingReport}
            reportError={reportError}
            forecast={forecast}
            forecastLoading={forecastLoading}
            visibility={visibility}
            visibilityLoading={visibilityLoading}
            visibilityError={visibilityError}
            recommendation={recommendation}
            recommendationLoading={recommendationLoading}
            recommendationError={recommendationError}
            safetyPrefs={safetyPrefs}
            savingSafetyPrefs={savingSafetyPrefs}
            locationPermitted={locationPermitted}
            stations={stations}
            stationsSource={stationsSource}
            stationsMessage={stationsMessage}
            communities={communities}
            memberLocations={memberLocations}
            ownLocation={ownLocation}
            notifications={notifications}
            userCity={userCity}
            onRefresh={() => void loadEnvironmentalData(activeCoords.lat, activeCoords.lng, userCity)}
            onRetryVisibility={() => void loadVisibilityData(inspectedLat, inspectedLng, inspectedName)}
            onRefreshRecommendation={() =>
              void loadRecommendations(inspectedLat, inspectedLng, inspectedName)
            }
            onUpdateSafetyPrefs={handleUpdateSafetyPrefs}
            onNavigate={setRoute}
            onInspectStation={(st) => void handleInspectStation(st)}
          />
        </div>
      )}

      {route === 'map' && (
        <InteractiveMapView
          mapsApiKey={MAPS_API_KEY}
          mapsMapId={MAPS_MAP_ID}
          userId={authUser.uid}
          userName={userName}
          userCoords={activeCoords}
          ownLocation={ownLocation}
          memberLocations={memberLocations}
          stations={stations}
          stationsMessage={stationsMessage}
          communities={communities}
          consentedCommunityIds={consentedCommunityIds}
          onRequestGpsUpdate={async () => {
            await handleRequestGpsUpdate();
          }}
          onDisableSharing={handleDisableSharing}
          onSelectReportForDetails={(rep) => {
            setCurrentReport(rep);
            setReportError(null);
            void loadForecastData(rep.latitude, rep.longitude, rep.locationName);
            void loadVisibilityData(rep.latitude, rep.longitude, rep.locationName);
            void loadRecommendations(rep.latitude, rep.longitude, rep.locationName);
            setRoute('air-quality');
          }}
        />
      )}

      {route === 'air-quality' && (
        <AirQualityDetailsView
          report={currentReport}
          loading={loadingReport}
          reportError={reportError}
          forecast={forecast}
          forecastLoading={forecastLoading}
          forecastError={forecastError}
          stations={stations}
          onRefresh={() =>
            void loadEnvironmentalData(inspectedLat, inspectedLng, inspectedName)
          }
          onRetryForecast={() => void loadForecastData(inspectedLat, inspectedLng, inspectedName)}
          onSelectStation={(st) => void handleInspectStation(st)}
        />
      )}

      {route === 'navigation' && (
        <SmogAwareNavigationView
          mapsApiKey={MAPS_API_KEY}
          mapsMapId={MAPS_MAP_ID}
          userCoords={activeCoords}
          userCity={userCity}
          onRequestGpsCoords={handleRequestGpsUpdate}
        />
      )}

      {route === 'assistant' && (
        <AIAssistantView
          userId={authUser.uid}
          userName={userName}
          communities={communities}
          communitiesReady={communityGroupsReady}
          communitiesError={communityGroupsError}
          inspectedCoords={{ lat: inspectedLat, lng: inspectedLng }}
          currentReport={currentReport}
          forecast={forecast}
          visibility={visibility}
          userCity={userCity}
          onNavigate={setRoute}
        />
      )}

      {route === 'groups' && (
        <CommunityGroupsView
          userId={authUser.uid}
          userName={userName}
          userCity={userCity}
          userCoords={activeCoords}
          communities={communities}
          memberships={memberships}
          communityReports={communityReports}
          onSharingChanged={handleSyncSharingPermissions}
        />
      )}

      {route === 'notifications' && (
        <NotificationsView
          notifications={notifications}
          communities={communities}
          onNavigate={setRoute}
        />
      )}

      {route === 'profile' && profile && (
        <ProfileView
          profile={profile}
          onLocationSelected={handleSelectMonitoringDistrict}
          onProfileUpdated={async () => {
            const refreshed = await fetchUserProfile(authUser.uid);
            if (refreshed) {
              setProfile(refreshed);
              // If city changed and was updated in profile, sync location immediately
              const newCity = refreshed.publicProfile.city;
              if (newCity && !isGpsActive) {
                activeEnvRequestIdRef.current += 1;
                const newCoords = getCityCoordinates(newCity);
                setSelectedLocation({
                  label: newCity,
                  lat: newCoords.lat,
                  lng: newCoords.lng,
                });
              }
            }
          }}
        />
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
