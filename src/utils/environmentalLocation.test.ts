import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  useEffect: vi.fn(),
}));

vi.mock('react', () => ({ useEffect: fakes.useEffect }));

import {
  isCurrentEnvironmentalRequest,
  resolveActiveEnvironmentalLocation,
  useEnvironmentalLocationLoad,
} from './environmentalLocation';

let previousDependencies: readonly unknown[] | undefined;

beforeEach(() => {
  previousDependencies = undefined;
  fakes.useEffect.mockReset().mockImplementation(
    (effect: () => void, dependencies: readonly unknown[]) => {
      const dependenciesChanged =
        !previousDependencies ||
        dependencies.length !== previousDependencies.length ||
        dependencies.some((value, index) => !Object.is(value, previousDependencies?.[index]));
      if (dependenciesChanged) {
        previousDependencies = [...dependencies];
        effect();
      }
    }
  );
});

describe('active environmental location', () => {
  it('loads one environmental batch for a district selection and avoids a duplicate target', () => {
    const load = vi.fn(async () => undefined);
    const ghaziabad = {
      label: 'Ghaziabad, Uttar Pradesh',
      lat: 28.67,
      lng: 77.43,
    };

    useEnvironmentalLocationLoad(true, ghaziabad, load);
    useEnvironmentalLocationLoad(true, { ...ghaziabad }, load);

    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(28.67, 77.43, 'Ghaziabad, Uttar Pradesh');
  });

  it('starts a new environmental batch when switching districts', () => {
    const load = vi.fn(async () => undefined);
    useEnvironmentalLocationLoad(
      true,
      { label: 'Ghaziabad, Uttar Pradesh', lat: 28.67, lng: 77.43 },
      load
    );
    useEnvironmentalLocationLoad(
      true,
      { label: 'Faridabad, Haryana', lat: 28.4, lng: 77.31 },
      load
    );

    expect(load.mock.calls).toEqual([
      [28.67, 77.43, 'Ghaziabad, Uttar Pradesh'],
      [28.4, 77.31, 'Faridabad, Haryana'],
    ]);
  });

  it('resolves a selected district as the single active monitoring target', () => {
    const location = resolveActiveEnvironmentalLocation({
      isGpsActive: false,
      gpsLocationLabel: null,
      ownLocation: { latitude: 28.7, longitude: 77.1 },
      selectedLocation: { label: 'Ghaziabad, Uttar Pradesh', lat: 28.67, lng: 77.43 },
      userCity: 'New Delhi',
    });

    expect(location).toEqual({
      label: 'Ghaziabad, Uttar Pradesh',
      lat: 28.67,
      lng: 77.43,
    });
  });

  it('switches environmental requests to the newly selected district', () => {
    const first = resolveActiveEnvironmentalLocation({
      isGpsActive: false,
      gpsLocationLabel: null,
      ownLocation: null,
      selectedLocation: { label: 'Ghaziabad, Uttar Pradesh', lat: 28.67, lng: 77.43 },
      userCity: 'New Delhi',
    });
    const second = resolveActiveEnvironmentalLocation({
      isGpsActive: false,
      gpsLocationLabel: null,
      ownLocation: null,
      selectedLocation: { label: 'Faridabad, Haryana', lat: 28.4, lng: 77.31 },
      userCity: 'New Delhi',
    });

    expect(first.label).toBe('Ghaziabad, Uttar Pradesh');
    expect(second).toEqual({
      label: 'Faridabad, Haryana',
      lat: 28.4,
      lng: 77.31,
    });
  });

  it('keeps an active GPS location distinct from a manually selected district', () => {
    const activeLocation = resolveActiveEnvironmentalLocation({
      isGpsActive: true,
      gpsLocationLabel: 'Current GPS Location',
      ownLocation: { latitude: 28.52, longitude: 77.21 },
      selectedLocation: { label: 'Ghaziabad, Uttar Pradesh', lat: 28.67, lng: 77.43 },
      userCity: 'New Delhi',
    });

    const load = vi.fn(async () => undefined);
    useEnvironmentalLocationLoad(true, activeLocation, load);

    expect(activeLocation).toEqual({
      label: 'Current GPS Location',
      lat: 28.52,
      lng: 77.21,
    });
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(28.52, 77.21, 'Current GPS Location');
  });

  it('falls back to the profile location when a district selection is cleared', () => {
    const location = resolveActiveEnvironmentalLocation({
      isGpsActive: false,
      gpsLocationLabel: null,
      ownLocation: null,
      selectedLocation: null,
      userCity: 'New Delhi',
    });
    const load = vi.fn(async () => undefined);
    useEnvironmentalLocationLoad(true, location, load);

    expect(location).toEqual({
      label: 'New Delhi',
      lat: 28.6139,
      lng: 77.209,
    });
    expect(load).toHaveBeenCalledWith(28.6139, 77.209, 'New Delhi');
  });

  it('rejects a stale environmental response after a newer location request starts', () => {
    expect(isCurrentEnvironmentalRequest(1, 2)).toBe(false);
    expect(isCurrentEnvironmentalRequest(2, 2)).toBe(true);
  });
});
