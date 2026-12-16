import type * as THREE from 'three';
import type {
  CameraPresetId,
  CameraTelemetrySnapshot,
  OrbitRegime,
  PresetSpec,
  SimulationCoreState,
  TextureQualityTier,
  TimeScale,
} from '@pale-blue/shared';

export type {
  CameraPresetId,
  CameraTelemetrySnapshot,
  OrbitRegime,
  PresetSpec,
  SimulationCoreState,
  TextureQualityTier,
  TimeScale,
};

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

export interface CameraTelemetry extends CameraTelemetrySnapshot {
  /** Estimated scene exposure multiplier (1.0 = sunlit Earth fills view, higher = dark space / night side). */
  readonly starExposure: number;
  /** Fraction [0..1] of camera forward view looking into sunlit Earth. */
  readonly earthGlareFactor: number;
}

export interface SimulationState {
  altitudeKm: number;
  utcMinutes: number;
  dayOfYear: number;
  timeScale: number;
  cruiseEnabled: boolean;
  activePreset: CameraPresetId | null;
  hudVisible: boolean;
  liveMode: boolean;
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
  prewarm?(renderer: THREE.WebGLRenderer): void;
  update(frame: FrameContext): void;
  dispose(): void;
}
