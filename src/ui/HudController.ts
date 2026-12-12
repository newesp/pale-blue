import {
  altitudeKmToNormalized,
  normalizedToAltitudeKm,
} from '../domain/ephemeris';
import { PRESET_ORDER, PRESET_REGISTRY } from '../domain/presets';
import type {
  CameraPresetId,
  CameraTelemetry,
  SimulationState,
} from '../domain/types';
import {
  LIVE_SATELLITE_ORDER,
  LIVE_SATELLITE_REGISTRY,
  type LiveSatelliteId,
} from '../services/liveSatelliteFeeds';
import type { LiveViewerSnapshot } from './LiveEarthViewer';

export interface HudCallbacks {
  readonly onSelectPreset: (id: CameraPresetId) => void;
  readonly onAltitudeChange: (altitudeKm: number) => void;
  readonly onUtcMinutesChange: (utcMinutes: number) => void;
  readonly onToggleCruise: () => void;
  readonly onToggleLiveMode: () => void;
  readonly onSelectLiveSatellite: (id: LiveSatelliteId) => void;
  readonly onLiveZoomChange: (zoom: number) => void;
  readonly onRefreshLive: () => void;
  readonly onCycleTimeScale: (nextScale: number) => void;
  readonly onToggleHud: () => void;
}

const TIME_SCALES: readonly number[] = [1, 20, 120];
const SLIDER_ALT_MAX = 1000;

const REGIME_LABELS: Readonly<Record<CameraTelemetry['regime'], string>> = {
  LEO: '近地軌道',
  MEO: '中地軌道',
  GEO: '同步軌道',
  DEEP: '深空',
};

function formatUtcMinutes(utcMinutes: number): string {
  const normalized = ((Math.floor(utcMinutes) % 1440) + 1440) % 1440;
  const hours = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mins = String(normalized % 60).padStart(2, '0');
  return `${hours}:${mins} UTC`;
}

function formatAltitudeKm(km: number): string {
  return `${Math.round(km).toLocaleString('en-US')} km`;
}

function formatLatLon(latDeg: number, lonDeg: number): string {
  const ns = latDeg >= 0 ? 'N' : 'S';
  const ew = lonDeg >= 0 ? 'E' : 'W';
  return `${Math.abs(latDeg).toFixed(1)}°${ns}, ${Math.abs(lonDeg).toFixed(1)}°${ew}`;
}

function nextTimeScale(current: number): number {
  const idx = TIME_SCALES.indexOf(current);
  const nextIdx = idx >= 0 ? (idx + 1) % TIME_SCALES.length : 0;
  return TIME_SCALES[nextIdx] ?? 1;
}

function createMetricCell(labelText: string, initialValue: string): {
  readonly wrapper: HTMLDivElement;
  readonly labelEl: HTMLSpanElement;
  readonly valueEl: HTMLSpanElement;
} {
  const wrapper = document.createElement('div');
  const labelEl = document.createElement('span');
  labelEl.className = 'metric-label';
  labelEl.textContent = labelText;

  const valueEl = document.createElement('span');
  valueEl.className = 'metric-value';
  valueEl.textContent = initialValue;

  wrapper.append(labelEl, valueEl);
  return { wrapper, labelEl, valueEl };
}

export class HudController {
  private readonly callbacks: HudCallbacks;
  private readonly hudRoot: HTMLDivElement;

  private readonly valAlt: HTMLSpanElement;
  private readonly valVel: HTMLSpanElement;
  private readonly valCoord: HTMLSpanElement;
  private readonly valTime: HTMLSpanElement;

  private readonly liveValSource: HTMLSpanElement;
  private readonly liveValAlt: HTMLSpanElement;
  private readonly liveValRegion: HTMLSpanElement;
  private readonly liveValObserved: HTMLSpanElement;

  private readonly btnLive: HTMLButtonElement;
  private readonly btnLiveRefresh: HTMLButtonElement;
  private readonly btnCruise: HTMLButtonElement;
  private readonly btnTimeScale: HTMLButtonElement;
  private readonly btnHud: HTMLButtonElement;
  private readonly restorePill: HTMLButtonElement;

