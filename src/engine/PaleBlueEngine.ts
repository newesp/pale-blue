import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { OrbitalCameraController } from '../camera/OrbitalCameraController';
import { MAX_ALTITUDE_KM, MIN_ALTITUDE_KM } from '../domain/constants';
import { computeEphemeris, getCurrentUtcSolarClock } from '../domain/ephemeris';
import { PRESET_REGISTRY } from '../domain/presets';
import { DEFAULT_SIM_KP_INDEX, fetchLatestNoaaKp } from '../services/noaaSpaceWeather';
import type {
  CameraPresetId,
  CameraTelemetry,
  SceneLayer,
  SimulationState,
} from '../domain/types';

export interface PaleBlueEngineOptions {
  readonly container: HTMLElement;
  readonly camera: THREE.PerspectiveCamera;
  readonly cameraController: OrbitalCameraController;
  readonly layers: readonly SceneLayer[];
  readonly initialState: SimulationState;
  readonly onTelemetry?: (telemetry: CameraTelemetry, state: Readonly<SimulationState>) => void;
}

const EXPOSURE_SUNLIT = 0.96;
const EXPOSURE_NIGHT = 1.18;
const EXPOSURE_ADAPT_RATE = 3.0;
const NOAA_POLL_INTERVAL_MS = 15 * 60 * 1000;

export class PaleBlueEngine {
  private readonly container: HTMLElement;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cameraController: OrbitalCameraController;
  private readonly layers: readonly SceneLayer[];
  private readonly onTelemetry?: (
    telemetry: CameraTelemetry,
    state: Readonly<SimulationState>
  ) => void;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private readonly state: SimulationState;
  private readonly ephemerisScratch = {
    sunDirection: new THREE.Vector3(),
    moonPosition: new THREE.Vector3(),
  };

  private rafId: number | null = null;
  private lastTimestampMs: number | null = null;
  private elapsedSec = 0;
  private disposed = false;
  private noaaPollTimerId: number | null = null;
  private noaaAbortController: AbortController | null = null;

  constructor(options: PaleBlueEngineOptions) {
    this.container = options.container;
    this.camera = options.camera;
    this.cameraController = options.cameraController;
    this.layers = options.layers;
    this.onTelemetry = options.onTelemetry;
    this.state = { ...options.initialState };

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x010206);

    for (const layer of this.layers) {
      this.scene.add(layer.group);
    }

    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.container.appendChild(this.renderer.domElement);

