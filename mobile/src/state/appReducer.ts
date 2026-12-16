import {
  LIVE_SATELLITE_REGISTRY,
  clampAltitudeKm,
  classifyOrbitRegime,
  createSimulationCoreStateFromPreset,
  type CameraTelemetrySnapshot,
  type LiveSatelliteId,
  type LiveSatelliteSpec,
  type SimulationCoreState,
  type TextureQualityTier,
  type ViewportErrorCode,
} from '@pale-blue/shared';

export type AppMode = 'simulation' | 'live';
export type ViewportLifecycle = 'booting' | 'ready' | 'error' | 'terminated';

export interface ViewportLoadProgress {
  readonly fraction: number;
  readonly label: string;
}

export interface ViewportErrorInfo {
  readonly code: ViewportErrorCode;
  readonly message: string;
  readonly recoverable: boolean;
}

export type ActiveSliderDrag =
  | {
      readonly kind: 'altitude';
      readonly draftKm: number;
      readonly lastSentSeq: number;
      readonly released: boolean;
    }
  | {
      readonly kind: 'utc';
      readonly draftUtcMinutes: number;
      readonly lastSentSeq: number;
      readonly released: boolean;
    };

export interface LiveViewerSnapshot {
  readonly satellite: LiveSatelliteSpec;
  readonly observedAtUtc: string | null;
  readonly status: 'loading' | 'ready' | 'error';
  readonly errorMessage: string | null;
  readonly zoom: number;
}

export interface RnAppState {
  readonly mode: AppMode;
  readonly hudVisible: boolean;
  readonly viewportLifecycle: ViewportLifecycle;
  readonly webViewKey: number;
  readonly loadProgress: ViewportLoadProgress;
  readonly viewportError: ViewportErrorInfo | null;
  readonly qualityTier: TextureQualityTier;
  readonly simState: SimulationCoreState;
  readonly telemetry: CameraTelemetrySnapshot;
  readonly activeSliderDrag: ActiveSliderDrag | null;
  readonly liveSatelliteId: LiveSatelliteId;
  readonly liveSnapshot: LiveViewerSnapshot;
}

export type RnAppAction =
  | { readonly type: 'SET_MODE'; readonly mode: AppMode }
  | { readonly type: 'TOGGLE_HUD' }
  | { readonly type: 'SET_HUD_VISIBLE'; readonly visible: boolean }
  | { readonly type: 'SET_QUALITY_TIER'; readonly qualityTier: TextureQualityTier }
  | { readonly type: 'VIEWPORT_BOOTED' }
  | { readonly type: 'VIEWPORT_LOAD_PROGRESS'; readonly fraction: number; readonly label: string }
  | {
      readonly type: 'VIEWPORT_READY';
      readonly lastAppliedSeq: number;
      readonly state: SimulationCoreState;
      readonly telemetry: CameraTelemetrySnapshot;
    }
  | {
      readonly type: 'VIEWPORT_TELEMETRY';
      readonly lastAppliedSeq: number;
      readonly state: SimulationCoreState;
      readonly telemetry: CameraTelemetrySnapshot;
    }
  | {
      readonly type: 'VIEWPORT_ERROR';
      readonly code: ViewportErrorCode;
      readonly message: string;
      readonly recoverable: boolean;
    }
  | { readonly type: 'VIEWPORT_TERMINATED' }
  | { readonly type: 'VIEWPORT_RETRY' }
  | {
      readonly type: 'SLIDER_DRAG_UPDATE';
      readonly kind: 'altitude';
      readonly draftKm: number;
      readonly lastSentSeq: number;
    }
  | {
      readonly type: 'SLIDER_DRAG_UPDATE';
      readonly kind: 'utc';
      readonly draftUtcMinutes: number;
      readonly lastSentSeq: number;
    }
  | {
      readonly type: 'SLIDER_DRAG_RELEASE';
      readonly kind: 'altitude' | 'utc';
      readonly lastSentSeq: number;
    }
  | { readonly type: 'SLIDER_DRAG_SETTLE_TIMEOUT' }
  | { readonly type: 'LIVE_SELECT_SATELLITE'; readonly satelliteId: LiveSatelliteId }
  | { readonly type: 'LIVE_SNAPSHOT_UPDATED'; readonly snapshot: LiveViewerSnapshot };

