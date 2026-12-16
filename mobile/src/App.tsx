import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import type { WebView } from 'react-native-webview';
import type { TextureQualityTier } from '@pale-blue/shared';
import { createViewportAssetServer } from './assets/ViewportAssetServer';
import { useViewportBridge } from './bridge/useViewportBridge';
import { useAppStore } from './state/useAppStore';
import { ViewportWebView } from './components/ViewportWebView';
import { LiveEarthScreen } from './components/LiveEarthScreen';
import { HudOverlay } from './components/HudOverlay';
import { COLORS } from './ui/formatters';

function PaleBlueShell(): React.JSX.Element {
  const store = useAppStore();
  const webViewRef = useRef<WebView<{}> | null>(null);
  const [entryUrl, setEntryUrl] = useState<string | null>(null);
  const [assetServerError, setAssetServerError] = useState<string | null>(null);
  const [serverRetryNonce, setServerRetryNonce] = useState<number>(0);
  const [liveRefreshNonce, setLiveRefreshNonce] = useState<number>(0);
  const [liveResetViewNonce, setLiveResetViewNonce] = useState<number>(0);

  const bridge = useViewportBridge({
    webViewRef,
    state: store.state,
    dispatch: store.dispatch,
  });

  useEffect(() => {
    let active = true;
    const server = createViewportAssetServer();
    setAssetServerError(null);

    void server
      .start()
      .then(({ entryUrl: url }) => {
        if (!active) {
          void server.stop();
          return;
        }
        setEntryUrl(url);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message = err instanceof Error ? err.message : '本機資源伺服器啟動失敗';
        setAssetServerError(message);
      });

    return () => {
      active = false;
      void server.stop();
    };
  }, [serverRetryNonce]);

  const handleSetQualityTier = useCallback(
    (tier: TextureQualityTier) => {
      if (tier === store.state.qualityTier) return;
      bridge.resetForRemount();
      store.setQualityTier(tier);
    },
    [bridge, store]
  );

  const handleRetryViewport = useCallback(() => {
    bridge.resetForRemount();
    if (assetServerError !== null || entryUrl === null) {
      setServerRetryNonce((n) => n + 1);
    }
    store.retryViewport();
  }, [assetServerError, bridge, entryUrl, store]);

  const handleWebViewLoadError = useCallback(
    (message: string) => {
      store.dispatch({
        type: 'VIEWPORT_ERROR',
        code: 'INTERNAL',
        message,
        recoverable: true,
      });
    },
    [store]
  );

  const handleRefreshLive = useCallback(() => {
    setLiveRefreshNonce((n) => n + 1);
  }, []);

  const handleResetLiveView = useCallback(() => {
    setLiveResetViewNonce((n) => n + 1);
  }, []);

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      {entryUrl !== null && (
        <ViewportWebView
          webViewRef={webViewRef}
          webViewKey={store.state.webViewKey}
          entryUrl={entryUrl}
          visible={store.state.mode === 'simulation'}
          onMessage={bridge.onMessage}
          onProcessTerminated={bridge.onProcessTerminated}
          onLoadError={handleWebViewLoadError}
        />
      )}

      {store.state.mode === 'live' && (
        <LiveEarthScreen
          satelliteId={store.state.liveSatelliteId}
          refreshNonce={liveRefreshNonce}
          resetViewNonce={liveResetViewNonce}
          onSnapshot={store.updateLiveSnapshot}
        />
      )}

      <HudOverlay
        state={store.state}
        assetServerError={assetServerError}
        onSetMode={store.setMode}
        onToggleHud={store.toggleHud}
        onSetQualityTier={handleSetQualityTier}
        onSelectPreset={bridge.applyPreset}
        onSendAltitude={bridge.setAltitude}
        onUpdateAltitudeDrag={store.updateAltitudeDrag}
        onSendUtcMinutes={bridge.setUtcMinutes}
        onUpdateUtcDrag={store.updateUtcDrag}
        onReleaseSliderDrag={store.releaseSliderDrag}
        onSetCruise={bridge.setCruise}
        onSetTimeScale={bridge.setTimeScale}
        onSelectLiveSatellite={store.selectLiveSatellite}
        onRefreshLive={handleRefreshLive}
        onResetLiveView={handleResetLiveView}
        onRetryViewport={handleRetryViewport}
      />
    </View>
  );
}

export function App(): React.JSX.Element {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <PaleBlueShell />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bgSpace,
  },
});
