import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { WebView, WebViewMessageEvent } from 'react-native-webview';
import type {
  CameraPresetId,
  TimeScale,
  WebToRnMessage,
} from '@pale-blue/shared';
import type { RnAppAction, RnAppState } from '../state/appReducer';
import {
  DEFAULT_MAX_PIXEL_RATIO,
  ViewportBridgeController,
} from './ViewportBridgeController';

export interface UseViewportBridgeParams {
  readonly webViewRef: RefObject<WebView<{}> | null>;
  readonly state: RnAppState;
  readonly dispatch: (action: RnAppAction) => void;
  readonly maxPixelRatio?: number | undefined;
}

export interface ViewportBridgeActions {
  readonly onMessage: (event: WebViewMessageEvent) => void;
  readonly onProcessTerminated: () => void;
  readonly applyPreset: (presetId: CameraPresetId) => number;
  readonly setAltitude: (altitudeKm: number) => number;
  readonly setUtcMinutes: (utcMinutes: number) => number;
  readonly setCruise: (enabled: boolean) => number;
  readonly setTimeScale: (timeScale: TimeScale) => number;
  readonly requestStateSync: () => number;
  readonly resetForRemount: () => void;
}

export function useViewportBridge(params: UseViewportBridgeParams): ViewportBridgeActions {
  const { webViewRef, state, dispatch, maxPixelRatio = DEFAULT_MAX_PIXEL_RATIO } = params;

  const latestStateRef = useRef<RnAppState>(state);
  latestStateRef.current = state;

  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  const controllerRef = useRef<ViewportBridgeController | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = new ViewportBridgeController({
      injectScript: (script) => {
        webViewRef.current?.injectJavaScript(script);
      },
      getInitContext: () => ({
        simState: latestStateRef.current.simState,
        qualityTier: latestStateRef.current.qualityTier,
        maxPixelRatio,
      }),
      onEvent: (msg: WebToRnMessage) => {
        switch (msg.type) {
          case 'bridge/booted':
            dispatchRef.current({ type: 'VIEWPORT_BOOTED' });
            return;
          case 'viewport/loadProgress':
            dispatchRef.current({
              type: 'VIEWPORT_LOAD_PROGRESS',
              fraction: msg.fraction,
              label: msg.label,
            });
            return;
          case 'viewport/ready':
            dispatchRef.current({
              type: 'VIEWPORT_READY',
              lastAppliedSeq: msg.lastAppliedSeq,
              state: msg.state,
              telemetry: msg.telemetry,
            });
            return;
          case 'viewport/telemetry':
            dispatchRef.current({
              type: 'VIEWPORT_TELEMETRY',
              lastAppliedSeq: msg.lastAppliedSeq,
              state: msg.state,
              telemetry: msg.telemetry,
            });
            return;
          case 'viewport/error':
            dispatchRef.current({
              type: 'VIEWPORT_ERROR',
              code: msg.code,
              message: msg.message,
              recoverable: msg.recoverable,
            });
            return;
          default: {
            const _exhaustive: never = msg;
            return _exhaustive;
          }
        }
      },
      onProcessTerminated: () => {
        dispatchRef.current({ type: 'VIEWPORT_TERMINATED' });
      },
      onProtocolWarning: (reason) => {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
          console.warn(`[PaleBlueBridge] Dropped malformed WebView message: ${reason}`);
        }
      },
    });
  }

  const controller = controllerRef.current;

  useEffect(() => {
    controller.setMode(state.mode);
  }, [controller, state.mode]);

  useEffect(() => {
    const handleAppStateChange = (nextStatus: AppStateStatus): void => {
      controller.setAppActive(nextStatus === 'active');
    };
    const sub = AppState.addEventListener('change', handleAppStateChange);
    controller.setAppActive(AppState.currentState === 'active');
    return () => {
      sub.remove();
    };
  }, [controller]);

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      controller.handleRawMessage(event.nativeEvent.data);
    },
    [controller]
  );

  const onProcessTerminated = useCallback(() => {
    controller.handleProcessTerminated();
  }, [controller]);

  const applyPreset = useCallback(
    (presetId: CameraPresetId) => controller.applyPreset(presetId),
    [controller]
  );

  const setAltitude = useCallback(
    (altitudeKm: number) => controller.setAltitude(altitudeKm),
    [controller]
  );

  const setUtcMinutes = useCallback(
    (utcMinutes: number) => controller.setUtcMinutes(utcMinutes),
    [controller]
  );

  const setCruise = useCallback(
    (enabled: boolean) => controller.setCruise(enabled),
    [controller]
  );

  const setTimeScale = useCallback(
    (timeScale: TimeScale) => controller.setTimeScale(timeScale),
    [controller]
  );

  const requestStateSync = useCallback(() => controller.requestStateSync(), [controller]);

  const resetForRemount = useCallback(() => controller.resetForRemount(), [controller]);

  return {
    onMessage,
    onProcessTerminated,
    applyPreset,
    setAltitude,
    setUtcMinutes,
    setCruise,
    setTimeScale,
    requestStateSync,
    resetForRemount,
  };
}
