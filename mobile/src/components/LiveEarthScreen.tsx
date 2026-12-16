import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import {
  LIVE_SATELLITE_REGISTRY,
  resolveLiveSatelliteImage,
  type LiveSatelliteId,
  type ResolvedSatelliteImage,
} from '@pale-blue/shared';
import type { LiveViewerSnapshot } from '../state/appReducer';
import { COLORS } from '../ui/formatters';

const MIN_ZOOM = 0.85;
const MAX_ZOOM = 4.5;
const AUTO_REFRESH_MS = 10 * 60 * 1000;

export interface LiveEarthScreenProps {
  readonly satelliteId: LiveSatelliteId;
  readonly refreshNonce: number;
  readonly resetViewNonce: number;
  readonly onSnapshot: (snapshot: LiveViewerSnapshot) => void;
}

interface TransformState {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampPan(panX: number, panY: number, zoom: number): { readonly x: number; readonly y: number } {
  const maxPan = Math.max(0, (zoom - MIN_ZOOM) * 320);
  return {
    x: clamp(panX, -maxPan, maxPan),
    y: clamp(panY, -maxPan, maxPan),
  };
}

export function LiveEarthScreen({
  satelliteId,
  refreshNonce,
  resetViewNonce,
  onSnapshot,
}: LiveEarthScreenProps): React.JSX.Element {
  const { width, height } = useWindowDimensions();
  const discSize = Math.max(220, Math.min(width, height) * 0.9);

  const [resolved, setResolved] = useState<ResolvedSatelliteImage | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [observedAtUtc, setObservedAtUtc] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transform, setTransform] = useState<TransformState>({ zoom: 1.0, panX: 0, panY: 0 });
  const [autoRefreshTick, setAutoRefreshTick] = useState<number>(0);

  const transformRef = useRef<TransformState>(transform);
  transformRef.current = transform;

  const pinchStartZoomRef = useRef<number>(1.0);
  const panStartRef = useRef<{ readonly x: number; readonly y: number }>({ x: 0, y: 0 });
  const loadedCountRef = useRef<number>(0);
  const expectedImagesRef = useRef<number>(1);
  const requestIdRef = useRef<number>(0);

  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;

  useEffect(() => {
    onSnapshotRef.current({
      satellite: LIVE_SATELLITE_REGISTRY[satelliteId],
      observedAtUtc,
      status,
      errorMessage,
      zoom: transform.zoom,
    });
  }, [satelliteId, observedAtUtc, status, errorMessage, transform.zoom]);

  const resetView = useCallback(() => {
    setTransform({ zoom: 1.0, panX: 0, panY: 0 });
  }, []);

  useEffect(() => {
    resetView();
  }, [satelliteId, resetViewNonce, resetView]);

  // 10-minute auto-refresh timer
  useEffect(() => {
    const timerId = setInterval(() => {
      setAutoRefreshTick((prev) => prev + 1);
    }, AUTO_REFRESH_MS);
    return () => {
      clearInterval(timerId);
    };
  }, []);

