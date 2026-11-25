/**
 * Phase 4 Extension Contracts — Observability, Testing & Deployment Config
 */

export interface ILoggerService {
  info(event: string, metadata?: Record<string, unknown>): void;
  warn(event: string, metadata?: Record<string, unknown>): void;
  error(event: string, err: unknown, metadata?: Record<string, unknown>): void;
}

export interface IErrorMonitorService {
  captureException(error: Error, context?: Record<string, unknown>): void;
}

export interface DeploymentConfig {
  phase: 1 | 2 | 3 | 4;
  environment: 'development' | 'staging' | 'production';
  enabledProviders: {
    googleAirQuality: boolean;
    openMeteoFallback: boolean;
    cpcbDirectAdapter: boolean;
  };
}

export const PHASE_1_DEPLOYMENT_CONFIG: DeploymentConfig = {
  phase: 1,
  environment: import.meta.env.MODE === 'production' ? 'production' : 'development',
  enabledProviders: {
    googleAirQuality: true,
    openMeteoFallback: true,
    cpcbDirectAdapter: false,
  },
};