    const pixelRatio = this.renderer.getPixelRatio();
    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * pixelRatio)),
      Math.max(1, Math.floor(height * pixelRatio)),
      {
        type: THREE.HalfFloatType,
        samples: 4,
      }
    );

    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.36, 0.45, 0.86);
    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);

    const prevOnAltitudeChanged = this.cameraController.onAltitudeChanged;
    this.cameraController.onAltitudeChanged = (km: number) => {
      this.state.altitudeKm = km;
      this.state.activePreset = null;
      prevOnAltitudeChanged?.(km);
    };

    window.addEventListener('resize', this.handleResize);
  }

  start(): void {
    if (this.disposed || this.rafId !== null) return;
    this.lastTimestampMs = null;
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  stop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastTimestampMs = null;
  }

  applyPreset(id: CameraPresetId): void {
    const preset = PRESET_REGISTRY[id];
    this.state.altitudeKm = preset.altitudeKm;
    if (!this.state.liveMode) {
      this.state.utcMinutes = preset.utcMinutes;
      this.state.dayOfYear = preset.dayOfYear;
    }
    this.state.cruiseEnabled = preset.cruiseEnabled;
    this.state.activePreset = id;
    this.cameraController.applyPreset(preset);
  }

  setAltitudeKm(km: number): void {
    const clamped = Math.max(MIN_ALTITUDE_KM, Math.min(MAX_ALTITUDE_KM, km));
    this.state.altitudeKm = clamped;
    this.state.activePreset = null;
    this.cameraController.setAltitudeKm(clamped);
  }

  setUtcMinutes(min: number): void {
    if (this.state.liveMode) {
      this.setLiveMode(false);
    }
    this.state.utcMinutes = ((min % 1440) + 1440) % 1440;
  }

  toggleCruise(): boolean {
    this.state.cruiseEnabled = !this.state.cruiseEnabled;
    return this.state.cruiseEnabled;
  }

  setTimeScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    if (this.state.liveMode && scale !== 1) {
      this.setLiveMode(false);
    }
    this.state.timeScale = scale;
  }

  toggleLiveMode(): boolean {
    this.setLiveMode(!this.state.liveMode);
    return this.state.liveMode;
  }

  setLiveMode(enabled: boolean): void {
    if (this.state.liveMode === enabled) return;

    this.state.liveMode = enabled;
    if (enabled) {
      this.state.timeScale = 1;
      const clock = getCurrentUtcSolarClock();
      this.state.dayOfYear = clock.dayOfYear;
      this.state.utcMinutes = clock.utcMinutes;
      this.startNoaaPolling();
    } else {
      this.stopNoaaPolling();
      this.state.kpIndex = DEFAULT_SIM_KP_INDEX;
      this.state.kpObservedAtUtc = null;
      this.state.liveStatus = 'idle';
    }
  }

  toggleHud(): boolean {
    this.state.hudVisible = !this.state.hudVisible;
    return this.state.hudVisible;
  }

  getState(): Readonly<SimulationState> {
    return this.state;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.stopNoaaPolling();

    window.removeEventListener('resize', this.handleResize);

    for (const layer of this.layers) {
      layer.dispose();
    }

    this.cameraController.dispose();
    this.bloomPass.dispose();
    this.renderTarget.dispose();
    this.composer.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private readonly tick = (timestampMs: number): void => {
    if (this.disposed) return;

    const rawDeltaSec =
      this.lastTimestampMs === null ? 1 / 60 : (timestampMs - this.lastTimestampMs) / 1000;
    this.lastTimestampMs = timestampMs;

    const deltaSec = Math.min(Math.max(rawDeltaSec, 0), 0.1);
    this.elapsedSec += deltaSec;

    let ephemerisUtcMinutes = this.state.utcMinutes;
    if (this.state.liveMode) {
      const clock = getCurrentUtcSolarClock();
      this.state.dayOfYear = clock.dayOfYear;
      this.state.utcMinutes = clock.utcMinutes;
      ephemerisUtcMinutes = clock.apparentSolarMinutes;
    } else if (this.state.cruiseEnabled) {
      this.state.utcMinutes = (this.state.utcMinutes + (deltaSec * this.state.timeScale) / 60) % 1440;
      ephemerisUtcMinutes = this.state.utcMinutes;
    }

    const ephemeris = computeEphemeris(
      ephemerisUtcMinutes,
      this.state.dayOfYear,
      this.ephemerisScratch
    );

    const telemetry = this.cameraController.update(deltaSec, this.state, ephemeris);
    this.state.altitudeKm = telemetry.altitudeKm;

    // Scale near plane proportionally with altitude for full depth precision from LEO to lunar distance
    const desiredNear = Math.max(0.02, (telemetry.altitudeKm / 1000) * 0.05);
    if (Math.abs(this.camera.near - desiredNear) / this.camera.near > 0.05) {
      this.camera.near = desiredNear;
      this.camera.updateProjectionMatrix();
    }

    // Natural eye adaptation: slightly lower tone exposure when staring at sunlit Earth
    const targetExposure =
      EXPOSURE_NIGHT - telemetry.earthGlareFactor * (EXPOSURE_NIGHT - EXPOSURE_SUNLIT);
    const adaptT = 1 - Math.exp(-EXPOSURE_ADAPT_RATE * deltaSec);
    this.renderer.toneMappingExposure +=
      (targetExposure - this.renderer.toneMappingExposure) * adaptT;

    const frame = {
      elapsedSec: this.elapsedSec,
      deltaSec,
      camera: this.camera,
      ephemeris,
      telemetry,
      state: this.state,
    };

    for (const layer of this.layers) {
      layer.update(frame);
    }

    this.composer.render();
    this.onTelemetry?.(telemetry, this.state);

    this.rafId = window.requestAnimationFrame(this.tick);
  };

  private readonly handleResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  };

  private startNoaaPolling(): void {
    this.stopNoaaPolling();
    void this.refreshNoaaKp();
    this.noaaPollTimerId = window.setInterval(() => {
      void this.refreshNoaaKp();
    }, NOAA_POLL_INTERVAL_MS);
  }

  private stopNoaaPolling(): void {
    if (this.noaaPollTimerId !== null) {
      window.clearInterval(this.noaaPollTimerId);
      this.noaaPollTimerId = null;
    }
    if (this.noaaAbortController !== null) {
      this.noaaAbortController.abort();
      this.noaaAbortController = null;
    }
  }

  private async refreshNoaaKp(): Promise<void> {
    if (this.disposed || !this.state.liveMode) return;
    this.noaaAbortController?.abort();
    const controller = new AbortController();
    this.noaaAbortController = controller;
    this.state.liveStatus = 'loading';

    try {
      const reading = await fetchLatestNoaaKp(controller.signal);
      if (this.disposed || !this.state.liveMode || controller.signal.aborted) return;
      this.state.kpIndex = reading.kpIndex;
      this.state.kpObservedAtUtc = reading.observedAtUtc;
      this.state.liveStatus = 'live';
    } catch {
      if (this.disposed || !this.state.liveMode || controller.signal.aborted) return;
      this.state.kpIndex = DEFAULT_SIM_KP_INDEX;
      this.state.kpObservedAtUtc = null;
      this.state.liveStatus = 'error';
    }
  }
}
