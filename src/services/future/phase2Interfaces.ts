/**
 * Phase 2 Extension Contracts — Generative AI & Smart Navigation
 *
 * Architectural extension points only. Concrete implementations will be wired
 * in Phase 2 without modifying Phase 1 UI shells or Firestore schemas.
 */

export interface Phase2RiskContext {
  latitude: number;
  longitude: number;
  currentAqi: number;
  dominantPollutant: string | null;
  sensitiveGroupProfile?: 'general' | 'children' | 'elderly' | 'respiratory' | 'cardiac';
}

export interface IAIEnvironmentalAssistantService {
  askEnvironmentalQuestion(prompt: string, context: Phase2RiskContext): Promise<{
    answer: string;
    citations: string[];
    generatedAt: string;
  }>;
}

export interface IPersonalizedRecommendationService {
  generateDailyAdvisory(userId: string, context: Phase2RiskContext): Promise<{
    summary: string;
    recommendedExposureWindowMinutes: number;
    maskGrade: 'none' | 'n95' | 'n99';
  }>;
}

export interface ISmogAwareRouteService {
  computeLowestExposureRoute(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number }
  ): Promise<{
    polylineEncoded: string;
    estimatedExposureScore: number;
    visibilityWarnings: string[];
  }>;
}

export interface IPollutionForecastService {
  get72HourForecast(latitude: number, longitude: number): Promise<
    Array<{
      timestamp: string;
      predictedAqi: number;
      confidenceInterval: [number, number];
      visibilityMeters: number | null;
    }>
  >;
}
