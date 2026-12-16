import * as THREE from 'three';
import {
  EARTH_RADIUS,
  KM_PER_UNIT,
  MAX_ALTITUDE_KM,
  MIN_ALTITUDE_KM,
} from '../domain/constants';
import {
  altitudeKmToNormalized,
  classifyOrbitRegime,
  computeOrbitalAngularSpeedRadS,
  computeOrbitalSpeedKmS,
  normalizedToAltitudeKm,
  worldPositionToLatLonDeg,
} from '../domain/ephemeris';
import type {
  CameraTelemetry,
  EphemerisSnapshot,
  PresetSpec,
  SimulationState,
} from '../domain/types';

const DEG_TO_RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;

const VISUAL_CRUISE_MULTIPLIER = 1.6;
const LOOK_SENSITIVITY_RAD_PER_PX = 0.0036;
const MAX_LOOK_PITCH_RAD = (84 * Math.PI) / 180;
const PINCH_ZOOM_SENSITIVITY = 0.35;
const MIN_PINCH_DISTANCE_PX = 8;

const ALTITUDE_DAMP_RATE = 6.5;
const ORBIT_TRANSITION_RATE = 4.8;
const LOOK_DAMP_RATE = 9.0;
const INERTIA_DECAY_RATE = 7.5;
const INERTIA_STOP_EPSILON = 1e-4;
const STATIONARY_RELEASE_THRESHOLD_MS = 60;
const MIN_VELOCITY_SAMPLE_SEC = 1 / 240;
const MAX_VELOCITY_SAMPLE_SEC = 0.1;
const MAX_LOOK_VELOCITY_RAD_S = 14.0;
const VELOCITY_SMOOTH_ALPHA = 0.6;
const EXPOSURE_DAMP_RATE = 3.2;

const MIN_STAR_EXPOSURE = 0.24;
const MAX_STAR_EXPOSURE = 1.4;

const LOG_NADIR_START = Math.log10(1800);
const LOG_NADIR_END = Math.log10(12000);

const ORIGIN = new THREE.Vector3(0, 0, 0);
const WORLD_NORTH = new THREE.Vector3(0, 1, 0);
const LOCAL_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function dampFactor(rate: number, deltaSec: number): number {
  return 1 - Math.exp(-rate * Math.max(0, deltaSec));
}

function shortestAngleDelta(fromRad: number, toRad: number): number {
  let diff = ((toRad - fromRad + Math.PI) % TWO_PI) - Math.PI;
  if (diff < -Math.PI) diff += TWO_PI;
  return diff;
}

interface PointerCoords {
  readonly x: number;
  readonly y: number;
}

type PointerGestureState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'drag';
      readonly pointerId: number;
      lastX: number;
      lastY: number;
      lastMoveTimeMs: number;
      hasMoved: boolean;
    }
  | {
      readonly kind: 'pinch';
      readonly pointerIds: readonly [number, number];
      lastDistancePx: number;
    };

