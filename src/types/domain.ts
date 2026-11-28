export type AppRoute =
  | 'landing'
  | 'auth'
  | 'dashboard'
  | 'map'
  | 'air-quality'
  | 'navigation'
  | 'assistant'
  | 'groups'
  | 'notifications'
  | 'profile';

export interface NotificationPreferences {
  high_aqi: boolean;
  severe_warning: boolean;
  hotspot_nearby: boolean;
  community_report: boolean;
  aqi_threshold: number;
}

export interface UserSafetyPreferences {
  commute_mode: 'walking' | 'two_wheeler' | 'car' | 'public_transit' | 'remote';
  outdoor_exposure_window: 'minimal' | 'moderate' | 'extended';
  household_profile: 'general' | 'children_elderly' | 'extra_caution';
  preferred_activity: 'indoors' | 'light_walk' | 'exercise' | 'commute';
  forecast_alerts: boolean;
  visibility_alerts: boolean;
}

export interface UserPublicProfile {
  user_id: string;
  name: string;
  profile_image?: string;
  city: string;
  created_at: unknown;
  updated_at: unknown;
}

export interface UserPrivateProfile {
  user_id: string;
  email: string;
  notification_preferences: NotificationPreferences;
  safety_preferences?: UserSafetyPreferences;
  updated_at: unknown;
}

export interface CombinedUserProfile {
  publicProfile: UserPublicProfile;
  privateProfile: UserPrivateProfile;
}

export interface UserMembership {
  community_id: string;
  community_name: string;
  membership_status: 'active' | 'invited' | 'left';
  location_sharing_enabled: boolean;
  joined_at: unknown;
}

export interface Community {
  community_id: string;
  community_name: string;
  created_by: string;
  invite_code: string;
  member_ids: string[];
  created_at: unknown;
}

export interface CommunityMember {
  community_id: string;
  user_id: string;
  member_name: string;
  member_city: string;
  role: 'admin' | 'member';
  membership_status: 'active' | 'left';
  location_sharing_enabled: boolean;
  joined_at: unknown;
  updated_at: unknown;
}

export type GroupAlertCategory =
  | 'aqi'
  | 'forecast'
  | 'pollution'
  | 'visibility'
  | 'general'
  | 'group_alert';

export type GroupAlertSeverity = 'info' | 'moderate' | 'high' | 'severe';

export interface GroupAlert {
  notification_id: string;
  group_id: string;
  group_name: string;
  sender_id: string;
  sender_name: string;
  message: string;
  notification_type: GroupAlertCategory;
  severity: GroupAlertSeverity;
  timestamp: unknown;
}

export interface UserLocation {
  user_id: string;
  display_name: string;
  latitude: number;
  longitude: number;
  sharing_status: 'off' | 'active';
  authorized_viewer_ids: string[];
  timestamp: unknown;
}

export interface PollutantMeasurement {
  code: 'pm25' | 'pm10' | 'no2' | 'so2' | 'co' | 'o3';
  displayName: string;
  fullName: string;
  value: number | null;
  units: string | null;
  measurementStatus: 'measured' | 'estimated' | 'unavailable';
  sources?: string;
  effects?: string;
}

export interface AirQualityReport {
  locationId: string;
  locationName: string;
  latitude: number;
  longitude: number;
  aqi: number | null;
  aqiIndexCode: string;
  aqiDisplayName: string;
  category: string;
  dominantPollutant: string | null;
  timestamp: string;
  source: string;
  measurementStatus: 'measured' | 'estimated' | 'unavailable';
  quotaExceeded: boolean;
  pollutants: PollutantMeasurement[];
  healthRecommendations: {
    generalPopulation?: string;
    elderly?: string;
    children?: string;
    lungDiseasePopulation?: string;
    heartDiseasePopulation?: string;
    athletes?: string;
    pregnantWomen?: string;
  } | null;
  fallbackReason?: string;
}

export interface Pm25TrendPoint {
  id: string;
  locationId: string;
  locationName: string;
  pm25: number;
  aqi: number;
  source: string;
  timestampMs: number;
  timeLabel: string;
  fullTimeLabel: string;
}

export interface MonitoringStation {
  id: string;
  name: string;
  city: string;
  region: string;
  latitude: number;
  longitude: number;
  aqi: number | null;
  aqiIndexCode?: string;
  aqiDisplayName?: string;
  category: string;
  pm25: number | null;
  pm25Timestamp?: string;
  pm10: number | null;
  pm10Timestamp?: string;
  measurementStatus: 'measured' | 'estimated' | 'unavailable';
  source: string;
  timestamp: string;
}

export interface StationsResponse {
  source: string;
  stationFeedAvailable: boolean;
  message?: string;
  timestamp: string;
  stations: MonitoringStation[];
}

export type NotificationType =
  | 'high_aqi'
  | 'severe_warning'
  | 'hotspot_nearby'
  | 'community_report'
  | 'forecast_warning'
  | 'pm25_spike'
  | 'low_visibility'
  | 'group_alert';

export interface AppNotification {
  notification_id: string;
  user_id: string;
  notification_type: NotificationType;
  title: string;
  message: string;
  ai_explanation?: string;
  location_name?: string;
  aqi_value?: number;
  aqi_scale?: string;
  pollutant_summary?: string;
  provider?: string;
  reading_timestamp?: string;
  precautions?: string[];
  severity?: 'info' | 'moderate' | 'high' | 'severe';
  alert_signature?: string;
  read_status: 'unread' | 'read';
  group_id?: string;
  group_name?: string;
  sender_id?: string;
  sender_name?: string;
  timestamp: unknown;
}

