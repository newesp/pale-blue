import { useCallback, useEffect, useReducer, useRef } from 'react';
import {
  appReducer,
  createInitialAppState,
  type AppMode,
  type LiveViewerSnapshot,
  type RnAppAction,
  type RnAppState,
} from './appReducer';
import type { LiveSatelliteId, TextureQualityTier } from '@pale-blue/shared';

export const SLIDER_SETTLE_TIMEOUT_MS = 250;

export interface AppStoreApi {
  readonly state: RnAppState;
  readonly dispatch: (action: RnAppAction) => void;
  readonly setMode: (mode: AppMode) => void;
  readonly toggleHud: () => void;
  readonly setQualityTier: (qualityTier: TextureQualityTier) => void;
  readonly updateAltitudeDrag: (draftKm: number, lastSentSeq: number) => void;
  readonly updateUtcDrag: (draftUtcMinutes: number, lastSentSeq: number) => void;
  readonly releaseSliderDrag: (kind: 'altitude' | 'utc', lastSentSeq: number) => void;
  readonly selectLiveSatellite: (satelliteId: LiveSatelliteId) => void;
  readonly updateLiveSnapshot: (snapshot: LiveViewerSnapshot) => void;
  readonly retryViewport: () => void;
}

export function useAppStore(): AppStoreApi {
  const [state, dispatch] = useReducer(appReducer, undefined, createInitialAppState);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (state.activeSliderDrag === null) {
      clearSettleTimer();
    }
  }, [state.activeSliderDrag, clearSettleTimer]);

  useEffect(() => {
    return () => {
      clearSettleTimer();
    };
  }, [clearSettleTimer]);

  const setMode = useCallback((mode: AppMode) => {
    dispatch({ type: 'SET_MODE', mode });
  }, []);

  const toggleHud = useCallback(() => {
    dispatch({ type: 'TOGGLE_HUD' });
  }, []);

  const setQualityTier = useCallback((qualityTier: TextureQualityTier) => {
    clearSettleTimer();
    dispatch({ type: 'SET_QUALITY_TIER', qualityTier });
  }, [clearSettleTimer]);

  const updateAltitudeDrag = useCallback(
    (draftKm: number, lastSentSeq: number) => {
      clearSettleTimer();
      dispatch({ type: 'SLIDER_DRAG_UPDATE', kind: 'altitude', draftKm, lastSentSeq });
    },
    [clearSettleTimer]
  );

  const updateUtcDrag = useCallback(
    (draftUtcMinutes: number, lastSentSeq: number) => {
      clearSettleTimer();
      dispatch({ type: 'SLIDER_DRAG_UPDATE', kind: 'utc', draftUtcMinutes, lastSentSeq });
    },
    [clearSettleTimer]
  );

  const releaseSliderDrag = useCallback(
    (kind: 'altitude' | 'utc', lastSentSeq: number) => {
      clearSettleTimer();
      dispatch({ type: 'SLIDER_DRAG_RELEASE', kind, lastSentSeq });
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null;
        dispatch({ type: 'SLIDER_DRAG_SETTLE_TIMEOUT' });
      }, SLIDER_SETTLE_TIMEOUT_MS);
    },
    [clearSettleTimer]
  );

  const selectLiveSatellite = useCallback((satelliteId: LiveSatelliteId) => {
    dispatch({ type: 'LIVE_SELECT_SATELLITE', satelliteId });
  }, []);

  const updateLiveSnapshot = useCallback((snapshot: LiveViewerSnapshot) => {
    dispatch({ type: 'LIVE_SNAPSHOT_UPDATED', snapshot });
  }, []);

  const retryViewport = useCallback(() => {
    clearSettleTimer();
    dispatch({ type: 'VIEWPORT_RETRY' });
  }, [clearSettleTimer]);

  return {
    state,
    dispatch,
    setMode,
    toggleHud,
    setQualityTier,
    updateAltitudeDrag,
    updateUtcDrag,
    releaseSliderDrag,
    selectLiveSatellite,
    updateLiveSnapshot,
    retryViewport,
  };
}
