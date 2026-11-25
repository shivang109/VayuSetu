export interface PollutantPayload {
  code: 'pm25' | 'pm10' | 'no2' | 'so2' | 'co' | 'o3';
  displayName: string;
  fullName: string;
  value: number | null;
  units: string | null;
  measurementStatus: 'measured' | 'estimated' | 'unavailable';
  sources?: string;
  effects?: string;
}

export interface NormalizedAirQualityResponse {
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
  pollutants: PollutantPayload[];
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

export interface MonitoringStationPayload {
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

export interface StationsGridResponse {
  source: string;
  stationFeedAvailable: boolean;
  message?: string;
  timestamp: string;
  stations: MonitoringStationPayload[];
}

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

export interface AirQualityForecastResponse {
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

export interface VisibilityConditionsResponse {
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

export interface SmogAwareRouteResponse {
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

export interface UserSafetyPreferencesPayload {
  commute_mode: 'walking' | 'two_wheeler' | 'car' | 'public_transit' | 'remote';
  outdoor_exposure_window: 'minimal' | 'moderate' | 'extended';
  household_profile: 'general' | 'children_elderly' | 'extra_caution';
  preferred_activity: 'indoors' | 'light_walk' | 'exercise' | 'commute';
  forecast_alerts: boolean;
  visibility_alerts: boolean;
}