const DEFAULT_LOAD_LABEL = '正在啟動 3D 軌道視窗…';
const RECOVERING_LOAD_LABEL = '正在重新載入 3D 軌道引擎…';
const DEFAULT_LIVE_SATELLITE_ID: LiveSatelliteId = 'goes19';

function normalizeUtcMinutes(utcMinutes: number): number {
  if (!Number.isFinite(utcMinutes)) return 0;
  return ((utcMinutes % 1440) + 1440) % 1440;
}

export function createInitialAppState(): RnAppState {
  const initialSim = createSimulationCoreStateFromPreset('leo');
  return {
    mode: 'simulation',
    hudVisible: true,
    viewportLifecycle: 'booting',
    webViewKey: 0,
    loadProgress: {
      fraction: 0,
      label: DEFAULT_LOAD_LABEL,
    },
    viewportError: null,
    qualityTier: 'boot',
    simState: initialSim,
    telemetry: {
      altitudeKm: initialSim.altitudeKm,
      orbitalSpeedKmS: 7.66,
      subSatelliteLatDeg: 0,
      subSatelliteLonDeg: 0,
      regime: classifyOrbitRegime(initialSim.altitudeKm),
    },
    activeSliderDrag: null,
    liveSatelliteId: DEFAULT_LIVE_SATELLITE_ID,
    liveSnapshot: {
      satellite: LIVE_SATELLITE_REGISTRY[DEFAULT_LIVE_SATELLITE_ID],
      observedAtUtc: null,
      status: 'loading',
      errorMessage: null,
      zoom: 1.0,
    },
  };
}

function mergeTelemetryWithSliderDrag(
  incomingState: SimulationCoreState,
  incomingTelemetry: CameraTelemetrySnapshot,
  lastAppliedSeq: number,
  activeDrag: ActiveSliderDrag | null
): {
  readonly simState: SimulationCoreState;
  readonly telemetry: CameraTelemetrySnapshot;
  readonly activeSliderDrag: ActiveSliderDrag | null;
} {
  if (activeDrag === null) {
    return {
      simState: incomingState,
      telemetry: incomingTelemetry,
      activeSliderDrag: null,
    };
  }

  if (activeDrag.released && lastAppliedSeq >= activeDrag.lastSentSeq) {
    return {
      simState: incomingState,
      telemetry: incomingTelemetry,
      activeSliderDrag: null,
    };
  }

  if (activeDrag.kind === 'altitude') {
    return {
      simState: {
        ...incomingState,
        altitudeKm: activeDrag.draftKm,
      },
      telemetry: {
        ...incomingTelemetry,
        altitudeKm: activeDrag.draftKm,
        regime: classifyOrbitRegime(activeDrag.draftKm),
      },
      activeSliderDrag: activeDrag,
    };
  }

  return {
    simState: {
      ...incomingState,
      utcMinutes: activeDrag.draftUtcMinutes,
    },
    telemetry: incomingTelemetry,
    activeSliderDrag: activeDrag,
  };
}

export function selectDisplayedAltitudeKm(state: RnAppState): number {
  if (state.activeSliderDrag?.kind === 'altitude') {
    return state.activeSliderDrag.draftKm;
  }
  return state.telemetry.altitudeKm;
}

export function selectDisplayedUtcMinutes(state: RnAppState): number {
  if (state.activeSliderDrag?.kind === 'utc') {
    return state.activeSliderDrag.draftUtcMinutes;
  }
  return state.simState.utcMinutes;
}

