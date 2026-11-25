/**
 * Phase 3 Extension Contracts — Accident Detection & Emergency Response
 *
 * Architectural extension points only. Concrete sensor listeners and
 * emergency escalation workflows will be integrated in Phase 3.
 */

export interface MotionTelemetrySample {
  accelerometer: { x: number; y: number; z: number };
  gyroscope: { alpha: number; beta: number; gamma: number };
  timestampMs: number;
}

export interface IDeviceMotionSensorService {
  requestPermissions(): Promise<'granted' | 'denied'>;
  subscribe(onSample: (sample: MotionTelemetrySample) => void): () => void;
}

export interface IAccidentDetectionService {
  evaluateImpactEvent(samples: MotionTelemetrySample[]): Promise<{
    possibleIncident: boolean;
    confidence: number;
    requiresVerificationCountdownSeconds: 180;
  }>;
}

export interface IEmergencyContactService {
  listTrustedContacts(userId: string): Promise<Array<{ contactId: string; name: string; phoneOrUid: string }>>;
}

export interface IIncidentNotificationService {
  dispatchPendingVerificationAlert(incidentId: string, countdownSeconds: number): Promise<void>;
  cancelIncidentWithinCountdown(incidentId: string, userId: string): Promise<void>;
}

export interface IEmergencyEscalationService {
  escalateVerifiedEmergency(incidentId: string, coordinates: { lat: number; lng: number }): Promise<{
    notifiedContactIds: string[];
    nearestHospitals: Array<{ name: string; distanceKm: number }>;
    escalationTimestamp: string;
  }>;
}