function computePointerDistance(a: PointerCoords, b: PointerCoords): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export class OrbitalCameraController {
  public onAltitudeChanged?: (km: number) => void;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement | null;

  private altitudeKm: number;
  private targetAltitudeKm: number;

  private inclinationRad: number;
  private targetInclinationRad: number;

  private ascendingNodeRad: number;
  private targetAscendingNodeRad: number;

  private orbitPhaseRad: number;
  private targetOrbitPhaseRad: number;

  private lookYawRad: number;
  private targetLookYawRad: number;

  private lookPitchRad: number;
  private targetLookPitchRad: number;

  private starExposure = 0.6;
  private hasInitializedExposure = false;

  private readonly activePointers = new Map<number, PointerCoords>();
  private gesture: PointerGestureState = { kind: 'idle' };
  private yawVelocityRadS = 0;
  private pitchVelocityRadS = 0;
  private readonly nowFn: () => number;

  // Reusable math temporaries to keep per-frame GC pressure at zero
  private readonly rHat = new THREE.Vector3();
  private readonly vHat = new THREE.Vector3();
  private readonly leoForward = new THREE.Vector3();
  private readonly nadirForward = new THREE.Vector3();
  private readonly nadirUp = new THREE.Vector3();
  private readonly camForward = new THREE.Vector3();
  private readonly toEarth = new THREE.Vector3();
  private readonly hitNormal = new THREE.Vector3();
  private readonly lookMatrix = new THREE.Matrix4();
  private readonly qLeo = new THREE.Quaternion();
  private readonly qNadir = new THREE.Quaternion();
  private readonly qBase = new THREE.Quaternion();
  private readonly qYaw = new THREE.Quaternion();
  private readonly qPitch = new THREE.Quaternion();

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement | null,
    initialPreset: PresetSpec,
    onAltitudeChanged?: (km: number) => void,
    nowFn: () => number = () => performance.now()
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.onAltitudeChanged = onAltitudeChanged;
    this.nowFn = nowFn;

    const initialAlt = clamp(initialPreset.altitudeKm, MIN_ALTITUDE_KM, MAX_ALTITUDE_KM);
    this.altitudeKm = initialAlt;
    this.targetAltitudeKm = initialAlt;

    this.inclinationRad = initialPreset.inclinationDeg * DEG_TO_RAD;
    this.targetInclinationRad = this.inclinationRad;

    this.ascendingNodeRad = initialPreset.ascendingNodeDeg * DEG_TO_RAD;
    this.targetAscendingNodeRad = this.ascendingNodeRad;

    this.orbitPhaseRad = initialPreset.orbitPhaseRad;
    this.targetOrbitPhaseRad = initialPreset.orbitPhaseRad;

    this.lookYawRad = initialPreset.lookYawRad;
    this.targetLookYawRad = initialPreset.lookYawRad;

    this.lookPitchRad = clamp(initialPreset.lookPitchRad, -MAX_LOOK_PITCH_RAD, MAX_LOOK_PITCH_RAD);
    this.targetLookPitchRad = this.lookPitchRad;

    this.applyCameraTransform();

    if (this.domElement !== null) {
      this.domElement.addEventListener('pointerdown', this.handlePointerDown);
      this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
      if (typeof window !== 'undefined') {
        window.addEventListener('pointermove', this.handlePointerMove, { passive: true });
        window.addEventListener('pointerup', this.handlePointerUp, { passive: true });
        window.addEventListener('pointercancel', this.handlePointerUp, { passive: true });
      }
    }
  }

  applyPreset(preset: PresetSpec): void {
    this.yawVelocityRadS = 0;
    this.pitchVelocityRadS = 0;
    this.targetAltitudeKm = clamp(preset.altitudeKm, MIN_ALTITUDE_KM, MAX_ALTITUDE_KM);
    this.targetInclinationRad = preset.inclinationDeg * DEG_TO_RAD;
    this.targetAscendingNodeRad =
      this.ascendingNodeRad +
      shortestAngleDelta(this.ascendingNodeRad, preset.ascendingNodeDeg * DEG_TO_RAD);
    this.targetOrbitPhaseRad =
      this.orbitPhaseRad + shortestAngleDelta(this.orbitPhaseRad, preset.orbitPhaseRad);
    this.targetLookYawRad =
      this.lookYawRad + shortestAngleDelta(this.lookYawRad, preset.lookYawRad);
    this.targetLookPitchRad = clamp(
      preset.lookPitchRad,
      -MAX_LOOK_PITCH_RAD,
      MAX_LOOK_PITCH_RAD
    );
  }

  setAltitudeKm(km: number): void {
    this.targetAltitudeKm = clamp(km, MIN_ALTITUDE_KM, MAX_ALTITUDE_KM);
  }

  getTargetAltitudeKm(): number {
    return this.targetAltitudeKm;
  }

  update(
    deltaSec: number,
    state: SimulationState,
    ephemeris: EphemerisSnapshot
  ): CameraTelemetry {
    const dt = Math.min(Math.max(deltaSec, 0), 0.1);

    // Smooth logarithmic altitude damping
    const altT = dampFactor(ALTITUDE_DAMP_RATE, dt);
    const currentLog = Math.log10(this.altitudeKm);
    const targetLog = Math.log10(this.targetAltitudeKm);
    this.altitudeKm = clamp(
      Math.pow(10, currentLog + (targetLog - currentLog) * altT),
      MIN_ALTITUDE_KM,
      MAX_ALTITUDE_KM
    );

    // Propagate prograde circular orbit when cruise is enabled
    if (state.cruiseEnabled && dt > 0) {
      const angularSpeed = computeOrbitalAngularSpeedRadS(this.altitudeKm);
      const deltaPhase = angularSpeed * VISUAL_CRUISE_MULTIPLIER * state.timeScale * dt;
      this.targetOrbitPhaseRad += deltaPhase;
    }

    // Smoothly transition orbital elements & free-look orientation
    const orbitT = dampFactor(ORBIT_TRANSITION_RATE, dt);
    this.inclinationRad += (this.targetInclinationRad - this.inclinationRad) * orbitT;
    this.ascendingNodeRad += (this.targetAscendingNodeRad - this.ascendingNodeRad) * orbitT;
    this.orbitPhaseRad += (this.targetOrbitPhaseRad - this.orbitPhaseRad) * orbitT;

    if (this.gesture.kind === 'drag') {
      if (this.nowFn() - this.gesture.lastMoveTimeMs > STATIONARY_RELEASE_THRESHOLD_MS) {
        this.yawVelocityRadS = 0;
        this.pitchVelocityRadS = 0;
      }
    } else if (this.gesture.kind === 'pinch') {
      this.yawVelocityRadS = 0;
      this.pitchVelocityRadS = 0;
    } else if (Math.hypot(this.yawVelocityRadS, this.pitchVelocityRadS) >= INERTIA_STOP_EPSILON) {
      const dYaw = this.yawVelocityRadS * dt;
      const dPitch = this.pitchVelocityRadS * dt;
      this.targetLookYawRad += dYaw;
      this.lookYawRad = this.targetLookYawRad;
      this.targetLookPitchRad = clamp(
        this.targetLookPitchRad + dPitch,
        -MAX_LOOK_PITCH_RAD,
        MAX_LOOK_PITCH_RAD
      );
      this.lookPitchRad = this.targetLookPitchRad;

      if (
        (this.lookPitchRad >= MAX_LOOK_PITCH_RAD && this.pitchVelocityRadS > 0) ||
        (this.lookPitchRad <= -MAX_LOOK_PITCH_RAD && this.pitchVelocityRadS < 0)
      ) {
        this.pitchVelocityRadS = 0;
      }

      const decay = Math.exp(-INERTIA_DECAY_RATE * dt);
      this.yawVelocityRadS *= decay;
      this.pitchVelocityRadS *= decay;
      if (Math.hypot(this.yawVelocityRadS, this.pitchVelocityRadS) < INERTIA_STOP_EPSILON) {
        this.yawVelocityRadS = 0;
        this.pitchVelocityRadS = 0;
      }
    } else {
      this.yawVelocityRadS = 0;
      this.pitchVelocityRadS = 0;
      const lookT = dampFactor(LOOK_DAMP_RATE, dt);
      this.lookYawRad += (this.targetLookYawRad - this.lookYawRad) * lookT;
      this.lookPitchRad += (this.targetLookPitchRad - this.lookPitchRad) * lookT;
    }

    this.applyCameraTransform();

    // Compute dynamic eye adaptation (earth glare & star exposure)
    const earthGlareFactor = this.computeEarthGlareFactor(ephemeris);
    const targetStarExposure =
      MAX_STAR_EXPOSURE - earthGlareFactor * (MAX_STAR_EXPOSURE - MIN_STAR_EXPOSURE);

    if (!this.hasInitializedExposure) {
      this.starExposure = targetStarExposure;
      this.hasInitializedExposure = true;
    } else {
      const expT = dampFactor(EXPOSURE_DAMP_RATE, dt);
      this.starExposure += (targetStarExposure - this.starExposure) * expT;
    }

    const { latDeg, lonDeg } = worldPositionToLatLonDeg(
      this.camera.position,
      ephemeris.earthRotationRad
    );

    return {
      altitudeKm: this.altitudeKm,
      orbitalSpeedKmS: computeOrbitalSpeedKmS(this.altitudeKm),
      subSatelliteLatDeg: latDeg,
      subSatelliteLonDeg: lonDeg,
      starExposure: this.starExposure,
      earthGlareFactor,
      regime: classifyOrbitRegime(this.altitudeKm),
    };
  }

  dispose(): void {
    this.activePointers.clear();
    this.gesture = { kind: 'idle' };
    if (this.domElement !== null) {
      this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
      this.domElement.removeEventListener('wheel', this.handleWheel);
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointermove', this.handlePointerMove);
        window.removeEventListener('pointerup', this.handlePointerUp);
        window.removeEventListener('pointercancel', this.handlePointerUp);
      }
    }
  }

  private applyCameraTransform(): void {
    const r = EARTH_RADIUS + this.altitudeKm / KM_PER_UNIT;
    const cosU = Math.cos(this.orbitPhaseRad);
    const sinU = Math.sin(this.orbitPhaseRad);
    const cosI = Math.cos(this.inclinationRad);
    const sinI = Math.sin(this.inclinationRad);
    const cosO = Math.cos(this.ascendingNodeRad);
    const sinO = Math.sin(this.ascendingNodeRad);

    // Prograde inclined circular orbit in Y-up ECI frame (+X = lon 0, -Z = lon +90E)
    const xOrb = cosU;
    const yOrb = sinU * sinI;
    const zOrb = -sinU * cosI;

    this.rHat
      .set(xOrb * cosO + zOrb * sinO, yOrb, -xOrb * sinO + zOrb * cosO)
      .normalize();

    const vxOrb = -sinU;
    const vyOrb = cosU * sinI;
    const vzOrb = -cosU * cosI;

    this.vHat
      .set(vxOrb * cosO + vzOrb * sinO, vyOrb, -vxOrb * sinO + vzOrb * cosO)
      .normalize();

    this.camera.position.copy(this.rHat).multiplyScalar(r);

    // 1. LEO LVLH frame: forward along orbital tangent, pitched gently toward curved horizon
    const horizonDip = Math.acos(clamp(EARTH_RADIUS / r, -1, 1));
    const baseDip = Math.min(0.24, horizonDip * 0.42);
    this.leoForward
      .copy(this.vHat)
      .multiplyScalar(Math.cos(baseDip))
      .addScaledVector(this.rHat, -Math.sin(baseDip))
      .normalize();
    this.lookMatrix.lookAt(ORIGIN, this.leoForward, this.rHat);
    this.qLeo.setFromRotationMatrix(this.lookMatrix);

    // 2. High-altitude Earth-centered overview frame (MEO -> GEO -> Pale Blue Dot)
    this.nadirForward.copy(this.rHat).negate();
    const poleAlignment = Math.abs(this.nadirForward.dot(WORLD_NORTH));
    if (poleAlignment > 0.985) {
      this.nadirUp.copy(this.vHat);
    } else {
      this.nadirUp.copy(WORLD_NORTH);
    }
    this.lookMatrix.lookAt(ORIGIN, this.nadirForward, this.nadirUp);
    this.qNadir.setFromRotationMatrix(this.lookMatrix);

    // Blend smoothly from first-person LVLH flight to Earth-centered overview above 1,800 km
    const nadirBlend = smoothstep(LOG_NADIR_START, LOG_NADIR_END, Math.log10(this.altitudeKm));
    this.qBase.copy(this.qLeo).slerp(this.qNadir, nadirBlend);

    // Apply free-look yaw & pitch via local quaternion composition (zero gimbal lock)
    this.qYaw.setFromAxisAngle(LOCAL_UP, this.lookYawRad);
    this.qPitch.setFromAxisAngle(LOCAL_RIGHT, this.lookPitchRad);

    this.camera.quaternion.copy(this.qBase).multiply(this.qYaw).multiply(this.qPitch).normalize();
    this.camera.updateMatrixWorld();
  }

  private computeEarthGlareFactor(ephemeris: EphemerisSnapshot): number {
    const camDist = this.camera.position.length();
    if (camDist <= EARTH_RADIUS) return 0;

    this.camForward.copy(LOCAL_FORWARD).applyQuaternion(this.camera.quaternion).normalize();
    this.toEarth.copy(this.rHat).negate();

    const earthAngularRadius = Math.asin(clamp(EARTH_RADIUS / camDist, 0, 1));
    const apparentSize = clamp(earthAngularRadius / 0.52, 0, 1);

    const angleToEarth = Math.acos(clamp(this.camForward.dot(this.toEarth), -1, 1));
    const fovHalfRad = (this.camera.fov * DEG_TO_RAD) * 0.58;
    const earthInView = smoothstep(
      earthAngularRadius + fovHalfRad,
      Math.max(0, earthAngularRadius - fovHalfRad * 0.4),
      angleToEarth
    );

    // Determine whether the viewed surface patch on Earth is sunlit
    const b = this.camera.position.dot(this.camForward);
    const c = camDist * camDist - EARTH_RADIUS * EARTH_RADIUS;
    const disc = b * b - c;

    if (disc >= 0) {
      const tHit = -b - Math.sqrt(disc);
      if (tHit > 0) {
        this.hitNormal
          .copy(this.camera.position)
          .addScaledVector(this.camForward, tHit)
          .normalize();
      } else {
        this.hitNormal.copy(this.rHat);
      }
    } else {
      // Looking near or slightly above the horizon: sample sub-satellite region shifted toward view
      this.hitNormal
        .copy(this.rHat)
        .addScaledVector(this.camForward, 0.35)
        .normalize();
    }

    const viewedLit = smoothstep(-0.14, 0.34, this.hitNormal.dot(ephemeris.sunDirection));
    const subSatLit = smoothstep(-0.18, 0.30, this.rHat.dot(ephemeris.sunDirection));
    const sunlitWeight = viewedLit * 0.72 + subSatLit * 0.28;

    return clamp(earthInView * apparentSize * sunlitWeight, 0, 1);
  }

  private enterDrag(pointerId: number, coords: PointerCoords): void {
    this.yawVelocityRadS = 0;
    this.pitchVelocityRadS = 0;
    this.targetLookYawRad = this.lookYawRad;
    this.targetLookPitchRad = this.lookPitchRad;
    this.gesture = {
      kind: 'drag',
      pointerId,
      lastX: coords.x,
      lastY: coords.y,
      lastMoveTimeMs: this.nowFn(),
      hasMoved: false,
    };
  }

  private enterPinchFromActivePointers(): void {
    const entries = Array.from(this.activePointers.entries());
    const first = entries[0];
    const second = entries[1];
    if (!first || !second) {
      this.gesture = { kind: 'idle' };
      return;
    }

    this.yawVelocityRadS = 0;
    this.pitchVelocityRadS = 0;
    this.targetLookYawRad = this.lookYawRad;
    this.targetLookPitchRad = this.lookPitchRad;
    this.gesture = {
      kind: 'pinch',
      pointerIds: [first[0], second[0]],
      lastDistancePx: computePointerDistance(first[1], second[1]),
    };
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' && event.button !== 0) return;

    const coords: PointerCoords = { x: event.clientX, y: event.clientY };
    this.activePointers.set(event.pointerId, coords);

    if (this.domElement !== null && typeof this.domElement.setPointerCapture === 'function') {
      try {
        this.domElement.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or detached pointer events may not support capture
      }
    }

    if (this.activePointers.size === 1) {
      this.enterDrag(event.pointerId, coords);
    } else if (this.activePointers.size === 2) {
      this.enterPinchFromActivePointers();
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.activePointers.has(event.pointerId)) return;

    const nextCoords: PointerCoords = { x: event.clientX, y: event.clientY };
    this.activePointers.set(event.pointerId, nextCoords);

    switch (this.gesture.kind) {
      case 'idle':
        return;

      case 'drag': {
        if (event.pointerId !== this.gesture.pointerId) return;

        const dx = nextCoords.x - this.gesture.lastX;
        const dy = nextCoords.y - this.gesture.lastY;
        this.gesture.lastX = nextCoords.x;
        this.gesture.lastY = nextCoords.y;

        const now = this.nowFn();
        const elapsedMs = now - this.gesture.lastMoveTimeMs;
        this.gesture.lastMoveTimeMs = now;

        const deltaYaw = dx * LOOK_SENSITIVITY_RAD_PER_PX;
        const nextPitch = clamp(
          this.lookPitchRad + dy * LOOK_SENSITIVITY_RAD_PER_PX,
          -MAX_LOOK_PITCH_RAD,
          MAX_LOOK_PITCH_RAD
        );
        const deltaPitch = nextPitch - this.lookPitchRad;

        this.lookYawRad += deltaYaw;
        this.targetLookYawRad = this.lookYawRad;
        this.lookPitchRad = nextPitch;
        this.targetLookPitchRad = nextPitch;

        const dtSec = clamp(elapsedMs / 1000, MIN_VELOCITY_SAMPLE_SEC, MAX_VELOCITY_SAMPLE_SEC);
        const instYawVel = clamp(
          deltaYaw / dtSec,
          -MAX_LOOK_VELOCITY_RAD_S,
          MAX_LOOK_VELOCITY_RAD_S
        );
        const instPitchVel = clamp(
          deltaPitch / dtSec,
          -MAX_LOOK_VELOCITY_RAD_S,
          MAX_LOOK_VELOCITY_RAD_S
        );

        if (!this.gesture.hasMoved || elapsedMs > STATIONARY_RELEASE_THRESHOLD_MS) {
          this.yawVelocityRadS = instYawVel;
          this.pitchVelocityRadS = instPitchVel;
          this.gesture.hasMoved = true;
        } else {
          this.yawVelocityRadS += (instYawVel - this.yawVelocityRadS) * VELOCITY_SMOOTH_ALPHA;
          this.pitchVelocityRadS += (instPitchVel - this.pitchVelocityRadS) * VELOCITY_SMOOTH_ALPHA;
        }
        return;
      }

      case 'pinch': {
        const [idA, idB] = this.gesture.pointerIds;
        if (event.pointerId !== idA && event.pointerId !== idB) return;

        const posA = this.activePointers.get(idA);
        const posB = this.activePointers.get(idB);
        if (!posA || !posB) return;

        const currentDist = computePointerDistance(posA, posB);
        const prevDist = this.gesture.lastDistancePx;
        if (prevDist >= MIN_PINCH_DISTANCE_PX && currentDist >= MIN_PINCH_DISTANCE_PX) {
          const ratio = currentDist / prevDist;
          const currentNorm = altitudeKmToNormalized(this.targetAltitudeKm);
          const nextNorm = clamp(currentNorm - Math.log(ratio) * PINCH_ZOOM_SENSITIVITY, 0, 1);
          const nextKm = clamp(normalizedToAltitudeKm(nextNorm), MIN_ALTITUDE_KM, MAX_ALTITUDE_KM);
          this.targetAltitudeKm = nextKm;
          this.onAltitudeChanged?.(nextKm);
          this.gesture.lastDistancePx = currentDist;
        } else if (currentDist >= MIN_PINCH_DISTANCE_PX) {
          this.gesture.lastDistancePx = currentDist;
        }
        return;
      }

      default: {
        const _exhaustive: never = this.gesture;
        return _exhaustive;
      }
    }
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.activePointers.has(event.pointerId)) return;
    this.activePointers.delete(event.pointerId);

    switch (this.gesture.kind) {
      case 'idle':
        return;

      case 'drag': {
        if (event.pointerId !== this.gesture.pointerId) return;
        const idleMs = this.nowFn() - this.gesture.lastMoveTimeMs;
        if (!this.gesture.hasMoved || idleMs > STATIONARY_RELEASE_THRESHOLD_MS) {
          this.yawVelocityRadS = 0;
          this.pitchVelocityRadS = 0;
        }
        this.gesture = { kind: 'idle' };
        return;
      }

      case 'pinch': {
        if (this.activePointers.size >= 2) {
          this.enterPinchFromActivePointers();
          return;
        }
        const remaining = this.activePointers.entries().next().value;
        if (remaining) {
          this.enterDrag(remaining[0], remaining[1]);
        } else {
          this.yawVelocityRadS = 0;
          this.pitchVelocityRadS = 0;
          this.gesture = { kind: 'idle' };
        }
        return;
      }

      default: {
        const _exhaustive: never = this.gesture;
        return _exhaustive;
      }
    }
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const clampedDelta = clamp(event.deltaY, -140, 140);
    const currentNorm = altitudeKmToNormalized(this.targetAltitudeKm);
    const nextNorm = clamp(currentNorm + clampedDelta * 0.00048, 0, 1);
    const nextKm = clamp(normalizedToAltitudeKm(nextNorm), MIN_ALTITUDE_KM, MAX_ALTITUDE_KM);
    this.targetAltitudeKm = nextKm;
    this.onAltitudeChanged?.(nextKm);
  };
}
