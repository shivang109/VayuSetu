import { describe, expect, it } from 'vitest';
import {
  INDIA_STATES,
  INDIA_DISTRICTS,
  getStates,
  getDistrictsForState,
  getDistrictCoordinates,
  findDistrictByName,
} from './indiaDistricts';
import { getCityCoordinates } from '../utils/aqiCalculator';

describe('India 28 States & Districts Dataset Integrity', () => {
  it('contains exactly all 28 Indian States', () => {
    const states = getStates();
    expect(states).toHaveLength(28);
    // Confirm presence of key states
    expect(states).toContain('Andhra Pradesh');
    expect(states).toContain('Maharashtra');
    expect(states).toContain('West Bengal');
    expect(states).toContain('Tamil Nadu');
    expect(states).toContain('Gujarat');
    expect(states).toContain('Kerala');
    expect(states).toContain('Punjab');
    expect(states).toContain('Rajasthan');
    expect(states).toContain('Uttar Pradesh');
  });

  it('keeps states strictly in alphabetical order', () => {
    const states = getStates();
    const sorted = [...states].sort((a, b) => a.localeCompare(b));
    expect(states).toEqual(sorted);
  });

  it('keeps districts strictly in alphabetical order within each state', () => {
    for (const state of INDIA_STATES) {
      const districts = getDistrictsForState(state);
      expect(districts.length).toBeGreaterThan(0);
      const names = districts.map((d) => d.name);
      const sortedNames = [...names].sort((a, b) => a.localeCompare(b));
      expect(names).toEqual(sortedNames);
    }
  });

  it('every district has valid latitude and longitude within Indian bounds', () => {
    for (const state of INDIA_STATES) {
      const districts = getDistrictsForState(state);
      for (const d of districts) {
        expect(d.name.length).toBeGreaterThan(0);
        // India latitude ~ 6.0 to 37.5, longitude ~ 68.0 to 97.5
        expect(d.lat).toBeGreaterThanOrEqual(6.0);
        expect(d.lat).toBeLessThanOrEqual(37.5);
        expect(d.lng).toBeGreaterThanOrEqual(68.0);
        expect(d.lng).toBeLessThanOrEqual(97.5);
      }
    }
  });

  it('district dropdown only shows districts belonging to selected state', () => {
    const mhDistricts = getDistrictsForState('Maharashtra');
    const districtNames = mhDistricts.map((d) => d.name);
    expect(districtNames).toContain('Palghar');
    expect(districtNames).toContain('Pune');
    expect(districtNames).not.toContain('Ananthapuramu');
    expect(districtNames).not.toContain('Patna');

    const apDistricts = getDistrictsForState('Andhra Pradesh');
    const apNames = apDistricts.map((d) => d.name);
    expect(apNames).toContain('Ananthapuramu');
    expect(apNames).not.toContain('Palghar');
  });

  it('returns empty array when querying an invalid state', () => {
    expect(getDistrictsForState('NonExistentState')).toEqual([]);
  });

  it('resolves district coordinates accurately', () => {
    const coords = getDistrictCoordinates('Maharashtra', 'Palghar');
    expect(coords).not.toBeNull();
    expect(coords?.lat).toBeCloseTo(19.7, 1);
    expect(coords?.lng).toBeCloseTo(72.77, 1);
  });

  it('finds district by name across all states', () => {
    const found = findDistrictByName('Palghar');
    expect(found).not.toBeNull();
    expect(found?.state).toBe('Maharashtra');
    expect(found?.district.name).toBe('Palghar');

    const foundAP = findDistrictByName('Visakhapatnam');
    expect(foundAP).not.toBeNull();
    expect(foundAP?.state).toBe('Andhra Pradesh');
  });

  it('aqiCalculator getCityCoordinates resolves district names and "District, State" pairs', () => {
    const palgharCoords = getCityCoordinates('Palghar, Maharashtra');
    expect(palgharCoords.lat).toBeCloseTo(19.7, 1);
    expect(palgharCoords.lng).toBeCloseTo(72.77, 1);

    const directPalghar = getCityCoordinates('Palghar');
    expect(directPalghar.lat).toBeCloseTo(19.7, 1);
    expect(directPalghar.lng).toBeCloseTo(72.77, 1);

    // Fallback coordinates for unknown
    const unknown = getCityCoordinates('UnknownLocation123');
    expect(unknown.lat).toBeCloseTo(28.6139, 4);
    expect(unknown.lng).toBeCloseTo(77.209, 3);
  });
});
