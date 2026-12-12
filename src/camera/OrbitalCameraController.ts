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

const ALTITUDE_DAMP_RATE = 6.5;
const ORBIT_TRANSITION_RATE = 4.8;
const LOOK_DAMP_RATE = 9.0;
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

  private dragging = false;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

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
    onAltitudeChanged?: (km: number) => void
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.onAltitudeChanged = onAltitudeChanged;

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
      window.addEventListener('pointermove', this.handlePointerMove);
      window.addEventListener('pointerup', this.handlePointerUp);
      window.addEventListener('pointercancel', this.handlePointerUp);
    }
  }

  applyPreset(preset: PresetSpec): void {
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

    const lookT = dampFactor(LOOK_DAMP_RATE, dt);
    this.lookYawRad += (this.targetLookYawRad - this.lookYawRad) * lookT;
    this.lookPitchRad += (this.targetLookPitchRad - this.lookPitchRad) * lookT;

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
    if (this.domElement !== null) {
      this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
      this.domElement.removeEventListener('wheel', this.handleWheel);
      window.removeEventListener('pointermove', this.handlePointerMove);
      window.removeEventListener('pointerup', this.handlePointerUp);
      window.removeEventListener('pointercancel', this.handlePointerUp);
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

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    this.dragging = true;
    this.activePointerId = event.pointerId;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    if (this.domElement !== null && typeof this.domElement.setPointerCapture === 'function') {
      try {
        this.domElement.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or detached pointer events may not support capture
      }
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.dragging) return;
    if (this.activePointerId !== null && event.pointerId !== this.activePointerId) return;

    const dx = event.clientX - this.lastPointerX;
    const dy = event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;

    // Grab-to-pan feel: dragging right/down moves Earth right/down on screen
    this.targetLookYawRad += dx * LOOK_SENSITIVITY_RAD_PER_PX;
    this.targetLookPitchRad = clamp(
      this.targetLookPitchRad + dy * LOOK_SENSITIVITY_RAD_PER_PX,
      -MAX_LOOK_PITCH_RAD,
      MAX_LOOK_PITCH_RAD
    );
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.dragging) return;
    if (this.activePointerId !== null && event.pointerId !== this.activePointerId) return;
    this.dragging = false;
    this.activePointerId = null;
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
