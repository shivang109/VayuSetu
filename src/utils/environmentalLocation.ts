import { useEffect } from 'react';
import { getCityCoordinates } from './aqiCalculator';

export interface EnvironmentalLocation {
  label: string;
  lat: number;
  lng: number;
}

export function useEnvironmentalLocationLoad(
  enabled: boolean,
  location: EnvironmentalLocation,
  load: (lat: number, lng: number, label: string) => Promise<void>
): void {
  useEffect(() => {
    if (enabled) {
      void load(location.lat, location.lng, location.label);
    }
  }, [enabled, location.lat, location.lng, location.label, load]);
}

export function resolveActiveEnvironmentalLocation(params: {
  isGpsActive: boolean;
  gpsLocationLabel: string | null;
  ownLocation: { latitude: number; longitude: number } | null;
  selectedLocation: EnvironmentalLocation | null;
  userCity: string;
}): EnvironmentalLocation {
  const { isGpsActive, gpsLocationLabel, ownLocation, selectedLocation, userCity } = params;
  const hasOwnCoordinates =
    ownLocation !== null &&
    Number.isFinite(ownLocation.latitude) &&
    Number.isFinite(ownLocation.longitude);
  const label =
    isGpsActive && gpsLocationLabel ? gpsLocationLabel : selectedLocation?.label || userCity;

  if (isGpsActive && hasOwnCoordinates) {
    return { label, lat: ownLocation.latitude, lng: ownLocation.longitude };
  }
  if (selectedLocation) {
    return { label, lat: selectedLocation.lat, lng: selectedLocation.lng };
  }
  if (hasOwnCoordinates) {
    return { label, lat: ownLocation.latitude, lng: ownLocation.longitude };
  }
  return { label, ...getCityCoordinates(userCity) };
}

export function isCurrentEnvironmentalRequest(requestId: number, activeRequestId: number): boolean {
  return requestId === activeRequestId;
}
