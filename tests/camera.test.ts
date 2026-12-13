import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { OrbitalCameraController } from '../src/camera/OrbitalCameraController';
import {
  EARTH_RADIUS,
  KM_PER_UNIT,
  MAX_ALTITUDE_KM,
  MIN_ALTITUDE_KM,
} from '../src/domain/constants';
import { computeEphemeris } from '../src/domain/ephemeris';
import { PRESET_REGISTRY } from '../src/domain/presets';
import type { EphemerisSnapshot, SimulationState } from '../src/domain/types';

function makeState(overrides: Partial<SimulationState> = {}): SimulationState {
  return {
    altitudeKm: PRESET_REGISTRY.leo.altitudeKm,
    utcMinutes: PRESET_REGISTRY.leo.utcMinutes,
    dayOfYear: PRESET_REGISTRY.leo.dayOfYear,
    timeScale: 1,
    cruiseEnabled: false,
    activePreset: 'leo',
    hudVisible: true,
    liveMode: false,
    ...overrides,
  };
}

function stepController(
  controller: OrbitalCameraController,
  state: SimulationState,
  ephemeris: EphemerisSnapshot,
  totalSec: number,
  stepSec = 0.05
) {
  let telemetry = controller.update(stepSec, state, ephemeris);
  const steps = Math.max(1, Math.round(totalSec / stepSec));
  for (let i = 1; i < steps; i++) {
    telemetry = controller.update(stepSec, state, ephemeris);
  }
  return telemetry;
}