  // Fetch satellite metadata / URLs directly via @pale-blue/shared
  useEffect(() => {
    const controller = new AbortController();
    const activeRequestId = requestIdRef.current + 1;
    requestIdRef.current = activeRequestId;
    loadedCountRef.current = 0;

    setStatus('loading');
    setErrorMessage(null);
    setObservedAtUtc(null);

    void (async () => {
      try {
        const nextResolved = await resolveLiveSatelliteImage(satelliteId, controller.signal);
        if (controller.signal.aborted || requestIdRef.current !== activeRequestId) return;

        expectedImagesRef.current = nextResolved.kind === 'grid2x2' ? 4 : 1;
        setResolved(nextResolved);

        if (nextResolved.kind === 'single' && nextResolved.observedAtPromise !== undefined) {
          const observed = await nextResolved.observedAtPromise;
          if (!controller.signal.aborted && requestIdRef.current === activeRequestId) {
            setObservedAtUtc(observed ?? nextResolved.observedAtUtc);
          }
        } else {
          setObservedAtUtc(nextResolved.observedAtUtc);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted || requestIdRef.current !== activeRequestId) return;
        const msg = err instanceof Error ? err.message : '即時衛星影像載入失敗';
        setStatus('error');
        setErrorMessage(msg);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [satelliteId, refreshNonce, autoRefreshTick]);

  const handleImageLoad = useCallback((forRequestId: number) => {
    if (requestIdRef.current !== forRequestId) return;
    loadedCountRef.current += 1;
    if (loadedCountRef.current >= expectedImagesRef.current) {
      setStatus('ready');
      setErrorMessage(null);
    }
  }, []);

  const handleImageError = useCallback((forRequestId: number) => {
    if (requestIdRef.current !== forRequestId) return;
    setStatus('error');
    setErrorMessage('衛星影像載入失敗');
  }, []);

  const panGesture = usePanGesture({
    disableReanimated: true,
    maxPointers: 1,
    onBegin: () => {
      panStartRef.current = {
        x: transformRef.current.panX,
        y: transformRef.current.panY,
      };
    },
    onUpdate: (event) => {
      const currentZoom = transformRef.current.zoom;
      const clamped = clampPan(
        panStartRef.current.x + event.translationX,
        panStartRef.current.y + event.translationY,
        currentZoom
      );
      setTransform((prev) => ({
        ...prev,
        panX: clamped.x,
        panY: clamped.y,
      }));
    },
  });

  const pinchGesture = usePinchGesture({
    disableReanimated: true,
    onBegin: () => {
      pinchStartZoomRef.current = transformRef.current.zoom;
    },
    onUpdate: (event) => {
      const nextZoom = clamp(pinchStartZoomRef.current * event.scale, MIN_ZOOM, MAX_ZOOM);
      const clamped = clampPan(transformRef.current.panX, transformRef.current.panY, nextZoom);
      setTransform({
        zoom: nextZoom,
        panX: clamped.x,
        panY: clamped.y,
      });
    },
  });

  const doubleTapGesture = useTapGesture({
    disableReanimated: true,
    numberOfTaps: 2,
    onDeactivate: (event) => {
      if (!event.canceled) {
        resetView();
      }
    },
  });

  const composedGesture = useSimultaneousGestures(panGesture, pinchGesture, doubleTapGesture);
  const currentReqId = requestIdRef.current;

  return (
    <View style={[StyleSheet.absoluteFill, styles.root]}>
      <GestureDetector gesture={composedGesture}>
        <View style={styles.stage}>
          {resolved !== null && (
            <View
              style={[
                styles.mediaFrame,
                {
                  width: discSize,
                  height: discSize,
                  transform: [
                    { translateX: transform.panX },
                    { translateY: transform.panY },
                    { scale: transform.zoom },
                  ],
                },
              ]}
            >
              {resolved.kind === 'single' ? (
                <Image
                  key={resolved.imageUrl}
                  source={{ uri: resolved.imageUrl }}
                  style={styles.singleImage}
                  resizeMode="contain"
                  onLoad={() => handleImageLoad(currentReqId)}
                  onError={() => handleImageError(currentReqId)}
                />
              ) : (
                <View style={styles.grid2x2}>
                  {resolved.tileUrls.map((tileUrl) => (
                    <Image
                      key={tileUrl}
                      source={{ uri: tileUrl }}
                      style={styles.tileImage}
                      resizeMode="cover"
                      onLoad={() => handleImageLoad(currentReqId)}
                      onError={() => handleImageError(currentReqId)}
                    />
                  ))}
                </View>
              )}
            </View>
          )}

          {status !== 'ready' && (
            <View
              style={[styles.statusBanner, status === 'error' && styles.statusBannerError]}
              pointerEvents="none"
            >
              <Text style={[styles.statusText, status === 'error' && styles.statusTextError]}>
                {status === 'loading'
                  ? `正在載入 ${LIVE_SATELLITE_REGISTRY[satelliteId].label} 即時原圖…`
                  : (errorMessage ?? '即時衛星影像載入失敗')}
              </Text>
            </View>
          )}
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#000000',
  },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  mediaFrame: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  singleImage: {
    width: '100%',
    height: '100%',
  },
  grid2x2: {
    width: '100%',
    height: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  tileImage: {
    width: '50%',
    height: '50%',
  },
  statusBanner: {
    position: 'absolute',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: COLORS.panelBgStrong,
    borderWidth: 1,
    borderColor: COLORS.panelBorder,
  },
  statusBannerError: {
    borderColor: COLORS.accentErrorBorder,
  },
  statusText: {
    color: COLORS.inkPrimary,
    fontSize: 13,
    textAlign: 'center',
  },
  statusTextError: {
    color: '#ffd5d5',
  },
});
