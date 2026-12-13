import * as THREE from 'three';
import {
  EARTH_OBLIQUITY_RAD,
  EARTH_RADIUS_KM,
  GM_EARTH_KM3_S2,
  MAX_ALTITUDE_KM,
  MIN_ALTITUDE_KM,
  MOON_DISTANCE,
} from './constants';
import type { EphemerisSnapshot } from './types';

const TWO_PI = Math.PI * 2;

/**
 * Compute Earth's Keplerian circular orbital speed at a given altitude above mean sea level.
 */
export function computeOrbitalSpeedKmS(altitudeKm: number): number {
  const rKm = EARTH_RADIUS_KM + Math.max(0, altitudeKm);
  return Math.sqrt(GM_EARTH_KM3_S2 / rKm);
}

/**
 * Compute angular velocity (rad/s) for circular orbit at given altitude.
 */
export function computeOrbitalAngularSpeedRadS(altitudeKm: number): number {
  const rKm = EARTH_RADIUS_KM + Math.max(0, altitudeKm);
  return Math.sqrt(GM_EARTH_KM3_S2 / (rKm * rKm * rKm));
}

/**
 * Logarithmic mapping between slider [0..1] and altitude [MIN_ALTITUDE_KM..MAX_ALTITUDE_KM].
 */
export function normalizedToAltitudeKm(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const minLog = Math.log10(MIN_ALTITUDE_KM);
  const maxLog = Math.log10(MAX_ALTITUDE_KM);
  return Math.pow(10, minLog + clamped * (maxLog - minLog));
}

export function altitudeKmToNormalized(altitudeKm: number): number {
  const clamped = Math.max(MIN_ALTITUDE_KM, Math.min(MAX_ALTITUDE_KM, altitudeKm));
  const minLog = Math.log10(MIN_ALTITUDE_KM);
  const maxLog = Math.log10(MAX_ALTITUDE_KM);
  return (Math.log10(clamped) - minLog) / (maxLog - minLog);
}

/**
 * Classify orbital altitude regime.
 */
export function classifyOrbitRegime(altitudeKm: number): 'LEO' | 'MEO' | 'GEO' | 'DEEP' {
  if (altitudeKm < 2000) return 'LEO';
  if (altitudeKm < 34000) return 'MEO';
  if (altitudeKm < 42000) return 'GEO';
  return 'DEEP';
}

/**
 * Pure solar & lunar ephemeris model in Earth-centered inertial (ECI-like Y-up) frame.
 * Earth's prime meridian (lon=0) points toward +X when earthRotationRad = 0; +Y is Geographic North.
 */
export function computeEphemeris(
  utcMinutes: number,
  dayOfYear: number,
  target?: { sunDirection: THREE.Vector3; moonPosition: THREE.Vector3 }
): EphemerisSnapshot {
  const normalizedMin = ((utcMinutes % 1440) + 1440) % 1440;
  const dayAngle = ((dayOfYear - 80) / 365.25) * TWO_PI; // Vernal equinox ~ day 80
  const solarDeclinationRad = Math.asin(Math.sin(EARTH_OBLIQUITY_RAD) * Math.sin(dayAngle));

  // Subsolar longitude: at 12:00 UTC the Sun is over 0° longitude (prime meridian).
  // In Three.js equirectangular SphereGeometry, texture u=0.5 (lon=0) maps to +X when rotation.y = 0
  // if we align properly. We rotate Sun direction by UTC hour angle in Earth-fixed frame,
  // while keeping Earth mesh stationary at rotation.y = 0 so lat/lon coordinates map cleanly!
  // Wait: to let stars rotate realistically during time-scrubbing OR keep Earth fixed in world space:
  // Earth rotates around +Y by utcAngle; Sun stays nearly fixed at ecliptic longitude (dayAngle).
  const utcFraction = normalizedMin / 1440;
  // At 12:00 UTC (0.5), prime meridian (+X in Earth local) faces the Sun.
  // Prograde rotation (+Y counterclockwise from North) increases rotation.y with UTC time:
  // 06:00 UTC -> noon at 90°E, 12:00 UTC -> noon at 0°, 18:00 UTC -> noon at 90°W.
  const sunAzimuth = dayAngle;
  const earthRotationRad = sunAzimuth + (utcFraction - 0.5) * TWO_PI;

  const cosDec = Math.cos(solarDeclinationRad);
  const sunDirection = target ? target.sunDirection : new THREE.Vector3();
  sunDirection.set(
    cosDec * Math.cos(sunAzimuth),
    Math.sin(solarDeclinationRad),
    -cosDec * Math.sin(sunAzimuth)
  ).normalize();

  // Moon orbital phase (29.53-day synodic cycle, 5.14 deg inclination)
  const lunarCycleAngle = ((dayOfYear + utcFraction) / 29.53059) * TWO_PI + 1.15;
  const lunarInclination = (5.145 * Math.PI) / 180;
  const moonAzimuth = sunAzimuth + lunarCycleAngle;
  const moonLat = Math.sin(lunarCycleAngle * 1.07) * lunarInclination;

  const moonPosition = target ? target.moonPosition : new THREE.Vector3();
  moonPosition.set(
    MOON_DISTANCE * Math.cos(moonLat) * Math.cos(moonAzimuth),
    MOON_DISTANCE * Math.sin(moonLat),
    -MOON_DISTANCE * Math.cos(moonLat) * Math.sin(moonAzimuth)
  );

  return {
    sunDirection,
    moonPosition,
    earthRotationRad,
    solarDeclinationRad,
  };
}

