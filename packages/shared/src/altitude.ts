import type { OrbitRegime } from './simulation';

export const MIN_ALTITUDE_KM = 250;
export const MAX_ALTITUDE_KM = 384400;

const MIN_ALTITUDE_LOG10 = Math.log10(MIN_ALTITUDE_KM);
const MAX_ALTITUDE_LOG10 = Math.log10(MAX_ALTITUDE_KM);

export function clampAltitudeKm(altitudeKm: number): number {
  if (Number.isNaN(altitudeKm)) return MIN_ALTITUDE_KM;
  return Math.max(MIN_ALTITUDE_KM, Math.min(MAX_ALTITUDE_KM, altitudeKm));
}

/**
 * Logarithmic mapping between slider [0..1] and altitude [MIN_ALTITUDE_KM..MAX_ALTITUDE_KM].
 */
export function normalizedToAltitudeKm(t: number): number {
  const clamped = Number.isNaN(t) ? 0 : Math.max(0, Math.min(1, t));
  return Math.pow(10, MIN_ALTITUDE_LOG10 + clamped * (MAX_ALTITUDE_LOG10 - MIN_ALTITUDE_LOG10));
}

export function altitudeKmToNormalized(altitudeKm: number): number {
  const clamped = clampAltitudeKm(altitudeKm);
  return (Math.log10(clamped) - MIN_ALTITUDE_LOG10) / (MAX_ALTITUDE_LOG10 - MIN_ALTITUDE_LOG10);
}

/**
 * Classify orbital altitude regime.
 */
export function classifyOrbitRegime(altitudeKm: number): OrbitRegime {
  if (altitudeKm < 2000) return 'LEO';
  if (altitudeKm < 34000) return 'MEO';
  if (altitudeKm < 42000) return 'GEO';
  return 'DEEP';
}