  private readonly presetButtons = new Map<CameraPresetId, HTMLButtonElement>();
  private readonly satelliteButtons = new Map<LiveSatelliteId, HTMLButtonElement>();
  private readonly sliderAlt: HTMLInputElement;
  private readonly sliderAltLabel: HTMLSpanElement;
  private readonly sliderTime: HTMLInputElement;
  private readonly sliderTimeLabel: HTMLSpanElement;
  private readonly sliderLiveZoom: HTMLInputElement;
  private readonly sliderLiveZoomLabel: HTMLSpanElement;
  private readonly liveNoteEl: HTMLDivElement;

  private readonly loadingOverlay: HTMLDivElement;
  private readonly loadingFill: HTMLDivElement;
  private readonly loadingStatus: HTMLParagraphElement;

  private currentTimeScale = 1;
  private draggingAltSlider = false;
  private draggingTimeSlider = false;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.callbacks = callbacks;

    this.hudRoot = document.createElement('div');
    this.hudRoot.className = 'pale-blue-hud';

    // Top-left telemetry
    const telemetryHeader = document.createElement('header');
    telemetryHeader.className = 'hud hud-telemetry';

    const brand = document.createElement('div');
    brand.className = 'brand';
    const title = document.createElement('h1');
    title.textContent = 'Pale Blue';
    brand.append(title);

    const metricsGrid = document.createElement('div');
    metricsGrid.className = 'metrics sim-only';

    const altMetric = createMetricCell('軌道高度', '408 km（近地軌道）');
    const velMetric = createMetricCell('軌道速度', '7.66 km/s');
    const coordMetric = createMetricCell('星下點座標', '0.0°N, 0.0°E');
    const timeMetric = createMetricCell('模擬時間 (UTC)', '05:00 UTC');

    this.valAlt = altMetric.valueEl;
    this.valVel = velMetric.valueEl;
    this.valCoord = coordMetric.valueEl;
    this.valTime = timeMetric.valueEl;

    metricsGrid.append(
      altMetric.wrapper,
      velMetric.wrapper,
      coordMetric.wrapper,
      timeMetric.wrapper
    );

    const liveMetricsGrid = document.createElement('div');
    liveMetricsGrid.className = 'metrics live-only';

    const liveSourceMetric = createMetricCell('即時衛星影像', 'NOAA / NESDIS GeoColor');
    const liveAltMetric = createMetricCell('觀測高度', '35,786 km（地球同步軌道）');
    const liveRegionMetric = createMetricCell('覆蓋半球', '美洲・大西洋（75.2°W）');
    const liveTimeMetric = createMetricCell('拍攝時間 (UTC)', '讀取中…');

    this.liveValSource = liveSourceMetric.valueEl;
    this.liveValAlt = liveAltMetric.valueEl;
    this.liveValRegion = liveRegionMetric.valueEl;
    this.liveValObserved = liveTimeMetric.valueEl;

    liveMetricsGrid.append(
      liveSourceMetric.wrapper,
      liveAltMetric.wrapper,
      liveRegionMetric.wrapper,
      liveTimeMetric.wrapper
    );

    telemetryHeader.append(brand, metricsGrid, liveMetricsGrid);

    // Top-right toggles
    const topActions = document.createElement('nav');
    topActions.className = 'hud hud-top-actions';
    topActions.setAttribute('aria-label', 'Simulation controls');

    this.btnLive = document.createElement('button');
    this.btnLive.type = 'button';
    this.btnLive.className = 'btn btn-live';
    this.btnLive.textContent = 'Live Earth';
    this.btnLive.addEventListener('click', this.handleLiveClick);

    this.btnLiveRefresh = document.createElement('button');
    this.btnLiveRefresh.type = 'button';
    this.btnLiveRefresh.className = 'btn live-only';
    this.btnLiveRefresh.textContent = '重新整理';
    this.btnLiveRefresh.addEventListener('click', this.handleLiveRefreshClick);

