import type * as THREE from 'three';

export type CameraPresetId = 'leo' | 'terminator' | 'aurora' | 'geo' | 'pbd';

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

export interface EphemerisSnapshot {
  /** Normalized direction vector from Earth center toward the Sun in world space. */
  readonly sunDirection: THREE.Vector3;
  /** Moon center position in world space (scene units). */
  readonly moonPosition: THREE.Vector3;
  /** Greenwich Mean Sidereal / Earth spin rotation around Y in radians. */
  readonly earthRotationRad: number;
  /** Solar declination in radians. */
  readonly solarDeclinationRad: number;
}

export interface CameraTelemetry {
  readonly altitudeKm: number;
  readonly orbitalSpeedKmS: number;
  readonly subSatelliteLatDeg: number;
  readonly subSatelliteLonDeg: number;
  /** Estimated scene exposure multiplier (1.0 = sunlit Earth fills view, higher = dark space / night side). */
  readonly starExposure: number;
  /** Fraction [0..1] of camera forward view looking into sunlit Earth. */
  readonly earthGlareFactor: number;
  readonly regime: 'LEO' | 'MEO' | 'GEO' | 'DEEP';
}

export type LiveWeatherStatus = 'idle' | 'loading' | 'live' | 'error';

export interface SimulationState {
  altitudeKm: number;
  utcMinutes: number;
  dayOfYear: number;
  timeScale: number;
  cruiseEnabled: boolean;
  activePreset: CameraPresetId | null;
  hudVisible: boolean;
  liveMode: boolean;
  kpIndex: number;
  kpObservedAtUtc: string | null;
  liveStatus: LiveWeatherStatus;
}

export interface FrameContext {
  readonly elapsedSec: number;
  readonly deltaSec: number;
  readonly camera: THREE.PerspectiveCamera;
  readonly ephemeris: EphemerisSnapshot;
  readonly telemetry: CameraTelemetry;
  readonly state: Readonly<SimulationState>;
}

export interface SceneLayer {
  readonly name: string;
  readonly group: THREE.Object3D;
  update(frame: FrameContext): void;
  dispose(): void;
}