export function appReducer(state: RnAppState, action: RnAppAction): RnAppState {
  switch (action.type) {
    case 'SET_MODE':
      if (state.mode === action.mode) return state;
      return {
        ...state,
        mode: action.mode,
      };

    case 'TOGGLE_HUD':
      return {
        ...state,
        hudVisible: !state.hudVisible,
      };

    case 'SET_HUD_VISIBLE':
      if (state.hudVisible === action.visible) return state;
      return {
        ...state,
        hudVisible: action.visible,
      };

    case 'SET_QUALITY_TIER':
      if (state.qualityTier === action.qualityTier) return state;
      return {
        ...state,
        qualityTier: action.qualityTier,
        viewportLifecycle: 'booting',
        webViewKey: state.webViewKey + 1,
        viewportError: null,
        activeSliderDrag: null,
        loadProgress: {
          fraction: 0,
          label:
            action.qualityTier === 'hd'
              ? '正在切換至 4K 高畫質行星貼圖…'
              : '正在切換至 2K 標準貼圖…',
        },
      };

    case 'VIEWPORT_BOOTED':
      return {
        ...state,
        viewportLifecycle: 'booting',
        viewportError: null,
      };

    case 'VIEWPORT_LOAD_PROGRESS': {
      const clamped = Math.max(0, Math.min(1, action.fraction));
      return {
        ...state,
        loadProgress: {
          fraction: clamped,
          label: action.label,
        },
      };
    }

    case 'VIEWPORT_READY': {
      const merged = mergeTelemetryWithSliderDrag(
        action.state,
        action.telemetry,
        action.lastAppliedSeq,
        state.activeSliderDrag
      );
      return {
        ...state,
        viewportLifecycle: 'ready',
        viewportError: null,
        loadProgress: {
          fraction: 1,
          label: state.loadProgress.label,
        },
        simState: merged.simState,
        telemetry: merged.telemetry,
        activeSliderDrag: merged.activeSliderDrag,
      };
    }

    case 'VIEWPORT_TELEMETRY': {
      const merged = mergeTelemetryWithSliderDrag(
        action.state,
        action.telemetry,
        action.lastAppliedSeq,
        state.activeSliderDrag
      );
      return {
        ...state,
        simState: merged.simState,
        telemetry: merged.telemetry,
        activeSliderDrag: merged.activeSliderDrag,
      };
    }

    case 'VIEWPORT_ERROR':
      return {
        ...state,
        viewportLifecycle: 'error',
        viewportError: {
          code: action.code,
          message: action.message,
          recoverable: action.recoverable,
        },
      };

    case 'VIEWPORT_TERMINATED':
      return {
        ...state,
        viewportLifecycle: 'terminated',
        webViewKey: state.webViewKey + 1,
        viewportError: null,
        activeSliderDrag: null,
        loadProgress: {
          fraction: 0,
          label: RECOVERING_LOAD_LABEL,
        },
      };

    case 'VIEWPORT_RETRY':
      return {
        ...state,
        viewportLifecycle: 'booting',
        webViewKey: state.webViewKey + 1,
        viewportError: null,
        activeSliderDrag: null,
        loadProgress: {
          fraction: 0,
          label: DEFAULT_LOAD_LABEL,
        },
      };

    case 'SLIDER_DRAG_UPDATE': {
      if (action.kind === 'altitude') {
        const draftKm = clampAltitudeKm(action.draftKm);
        return {
          ...state,
          simState: {
            ...state.simState,
            altitudeKm: draftKm,
          },
          telemetry: {
            ...state.telemetry,
            altitudeKm: draftKm,
            regime: classifyOrbitRegime(draftKm),
          },
          activeSliderDrag: {
            kind: 'altitude',
            draftKm,
            lastSentSeq: action.lastSentSeq,
            released: false,
          },
        };
      }

      const draftUtcMinutes = normalizeUtcMinutes(action.draftUtcMinutes);
      return {
        ...state,
        simState: {
          ...state.simState,
          utcMinutes: draftUtcMinutes,
        },
        activeSliderDrag: {
          kind: 'utc',
          draftUtcMinutes,
          lastSentSeq: action.lastSentSeq,
          released: false,
        },
      };
    }

    case 'SLIDER_DRAG_RELEASE': {
      if (state.activeSliderDrag === null || state.activeSliderDrag.kind !== action.kind) {
        return state;
      }
      return {
        ...state,
        activeSliderDrag: {
          ...state.activeSliderDrag,
          lastSentSeq: Math.max(state.activeSliderDrag.lastSentSeq, action.lastSentSeq),
          released: true,
        },
      };
    }

    case 'SLIDER_DRAG_SETTLE_TIMEOUT':
      if (state.activeSliderDrag === null || !state.activeSliderDrag.released) {
        return state;
      }
      return {
        ...state,
        activeSliderDrag: null,
      };

    case 'LIVE_SELECT_SATELLITE': {
      if (state.liveSatelliteId === action.satelliteId) return state;
      return {
        ...state,
        liveSatelliteId: action.satelliteId,
        liveSnapshot: {
          satellite: LIVE_SATELLITE_REGISTRY[action.satelliteId],
          observedAtUtc: null,
          status: 'loading',
          errorMessage: null,
          zoom: 1.0,
        },
      };
    }

    case 'LIVE_SNAPSHOT_UPDATED':
      return {
        ...state,
        liveSnapshot: action.snapshot,
      };

    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}