    this.btnCruise = document.createElement('button');
    this.btnCruise.type = 'button';
    this.btnCruise.className = 'btn active sim-only';
    this.btnCruise.textContent = '軌道巡航：開 [Space]';
    this.btnCruise.addEventListener('click', this.handleCruiseClick);

    this.btnTimeScale = document.createElement('button');
    this.btnTimeScale.type = 'button';
    this.btnTimeScale.className = 'btn sim-only';
    this.btnTimeScale.textContent = '流速 1x';
    this.btnTimeScale.addEventListener('click', this.handleTimeScaleClick);

    this.btnHud = document.createElement('button');
    this.btnHud.type = 'button';
    this.btnHud.className = 'btn';
    this.btnHud.textContent = '純淨視角 [H]';
    this.btnHud.addEventListener('click', this.handleHudToggleClick);

    topActions.append(
      this.btnLive,
      this.btnLiveRefresh,
      this.btnCruise,
      this.btnTimeScale,
      this.btnHud
    );

    // Bottom-center glass dock
    const bottomDock = document.createElement('footer');
    bottomDock.className = 'hud hud-bottom-dock';

    const presetsRow = document.createElement('div');
    presetsRow.className = 'presets';

    for (const id of PRESET_ORDER) {
      const spec = PRESET_REGISTRY[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn preset-btn';
      btn.textContent = spec.label;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectPreset(id);
      });
      this.presetButtons.set(id, btn);
      presetsRow.append(btn);
    }

    const slidersGrid = document.createElement('div');
    slidersGrid.className = 'sliders';

    // Altitude slider (logarithmic 250 km - 384,400 km)
    const altRow = document.createElement('label');
    altRow.className = 'slider-row';
    const altHead = document.createElement('span');
    altHead.className = 'slider-head';
    const altTitle = document.createElement('span');
    altTitle.textContent = '高度縮放 (250 km — 384,400 km)';
    this.sliderAltLabel = document.createElement('span');
    this.sliderAltLabel.textContent = '408 km';
    altHead.append(altTitle, this.sliderAltLabel);

    this.sliderAlt = document.createElement('input');
    this.sliderAlt.type = 'range';
    this.sliderAlt.min = '0';
    this.sliderAlt.max = String(SLIDER_ALT_MAX);
    this.sliderAlt.step = '1';
    this.sliderAlt.value = String(Math.round(altitudeKmToNormalized(408) * SLIDER_ALT_MAX));
    this.sliderAlt.addEventListener('pointerdown', this.handleAltPointerDown);
    this.sliderAlt.addEventListener('input', this.handleAltInput);
    this.sliderAlt.addEventListener('change', this.handleAltPointerUp);
    altRow.append(altHead, this.sliderAlt);

    // UTC time / day-night phase slider (00:00 - 24:00 UTC)
    const timeRow = document.createElement('label');
    timeRow.className = 'slider-row';
    const timeHead = document.createElement('span');
    timeHead.className = 'slider-head';
    const timeTitle = document.createElement('span');
    timeTitle.textContent = '時間 / 晝夜相位';
    this.sliderTimeLabel = document.createElement('span');
    this.sliderTimeLabel.textContent = '05:00 UTC';
    timeHead.append(timeTitle, this.sliderTimeLabel);

    this.sliderTime = document.createElement('input');
    this.sliderTime.type = 'range';
    this.sliderTime.min = '0';
    this.sliderTime.max = '1440';
    this.sliderTime.step = '1';
    this.sliderTime.value = '300';
    this.sliderTime.addEventListener('pointerdown', this.handleTimePointerDown);
    this.sliderTime.addEventListener('input', this.handleTimeInput);
    this.sliderTime.addEventListener('change', this.handleTimePointerUp);
    timeRow.append(timeHead, this.sliderTime);

    slidersGrid.append(altRow, timeRow);

    const hintBar = document.createElement('div');
    hintBar.className = 'hint-bar';
    hintBar.textContent =
      '拖曳畫面：自由轉頭 · 滾輪：高度縮放 · Space：暫停巡航 · H：純淨總觀視角';

    const simDockBody = document.createElement('div');
    simDockBody.className = 'dock-section sim-only';
    simDockBody.append(presetsRow, slidersGrid, hintBar);

    // Live Earth dock section (pure real-time satellite imagery controls)
    const liveDockBody = document.createElement('div');
    liveDockBody.className = 'dock-section live-only';

    const satellitesRow = document.createElement('div');
    satellitesRow.className = 'presets';

    for (const id of LIVE_SATELLITE_ORDER) {
      const spec = LIVE_SATELLITE_REGISTRY[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn preset-btn';
      btn.textContent = spec.label;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectLiveSatellite(id);
      });
      this.satelliteButtons.set(id, btn);
      satellitesRow.append(btn);
    }

    const liveZoomRow = document.createElement('label');
    liveZoomRow.className = 'slider-row live-zoom-row';
    const liveZoomHead = document.createElement('span');
    liveZoomHead.className = 'slider-head';
    const liveZoomTitle = document.createElement('span');
    liveZoomTitle.textContent = '影像縮放（無額外程式圖層，原始衛星即時畫面）';
    this.sliderLiveZoomLabel = document.createElement('span');
    this.sliderLiveZoomLabel.textContent = '1.0x';
    liveZoomHead.append(liveZoomTitle, this.sliderLiveZoomLabel);

    this.sliderLiveZoom = document.createElement('input');
    this.sliderLiveZoom.type = 'range';
    this.sliderLiveZoom.min = '85';
    this.sliderLiveZoom.max = '450';
    this.sliderLiveZoom.step = '5';
    this.sliderLiveZoom.value = '100';
    this.sliderLiveZoom.addEventListener('input', this.handleLiveZoomInput);
    liveZoomRow.append(liveZoomHead, this.sliderLiveZoom);

    this.liveNoteEl = document.createElement('div');
    this.liveNoteEl.className = 'hint-bar';
    this.liveNoteEl.textContent =
      '滾輪縮放 · 拖曳平移 · 雙擊重設 · H 純淨總觀視角 · 每 10 分鐘自動更新';

    liveDockBody.append(satellitesRow, liveZoomRow, this.liveNoteEl);
    bottomDock.append(simDockBody, liveDockBody);

    // Floating restore pill when HUD is hidden
    this.restorePill = document.createElement('button');
    this.restorePill.type = 'button';
    this.restorePill.className = 'hud btn hud-restore-pill';
    this.restorePill.textContent = '顯示介面 [H]';
    this.restorePill.addEventListener('click', this.handleHudToggleClick);

    // Minimal translucent loading overlay
    this.loadingOverlay = document.createElement('div');
    this.loadingOverlay.className = 'loading-overlay';
    this.loadingOverlay.setAttribute('role', 'status');
    this.loadingOverlay.setAttribute('aria-live', 'polite');

    const loadingCard = document.createElement('div');
    loadingCard.className = 'loading-card';

    const loadingTitle = document.createElement('div');
    loadingTitle.className = 'loading-title';
    loadingTitle.textContent = 'PALE BLUE';

    const loadingTrack = document.createElement('div');
    loadingTrack.className = 'loading-track';
    this.loadingFill = document.createElement('div');
    this.loadingFill.className = 'loading-fill';
    loadingTrack.append(this.loadingFill);

    this.loadingStatus = document.createElement('p');
    this.loadingStatus.className = 'loading-status';
    this.loadingStatus.textContent = '正在載入行星貼圖與星曆資料…';

    loadingCard.append(loadingTitle, loadingTrack, this.loadingStatus);
    this.loadingOverlay.append(loadingCard);

    this.hudRoot.append(
      telemetryHeader,
      topActions,
      bottomDock,
      this.restorePill,
      this.loadingOverlay
    );
    root.append(this.hudRoot);

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('pointerup', this.handleGlobalPointerUp);
  }

  updateTelemetry(telemetry: CameraTelemetry, state: Readonly<SimulationState>): void {
    const formattedAlt = formatAltitudeKm(telemetry.altitudeKm);
    const regimeLabel = REGIME_LABELS[telemetry.regime];
    this.valAlt.textContent = `${formattedAlt}（${regimeLabel}）`;
    this.valVel.textContent = `${telemetry.orbitalSpeedKmS.toFixed(2)} km/s`;
    this.valCoord.textContent = formatLatLon(
      telemetry.subSatelliteLatDeg,
      telemetry.subSatelliteLonDeg
    );

    const formattedUtc = formatUtcMinutes(state.utcMinutes);
    this.valTime.textContent = formattedUtc;

    this.syncModeAndHudClasses(state.liveMode, state.hudVisible);

    if (!this.draggingAltSlider) {
      const norm = altitudeKmToNormalized(telemetry.altitudeKm);
      this.sliderAlt.value = String(Math.round(norm * SLIDER_ALT_MAX));
      this.sliderAltLabel.textContent = formattedAlt;
    }

    if (!this.draggingTimeSlider) {
      this.sliderTime.value = String(Math.round(((state.utcMinutes % 1440) + 1440) % 1440));
      this.sliderTimeLabel.textContent = formattedUtc;
    }

    this.btnCruise.classList.toggle('active', state.cruiseEnabled);
    this.btnCruise.textContent = state.cruiseEnabled
      ? '軌道巡航：開 [Space]'
      : '軌道巡航：停 [Space]';

    this.currentTimeScale = state.timeScale;
    this.btnTimeScale.textContent = `流速 ${state.timeScale}x`;
    this.btnTimeScale.classList.toggle('active', state.timeScale > 1);

    for (const [id, button] of this.presetButtons) {
      button.classList.toggle('active', state.activePreset === id);
    }
  }

  setModeState(liveMode: boolean, hudVisible: boolean): void {
    this.syncModeAndHudClasses(liveMode, hudVisible);
  }

  updateLiveSnapshot(snapshot: LiveViewerSnapshot): void {
    this.liveValSource.textContent = snapshot.satellite.provider;
    this.liveValAlt.textContent = `${formatAltitudeKm(snapshot.satellite.altitudeKm)}（${snapshot.satellite.orbitLabel}）`;
    this.liveValRegion.textContent = snapshot.satellite.region;

    if (snapshot.status === 'loading') {
      this.liveValObserved.textContent = '載入即時原圖中…';
    } else if (snapshot.status === 'error') {
      this.liveValObserved.textContent = '連線失敗';
    } else {
      this.liveValObserved.textContent = snapshot.observedAtUtc ?? snapshot.satellite.cadenceLabel;
    }

    this.btnLive.classList.toggle('live-error', snapshot.status === 'error');

    for (const [id, button] of this.satelliteButtons) {
      button.classList.toggle('active', snapshot.satellite.id === id);
    }

    this.sliderLiveZoom.value = String(Math.round(snapshot.zoom * 100));
    this.sliderLiveZoomLabel.textContent = `${snapshot.zoom.toFixed(1)}x`;

    const baseHint = '滾輪縮放 · 拖曳平移 · 雙擊重設 · H 純淨總觀視角';
    this.liveNoteEl.textContent = snapshot.satellite.note
      ? `${baseHint} · ${snapshot.satellite.note}`
      : `${baseHint} · ${snapshot.satellite.cadenceLabel}`;
  }

  private syncModeAndHudClasses(liveMode: boolean, hudVisible: boolean): void {
    this.hudRoot.classList.toggle('live-mode', liveMode);
    this.hudRoot.classList.toggle('hud-hidden', !hudVisible);
    this.btnLive.classList.toggle('live-active', liveMode);
    if (!liveMode) {
      this.btnLive.classList.remove('live-error');
    }
    this.btnLive.textContent = liveMode ? 'Live Earth：開' : 'Live Earth';
  }

  setLoadProgress(fraction: number, label: string): void {
    const clamped = Math.max(0, Math.min(1, fraction));
    this.loadingOverlay.classList.remove('hidden', 'error');
    this.loadingFill.style.width = `${(clamped * 100).toFixed(1)}%`;
    this.loadingStatus.textContent = label;
  }

  hideLoading(): void {
    this.loadingFill.style.width = '100%';
    this.loadingOverlay.classList.add('hidden');
  }

  showError(message: string): void {
    this.loadingOverlay.classList.remove('hidden');
    this.loadingOverlay.classList.add('error');
    this.loadingStatus.textContent = message;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('pointerup', this.handleGlobalPointerUp);
    this.btnLive.removeEventListener('click', this.handleLiveClick);
    this.btnLiveRefresh.removeEventListener('click', this.handleLiveRefreshClick);
    this.btnCruise.removeEventListener('click', this.handleCruiseClick);
    this.btnTimeScale.removeEventListener('click', this.handleTimeScaleClick);
    this.btnHud.removeEventListener('click', this.handleHudToggleClick);
    this.restorePill.removeEventListener('click', this.handleHudToggleClick);
    this.sliderAlt.removeEventListener('pointerdown', this.handleAltPointerDown);
    this.sliderAlt.removeEventListener('input', this.handleAltInput);
    this.sliderAlt.removeEventListener('change', this.handleAltPointerUp);
    this.sliderTime.removeEventListener('pointerdown', this.handleTimePointerDown);
    this.sliderTime.removeEventListener('input', this.handleTimeInput);
    this.sliderTime.removeEventListener('change', this.handleTimePointerUp);
    this.sliderLiveZoom.removeEventListener('input', this.handleLiveZoomInput);
    this.hudRoot.remove();
  }

  private readonly handleLiveClick = (): void => {
    this.callbacks.onToggleLiveMode();
  };

  private readonly handleLiveRefreshClick = (): void => {
    this.callbacks.onRefreshLive();
  };

  private readonly handleLiveZoomInput = (): void => {
    const zoom = Number(this.sliderLiveZoom.value) / 100;
    this.sliderLiveZoomLabel.textContent = `${zoom.toFixed(1)}x`;
    this.callbacks.onLiveZoomChange(zoom);
  };

  private readonly handleCruiseClick = (): void => {
    this.callbacks.onToggleCruise();
  };

  private readonly handleTimeScaleClick = (): void => {
    this.callbacks.onCycleTimeScale(nextTimeScale(this.currentTimeScale));
  };

  private readonly handleHudToggleClick = (): void => {
    this.callbacks.onToggleHud();
  };

  private readonly handleAltPointerDown = (): void => {
    this.draggingAltSlider = true;
  };

  private readonly handleAltPointerUp = (): void => {
    this.draggingAltSlider = false;
  };

  private readonly handleAltInput = (): void => {
    const raw = Number(this.sliderAlt.value);
    const km = normalizedToAltitudeKm(raw / SLIDER_ALT_MAX);
    this.sliderAltLabel.textContent = formatAltitudeKm(km);
    this.callbacks.onAltitudeChange(km);
  };

  private readonly handleTimePointerDown = (): void => {
    this.draggingTimeSlider = true;
  };

  private readonly handleTimePointerUp = (): void => {
    this.draggingTimeSlider = false;
  };

  private readonly handleTimeInput = (): void => {
    const mins = Number(this.sliderTime.value);
    this.sliderTimeLabel.textContent = formatUtcMinutes(mins);
    this.callbacks.onUtcMinutesChange(mins);
  };

  private readonly handleGlobalPointerUp = (): void => {
    this.draggingAltSlider = false;
    this.draggingTimeSlider = false;
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement ||
      event.target instanceof HTMLSelectElement
    ) {
      return;
    }

    if (event.code === 'Space') {
      event.preventDefault();
      this.callbacks.onToggleCruise();
    } else if (event.code === 'KeyH') {
      this.callbacks.onToggleHud();
    }
  };
}
