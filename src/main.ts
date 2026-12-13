import './style.css';
import * as THREE from 'three';
import { OrbitalCameraController } from './camera/OrbitalCameraController';
import { PRESET_REGISTRY } from './domain/presets';
import type { SimulationState } from './domain/types';
import { PaleBlueEngine } from './engine/PaleBlueEngine';
import { AtmosphereLayer } from './layers/AtmosphereLayer';
import { AuroraLayer } from './layers/AuroraLayer';
import { CelestialLayer } from './layers/CelestialLayer';
import { CloudWeatherLayer } from './layers/CloudWeatherLayer';
import { EarthSurfaceLayer } from './layers/EarthSurfaceLayer';
import { TextureAssetManager } from './services/textureLoader';
import { HudController } from './ui/HudController';
import { LiveEarthViewer } from './ui/LiveEarthViewer';

async function bootstrap(): Promise<void> {
  const appRoot = document.getElementById('app');
  if (!appRoot) return;

  const viewportStage = document.createElement('div');
  viewportStage.className = 'viewport-stage';
  appRoot.append(viewportStage);

  const initialPreset = PRESET_REGISTRY.leo;
  const initialState: SimulationState = {
    altitudeKm: initialPreset.altitudeKm,
    utcMinutes: initialPreset.utcMinutes,
    dayOfYear: initialPreset.dayOfYear,
    timeScale: 1,
    cruiseEnabled: initialPreset.cruiseEnabled,
    activePreset: initialPreset.id,
    hudVisible: true,
    liveMode: false,
  };

  const textureManager = new TextureAssetManager();
  let engine: PaleBlueEngine | null = null;
  let hudVisible = true;
  let liveMode = false;

  const liveViewer = new LiveEarthViewer(appRoot, (snapshot) => {
    hud.updateLiveSnapshot(snapshot);
  });

  const hud = new HudController(appRoot, {
    onSelectPreset: (id) => engine?.applyPreset(id),
    onAltitudeChange: (km) => engine?.setAltitudeKm(km),
    onUtcMinutesChange: (mins) => engine?.setUtcMinutes(mins),
    onToggleCruise: () => {
      engine?.toggleCruise();
    },
    onToggleLiveMode: () => {
      liveMode = !liveMode;
      engine?.setLiveMode(liveMode);
      if (liveMode) {
        liveViewer.show();
      } else {
        liveViewer.hide();
      }
      hud.setModeState(liveMode, hudVisible);
    },
    onSelectLiveSatellite: (id) => {
      liveViewer.selectSatellite(id);
    },
    onLiveZoomChange: (zoom) => {
      liveViewer.setZoom(zoom);
    },
    onRefreshLive: () => {
      liveViewer.refresh();
    },
    onCycleTimeScale: (scale) => engine?.setTimeScale(scale),
    onToggleHud: () => {
      hudVisible = engine ? engine.toggleHud() : !hudVisible;
      hud.setModeState(liveMode, hudVisible);
    },
  });

  hud.setLoadProgress(0.05, '正在載入行星影像與星曆資料…');

  try {
    const textures = await textureManager.loadBootTextures((fraction, label) => {
      hud.setLoadProgress(Math.max(0.08, fraction * 0.82), label);
    });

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

    engine = new PaleBlueEngine({
      container: viewportStage,
      camera,
      cameraController,
      layers,
      initialState,
      onTelemetry: (telemetry, state) => {
        hud.updateTelemetry(telemetry, state);
      },
    });

    hud.setLoadProgress(0.94, '預熱行星著色器與光學管線…');
    await engine.prewarm([
      textures.earthDay,
      textures.earthNight,
      textures.earthClouds,
      textures.earthSpecular,
      textures.earthNormal,
      textures.moonAlbedo,
    ]);

    engine.start();
    hud.hideLoading();

    void textureManager.streamHdTextures(engine.getRenderer(), {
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
    });

    window.addEventListener(
      'beforeunload',
      () => {
        textureManager.dispose();
        engine?.dispose();
        liveViewer.dispose();
        hud.dispose();
      },
      { once: true }
    );
  } catch (err: unknown) {
    textureManager.dispose();
    engine?.dispose();
    const message = err instanceof Error ? err.message : '初始化 WebGL 地球場景失敗';
    hud.showError(message);
  }
}

void bootstrap();