export interface CommunityPollutionReport {
  report_id: string;
  community_id: string;
  author_id: string;
  author_name: string;
  location_name: string;
  latitude: number;
  longitude: number;
  severity: 'moderate' | 'high' | 'severe';
  description: string;
  visible_to_uids: string[];
  timestamp: unknown;
}

export interface AqiCategoryInfo {
  label: string;
  rangeLabel: string;
  scaleName: string;
  textColor: string;
  bgTint: string;
  borderColor: string;
  markerBg: string;
  summary: string;
  precautions: string[];
}

// Phase 2 Interfaces
export interface ForecastHourPoint {
  timestamp: string;
  aqi: number | null;
  category: string;
  dominantPollutant: string | null;
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  o3: number | null;
  predictedStatus: 'predicted';
}

export interface ForecastDailySummary {
  dateKey: string;
  dayLabel: string;
  minAqi: number | null;
  maxAqi: number | null;
  avgAqi: number | null;
  peakPm25: number | null;
  peakTimestamp: string | null;
  dominantCategory: string;
}

export interface AirQualityForecast {
  locationName: string;
  latitude: number;
  longitude: number;
  source: string;
  isPrediction: true;
  dataKind: 'predicted_forecast';
  aqiIndexCode: string;
  aqiDisplayName: string;
  updatedAt: string;
  forecastStart: string;
  forecastEnd: string;
  trendDirection: 'worsening' | 'improving' | 'steady';
  peakAqi: number | null;
  peakTimestamp: string | null;
  hourlyPoints: ForecastHourPoint[];
  dailySummaries: ForecastDailySummary[];
  fallbackReason?: string;
  quotaExceeded: boolean;
}

export type VisibilityLevel = 'dense_fog' | 'fog' | 'mist_haze' | 'adequate';

export interface VisibilityHourlyForecast {
  timestamp: string;
  visibilityMeters: number;
  level: VisibilityLevel;
  levelLabel: string;
  observationKind: 'forecast';
}

export interface VisibilityConditions {
  locationName: string;
  latitude: number;
  longitude: number;
  source: string;
  observationKind: 'observed' | 'current_model';
  timestamp: string;
  visibilityMeters: number;
  visibilityKm: number;
  level: VisibilityLevel;
  levelLabel: string;
  severity: 'normal' | 'moderate' | 'high' | 'severe';
  weatherConditionText: string;
  temperatureC: number | null;
  relativeHumidity: number | null;
  windSpeedKmh: number | null;
  travelAdvisory: string;
  thresholdsDocumented: Array<{
    level: VisibilityLevel;
    rangeLabel: string;
    meaning: string;
  }>;
  upcomingLowVisibilityWindow: {
    timestamp: string;
    visibilityMeters: number;
    levelLabel: string;
  } | null;
  hourlyForecast: VisibilityHourlyForecast[];
  fallbackReason?: string;
}

export interface GeocodedPlace {
  label: string;
  latitude: number;
  longitude: number;
  provider: string;
}

export interface RouteWaypointSample {
  latitude: number;
  longitude: number;
  distanceKmFromStart: number;
  aqi: number | null;
  aqiIndexCode: string | null;
  aqiDisplayName: string | null;
  pm25: number | null;
  source: string | null;
  measurementStatus: 'measured' | 'estimated' | 'unavailable';
  timestamp: string | null;
}

export interface SmogAwareRouteOption {
  routeId: string;
  label: string;
  description: string;
  routeProvider: string;
  distanceMeters: number;
  distanceKm: number;
  durationSeconds: number;
  durationText: string;
  encodedPolyline: string;
  path: Array<{ lat: number; lng: number }>;
  averageAqi: number | null;
  peakAqi: number | null;
  averagePm25: number | null;
  aqiIndexCode: string;
  aqiDisplayName: string;
  aqiScaleCompatible: boolean;
  exposureScore: number | null;
  exposureScoreUnit: string;
  exposureScoreMethod: 'pm25_time_proxy' | 'compatible_aqi_time_proxy' | 'unavailable';
  exposureLevel:
    | 'Lower Relative Exposure'
    | 'Moderate Exposure'
    | 'Elevated Exposure'
    | 'Severe Exposure'
    | 'Insufficient Exposure Data';
  sampledWaypoints: RouteWaypointSample[];
  coverage: {
    sampledCount: number;
    validCount: number;
    coverageRatio: number;
    samplingStrategy: string;
    providers: string[];
    oldestTimestamp: string | null;
    newestTimestamp: string | null;
    sparseOrOutdated: boolean;
    limitationNote: string;
  };
}

export interface SmogAwareRoutePlan {
  origin: GeocodedPlace;
  destination: GeocodedPlace;
  travelMode: 'DRIVE' | 'TWO_WHEELER' | 'BICYCLE' | 'WALK';
  routeProvider: string;
  aqiProviders: string[];
  scalesPresent: string[];
  scalesConsistent: boolean;
  exposureMethodLabel: string;
  scaleNotice?: string;
  recommendedRouteId: string;
  fastestRouteId: string;
  comparisonReason: string;
  safetyNote: string;
  generatedAt: string;
  routes: SmogAwareRouteOption[];
  fallbackReason?: string;
}

export interface PersonalizedRecommendation {
  locationName: string;
  headline: string;
  summary: string;
  maskGuidance: string;
  recommendedWindow: string;
  commuteNote: string;
  actions: string[];
  timeOfDayLabel: string;
  basedOn: {
    aqi: number | null;
    aqiDisplayName: string | null;
    dominantPollutant: string | null;
    forecastTrend: string | null;
    visibilityMeters: number | null;
    locationPermitted: boolean;
  };
  generatedBy: 'ai' | 'rules';
  disclaimer: string;
  generatedAt: string;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  model?: string;
  actionProposal?: import('../services/aiService').AssistantActionProposal | null;
}

