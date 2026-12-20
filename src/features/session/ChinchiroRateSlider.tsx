import { useMemo, useRef } from "react";
import {
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  PanResponder,
  StyleSheet,
  View,
} from "react-native";

interface ChinchiroRateSliderProps {
  readonly value: number;
  readonly accentColor: string;
  readonly redGlow?: boolean;
  readonly disabled?: boolean;
  readonly accessibilityLabel: string;
  readonly onChange: (nextPercent: number) => void;
}

const HORIZONTAL_PADDING = 8;

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function ChinchiroRateSlider({
  value,
  accentColor,
  redGlow = false,
  disabled = false,
  accessibilityLabel,
  onChange,
}: ChinchiroRateSliderProps) {
  const touchWidthRef = useRef(0);
  const startLocationXRef = useRef(0);
  const disabledRef = useRef(disabled);
  const onChangeRef = useRef(onChange);
  disabledRef.current = disabled;
  onChangeRef.current = onChange;

  const panResponder = useMemo(() => {
    const commitFromX = (locationX: number) => {
      const trackWidth = touchWidthRef.current - HORIZONTAL_PADDING * 2;
      if (trackWidth <= 0 || disabledRef.current) return;
      const ratio = Math.min(1, Math.max(0, (locationX - HORIZONTAL_PADDING) / trackWidth));
      onChangeRef.current(clampPercent(ratio * 100));
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !disabledRef.current,
      onMoveShouldSetPanResponder: () => !disabledRef.current,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event: GestureResponderEvent) => {
        startLocationXRef.current = event.nativeEvent.locationX;
        commitFromX(event.nativeEvent.locationX);
      },
      onPanResponderMove: (_event, gestureState) => {
        commitFromX(startLocationXRef.current + gestureState.dx);
      },
    });
  }, []);

  const clampedValue = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  const percentWidth = `${clampedValue}%` as const;

  const handleLayout = (event: LayoutChangeEvent) => {
    touchWidthRef.current = event.nativeEvent.layout.width;
  };

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (disabled) return;
    if (event.nativeEvent.actionName === "increment") {
      onChange(clampPercent(clampedValue + 1));
    } else if (event.nativeEvent.actionName === "decrement") {
      onChange(clampPercent(clampedValue - 1));
    }
  };

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clampedValue) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={handleAccessibilityAction}
      onLayout={handleLayout}
      style={[styles.touchArea, disabled && styles.disabled]}
      {...panResponder.panHandlers}
    >
      <View pointerEvents="none" style={styles.track}>
        <View
          style={[
            styles.fill,
            {
              width: percentWidth,
              backgroundColor: accentColor,
            },
          ]}
        />
        <View
          style={[
            styles.thumb,
            {
              left: percentWidth,
              borderColor: accentColor,
            },
            redGlow && styles.thumbRedGlow,
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  touchArea: {
    height: 30,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  disabled: {
    opacity: 0.55,
  },
  track: {
    height: 8,
    borderRadius: 999,
    backgroundColor: "#2C1821",
    position: "relative",
    justifyContent: "center",
  },
  fill: {
    height: 8,
    borderRadius: 999,
  },
  thumb: {
    position: "absolute",
    width: 18,
    height: 18,
    borderRadius: 9,
    marginLeft: -9,
    backgroundColor: "#FFF6E4",
    borderWidth: 2.5,
  },
  thumbRedGlow: {
    shadowColor: "#FF172B",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.85,
    shadowRadius: 6,
    elevation: 5,
  },
});
