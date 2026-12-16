import './viewport.css';
import { PRESET_REGISTRY } from '@pale-blue/shared';
import * as THREE from 'three';
import {
  ViewportBootError,
  WebBridgeHost,
  type BridgeEngineFactory,
  type BridgeEngineHandle,
  type BridgeInitRequest,
} from './bridge/WebBridgeHost';
import { OrbitalCameraController } from './camera/OrbitalCameraController';
import type { SimulationState } from './domain/types';
import { PaleBlueEngine, toCameraTelemetrySnapshot } from './engine/PaleBlueEngine';
import { AtmosphereLayer } from './layers/AtmosphereLayer';
import { AuroraLayer } from './layers/AuroraLayer';
import { CelestialLayer } from './layers/CelestialLayer';
import { CloudWeatherLayer } from './layers/CloudWeatherLayer';
import { EarthSurfaceLayer } from './layers/EarthSurfaceLayer';
import { TextureAssetManager } from './services/textureLoader';

export interface PaleBlueBridgeGlobal {
  receive(raw: unknown): void;
}

declare global {
  interface Window {
    ReactNativeWebView?: {
      postMessage(message: string): void;
    };
    __PALE_BLUE_BRIDGE__?: PaleBlueBridgeGlobal;
    __PALE_BLUE_OUTBOX__?: string[];
  }
}

function postToHost(raw: string): void {
  if (typeof window.ReactNativeWebView?.postMessage === 'function') {
    window.ReactNativeWebView.postMessage(raw);
    return;
  }
  window.__PALE_BLUE_OUTBOX__ ??= [];
  window.__PALE_BLUE_OUTBOX__.push(raw);
}

function createWebGlEngineFactory(viewportStage: HTMLElement): BridgeEngineFactory {
  return {
    async createAndBoot(request: BridgeInitRequest): Promise<BridgeEngineHandle> {
      const textureManager = new TextureAssetManager();
      request.onProgress(0.05, '正在載入行星影像與星曆資料…');

      let textures: Awaited<ReturnType<TextureAssetManager['loadBootTextures']>>;
      try {
        textures = await textureManager.loadBootTextures((fraction, label) => {
          request.onProgress(Math.max(0.08, fraction * 0.82), label);
        });
      } catch (err: unknown) {
        textureManager.dispose();
        const message = err instanceof Error ? err.message : '無法載入行星基礎貼圖';
        throw new ViewportBootError('TEXTURE_LOAD_FAILED', message, true);
      }

      const initialPreset =
        request.initialState.activePreset !== null
          ? PRESET_REGISTRY[request.initialState.activePreset]
          : PRESET_REGISTRY.leo;

      const initialSimulationState: SimulationState = {
        altitudeKm: request.initialState.altitudeKm,
        utcMinutes: request.initialState.utcMinutes,
        dayOfYear: request.initialState.dayOfYear,
        timeScale: request.initialState.timeScale,
        cruiseEnabled: request.initialState.cruiseEnabled,
        activePreset: request.initialState.activePreset,
        hudVisible: false,
        liveMode: false,
      };

      const camera = new THREE.PerspectiveCamera(
        46,
        Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
        0.02,
        45000
      );

      const cameraController = new OrbitalCameraController(camera, viewportStage, initialPreset);
      const celestialLayer = new CelestialLayer(textures.moonAlbedo);
      const earthSurfaceLayer = new EarthSurfaceLayer({
        day: textures.earthDay,
        night: textures.earthNight,
        clouds: textures.earthClouds,
        specular: textures.earthSpecular,
        normal: textures.earthNormal,
      });
      const cloudWeatherLayer = new CloudWeatherLayer(textures.earthClouds);
      const atmosphereLayer = new AtmosphereLayer();
      const auroraLayer = new AuroraLayer();

      const layers = [
        celestialLayer,
        earthSurfaceLayer,
        cloudWeatherLayer,
        atmosphereLayer,
        auroraLayer,
      ] as const;

      let engine: PaleBlueEngine;
      try {
        engine = new PaleBlueEngine({
          container: viewportStage,
          camera,
          cameraController,
          layers,
          initialState: initialSimulationState,
          maxPixelRatio: request.maxPixelRatio,
          onTelemetry: (telemetry) => {
            request.onTelemetry(toCameraTelemetrySnapshot(telemetry), engine.getCoreState());
          },
          onContextLost: request.onContextLost,
          onContextRestored: request.onContextRestored,
        });
      } catch (err: unknown) {
        for (const layer of layers) {
          layer.dispose();
        }
        cameraController.dispose();
        textureManager.dispose();
        const message = err instanceof Error ? err.message : '初始化 WebGL 地球場景失敗';
        throw new ViewportBootError('WEBGL_UNAVAILABLE', message, false);
      }

      engine.applyCoreState(request.initialState);

      request.onProgress(0.94, '預熱行星著色器與光學管線…');
      try {
        await engine.prewarm([
          textures.earthDay,
          textures.earthNight,
          textures.earthClouds,
          textures.earthSpecular,
          textures.earthNormal,
          textures.moonAlbedo,
        ]);
      } catch (err: unknown) {
        textureManager.dispose();
        engine.dispose();
        throw err;
      }

      engine.start();

      return {
        applyPreset: (presetId) => engine.applyPreset(presetId),
        setAltitudeKm: (altitudeKm) => engine.setAltitudeKm(altitudeKm),
        setUtcMinutes: (utcMinutes) => engine.setUtcMinutes(utcMinutes),
        setCruise: (enabled) => engine.setCruise(enabled),
        setTimeScale: (timeScale) => engine.setTimeScale(timeScale),
        applyCoreState: (core) => engine.applyCoreState(core),
        setPaused: (paused) => engine.setPaused(paused),
        getCoreState: () => engine.getCoreState(),
        getTelemetrySnapshot: () => engine.getTelemetrySnapshot(),
        streamHdTextures: () =>
          textureManager.streamHdTextures(engine.getRenderer(), {
            onEarthDay: (hdDay) => {
              earthSurfaceLayer.replaceTextures({ day: hdDay });
            },
            onEarthNight: (hdNight) => {
              earthSurfaceLayer.replaceTextures({ night: hdNight });
            },
            onEarthClouds: (hdClouds) => {
              earthSurfaceLayer.replaceTextures({ clouds: hdClouds });
              cloudWeatherLayer.replaceCloudTexture(hdClouds);
            },
          }),
        dispose: () => {
          textureManager.dispose();
          engine.dispose();
        },
      };
    },
  };
}

function mountViewportBridge(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) return;

  const viewportStage = document.createElement('div');
  viewportStage.className = 'viewport-stage';
  appRoot.append(viewportStage);

  const host = new WebBridgeHost({
    postMessage: postToHost,
    engineFactory: createWebGlEngineFactory(viewportStage),
  });

  window.__PALE_BLUE_BRIDGE__ = {
    receive: (raw: unknown) => host.receive(raw),
  };

  window.addEventListener(
    'beforeunload',
    () => {
      host.dispose();
      delete window.__PALE_BLUE_BRIDGE__;
    },
    { once: true }
  );

  host.start();
}

mountViewportBridge();
