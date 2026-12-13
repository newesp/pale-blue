import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  altitudeKmToNormalized,
  classifyOrbitRegime,
  computeEphemeris,
  computeOrbitalSpeedKmS,
  equationOfTimeMinutes,
  getCurrentUtcSolarClock,
  latLonDegToLocalUnit,
  normalizedToAltitudeKm,
  worldPositionToLatLonDeg,
} from '../src/domain/ephemeris';
import { MAX_ALTITUDE_KM, MIN_ALTITUDE_KM } from '../src/domain/constants';
import { PRESET_ORDER, PRESET_REGISTRY } from '../src/domain/presets';

describe('ephemeris & orbital math', () => {
  it('computes ISS orbital speed near 7.66 km/s at 408 km', () => {
    const speed = computeOrbitalSpeedKmS(408);
    expect(speed).toBeGreaterThan(7.64);
    expect(speed).toBeLessThan(7.69);
  });

  it('round-trips logarithmic altitude normalization cleanly', () => {
    for (const km of [MIN_ALTITUDE_KM, 408, 2000, 35786, MAX_ALTITUDE_KM]) {
      const norm = altitudeKmToNormalized(km);
      const back = normalizedToAltitudeKm(norm);
      expect(back).toBeCloseTo(km, 3);
    }
  });

  it('places subsolar longitude at 0° at 12:00 UTC, 90°E at 06:00 UTC, and 90°W at 18:00 UTC', () => {
    const cases = [
      { utcMin: 720, expectedLon: 0 },
      { utcMin: 360, expectedLon: 90 },
      { utcMin: 1080, expectedLon: -90 },
      { utcMin: 240, expectedLon: 120 },
    ];
    for (const { utcMin, expectedLon } of cases) {
      const eph = computeEphemeris(utcMin, 80); // Vernal equinox -> declination ~ 0
      const subsolar = worldPositionToLatLonDeg(eph.sunDirection, eph.earthRotationRad);
      expect(subsolar.latDeg).toBeCloseTo(0, 1);
      expect(subsolar.lonDeg).toBeCloseTo(expectedLon, 1);
    }
  });

  it('round-trips lat/lon through local unit vector and Earth rotation', () => {
    const earthRot = 1.234;
    const local = latLonDegToLocalUnit(25.0, 121.5);
    const world = local.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), earthRot);
    const back = worldPositionToLatLonDeg(world, earthRot);
    expect(back.latDeg).toBeCloseTo(25.0, 4);
    expect(back.lonDeg).toBeCloseTo(121.5, 4);
  });

  it('classifies orbital regimes and covers all preset registry keys', () => {
    expect(classifyOrbitRegime(408)).toBe('LEO');
    expect(classifyOrbitRegime(20200)).toBe('MEO');
    expect(classifyOrbitRegime(35786)).toBe('GEO');
    expect(classifyOrbitRegime(384400)).toBe('DEEP');

    for (const id of PRESET_ORDER) {
      expect(PRESET_REGISTRY[id].id).toBe(id);
      expect(PRESET_REGISTRY[id].altitudeKm).toBeGreaterThanOrEqual(MIN_ALTITUDE_KM);
      expect(PRESET_REGISTRY[id].altitudeKm).toBeLessThanOrEqual(MAX_ALTITUDE_KM);
    }
  });

  it('computes realistic Equation of Time and real-time UTC solar clock', () => {
    // Peak positive EoT occurs around early November (~+16 min); negative around mid-February (~-14 min)
    expect(equationOfTimeMinutes(307)).toBeGreaterThan(12);
    expect(equationOfTimeMinutes(43)).toBeLessThan(-10);

    const sampleDate = new Date('2026-06-21T12:30:00.000Z');
    const clock = getCurrentUtcSolarClock(sampleDate);
    expect(clock.dayOfYear).toBe(172);
    expect(clock.utcMinutes).toBeCloseTo(750, 3);
    expect(clock.apparentSolarMinutes).toBeGreaterThan(730);
    expect(clock.apparentSolarMinutes).toBeLessThan(770);
  });
});