describe('OrbitalCameraController', () => {
  it('clamps altitude strictly to [MIN_ALTITUDE_KM, MAX_ALTITUDE_KM]', () => {
    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
    const controller = new OrbitalCameraController(camera, null, PRESET_REGISTRY.leo);
    const state = makeState({ cruiseEnabled: false });
    const ephemeris = computeEphemeris(720, 80);

    controller.setAltitudeKm(10);
    const lowTelemetry = stepController(controller, state, ephemeris, 3.0);
    expect(controller.getTargetAltitudeKm()).toBe(MIN_ALTITUDE_KM);
    expect(lowTelemetry.altitudeKm).toBeCloseTo(MIN_ALTITUDE_KM, 1);
    expect(lowTelemetry.regime).toBe('LEO');

    controller.setAltitudeKm(-500);
    expect(controller.getTargetAltitudeKm()).toBe(MIN_ALTITUDE_KM);

    controller.setAltitudeKm(999999);
    const highTelemetry = stepController(controller, state, ephemeris, 4.0);
    expect(controller.getTargetAltitudeKm()).toBe(MAX_ALTITUDE_KM);
    expect(highTelemetry.altitudeKm).toBeCloseTo(MAX_ALTITUDE_KM, -1);
    expect(highTelemetry.regime).toBe('DEEP');

    const expectedRadius = EARTH_RADIUS + highTelemetry.altitudeKm / KM_PER_UNIT;
    expect(camera.position.length()).toBeCloseTo(expectedRadius, 2);

    controller.dispose();
  });

  it('transitions smoothly between presets and centers Earth at high altitude', () => {
    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
    const controller = new OrbitalCameraController(camera, null, PRESET_REGISTRY.leo);
    const state = makeState({ cruiseEnabled: false });
    const ephemeris = computeEphemeris(460, 140);

    const initial = controller.update(0.016, state, ephemeris);
    expect(initial.altitudeKm).toBeCloseTo(PRESET_REGISTRY.leo.altitudeKm, 1);
    expect(initial.regime).toBe('LEO');

    controller.applyPreset(PRESET_REGISTRY.geo);
    const mid = controller.update(0.05, state, ephemeris);
    expect(mid.altitudeKm).toBeGreaterThan(PRESET_REGISTRY.leo.altitudeKm);
    expect(mid.altitudeKm).toBeLessThan(PRESET_REGISTRY.geo.altitudeKm);

    const settledGeo = stepController(controller, state, ephemeris, 3.5);
    expect(settledGeo.altitudeKm).toBeCloseTo(PRESET_REGISTRY.geo.altitudeKm, -1);
    expect(settledGeo.regime).toBe('GEO');

    controller.applyPreset(PRESET_REGISTRY.pbd);
    const settledPbd = stepController(controller, state, ephemeris, 4.0);
    expect(settledPbd.altitudeKm).toBeCloseTo(PRESET_REGISTRY.pbd.altitudeKm, -2);
    expect(settledPbd.regime).toBe('DEEP');

    // At Pale Blue Dot altitude with zero look offsets, camera forward aims straight toward Earth
    const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const toEarth = camera.position.clone().negate().normalize();
    expect(camForward.dot(toEarth)).toBeGreaterThan(0.995);

    controller.dispose();
  });

  it('propagates orbital position only while cruise is enabled', () => {
    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
    const controller = new OrbitalCameraController(camera, null, PRESET_REGISTRY.leo);
    const ephemeris = computeEphemeris(300, 165);

    const pausedState = makeState({ cruiseEnabled: false });
    controller.update(0.016, pausedState, ephemeris);
    const posBefore = camera.position.clone();
    stepController(controller, pausedState, ephemeris, 2.0);
    expect(camera.position.distanceTo(posBefore)).toBeLessThan(1e-4);

    const cruisingState = makeState({ cruiseEnabled: true, timeScale: 20 });
    stepController(controller, cruisingState, ephemeris, 2.0);
    expect(camera.position.distanceTo(posBefore)).toBeGreaterThan(0.2);

    controller.dispose();
  });

  it('adapts starExposure lower on sunlit LEO Earth and higher on night side or deep space', () => {
    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
    const leoDownPreset = {
      ...PRESET_REGISTRY.leo,
      lookPitchRad: -0.55,
      lookYawRad: 0,
    };
    const controller = new OrbitalCameraController(camera, null, leoDownPreset);
    const state = makeState({ cruiseEnabled: false });

    const baseEphemeris = computeEphemeris(720, 80);
    controller.update(0.016, state, baseEphemeris);

    // Put Sun directly behind camera's zenith so the Earth below is fully sunlit
    const camUnit = camera.position.clone().normalize();
    const sunlitEphemeris: EphemerisSnapshot = {
      ...baseEphemeris,
      sunDirection: camUnit.clone(),
    };
    const sunlitTelemetry = stepController(controller, state, sunlitEphemeris, 3.0);

    // Put Sun directly opposite Earth so camera flies over Earth's dark night side
    const nightEphemeris: EphemerisSnapshot = {
      ...baseEphemeris,
      sunDirection: camUnit.clone().negate(),
    };
    const nightTelemetry = stepController(controller, state, nightEphemeris, 3.0);

    expect(sunlitTelemetry.earthGlareFactor).toBeGreaterThan(0.6);
    expect(nightTelemetry.earthGlareFactor).toBeLessThan(0.1);
    expect(sunlitTelemetry.starExposure).toBeLessThan(0.65);
    expect(nightTelemetry.starExposure).toBeGreaterThan(1.25);
    expect(nightTelemetry.starExposure).toBeGreaterThan(sunlitTelemetry.starExposure + 0.6);

    // Deep space Pale Blue Dot view has tiny Earth angular size -> high star exposure even when sunlit
    controller.applyPreset(PRESET_REGISTRY.pbd);
    stepController(controller, state, sunlitEphemeris, 4.0);
    const pbdCamUnit = camera.position.clone().normalize();
    const pbdSunlitEphemeris: EphemerisSnapshot = {
      ...baseEphemeris,
      sunDirection: pbdCamUnit.clone(),
    };
    const pbdTelemetry = stepController(controller, state, pbdSunlitEphemeris, 3.0);
    expect(pbdTelemetry.earthGlareFactor).toBeLessThan(0.12);
    expect(pbdTelemetry.starExposure).toBeGreaterThan(1.2);

    controller.dispose();
  });

  describe('direct 1:1 pointer drag & release inertia', () => {
    class TestPointerEvent extends Event {
      readonly button: number;
      readonly pointerId: number;
      readonly clientX: number;
      readonly clientY: number;

      constructor(
        type: string,
        init: { button?: number; pointerId?: number; clientX?: number; clientY?: number } = {}
      ) {
        super(type);
        this.button = init.button ?? 0;
        this.pointerId = init.pointerId ?? 1;
        this.clientX = init.clientX ?? 0;
        this.clientY = init.clientY ?? 0;
      }
    }

    function installMinimalPointerDom(): {
      readonly winTarget: EventTarget;
      readonly createElementTarget: () => HTMLElement;
    } {
      const winTarget = new EventTarget();
      vi.stubGlobal('window', winTarget);
      vi.stubGlobal('document', {
        createElement: () => new EventTarget(),
      });
      return {
        winTarget,
        createElementTarget: () => document.createElement('div'),
      };
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('applies 100% of pointer drag rotation on the very first frame with zero damping lag', () => {
      const { winTarget, createElementTarget } = installMinimalPointerDom();
      const domEl = createElementTarget();
      let nowMs = 1000;

      const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
      const controller = new OrbitalCameraController(
        camera,
        domEl,
        PRESET_REGISTRY.leo,
        undefined,
        () => nowMs
      );
      const state = makeState({ cruiseEnabled: false });
      const ephemeris = computeEphemeris(300, 165);

      controller.update(0.016, state, ephemeris);

      domEl.dispatchEvent(
        new TestPointerEvent('pointerdown', { button: 0, pointerId: 7, clientX: 200, clientY: 200 })
      );
      nowMs = 1016;
      winTarget.dispatchEvent(
        new TestPointerEvent('pointermove', { pointerId: 7, clientX: 320, clientY: 140 })
      );

      controller.update(0.016, state, ephemeris);

      const expectedYaw = PRESET_REGISTRY.leo.lookYawRad + 120 * 0.0036;
      const expectedPitch = PRESET_REGISTRY.leo.lookPitchRad + -60 * 0.0036;
      const refCamera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
      const refController = new OrbitalCameraController(refCamera, null, {
        ...PRESET_REGISTRY.leo,
        lookYawRad: expectedYaw,
        lookPitchRad: expectedPitch,
      });
      refController.update(0.016, state, ephemeris);

      expect(camera.quaternion.angleTo(refCamera.quaternion)).toBeLessThan(1e-6);

      const heldQuat = camera.quaternion.clone();
      nowMs = 1032;
      controller.update(0.016, state, ephemeris);
      expect(camera.quaternion.angleTo(heldQuat)).toBeLessThan(1e-7);

      refController.dispose();
      controller.dispose();
    });

    it('coasts smoothly with decaying inertia after pointerup and stops cleanly when held > 60 ms', () => {
      const { winTarget, createElementTarget } = installMinimalPointerDom();
      const domEl = createElementTarget();
      let nowMs = 2000;

      const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
      const controller = new OrbitalCameraController(
        camera,
        domEl,
        PRESET_REGISTRY.leo,
        undefined,
        () => nowMs
      );
      const state = makeState({ cruiseEnabled: false });
      const ephemeris = computeEphemeris(300, 165);
      controller.update(0.016, state, ephemeris);

      domEl.dispatchEvent(
        new TestPointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
      );
      nowMs = 2016;
      winTarget.dispatchEvent(
        new TestPointerEvent('pointermove', { pointerId: 1, clientX: 160, clientY: 100 })
      );
      nowMs = 2032;
      winTarget.dispatchEvent(
        new TestPointerEvent('pointermove', { pointerId: 1, clientX: 220, clientY: 100 })
      );
      controller.update(0.016, state, ephemeris);
      const quatAtRelease = camera.quaternion.clone();

      nowMs = 2036;
      winTarget.dispatchEvent(new TestPointerEvent('pointerup', { pointerId: 1 }));

      controller.update(0.016, state, ephemeris);
      const quatFrame1 = camera.quaternion.clone();
      const step1Rad = quatAtRelease.angleTo(quatFrame1);
      expect(step1Rad).toBeGreaterThan(0.01);

      controller.update(0.016, state, ephemeris);
      const quatFrame2 = camera.quaternion.clone();
      const step2Rad = quatFrame1.angleTo(quatFrame2);
      expect(step2Rad).toBeGreaterThan(0);
      expect(step2Rad).toBeLessThan(step1Rad);

      stepController(controller, state, ephemeris, 2.0, 0.016);
      const settledQuat = camera.quaternion.clone();
      controller.update(0.016, state, ephemeris);
      expect(camera.quaternion.angleTo(settledQuat)).toBeLessThan(1e-7);

      domEl.dispatchEvent(
        new TestPointerEvent('pointerdown', { button: 0, pointerId: 2, clientX: 200, clientY: 200 })
      );
      nowMs = 5016;
      winTarget.dispatchEvent(
        new TestPointerEvent('pointermove', { pointerId: 2, clientX: 280, clientY: 200 })
      );
      controller.update(0.016, state, ephemeris);
      const quatBeforeHoldRelease = camera.quaternion.clone();

      nowMs = 5100;
      winTarget.dispatchEvent(new TestPointerEvent('pointerup', { pointerId: 2 }));
      controller.update(0.016, state, ephemeris);
      expect(camera.quaternion.angleTo(quatBeforeHoldRelease)).toBeLessThan(1e-7);

      controller.dispose();
    });

    it('cancels residual coasting inertia immediately when applyPreset is called', () => {
      const { winTarget, createElementTarget } = installMinimalPointerDom();
      const domEl = createElementTarget();
      let nowMs = 3000;

      const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
      const controller = new OrbitalCameraController(
        camera,
        domEl,
        PRESET_REGISTRY.leo,
        undefined,
        () => nowMs
      );
      const state = makeState({ cruiseEnabled: false });
      const ephemeris = computeEphemeris(300, 165);
      controller.update(0.016, state, ephemeris);
      const presetQuat = camera.quaternion.clone();

      domEl.dispatchEvent(
        new TestPointerEvent('pointerdown', { button: 0, pointerId: 3, clientX: 100, clientY: 100 })
      );
      nowMs = 3016;
      winTarget.dispatchEvent(
        new TestPointerEvent('pointermove', { pointerId: 3, clientX: 240, clientY: 100 })
      );
      controller.update(0.016, state, ephemeris);
      nowMs = 3020;
      winTarget.dispatchEvent(new TestPointerEvent('pointerup', { pointerId: 3 }));

      const distAfterFlick = camera.quaternion.angleTo(presetQuat);
      expect(distAfterFlick).toBeGreaterThan(0.4);

      controller.applyPreset(PRESET_REGISTRY.leo);
      controller.update(0.016, state, ephemeris);
      const distNextFrame = camera.quaternion.angleTo(presetQuat);
      expect(distNextFrame).toBeLessThan(distAfterFlick);

      controller.dispose();
    });
  });
});
