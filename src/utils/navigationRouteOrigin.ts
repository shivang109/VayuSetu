import type { RouteEndpointInput } from '../services/navigationService';

export interface RouteGpsCoordinates {
  lat: number;
  lng: number;
}

export async function requestCurrentLocationRouteOrigin(
  requestGpsCoordinates: () => Promise<RouteGpsCoordinates>,
  onOriginSelected: (origin: RouteEndpointInput) => void,
  onRequestFailed: (error: unknown) => void
): Promise<void> {
  try {
    const coordinates = await requestGpsCoordinates();
    onOriginSelected({
      lat: coordinates.lat,
      lng: coordinates.lng,
      label: 'Current GPS Location',
    });
  } catch (error) {
    onRequestFailed(error);
  }
}

export function resolveRouteEndpoint(
  selection: RouteEndpointInput | null,
  text: string
): RouteEndpointInput {
  return selection?.lat !== undefined ? selection : { query: text.trim() };
}
