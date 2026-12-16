import React, { useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export interface RangeSliderProps {
  readonly style?: StyleProp<ViewStyle>;
  readonly minimumValue: number;
  readonly maximumValue: number;
  readonly step?: number;
  readonly value: number;
  readonly minimumTrackTintColor?: string;
  readonly maximumTrackTintColor?: string;
  readonly thumbTintColor?: string;
  readonly onValueChange?: (value: number) => void;
  readonly onSlidingComplete?: (value: number) => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function snapValue(raw: number, min: number, max: number, step: number | undefined): number {
  const clamped = clamp(raw, min, max);
  if (step === undefined || step <= 0) return clamped;
  const snapped = min + Math.round((clamped - min) / step) * step;
  return clamp(snapped, min, max);
}

export function RangeSlider({
  style,
  minimumValue,
  maximumValue,
  step,
  value,
  minimumTrackTintColor = '#5bb8ff',
  maximumTrackTintColor = 'rgba(148, 190, 255, 0.22)',
  thumbTintColor = '#cfeaff',
  onValueChange,
  onSlidingComplete,
}: RangeSliderProps): React.JSX.Element {
  const [trackWidth, setTrackWidth] = useState<number>(0);
  const trackWidthRef = useRef<number>(0);
  const lastValueRef = useRef<number>(value);

  const propsRef = useRef({
    minimumValue,
    maximumValue,
    step,
    onValueChange,
    onSlidingComplete,
  });
  propsRef.current = {
    minimumValue,
    maximumValue,
    step,
    onValueChange,
    onSlidingComplete,
  };

  const resolveFromEvent = (evt: GestureResponderEvent): number => {
    const width = trackWidthRef.current;
    const { minimumValue: min, maximumValue: max, step: st } = propsRef.current;
    if (width <= 0 || max <= min) return min;
    const fraction = clamp(evt.nativeEvent.locationX / width, 0, 1);
    return snapValue(min + fraction * (max - min), min, max, st);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          const next = resolveFromEvent(evt);
          lastValueRef.current = next;
          propsRef.current.onValueChange?.(next);
        },
        onPanResponderMove: (evt) => {
          const next = resolveFromEvent(evt);
          if (next !== lastValueRef.current) {
            lastValueRef.current = next;
            propsRef.current.onValueChange?.(next);
          }
        },
        onPanResponderRelease: (evt) => {
          const next = resolveFromEvent(evt);
          lastValueRef.current = next;
          propsRef.current.onSlidingComplete?.(next);
        },
        onPanResponderTerminate: () => {
          propsRef.current.onSlidingComplete?.(lastValueRef.current);
        },
      }),
    []
  );

  const handleLayout = (evt: LayoutChangeEvent): void => {
    const nextWidth = evt.nativeEvent.layout.width;
    trackWidthRef.current = nextWidth;
    setTrackWidth(nextWidth);
  };

  const span = maximumValue - minimumValue;
  const fraction = span > 0 ? clamp((value - minimumValue) / span, 0, 1) : 0;
  const thumbRadius = 8;
  const thumbLeft = Math.max(0, fraction * Math.max(0, trackWidth - thumbRadius * 2));

  return (
    <View
      style={[styles.container, style]}
      onLayout={handleLayout}
      {...panResponder.panHandlers}
    >
      <View
        style={[styles.track, { backgroundColor: maximumTrackTintColor }]}
        pointerEvents="none"
      >
        <View
          style={[
            styles.fill,
            {
              width: `${fraction * 100}%`,
              backgroundColor: minimumTrackTintColor,
            },
          ]}
        />
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.thumb,
          {
            left: thumbLeft,
            backgroundColor: thumbTintColor,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 28,
    justifyContent: 'center',
  },
  track: {
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 999,
  },
  thumb: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(10, 22, 42, 0.55)',
  },
});
