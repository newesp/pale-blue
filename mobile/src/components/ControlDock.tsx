import React, { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { RangeSlider as Slider } from './RangeSlider';
import {
  LIVE_SATELLITE_ORDER,
  LIVE_SATELLITE_REGISTRY,
  PRESET_ORDER,
  PRESET_REGISTRY,
  altitudeKmToNormalized,
  normalizedToAltitudeKm,
  type CameraPresetId,
  type LiveSatelliteId,
  type SimulationCoreState,
  type TextureQualityTier,
  type TimeScale,
} from '@pale-blue/shared';
import type { AppMode, LiveViewerSnapshot } from '../state/appReducer';
import {
  COLORS,
  MONO_FONT_FAMILY,
  formatAltitudeKm,
  formatUtcMinutes,
  nextTimeScale,
} from '../ui/formatters';

const SLIDER_THROTTLE_MS = 33;

export interface ControlDockProps {
  readonly mode: AppMode;
  readonly qualityTier: TextureQualityTier;
  readonly simState: SimulationCoreState;
  readonly displayedAltitudeKm: number;
  readonly displayedUtcMinutes: number;
  readonly liveSatelliteId: LiveSatelliteId;
  readonly liveSnapshot: LiveViewerSnapshot;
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
}

export function ControlDock({
  mode,
  qualityTier,
  simState,
  displayedAltitudeKm,
  displayedUtcMinutes,
  liveSatelliteId,
  liveSnapshot,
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
}: ControlDockProps): React.JSX.Element {
  const lastAltSendMsRef = useRef<number>(0);
  const lastAltSeqRef = useRef<number>(0);
  const lastUtcSendMsRef = useRef<number>(0);
  const lastUtcSeqRef = useRef<number>(0);

  const handleAltitudeValueChange = (normalized: number): void => {
    const km = normalizedToAltitudeKm(normalized);
    const now = Date.now();
    if (now - lastAltSendMsRef.current >= SLIDER_THROTTLE_MS) {
      lastAltSendMsRef.current = now;
      lastAltSeqRef.current = onSendAltitude(km);
    }
    onUpdateAltitudeDrag(km, lastAltSeqRef.current);
  };

  const handleAltitudeSlidingComplete = (normalized: number): void => {
    const km = normalizedToAltitudeKm(normalized);
    lastAltSendMsRef.current = Date.now();
    const finalSeq = onSendAltitude(km);
    lastAltSeqRef.current = finalSeq;
    onUpdateAltitudeDrag(km, finalSeq);
    onReleaseSliderDrag('altitude', finalSeq);
  };

  const handleUtcValueChange = (minutes: number): void => {
    const rounded = Math.round(minutes);
    const now = Date.now();
    if (now - lastUtcSendMsRef.current >= SLIDER_THROTTLE_MS) {
      lastUtcSendMsRef.current = now;
      lastUtcSeqRef.current = onSendUtcMinutes(rounded);
    }
    onUpdateUtcDrag(rounded, lastUtcSeqRef.current);
  };

  const handleUtcSlidingComplete = (minutes: number): void => {
    const rounded = Math.round(minutes);
    lastUtcSendMsRef.current = Date.now();
    const finalSeq = onSendUtcMinutes(rounded);
    lastUtcSeqRef.current = finalSeq;
    onUpdateUtcDrag(rounded, finalSeq);
    onReleaseSliderDrag('utc', finalSeq);
  };

  const normalizedAltitude = altitudeKmToNormalized(displayedAltitudeKm);
  const normalizedUtc = ((Math.round(displayedUtcMinutes) % 1440) + 1440) % 1440;

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      <View style={styles.dock}>
        <BlurView intensity={36} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.dockContent}>
          {/* Top bar: mode switch + quick actions */}
          <View style={styles.topRow}>
            <View style={styles.modeSegment}>
              <Pressable
                accessibilityRole="button"
                onPress={() => onSetMode('simulation')}
                style={[styles.modeBtn, mode === 'simulation' && styles.modeBtnSimActive]}
              >
                <Text
                  style={[
                    styles.modeBtnText,
                    mode === 'simulation' && styles.modeBtnTextActive,
                  ]}
                >
                  3D 軌道模擬
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => onSetMode('live')}
                style={[styles.modeBtn, mode === 'live' && styles.modeBtnLiveActive]}
              >
                <Text
                  style={[styles.modeBtnText, mode === 'live' && styles.modeBtnTextLiveActive]}
                >
                  即時地球
                </Text>
              </Pressable>
            </View>

            <View style={styles.quickActions}>
              {mode === 'simulation' ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onSetQualityTier(qualityTier === 'hd' ? 'boot' : 'hd')}
                  style={[styles.pillBtn, qualityTier === 'hd' && styles.pillBtnActive]}
                >
                  <Text
                    style={[
                      styles.pillBtnText,
                      qualityTier === 'hd' && styles.pillBtnTextActive,
                    ]}
                  >
                    {qualityTier === 'hd' ? '4K 高畫質' : '2K 標準'}
                  </Text>
                </Pressable>
              ) : (
                <>
                  <Pressable
                    accessibilityRole="button"
                    onPress={onRefreshLive}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnText}>重新整理</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={onResetLiveView}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnMonoText}>
                      {liveSnapshot.zoom.toFixed(1)}x
                    </Text>
                  </Pressable>
                </>
              )}
              <Pressable accessibilityRole="button" onPress={onToggleHud} style={styles.pillBtn}>
                <Text style={styles.pillBtnText}>純淨視角</Text>
              </Pressable>
            </View>
          </View>

          {mode === 'simulation' ? (
            <View style={styles.section}>
              {/* 5 camera presets */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pillsRow}
              >
                {PRESET_ORDER.map((presetId) => {
                  const spec = PRESET_REGISTRY[presetId];
                  const active = simState.activePreset === presetId;
                  return (
                    <Pressable
                      key={presetId}
                      accessibilityRole="button"
                      onPress={() => onSelectPreset(presetId)}
                      style={[styles.chipBtn, active && styles.chipBtnActive]}
                    >
                      <Text style={[styles.chipBtnText, active && styles.chipBtnTextActive]}>
                        {spec.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Cruise + Time scale */}
              <View style={styles.simActionRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onSetCruise(!simState.cruiseEnabled)}
                  style={[styles.pillBtn, simState.cruiseEnabled && styles.pillBtnActive]}
                >
                  <Text
                    style={[
                      styles.pillBtnText,
                      simState.cruiseEnabled && styles.pillBtnTextActive,
                    ]}
                  >
                    {simState.cruiseEnabled ? '軌道巡航：開' : '軌道巡航：停'}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => onSetTimeScale(nextTimeScale(simState.timeScale))}
                  style={[styles.pillBtn, simState.timeScale > 1 && styles.pillBtnActive]}
                >
                  <Text
                    style={[
                      styles.pillBtnMonoText,
                      simState.timeScale > 1 && styles.pillBtnTextActive,
                    ]}
                  >
                    {`流速 ${simState.timeScale}x`}
                  </Text>
                </Pressable>
              </View>

              {/* Sliders */}
              <View style={styles.sliderBlock}>
                <View style={styles.sliderHeader}>
                  <Text style={styles.sliderTitle}>高度縮放 (250 — 384,400 km)</Text>
                  <Text style={styles.sliderValue}>{formatAltitudeKm(displayedAltitudeKm)}</Text>
                </View>
                <Slider
                  style={styles.slider}
                  minimumValue={0}
                  maximumValue={1}
                  value={normalizedAltitude}
                  minimumTrackTintColor={COLORS.accentAtmo}
                  maximumTrackTintColor="rgba(148, 190, 255, 0.24)"
                  thumbTintColor="#cfeaff"
                  onValueChange={handleAltitudeValueChange}
                  onSlidingComplete={handleAltitudeSlidingComplete}
                />
              </View>

              <View style={styles.sliderBlock}>
                <View style={styles.sliderHeader}>
                  <Text style={styles.sliderTitle}>時間 / 晝夜相位</Text>
                  <Text style={styles.sliderValue}>{formatUtcMinutes(displayedUtcMinutes)}</Text>
                </View>
                <Slider
                  style={styles.slider}
                  minimumValue={0}
                  maximumValue={1440}
                  step={1}
                  value={normalizedUtc}
                  minimumTrackTintColor={COLORS.accentAtmo}
                  maximumTrackTintColor="rgba(148, 190, 255, 0.24)"
                  thumbTintColor="#cfeaff"
                  onValueChange={handleUtcValueChange}
                  onSlidingComplete={handleUtcSlidingComplete}
                />
              </View>
            </View>
          ) : (
            <View style={styles.section}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pillsRow}
              >
                {LIVE_SATELLITE_ORDER.map((id) => {
                  const spec = LIVE_SATELLITE_REGISTRY[id];
                  const active = liveSatelliteId === id;
                  return (
                    <Pressable
                      key={id}
                      accessibilityRole="button"
                      onPress={() => onSelectLiveSatellite(id)}
                      style={[styles.chipBtn, active && styles.chipBtnLiveActive]}
                    >
                      <Text
                        style={[styles.chipBtnText, active && styles.chipBtnTextLiveActive]}
                      >
                        {spec.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <Text style={styles.hintText} numberOfLines={2}>
                {liveSnapshot.satellite.note
                  ? `單指平移 · 雙指縮放 · 雙擊重設 · ${liveSnapshot.satellite.note}`
                  : `單指平移 · 雙指縮放 · 雙擊重設 · ${liveSnapshot.satellite.cadenceLabel}`}
              </Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 12,
    paddingBottom: 8,
    alignItems: 'center',
  },
  dock: {
    width: '100%',
    maxWidth: 680,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
    overflow: 'hidden',
    backgroundColor: COLORS.panelBg,
  },
  dockContent: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  modeSegment: {
    flexDirection: 'row',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
    backgroundColor: 'rgba(4, 9, 18, 0.55)',
    padding: 2,
    gap: 2,
  },
  modeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  modeBtnSimActive: {
    backgroundColor: COLORS.accentAtmoBg,
  },
  modeBtnLiveActive: {
    backgroundColor: COLORS.accentLiveBg,
  },
  modeBtnText: {
    color: COLORS.inkSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  modeBtnTextActive: {
    color: '#d8efff',
  },
  modeBtnTextLiveActive: {
    color: '#d6ffec',
  },
  quickActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  section: {
    gap: 8,
  },
  pillsRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 1,
  },
  chipBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
    backgroundColor: 'rgba(8, 16, 30, 0.58)',
  },
  chipBtnActive: {
    borderColor: COLORS.accentAtmoBorder,
    backgroundColor: COLORS.accentAtmoBg,
  },
  chipBtnLiveActive: {
    borderColor: COLORS.accentLiveBorder,
    backgroundColor: COLORS.accentLiveBg,
  },
  chipBtnText: {
    color: COLORS.inkPrimary,
    fontSize: 12,
  },
  chipBtnTextActive: {
    color: '#cfeaff',
    fontWeight: '600',
  },
  chipBtnTextLiveActive: {
    color: '#d6ffec',
    fontWeight: '600',
  },
  simActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
    backgroundColor: 'rgba(8, 16, 30, 0.58)',
  },
  pillBtnActive: {
    borderColor: COLORS.accentAtmoBorder,
    backgroundColor: COLORS.accentAtmoBg,
  },
  pillBtnText: {
    color: COLORS.inkPrimary,
    fontSize: 11,
  },
  pillBtnMonoText: {
    color: COLORS.inkPrimary,
    fontSize: 11,
    fontFamily: MONO_FONT_FAMILY,
    fontVariant: ['tabular-nums'],
  },
  pillBtnTextActive: {
    color: '#cfeaff',
    fontWeight: '600',
  },
  sliderBlock: {
    gap: 2,
  },
  sliderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sliderTitle: {
    color: COLORS.inkSecondary,
    fontSize: 11,
  },
  sliderValue: {
    color: COLORS.inkPrimary,
    fontSize: 11,
    fontFamily: MONO_FONT_FAMILY,
    fontVariant: ['tabular-nums'],
  },
  slider: {
    width: '100%',
    height: 28,
  },
  hintText: {
    color: COLORS.inkMuted,
    fontSize: 11,
    textAlign: 'center',
  },
});
