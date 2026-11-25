import { describe, expect, it, vi } from 'vitest';
import {
  requestCurrentLocationRouteOrigin,
  resolveRouteEndpoint,
} from './navigationRouteOrigin';

describe('navigation route origin', () => {
  it('uses the coordinates returned by the fresh GPS request', async () => {
    const requestGpsCoordinates = vi.fn().mockResolvedValue({ lat: 19.076, lng: 72.8777 });
    const onOriginSelected = vi.fn();

    await requestCurrentLocationRouteOrigin(
      requestGpsCoordinates,
      onOriginSelected,
      vi.fn()
    );

    expect(onOriginSelected).toHaveBeenCalledWith({
      lat: 19.076,
      lng: 72.8777,
      label: 'Current GPS Location',
    });
  });

  it('does not use previously selected coordinates when fresh GPS coordinates are returned', async () => {
    const previousCoordinates = { lat: 28.6139, lng: 77.209 };
    const freshCoordinates = { lat: 19.076, lng: 72.8777 };
    const onOriginSelected = vi.fn();

    await requestCurrentLocationRouteOrigin(
      async () => freshCoordinates,
      onOriginSelected,
      vi.fn()
    );

    expect(onOriginSelected).toHaveBeenCalledWith(
      expect.objectContaining(freshCoordinates)
    );
    expect(onOriginSelected).not.toHaveBeenCalledWith(
      expect.objectContaining(previousCoordinates)
    );
  });

  it('does not select a fallback route origin when the GPS request fails', async () => {
    const requestError = new Error('Location permission was declined.');
    const requestGpsCoordinates = vi.fn().mockRejectedValue(requestError);
    const onOriginSelected = vi.fn();
    const onRequestFailed = vi.fn();

    await requestCurrentLocationRouteOrigin(
      requestGpsCoordinates,
      onOriginSelected,
      onRequestFailed
    );

    expect(onOriginSelected).not.toHaveBeenCalled();
    expect(onRequestFailed).toHaveBeenCalledWith(requestError);
  });

  it('preserves a manually selected route origin', () => {
    const manualOrigin = {
      lat: 12.9716,
      lng: 77.5946,
      label: 'Manually selected location',
    };

    expect(resolveRouteEndpoint(manualOrigin, 'ignored text')).toBe(manualOrigin);
  });
});
