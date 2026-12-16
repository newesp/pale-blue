import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import type { CameraTelemetrySnapshot, TextureQualityTier } from '@pale-blue/shared';
import type { AppMode, LiveViewerSnapshot } from '../state/appReducer';
import {
  COLORS,
  MONO_FONT_FAMILY,
  REGIME_LABELS,
  formatAltitudeKm,
  formatLatLon,
  formatOrbitalSpeed,
  formatUtcMinutes,
} from '../ui/formatters';

export interface TelemetryHeaderProps {
  readonly mode: AppMode;
  readonly qualityTier: TextureQualityTier;
  readonly telemetry: CameraTelemetrySnapshot;
  readonly displayedAltitudeKm: number;
  readonly displayedUtcMinutes: number;
  readonly liveSnapshot: LiveViewerSnapshot;
}

interface MetricItemProps {
  readonly label: string;
  readonly value: string;
}

function MetricItem({ label, value }: MetricItemProps): React.JSX.Element {
  return (
    <View style={styles.metricCell}>
      <Text style={styles.metricLabel} numberOfLines={1}>
        {label}
      </Text>
      <Text style={styles.metricValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function formatLiveObservedLabel(snapshot: LiveViewerSnapshot): string {
  if (snapshot.status === 'loading') return '載入即時原圖中…';
  if (snapshot.status === 'error') return '連線失敗';
  return snapshot.observedAtUtc ?? snapshot.satellite.cadenceLabel;
}

export function TelemetryHeader({
  mode,
  qualityTier,
  telemetry,
  displayedAltitudeKm,
  displayedUtcMinutes,
  liveSnapshot,
}: TelemetryHeaderProps): React.JSX.Element {
  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      <View style={styles.card}>
        <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.cardTint}>
          <View style={styles.brandRow}>
            <Text style={styles.brandTitle}>PALE BLUE</Text>
            {mode === 'live' ? (
              <View
                style={[
                  styles.statusBadge,
                  liveSnapshot.status === 'error'
                    ? styles.statusBadgeError
                    : styles.statusBadgeLive,
                ]}
              >
                <View
                  style={[
                    styles.statusDot,
                    liveSnapshot.status === 'error' ? styles.statusDotError : styles.statusDotLive,
                  ]}
                />
                <Text style={styles.statusBadgeText}>LIVE</Text>
              </View>
            ) : (
              <View style={styles.tierBadge}>
                <Text style={styles.tierBadgeText}>
                  {qualityTier === 'hd' ? '4K HD' : '2K STD'}
                </Text>
              </View>
            )}
          </View>

          {mode === 'simulation' ? (
            <View style={styles.metricsGrid}>
              <MetricItem
                label="軌道高度"
                value={`${formatAltitudeKm(displayedAltitudeKm)}（${REGIME_LABELS[telemetry.regime]}）`}
              />
              <MetricItem label="軌道速度" value={formatOrbitalSpeed(telemetry.orbitalSpeedKmS)} />
              <MetricItem
                label="星下點座標"
                value={formatLatLon(telemetry.subSatelliteLatDeg, telemetry.subSatelliteLonDeg)}
              />
              <MetricItem label="模擬時間 (UTC)" value={formatUtcMinutes(displayedUtcMinutes)} />
            </View>
          ) : (
            <View style={styles.metricsGrid}>
              <MetricItem label="即時衛星影像" value={liveSnapshot.satellite.provider} />
              <MetricItem
                label="觀測高度"
                value={`${formatAltitudeKm(liveSnapshot.satellite.altitudeKm)}（${liveSnapshot.satellite.orbitLabel}）`}
              />
              <MetricItem label="覆蓋半球" value={liveSnapshot.satellite.region} />
              <MetricItem label="拍攝時間 (UTC)" value={formatLiveObservedLabel(liveSnapshot)} />
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 14,
    paddingTop: 8,
    alignItems: 'flex-start',
  },
  card: {
    width: '100%',
    maxWidth: 460,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
    overflow: 'hidden',
    backgroundColor: COLORS.panelBg,
  },
  cardTint: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandTitle: {
    color: COLORS.inkPrimary,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 3,
  },
  tierBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
    backgroundColor: 'rgba(18, 34, 62, 0.55)',
  },
  tierBadgeText: {
    color: COLORS.inkSecondary,
    fontSize: 10,
    fontFamily: MONO_FONT_FAMILY,
    fontWeight: '600',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusBadgeLive: {
    borderColor: COLORS.accentLiveBorder,
    backgroundColor: COLORS.accentLiveBg,
  },
  statusBadgeError: {
    borderColor: COLORS.accentErrorBorder,
    backgroundColor: COLORS.accentErrorBg,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusDotLive: {
    backgroundColor: COLORS.accentLive,
  },
  statusDotError: {
    backgroundColor: COLORS.accentError,
  },
  statusBadgeText: {
    color: COLORS.inkPrimary,
    fontSize: 10,
    fontFamily: MONO_FONT_FAMILY,
    fontWeight: '700',
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 6,
    columnGap: 12,
  },
  metricCell: {
    width: '47%',
  },
  metricLabel: {
    color: COLORS.inkMuted,
    fontSize: 10,
    marginBottom: 1,
  },
  metricValue: {
    color: COLORS.inkPrimary,
    fontSize: 12,
    fontFamily: MONO_FONT_FAMILY,
    fontVariant: ['tabular-nums'],
  },
});
