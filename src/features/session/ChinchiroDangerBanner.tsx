import { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { CHINCHIRO_DANGER_BANNER_TEXT } from "@/domain/games/chinchiro/gameSettings.data";
import { useLiveReducedMotion } from "@/features/session/useLiveReducedMotion";

interface ChinchiroDangerBannerProps {
  readonly testID?: string;
}

export function ChinchiroDangerBanner({
  testID = "chinchiro-danger-banner",
}: ChinchiroDangerBannerProps) {
  const reducedMotion = useLiveReducedMotion();
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.45, { duration: 850, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 850, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
    return () => {
      cancelAnimation(pulse);
    };
  }, [pulse, reducedMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: pulse.value,
  }));

  return (
    <Animated.View
      testID={testID}
      accessibilityRole="alert"
      accessibilityLabel={`${CHINCHIRO_DANGER_BANNER_TEXT} 個別役確率50%以上が設定されています`}
      style={[styles.banner, animatedStyle]}
    >
      <View style={styles.stripeBar} />
      <Text style={styles.bannerText}>{CHINCHIRO_DANGER_BANNER_TEXT}</Text>
      <Text style={styles.subText}>個別確率50%以上の超高設定です（保存・抽選は可能です）</Text>
      <View style={styles.stripeBar} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: "#140305",
    borderWidth: 2,
    borderColor: "#FF2A3C",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: "center",
    gap: 4,
    shadowColor: "#FF172B",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.72,
    shadowRadius: 10,
    elevation: 6,
  },
  stripeBar: {
    width: "100%",
    height: 3,
    borderRadius: 2,
    backgroundColor: "#FF2A3C",
  },
  bannerText: {
    color: "#FF3B4E",
    fontSize: 16,
    fontWeight: "900",
    letterSpacing: 2,
  },
  subText: {
    color: "#FFD4D8",
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
  },
});
