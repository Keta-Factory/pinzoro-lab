import { useEffect, useLayoutEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { resolvePlayerColorBySeatIndex } from "@/domain/session/playerColors";

interface DiceThrowCutinOverlayProps {
  readonly visible: boolean;
  readonly cutinKey: number;
  readonly playerName?: string;
  readonly seatOrder: number;
  readonly roleLabel?: string;
  readonly reducedMotion: boolean;
}

export function DiceThrowCutinOverlay({
  visible,
  cutinKey,
  playerName,
  seatOrder,
  roleLabel,
  reducedMotion,
}: DiceThrowCutinOverlayProps) {
  const opacityShared = useSharedValue(0);
  const translateXShared = useSharedValue(0);
  const scaleShared = useSharedValue(1);
  const flashOpacityShared = useSharedValue(0);

  useLayoutEffect(() => {
    void cutinKey;
    cancelAnimation(opacityShared);
    cancelAnimation(translateXShared);
    cancelAnimation(scaleShared);
    cancelAnimation(flashOpacityShared);
    if (!visible) {
      opacityShared.value = 0;
      translateXShared.value = 0;
      scaleShared.value = 1;
      flashOpacityShared.value = 0;
      return;
    }
    if (reducedMotion) {
      opacityShared.value = 1;
      translateXShared.value = 0;
      scaleShared.value = 1;
      flashOpacityShared.value = 0;
    }
  }, [
    cutinKey,
    flashOpacityShared,
    opacityShared,
    reducedMotion,
    scaleShared,
    translateXShared,
    visible,
  ]);

  useEffect(() => {
    void cutinKey;
    if (!visible || reducedMotion) return;

    opacityShared.value = 0;
    translateXShared.value = -56;
    scaleShared.value = 0.92;
    flashOpacityShared.value = 0.88;

    opacityShared.value = withTiming(1, { duration: 100, easing: Easing.out(Easing.cubic) });
    translateXShared.value = withTiming(0, { duration: 150, easing: Easing.out(Easing.cubic) });
    scaleShared.value = withSequence(
      withTiming(1.05, { duration: 150, easing: Easing.out(Easing.cubic) }),
      withTiming(1, { duration: 140, easing: Easing.out(Easing.quad) }),
    );
    flashOpacityShared.value = withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) });

    return () => {
      cancelAnimation(opacityShared);
      cancelAnimation(translateXShared);
      cancelAnimation(scaleShared);
      cancelAnimation(flashOpacityShared);
    };
  }, [
    cutinKey,
    flashOpacityShared,
    opacityShared,
    reducedMotion,
    scaleShared,
    translateXShared,
    visible,
  ]);

  const bandStyle = useAnimatedStyle(() => ({
    opacity: opacityShared.value,
    transform: [{ translateX: translateXShared.value }, { scale: scaleShared.value }],
  }));

  const flashStyle = useAnimatedStyle(() => ({
    opacity: flashOpacityShared.value,
  }));

  if (!visible) return null;

  const playerColor = resolvePlayerColorBySeatIndex(seatOrder);
  const subtitle =
    roleLabel && playerName ? `${roleLabel} ・ ${playerName}` : (playerName ?? "プレイヤー");

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim]}>
      <Animated.View
        style={[
          styles.band,
          {
            backgroundColor: playerColor.gem.main,
            borderColor: "#FFF2C8",
          },
          bandStyle,
        ]}
      >
        <Text style={[styles.eyebrow, { color: playerColor.onSolidMuted }]}>DICE THROW</Text>
        <Text numberOfLines={1} style={[styles.headline, { color: playerColor.onSolid }]}>
          いざ投擲！
        </Text>
        <Text numberOfLines={1} style={[styles.playerText, { color: playerColor.onSolidMuted }]}>
          {subtitle}
        </Text>
        <Animated.View pointerEvents="none" style={[styles.flashLine, flashStyle]} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    backgroundColor: "rgba(9, 2, 6, 0.56)",
    alignItems: "center",
    justifyContent: "center",
  },
  band: {
    width: "100%",
    paddingVertical: 20,
    paddingHorizontal: 22,
    borderTopWidth: 2,
    borderBottomWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    position: "relative",
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 2.6,
  },
  headline: {
    fontSize: 30,
    fontWeight: "900",
    letterSpacing: 1.6,
  },
  playerText: {
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  flashLine: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "50%",
    height: 3,
    marginTop: -1.5,
    backgroundColor: "#FFF8DC",
  },
});
