import React from 'react';
import { Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import type {
  CameraPresetId,
  LiveSatelliteId,
  TextureQualityTier,
  TimeScale,
} from '@pale-blue/shared';
import {
  selectDisplayedAltitudeKm,
  selectDisplayedUtcMinutes,
  type AppMode,
  type RnAppState,
} from '../state/appReducer';
import { COLORS, MONO_FONT_FAMILY } from '../ui/formatters';
import { TelemetryHeader } from './TelemetryHeader';
import { ControlDock } from './ControlDock';

export interface HudOverlayProps {
  readonly state: RnAppState;
  readonly assetServerError: string | null;
  readonly onSetMode: (mode: AppMode) => void;
  readonly onToggleHud: () => void;
  readonly onSetQualityTier: (tier: TextureQualityTier) => void;
  readonly onSelectPreset: (presetId: CameraPresetId) => void;
  readonly onSendAltitude: (altitudeKm: number) => number;
  readonly onUpdateAltitudeDrag: (draftKm: number, lastSentSeq: number) => void;
  readonly onSendUtcMinutes: (utcMinutes: number) => number;
  readonly onUpdateUtcDrag: (draftUtcMinutes: number, lastSentSeq: number) => void;
  readonly onReleaseSliderDrag: (kind: 'altitude' | 'utc', lastSentSeq: number) => void;
  readonly onSetCruise: (enabled: boolean) => void;
  readonly onSetTimeScale: (scale: TimeScale) => void;
  readonly onSelectLiveSatellite: (id: LiveSatelliteId) => void;
  readonly onRefreshLive: () => void;
  readonly onResetLiveView: () => void;
  readonly onRetryViewport: () => void;
}

export function HudOverlay({
  state,
  assetServerError,
  onSetMode,
  onToggleHud,
  onSetQualityTier,
  onSelectPreset,
  onSendAltitude,
  onUpdateAltitudeDrag,
  onSendUtcMinutes,
  onUpdateUtcDrag,
  onReleaseSliderDrag,
  onSetCruise,
  onSetTimeScale,
  onSelectLiveSatellite,
  onRefreshLive,
  onResetLiveView,
  onRetryViewport,
}: HudOverlayProps): React.JSX.Element {
  const displayedAltitudeKm = selectDisplayedAltitudeKm(state);
  const displayedUtcMinutes = selectDisplayedUtcMinutes(state);

  const showLoading =
    state.mode === 'simulation' &&
    assetServerError === null &&
    (state.viewportLifecycle === 'booting' || state.viewportLifecycle === 'terminated');

  const showError =
    state.mode === 'simulation' &&
    (assetServerError !== null || state.viewportLifecycle === 'error');

  const errorMessage =
    assetServerError ?? state.viewportError?.message ?? '3D 軌道視窗發生非預期錯誤';
  const errorCode = assetServerError !== null ? 'ASSET_SERVER_ERROR' : state.viewportError?.code;
  const progressPercent: `${number}%` = `${Math.round(
    Math.max(0, Math.min(1, state.loadProgress.fraction)) * 100
  )}%`;

  const topInset = Platform.OS === 'android' ? (StatusBar.currentHeight ?? 24) : 44;
  const bottomInset = Platform.OS === 'android' ? 12 : 24;

  return (
    <View
      style={[StyleSheet.absoluteFill, { paddingTop: topInset, paddingBottom: bottomInset }]}
      pointerEvents="box-none"
    >
      {state.hudVisible ? (
        <View style={styles.hudContainer} pointerEvents="box-none">
          <TelemetryHeader
            mode={state.mode}
            qualityTier={state.qualityTier}
            telemetry={state.telemetry}
            displayedAltitudeKm={displayedAltitudeKm}
            displayedUtcMinutes={displayedUtcMinutes}
            liveSnapshot={state.liveSnapshot}
          />

          {/* Open sky region stays touch-transparent for 3D camera drag/pinch and Live pan/pinch */}
          <View style={styles.skySpacer} pointerEvents="box-none" />

          <ControlDock
            mode={state.mode}
            qualityTier={state.qualityTier}
            simState={state.simState}
            displayedAltitudeKm={displayedAltitudeKm}
            displayedUtcMinutes={displayedUtcMinutes}
            liveSatelliteId={state.liveSatelliteId}
            liveSnapshot={state.liveSnapshot}
            onSetMode={onSetMode}
            onToggleHud={onToggleHud}
            onSetQualityTier={onSetQualityTier}
            onSelectPreset={onSelectPreset}
            onSendAltitude={onSendAltitude}
            onUpdateAltitudeDrag={onUpdateAltitudeDrag}
            onSendUtcMinutes={onSendUtcMinutes}
            onUpdateUtcDrag={onUpdateUtcDrag}
            onReleaseSliderDrag={onReleaseSliderDrag}
            onSetCruise={onSetCruise}
            onSetTimeScale={onSetTimeScale}
            onSelectLiveSatellite={onSelectLiveSatellite}
            onRefreshLive={onRefreshLive}
            onResetLiveView={onResetLiveView}
          />
        </View>
      ) : (
        <View style={styles.restoreContainer} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            onPress={onToggleHud}
            style={styles.restorePill}
          >
            <BlurView intensity={28} tint="dark" style={StyleSheet.absoluteFill} />
            <Text style={styles.restorePillText}>顯示介面</Text>
          </Pressable>
        </View>
      )}

      {showLoading && (
        <View style={[StyleSheet.absoluteFill, styles.modalBackdrop]} pointerEvents="auto">
          <View style={styles.statusCard}>
            <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
            <View style={styles.statusCardInner}>
              <Text style={styles.loadingTitle}>PALE BLUE</Text>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: progressPercent }]} />
              </View>
              <Text style={styles.loadingStatus}>{state.loadProgress.label}</Text>
            </View>
          </View>
        </View>
      )}

      {showError && (
        <View style={[StyleSheet.absoluteFill, styles.errorBannerWrap]} pointerEvents="box-none">
          <View style={styles.errorCard}>
            <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
            <View style={styles.errorCardInner}>
              <Text style={styles.errorTitle}>3D 引擎連線中斷</Text>
              {errorCode ? <Text style={styles.errorCode}>{errorCode}</Text> : null}
              <Text style={styles.errorMessage}>{errorMessage}</Text>
              <View style={styles.errorActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={onRetryViewport}
                  style={styles.retryBtn}
                >
                  <Text style={styles.retryBtnText}>重新載入</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onSetMode('live')}
                  style={styles.fallbackLiveBtn}
                >
                  <Text style={styles.fallbackLiveBtnText}>切換即時地球</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hudContainer: {
    flex: 1,
    justifyContent: 'space-between',
  },
  skySpacer: {
    flex: 1,
  },
  restoreContainer: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'flex-end',
    padding: 16,
  },
  restorePill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
    backgroundColor: COLORS.panelBg,
    overflow: 'hidden',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  restorePillText: {
    color: COLORS.inkPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  modalBackdrop: {
    backgroundColor: 'rgba(2, 4, 10, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  statusCard: {
    width: '100%',
    maxWidth: 320,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
    backgroundColor: COLORS.panelBgStrong,
    overflow: 'hidden',
  },
  statusCardInner: {
    paddingHorizontal: 22,
    paddingVertical: 20,
    alignItems: 'center',
    gap: 12,
  },
  loadingTitle: {
    color: COLORS.inkPrimary,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 3.5,
  },
  progressTrack: {
    width: '100%',
    height: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(148, 190, 255, 0.18)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: COLORS.accentAtmo,
  },
  loadingStatus: {
    color: COLORS.inkSecondary,
    fontSize: 12,
    textAlign: 'center',
  },
  errorBannerWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  errorCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.accentErrorBorder,
    backgroundColor: COLORS.panelBgStrong,
    overflow: 'hidden',
  },
  errorCardInner: {
    padding: 18,
    gap: 8,
    alignItems: 'center',
  },
  errorTitle: {
    color: '#ffd5d5',
    fontSize: 14,
    fontWeight: '700',
  },
  errorCode: {
    color: COLORS.accentError,
    fontSize: 11,
    fontFamily: MONO_FONT_FAMILY,
  },
  errorMessage: {
    color: COLORS.inkSecondary,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  errorActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  retryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.accentAtmoBorder,
    backgroundColor: COLORS.accentAtmoBg,
  },
  retryBtnText: {
    color: '#d8efff',
    fontSize: 12,
    fontWeight: '600',
  },
  fallbackLiveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.accentLiveBorder,
    backgroundColor: COLORS.accentLiveBg,
  },
  fallbackLiveBtnText: {
    color: '#d6ffec',
    fontSize: 12,
    fontWeight: '600',
  },
});
