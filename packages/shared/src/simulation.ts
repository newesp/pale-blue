export type CameraPresetId = 'leo' | 'terminator' | 'aurora' | 'geo' | 'pbd';

export type OrbitRegime = 'LEO' | 'MEO' | 'GEO' | 'DEEP';

export const TIME_SCALES = [1, 20, 120] as const;

export type TimeScale = (typeof TIME_SCALES)[number];

export type TextureQualityTier = 'boot' | 'hd';

export interface PresetSpec {
  readonly id: CameraPresetId;
  readonly label: string;
  readonly altitudeKm: number;
  readonly orbitPhaseRad: number;
  readonly inclinationDeg: number;
  readonly ascendingNodeDeg: number;
  /** Initial free-look pitch offset in radians (negative looks down toward Earth horizon). */
  readonly lookPitchRad: number;
  /** Initial free-look yaw offset in radians. */
  readonly lookYawRad: number;
  /** Simulated UTC minutes from midnight (0..1440). */
  readonly utcMinutes: number;
  /** Day of year (1..365) for solar declination. */
  readonly dayOfYear: number;
  readonly cruiseEnabled: boolean;
}

export interface SimulationCoreState {
  readonly altitudeKm: number;
  readonly utcMinutes: number;
  readonly dayOfYear: number;
  readonly timeScale: TimeScale;
  readonly cruiseEnabled: boolean;
  readonly activePreset: CameraPresetId | null;
}

export interface CameraTelemetrySnapshot {
  readonly altitudeKm: number;
  readonly orbitalSpeedKmS: number;
  readonly subSatelliteLatDeg: number;
  readonly subSatelliteLonDeg: number;
  readonly regime: OrbitRegime;
}

export function isOrbitRegime(value: unknown): value is OrbitRegime {
  switch (value) {
    case 'LEO':
    case 'MEO':
    case 'GEO':
    case 'DEEP':
      return true;
    default:
      return false;
  }
}

export function isTimeScale(value: unknown): value is TimeScale {
  return value === 1 || value === 20 || value === 120;
}

export function isTextureQualityTier(value: unknown): value is TextureQualityTier {
  return value === 'boot' || value === 'hd';
}
