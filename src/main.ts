import './style.css';
import * as THREE from 'three';
import { OrbitalCameraController } from './camera/OrbitalCameraController';
import { TEXTURE_PATHS } from './domain/constants';
import { PRESET_REGISTRY } from './domain/presets';
import type { SimulationState } from './domain/types';
import { PaleBlueEngine } from './engine/PaleBlueEngine';
import { AtmosphereLayer } from './layers/AtmosphereLayer';
import { AuroraLayer } from './layers/AuroraLayer';
import { CelestialLayer } from './layers/CelestialLayer';
import { CloudWeatherLayer } from './layers/CloudWeatherLayer';
import { EarthSurfaceLayer } from './layers/EarthSurfaceLayer';
import { HudController } from './ui/HudController';
import { LiveEarthViewer } from './ui/LiveEarthViewer';

interface LoadedTextures {
  readonly earthDay: THREE.Texture;
  readonly earthNight: THREE.Texture;
  readonly earthClouds: THREE.Texture;
  readonly earthSpecular: THREE.Texture;
  readonly earthNormal: THREE.Texture;
  readonly moonAlbedo: THREE.Texture;
}

const TEXTURE_LABELS: Record<string, string> = {
  [TEXTURE_PATHS.earthDay]: '載入 8K 地表日面影像…',
  [TEXTURE_PATHS.earthNight]: '載入 8K 夜間城市燈火…',
  [TEXTURE_PATHS.earthClouds]: '載入 8K 全球雲層…',
  [TEXTURE_PATHS.earthSpecular]: '載入海洋反照遮罩…',
  [TEXTURE_PATHS.earthNormal]: '載入地表法線地形…',
  [TEXTURE_PATHS.moonAlbedo]: '載入月球表面貼圖…',
};

function configureTexture(
  texture: THREE.Texture,
  colorSpace: THREE.ColorSpace,
  anisotropy: number
): THREE.Texture {
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

function loadAllTextures(
  onProgress: (fraction: number, label: string) => void
): Promise<LoadedTextures> {
  return new Promise((resolve, reject) => {
    const manager = new THREE.LoadingManager();
    const loader = new THREE.TextureLoader(manager);

    manager.onProgress = (url, loaded, total) => {
      const normalizedPath = url.startsWith(window.location.origin)
        ? url.slice(window.location.origin.length)
        : url;
      const label = TEXTURE_LABELS[normalizedPath] ?? `載入行星貼圖 (${loaded}/${total})…`;
      onProgress(total > 0 ? loaded / total : 0, label);
    };

    const loadOne = (path: string): Promise<THREE.Texture> =>
      new Promise((res, rej) => {
        loader.load(
          path,
          (tex) => res(tex),
          undefined,
          () => rej(new Error(`無法載入貼圖：${path}`))
        );
      });

    Promise.all([
      loadOne(TEXTURE_PATHS.earthDay),
      loadOne(TEXTURE_PATHS.earthNight),
      loadOne(TEXTURE_PATHS.earthClouds),
      loadOne(TEXTURE_PATHS.earthSpecular),
      loadOne(TEXTURE_PATHS.earthNormal),
      loadOne(TEXTURE_PATHS.moonAlbedo),
    ])
      .then(([earthDay, earthNight, earthClouds, earthSpecular, earthNormal, moonAlbedo]) => {
        const anisotropy = 8;
        resolve({
          earthDay: configureTexture(earthDay, THREE.SRGBColorSpace, anisotropy),
          earthNight: configureTexture(earthNight, THREE.SRGBColorSpace, anisotropy),
          earthClouds: configureTexture(earthClouds, THREE.NoColorSpace, anisotropy),
          earthSpecular: configureTexture(earthSpecular, THREE.NoColorSpace, anisotropy),
          earthNormal: configureTexture(earthNormal, THREE.NoColorSpace, anisotropy),
          moonAlbedo: configureTexture(moonAlbedo, THREE.SRGBColorSpace, anisotropy),
        });
      })
      .catch(reject);
  });
}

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

  hud.setLoadProgress(0.05, '正在載入 8K 地球影像與星空資料…');

  try {
    const textures = await loadAllTextures((fraction, label) => {
      hud.setLoadProgress(Math.max(0.08, fraction * 0.92), label);
    });

    const camera = new THREE.PerspectiveCamera(
      46,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      0.02,
      45000
    );

    const cameraController = new OrbitalCameraController(camera, viewportStage, initialPreset);

    const layers = [
      new CelestialLayer(textures.moonAlbedo),
      new EarthSurfaceLayer({
        day: textures.earthDay,
        night: textures.earthNight,
        clouds: textures.earthClouds,
        specular: textures.earthSpecular,
        normal: textures.earthNormal,
      }),
      new CloudWeatherLayer(textures.earthClouds),
      new AtmosphereLayer(),
      new AuroraLayer(),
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

    engine.start();
    hud.hideLoading();

    window.addEventListener(
      'beforeunload',
      () => {
        engine?.dispose();
        liveViewer.dispose();
        hud.dispose();
        textures.earthDay.dispose();
        textures.earthNight.dispose();
        textures.earthClouds.dispose();
        textures.earthSpecular.dispose();
        textures.earthNormal.dispose();
        textures.moonAlbedo.dispose();
      },
      { once: true }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '初始化 WebGL 地球場景失敗';
    hud.showError(message);
  }
}

void bootstrap();
