import { describe, expect, it } from 'vitest';
import {
  PRESET_REGISTRY,
  type CameraTelemetrySnapshot,
  type SimulationCoreState,
} from '@pale-blue/shared';
import {
  appReducer,
  createInitialAppState,
  selectDisplayedAltitudeKm,
  selectDisplayedUtcMinutes,
} from '../state/appReducer';

function makeSimState(overrides: Partial<SimulationCoreState> = {}): SimulationCoreState {
  return {
    altitudeKm: 408,
    utcMinutes: 300,
    dayOfYear: 165,
    timeScale: 1,
    cruiseEnabled: true,
    activePreset: 'leo',
    ...overrides,
  };
}

function makeTelemetry(overrides: Partial<CameraTelemetrySnapshot> = {}): CameraTelemetrySnapshot {
  return {
    altitudeKm: 408,
    orbitalSpeedKmS: 7.66,
    subSatelliteLatDeg: 12.5,
    subSatelliteLonDeg: 121.5,
    regime: 'LEO',
    ...overrides,
  };
}

describe('appReducer', () => {
  it('initializes with LEO preset defaults and boot quality tier', () => {
    const state = createInitialAppState();
    expect(state.mode).toBe('simulation');
    expect(state.hudVisible).toBe(true);
    expect(state.viewportLifecycle).toBe('booting');
    expect(state.qualityTier).toBe('boot');
    expect(state.simState.altitudeKm).toBe(PRESET_REGISTRY.leo.altitudeKm);
    expect(state.activeSliderDrag).toBeNull();
  });

  it('transitions cleanly across mode, HUD visibility, and quality tier remounts', () => {
    let state = createInitialAppState();
    state = appReducer(state, { type: 'SET_MODE', mode: 'live' });
    expect(state.mode).toBe('live');

    state = appReducer(state, { type: 'TOGGLE_HUD' });
    expect(state.hudVisible).toBe(false);

    state = appReducer(state, { type: 'SET_QUALITY_TIER', qualityTier: 'hd' });
    expect(state.qualityTier).toBe('hd');
    expect(state.viewportLifecycle).toBe('booting');
    expect(state.webViewKey).toBe(1);
  });

  it('handles lifecycle transitions, error recovery, and WebView termination remounts', () => {
    let state = createInitialAppState();
    state = appReducer(state, {
      type: 'VIEWPORT_LOAD_PROGRESS',
      fraction: 0.45,
      label: '載入貼圖中…',
    });
    expect(state.loadProgress.fraction).toBe(0.45);

    state = appReducer(state, {
      type: 'VIEWPORT_READY',
      lastAppliedSeq: 1,
      state: makeSimState({ altitudeKm: 340, activePreset: 'terminator' }),
      telemetry: makeTelemetry({ altitudeKm: 340 }),
    });
    expect(state.viewportLifecycle).toBe('ready');
    expect(state.simState.activePreset).toBe('terminator');

    state = appReducer(state, {
      type: 'VIEWPORT_ERROR',
      code: 'WEBGL_CONTEXT_LOST',
      message: 'WebGL context lost',
      recoverable: true,
    });
    expect(state.viewportLifecycle).toBe('error');
    expect(state.viewportError?.code).toBe('WEBGL_CONTEXT_LOST');

    state = appReducer(state, { type: 'VIEWPORT_RETRY' });
    expect(state.viewportLifecycle).toBe('booting');
    expect(state.viewportError).toBeNull();
    expect(state.webViewKey).toBe(1);

    state = appReducer(state, { type: 'VIEWPORT_TERMINATED' });
    expect(state.viewportLifecycle).toBe('terminated');
    expect(state.webViewKey).toBe(2);
    // Preserves last known simulation state for re-initialization
    expect(state.simState.activePreset).toBe('terminator');
  });

  it('arbitrates altitude slider drag so stale telemetry never snaps the thumb backward', () => {
    let state = createInitialAppState();
    state = appReducer(state, {
      type: 'VIEWPORT_READY',
      lastAppliedSeq: 1,
      state: makeSimState({ altitudeKm: 408 }),
      telemetry: makeTelemetry({ altitudeKm: 408 }),
    });

    // User drags altitude slider to GEO (35,786 km) at seq 4
    state = appReducer(state, {
      type: 'SLIDER_DRAG_UPDATE',
      kind: 'altitude',
      draftKm: 35786,
      lastSentSeq: 4,
    });
    expect(selectDisplayedAltitudeKm(state)).toBe(35786);
    expect(state.telemetry.regime).toBe('GEO');
    expect(state.activeSliderDrag).toEqual({
      kind: 'altitude',
      draftKm: 35786,
      lastSentSeq: 4,
      released: false,
    });

    // Stale telemetry arrives while dragging: other fields update, altitude stays at draft
    state = appReducer(state, {
      type: 'VIEWPORT_TELEMETRY',
      lastAppliedSeq: 2,
      state: makeSimState({ altitudeKm: 600, utcMinutes: 420 }),
      telemetry: makeTelemetry({
        altitudeKm: 600,
        orbitalSpeedKmS: 7.55,
        subSatelliteLatDeg: 25.0,
        regime: 'LEO',
      }),
    });
    expect(selectDisplayedAltitudeKm(state)).toBe(35786);
    expect(state.telemetry.regime).toBe('GEO');
    expect(state.telemetry.subSatelliteLatDeg).toBe(25.0);
    expect(state.simState.utcMinutes).toBe(420);

    // Timeout while still actively dragging must NOT clear drag
    state = appReducer(state, { type: 'SLIDER_DRAG_SETTLE_TIMEOUT' });
    expect(state.activeSliderDrag).not.toBeNull();

    // User releases slider with finalSeq = 6
    state = appReducer(state, {
      type: 'SLIDER_DRAG_RELEASE',
      kind: 'altitude',
      lastSentSeq: 6,
    });
    expect(state.activeSliderDrag?.released).toBe(true);

    // Telemetry with lastAppliedSeq = 5 (< 6) still holds draft
    state = appReducer(state, {
      type: 'VIEWPORT_TELEMETRY',
      lastAppliedSeq: 5,
      state: makeSimState({ altitudeKm: 20000 }),
      telemetry: makeTelemetry({ altitudeKm: 20000, regime: 'MEO' }),
    });
    expect(selectDisplayedAltitudeKm(state)).toBe(35786);
    expect(state.activeSliderDrag).not.toBeNull();

    // Telemetry with lastAppliedSeq = 6 (>= 6) settles drag and adopts WebView value
    state = appReducer(state, {
      type: 'VIEWPORT_TELEMETRY',
      lastAppliedSeq: 6,
      state: makeSimState({ altitudeKm: 35790 }),
      telemetry: makeTelemetry({ altitudeKm: 35790, orbitalSpeedKmS: 3.07, regime: 'GEO' }),
    });
    expect(state.activeSliderDrag).toBeNull();
    expect(selectDisplayedAltitudeKm(state)).toBe(35790);
    expect(state.telemetry.orbitalSpeedKmS).toBe(3.07);
  });

  it('arbitrates UTC slider drag and clears released drag on fallback settle timeout', () => {
    let state = createInitialAppState();
    state = appReducer(state, {
      type: 'SLIDER_DRAG_UPDATE',
      kind: 'utc',
      draftUtcMinutes: 720,
      lastSentSeq: 10,
    });
    expect(selectDisplayedUtcMinutes(state)).toBe(720);

    // Incoming telemetry updates altitude while preserving draft UTC
    state = appReducer(state, {
      type: 'VIEWPORT_TELEMETRY',
      lastAppliedSeq: 9,
      state: makeSimState({ altitudeKm: 520, utcMinutes: 305 }),
      telemetry: makeTelemetry({ altitudeKm: 520 }),
    });
    expect(selectDisplayedUtcMinutes(state)).toBe(720);
    expect(selectDisplayedAltitudeKm(state)).toBe(520);

    // Release and trigger fallback 250ms timeout without waiting for WebView ack
    state = appReducer(state, {
      type: 'SLIDER_DRAG_RELEASE',
      kind: 'utc',
      lastSentSeq: 11,
    });
    state = appReducer(state, { type: 'SLIDER_DRAG_SETTLE_TIMEOUT' });
    expect(state.activeSliderDrag).toBeNull();
  });
});