/**
 * Approximate Equation of Time (minutes) for a given day of year (1..366).
 * Accounts for Earth's orbital eccentricity and axial obliquity.
 */
export function equationOfTimeMinutes(dayOfYear: number): number {
  const b = (TWO_PI * (dayOfYear - 81)) / 365;
  return 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
}

/**
 * Extract real-time UTC day-of-year and solar-time minutes (including Equation of Time)
 * from a JS Date for Live Earth sun positioning.
 */
export function getCurrentUtcSolarClock(now: Date = new Date()): {
  readonly dayOfYear: number;
  readonly utcMinutes: number;
  readonly apparentSolarMinutes: number;
} {
  const yearStartUtc = Date.UTC(now.getUTCFullYear(), 0, 1);
  const elapsedDays = (now.getTime() - yearStartUtc) / 86_400_000;
  const dayOfYear = Math.floor(elapsedDays) + 1;
  const utcMinutes =
    now.getUTCHours() * 60 +
    now.getUTCMinutes() +
    now.getUTCSeconds() / 60 +
    now.getUTCMilliseconds() / 60_000;
  const apparentSolarMinutes =
    ((utcMinutes + equationOfTimeMinutes(dayOfYear + utcMinutes / 1440)) % 1440 + 1440) % 1440;

  return {
    dayOfYear,
    utcMinutes,
    apparentSolarMinutes,
  };
}

/**
 * Convert world-space position (in ECI Y-up frame) and Earth's Y-rotation to geocentric lat/lon in degrees.
 * Matches Three.js SphereGeometry equirectangular UV convention:
 * At earthRotationRad = 0, local (+1, 0, 0) corresponds to lon = 0° (Prime Meridian) when sphere is rotated by -PI/2 or standard offset.
 */
export function worldPositionToLatLonDeg(
  worldPos: THREE.Vector3,
  earthRotationRad: number
): { latDeg: number; lonDeg: number } {
  const len = worldPos.length();
  if (len === 0) return { latDeg: 0, lonDeg: 0 };

  const latRad = Math.asin(Math.max(-1, Math.min(1, worldPos.y / len)));
  // Transform worldPos into Earth-fixed local space by rotating by -earthRotationRad around Y
  const cosR = Math.cos(-earthRotationRad);
  const sinR = Math.sin(-earthRotationRad);
  const lx = worldPos.x * cosR + worldPos.z * sinR;
  const lz = -worldPos.x * sinR + worldPos.z * cosR;

  // +X is lon=0, -Z is lon=+90E (right-handed Y-up: rotating East moves from +X toward -Z)
  const lonRad = Math.atan2(-lz, lx);
  return {
    latDeg: (latRad * 180) / Math.PI,
    lonDeg: (lonRad * 180) / Math.PI,
  };
}

/**
 * Convert geographic lat/lon (degrees) to a unit vector in Earth-local space (+Y North, +X lon 0, -Z lon 90E).
 */
export function latLonDegToLocalUnit(latDeg: number, lonDeg: number): THREE.Vector3 {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const cosLat = Math.cos(lat);
  return new THREE.Vector3(
    cosLat * Math.cos(lon),
    Math.sin(lat),
    -cosLat * Math.sin(lon)
  );
}
