import { TIME_SCALES, type OrbitRegime, type TimeScale } from '@pale-blue/shared';
import { Platform } from 'react-native';

export const COLORS = {
  bgSpace: '#010206',
  inkPrimary: 'rgba(240, 246, 255, 0.94)',
  inkSecondary: 'rgba(176, 196, 222, 0.78)',
  inkMuted: 'rgba(140, 165, 198, 0.56)',
  panelBg: 'rgba(8, 14, 26, 0.66)',
  panelBgStrong: 'rgba(6, 12, 24, 0.86)',
  panelBorder: 'rgba(148, 190, 255, 0.18)',
  accentAtmo: '#5bb8ff',
  accentAtmoBg: 'rgba(30, 68, 118, 0.56)',
  accentAtmoBorder: 'rgba(91, 184, 255, 0.72)',
  accentLive: '#4df0a8',
  accentLiveBg: 'rgba(18, 86, 62, 0.56)',
  accentLiveBorder: 'rgba(77, 240, 168, 0.72)',
  accentError: '#ff7b7b',
  accentErrorBg: 'rgba(96, 26, 26, 0.68)',
  accentErrorBorder: 'rgba(255, 123, 123, 0.62)',
} as const;

export const MONO_FONT_FAMILY = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const REGIME_LABELS: Readonly<Record<OrbitRegime, string>> = {
  LEO: '近地軌道',
  MEO: '中地軌道',
  GEO: '同步軌道',
  DEEP: '深空',
};

const ALTITUDE_FORMATTER = new Intl.NumberFormat('en-US');

export function formatAltitudeKm(altitudeKm: number): string {
  return `${ALTITUDE_FORMATTER.format(Math.round(altitudeKm))} km`;
}

export function formatOrbitalSpeed(speedKmS: number): string {
  return `${speedKmS.toFixed(2)} km/s`;
}

export function formatLatLon(latDeg: number, lonDeg: number): string {
  const ns = latDeg >= 0 ? 'N' : 'S';
  const ew = lonDeg >= 0 ? 'E' : 'W';
  return `${Math.abs(latDeg).toFixed(1)}°${ns}, ${Math.abs(lonDeg).toFixed(1)}°${ew}`;
}

export function formatUtcMinutes(utcMinutes: number): string {
  const normalized = ((Math.floor(utcMinutes) % 1440) + 1440) % 1440;
  const hours = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mins = String(normalized % 60).padStart(2, '0');
  return `${hours}:${mins} UTC`;
}

export function nextTimeScale(current: TimeScale): TimeScale {
  const idx = TIME_SCALES.indexOf(current);
  const nextIdx = idx >= 0 ? (idx + 1) % TIME_SCALES.length : 0;
  return TIME_SCALES[nextIdx] ?? 1;
}
