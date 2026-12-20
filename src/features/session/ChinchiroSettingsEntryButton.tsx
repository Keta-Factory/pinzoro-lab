import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import {
  CHINCHIRO_RATE_WARNING_META,
  type ChinchiroRateWarningLevel,
} from "@/domain/games/chinchiro/gameSettings.data";
import { useLiveReducedMotion } from "@/features/session/useLiveReducedMotion";

interface ChinchiroSettingsEntryButtonProps {
  readonly warningLevel: ChinchiroRateWarningLevel;
  readonly hasPendingChange?: boolean;
  readonly disabled?: boolean;
  readonly label?: string;
  readonly testID?: string;
  readonly onPress: () => void;
}

export function ChinchiroSettingsEntryButton({
  warningLevel,
  hasPendingChange = false,
  disabled = false,
  label = "設定",
  testID = "chinchiro-settings-entry",
  onPress,
}: ChinchiroSettingsEntryButtonProps) {
  const reducedMotion = useLiveReducedMotion();
  const meta = CHINCHIRO_RATE_WARNING_META[warningLevel];
  const isDanger = meta.showDangerBanner;
  const hasRedGlow = meta.redGlow;
  const glowOpacity = useSharedValue(1);

  useEffect(() => {
    if (!isDanger || reducedMotion) {
      cancelAnimation(glowOpacity);
      glowOpacity.value = 1;
      return;
    }
    glowOpacity.value = withRepeat(
      withSequence(
        withTiming(0.62, { duration: 900, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 900, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
    return () => {
      cancelAnimation(glowOpacity);
    };
  }, [glowOpacity, isDanger, reducedMotion]);

  const gearAnimatedStyle = useAnimatedStyle(() => ({
    opacity: glowOpacity.value,
  }));

  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={
        meta.entryBadge ? `チンチロ${label}（${meta.entryBadge}）` : `チンチロ${label}`
      }
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: isDanger ? "#1A0407" : meta.surfaceBg,
          borderColor: meta.borderColor,
        },
        hasRedGlow && styles.redGlowShadow,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Animated.Text
        style={[
          styles.gearIcon,
          { color: meta.accentColor },
          hasRedGlow && styles.gearRedGlowText,
          gearAnimatedStyle,
        ]}
      >
        ⚙
      </Animated.Text>
      <Text
        style={[styles.label, { color: warningLevel === "normal" ? "#FFE6AE" : meta.accentColor }]}
      >
        {label}
      </Text>
      {meta.entryBadge !== null && (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: isDanger ? "#FF2A3C" : "rgba(14, 7, 11, 0.72)",
              borderColor: meta.accentColor,
            },
          ]}
        >
          <Text style={[styles.badgeText, { color: isDanger ? "#140305" : meta.accentColor }]}>
            {meta.entryBadge}
          </Text>
        </View>
      )}
      {hasPendingChange && (
        <View style={styles.pendingDot}>
          <Text style={styles.pendingDotText}>次局</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 9,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  redGlowShadow: {
    shadowColor: "#FF172B",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 9,
    elevation: 6,
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.82,
  },
  gearIcon: {
    fontSize: 14,
    fontWeight: "900",
  },
  gearRedGlowText: {
    textShadowColor: "#FF172B",
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 8,
  },
  label: {
    fontSize: 12,
    fontWeight: "800",
  },
  badge: {
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: "900",
  },
  pendingDot: {
    backgroundColor: "rgba(246, 211, 149, 0.22)",
    borderColor: "#F6D395",
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  pendingDotText: {
    color: "#FFE6AE",
    fontSize: 9,
    fontWeight: "800",
  },
});
