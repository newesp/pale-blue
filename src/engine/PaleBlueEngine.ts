import { isTimeScale } from '@pale-blue/shared';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { OrbitalCameraController } from '../camera/OrbitalCameraController';
import { MAX_ALTITUDE_KM, MIN_ALTITUDE_KM } from '../domain/constants';
import { computeEphemeris } from '../domain/ephemeris';
import { PRESET_REGISTRY } from '../domain/presets';
import type {
  CameraPresetId,
  CameraTelemetry,
  CameraTelemetrySnapshot,
  SceneLayer,
  SimulationCoreState,
  SimulationState,
  TimeScale,
} from '../domain/types';

export interface PaleBlueEngineOptions {
  readonly container: HTMLElement;
  readonly camera: THREE.PerspectiveCamera;
  readonly cameraController: OrbitalCameraController;
  readonly layers: readonly SceneLayer[];
  readonly initialState: SimulationState;
  readonly maxPixelRatio?: number;
  readonly onTelemetry?: (telemetry: CameraTelemetry, state: Readonly<SimulationState>) => void;
  readonly onContextLost?: () => void;
  readonly onContextRestored?: () => void;
}

const EXPOSURE_SUNLIT = 0.96;
const EXPOSURE_NIGHT = 1.18;
const EXPOSURE_ADAPT_RATE = 3.0;

export const MAX_RENDER_PIXELS = 3_686_400;
export const MAX_EFFECTIVE_DPR = 1.75;

export function computeEffectivePixelRatio(
  width: number,
  height: number,
  devicePixelRatio: number,
  maxPixelRatio: number = MAX_EFFECTIVE_DPR
): number {
  const safeDpr =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const safeMaxDpr =
    Number.isFinite(maxPixelRatio) && maxPixelRatio > 0 ? maxPixelRatio : MAX_EFFECTIVE_DPR;
  const safeArea = Math.max(1, width * height);
  const budgetDpr = Math.sqrt(MAX_RENDER_PIXELS / safeArea);
  const capped = Math.min(safeDpr, safeMaxDpr, budgetDpr);
  const minDpr = Math.min(1, safeMaxDpr);
  return safeDpr >= 1 ? Math.max(minDpr, capped) : capped;
}

export function toCameraTelemetrySnapshot(telemetry: CameraTelemetry): CameraTelemetrySnapshot {
  return {
    altitudeKm: telemetry.altitudeKm,
    orbitalSpeedKmS: telemetry.orbitalSpeedKmS,
    subSatelliteLatDeg: telemetry.subSatelliteLatDeg,
    subSatelliteLonDeg: telemetry.subSatelliteLonDeg,
    regime: telemetry.regime,
  };
}

export class PaleBlueEngine {
  private readonly container: HTMLElement;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cameraController: OrbitalCameraController;
  private readonly layers: readonly SceneLayer[];
  private readonly maxPixelRatio: number;
  private readonly onTelemetry?: (
    telemetry: CameraTelemetry,
    state: Readonly<SimulationState>
  ) => void;
  private readonly onContextLost?: () => void;
  private readonly onContextRestored?: () => void;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private readonly state: SimulationState;
  private readonly ephemerisScratch = {
    sunDirection: new THREE.Vector3(),
    moonPosition: new THREE.Vector3(),
  };

  private latestTelemetry: CameraTelemetry | null = null;
  private rafId: number | null = null;
  private lastTimestampMs: number | null = null;
  private elapsedSec = 0;
  private disposed = false;

  constructor(options: PaleBlueEngineOptions) {
    this.container = options.container;
    this.camera = options.camera;
    this.cameraController = options.cameraController;
    this.layers = options.layers;
    this.maxPixelRatio = options.maxPixelRatio ?? MAX_EFFECTIVE_DPR;
    this.onTelemetry = options.onTelemetry;
    this.onContextLost = options.onContextLost;
    this.onContextRestored = options.onContextRestored;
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
      antialias: false,
      stencil: false,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const pixelRatio = computeEffectivePixelRatio(
      width,
      height,
      window.devicePixelRatio || 1,
      this.maxPixelRatio
    );
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.container.appendChild(this.renderer.domElement);

    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * pixelRatio)),
      Math.max(1, Math.floor(height * pixelRatio)),
      {
        type: THREE.HalfFloatType,
        samples: 4,
        stencilBuffer: false,
      }
    );

    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    const renderPass = new RenderPass(this.scene, this.camera);
    // UnrealBloomPass.setSize(w, h) internally halves (w/2, h/2) for renderTargetBright and mip 0;
    // passing 1x CSS (width, height) runs bloom at true half-CSS resolution without quarter-res mip blockiness.
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.36,
      0.45,
      0.86
    );
    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);
    this.bloomPass.setSize(width, height);

    const prevOnAltitudeChanged = this.cameraController.onAltitudeChanged;
    this.cameraController.onAltitudeChanged = (km: number) => {
      this.state.altitudeKm = km;
      this.state.activePreset = null;
      prevOnAltitudeChanged?.(km);
    };

    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
      false
    );
  }

  getRenderer(): THREE.WebGLRenderer {
    return this.renderer;
  }

  async prewarm(textures?: readonly THREE.Texture[]): Promise<void> {
    if (this.disposed) return;

    if (textures) {
      for (const texture of textures) {
        this.renderer.initTexture(texture);
      }
    }

    for (const layer of this.layers) {
      layer.prewarm?.(this.renderer);
    }

    const savedStates: Array<{
      readonly object: THREE.Object3D;
      readonly visible: boolean;
      readonly frustumCulled: boolean;
    }> = [];

    this.scene.traverse((object) => {
      savedStates.push({
        object,
        visible: object.visible,
        frustumCulled: object.frustumCulled,
      });
      object.visible = true;
      object.frustumCulled = false;
    });

    try {
      this.scene.updateMatrixWorld(true);
      this.camera.updateMatrixWorld(true);
      if (typeof this.renderer.compileAsync === 'function') {
        try {
          await this.renderer.compileAsync(this.scene, this.camera);
        } catch {
          this.renderer.compile(this.scene, this.camera);
        }
      } else {
        this.renderer.compile(this.scene, this.camera);
      }
    } finally {
      for (const entry of savedStates) {
        entry.object.visible = entry.visible;
        entry.object.frustumCulled = entry.frustumCulled;
      }
    }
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
    this.state.utcMinutes = preset.utcMinutes;
    this.state.dayOfYear = preset.dayOfYear;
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
    this.state.utcMinutes = ((min % 1440) + 1440) % 1440;
  }

  setDayOfYear(day: number): void {
    if (!Number.isFinite(day)) return;
    this.state.dayOfYear = Math.max(1, Math.min(366, day));
  }

  setCruise(enabled: boolean): void {
    this.state.cruiseEnabled = enabled;
  }

  toggleCruise(): boolean {
    this.state.cruiseEnabled = !this.state.cruiseEnabled;
    return this.state.cruiseEnabled;
  }

  setTimeScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    this.state.timeScale = scale;
  }

  applyCoreState(core: SimulationCoreState): void {
    if (core.activePreset !== null) {
      this.applyPreset(core.activePreset);
    }
    const clampedAltitude = Math.max(MIN_ALTITUDE_KM, Math.min(MAX_ALTITUDE_KM, core.altitudeKm));
    this.state.altitudeKm = clampedAltitude;
    this.cameraController.setAltitudeKm(clampedAltitude);
    this.setUtcMinutes(core.utcMinutes);
    this.setDayOfYear(core.dayOfYear);
    this.setTimeScale(core.timeScale);
    this.setCruise(core.cruiseEnabled);
    this.state.activePreset = core.activePreset;
  }

  setPaused(paused: boolean): void {
    if (paused) {
      this.stop();
    } else {
      this.start();
    }
  }

  toggleLiveMode(): boolean {
    this.setLiveMode(!this.state.liveMode);
    return this.state.liveMode;
  }

  setLiveMode(enabled: boolean): void {
    if (this.state.liveMode === enabled) return;
    this.state.liveMode = enabled;
    this.setPaused(enabled);
  }

  toggleHud(): boolean {
    this.state.hudVisible = !this.state.hudVisible;
    return this.state.hudVisible;
  }

  getState(): Readonly<SimulationState> {
    return this.state;
  }

  getCoreState(): SimulationCoreState {
    const timeScale: TimeScale = isTimeScale(this.state.timeScale) ? this.state.timeScale : 1;
    return {
      altitudeKm: this.state.altitudeKm,
      utcMinutes: this.state.utcMinutes,
      dayOfYear: this.state.dayOfYear,
      timeScale,
      cruiseEnabled: this.state.cruiseEnabled,
      activePreset: this.state.activePreset,
    };
  }

  getTelemetrySnapshot(): CameraTelemetrySnapshot {
    if (this.latestTelemetry !== null) {
      return toCameraTelemetrySnapshot(this.latestTelemetry);
    }
    const ephemeris = computeEphemeris(
      this.state.utcMinutes,
      this.state.dayOfYear,
      this.ephemerisScratch
    );
    const telemetry = this.cameraController.update(0, this.state, ephemeris);
    this.latestTelemetry = telemetry;
    return toCameraTelemetrySnapshot(telemetry);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();

    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.removeEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
      false
    );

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

    if (this.state.cruiseEnabled) {
      this.state.utcMinutes = (this.state.utcMinutes + (deltaSec * this.state.timeScale) / 60) % 1440;
    }

    const ephemeris = computeEphemeris(
      this.state.utcMinutes,
      this.state.dayOfYear,
      this.ephemerisScratch
    );

    const telemetry = this.cameraController.update(deltaSec, this.state, ephemeris);
    this.latestTelemetry = telemetry;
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

    const pixelRatio = computeEffectivePixelRatio(
      width,
      height,
      window.devicePixelRatio || 1,
      this.maxPixelRatio
    );
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.stop();
    this.onContextLost?.();
  };

  private readonly handleContextRestored = (): void => {
    this.onContextRestored?.();
  };
}
