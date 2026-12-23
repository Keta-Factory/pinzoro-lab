import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { type LayoutChangeEvent, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { PlayerRoleBadge } from "@/components/PlayerColorBadge";
import {
  formatTurnBannerAccessibilityLabel,
  type TurnBannerDescriptor,
} from "@/domain/games/chinchiro/turnBanner";
import { resolvePlayerColorBySeatIndex } from "@/domain/session/playerColors";
import { PARENT_GOLD_DECORATION, type PlayerColorToken } from "@/domain/session/playerColors.data";
import { TurnBannerGemCanvas } from "@/features/games/chinchiro/renderers/slot/TurnBannerGemCanvas";

interface TurnChangeBannerOverlayProps {
  readonly banner: TurnBannerDescriptor | null;
  readonly isDismissable: boolean;
  readonly guideText?: string;
  readonly reducedMotion: boolean;
  readonly onTap: () => void;
}

function TurnBannerContent({
  banner,
  playerColor,
  isDismissable,
  resolvedGuide,
}: {
  readonly banner: TurnBannerDescriptor;
  readonly playerColor: PlayerColorToken;
  readonly isDismissable: boolean;
  readonly resolvedGuide: string;
}) {
  const confirmedHands = banner.confirmedHands;
  const isCompactConfirmedHands = confirmedHands !== undefined && confirmedHands.length >= 4;

  return (
    <View style={styles.bandBody}>
      <Text style={[styles.eyebrowText, { color: playerColor.onSolidMuted }]}>NEXT PLAYER</Text>

      <PlayerRoleBadge
        color={playerColor}
        label={banner.roleLabel}
        playerRole={banner.role}
        size="md"
      />

      <Text
        adjustsFontSizeToFit
        minimumFontScale={0.68}
        numberOfLines={1}
        style={[
          styles.titleText,
          { color: playerColor.onSolid },
          !playerColor.gem.isLightSurface && styles.titleTextDarkGemShadow,
        ]}
      >
        {banner.displayName}
      </Text>

      {banner.parentHandLabel ? (
        <View style={styles.parentHandPill}>
          <Text
            style={[
              styles.parentHandText,
              {
                color: banner.parentHandAccentColor ?? "#FFF6E5",
              },
            ]}
          >
            {banner.parentHandPrefix ?? "親"}：{banner.parentHandLabel}
          </Text>
        </View>
      ) : null}

      {confirmedHands && confirmedHands.length > 0 ? (
        <View style={styles.confirmedHandsRow}>
          {confirmedHands.map((entry) => (
            <View
              key={entry.playerId}
              style={[
                styles.parentHandPill,
                styles.confirmedHandPill,
                isCompactConfirmedHands && styles.confirmedHandPillCompact,
              ]}
            >
              <Text
                maxFontSizeMultiplier={1.2}
                numberOfLines={1}
                style={[
                  styles.parentHandText,
                  isCompactConfirmedHands && styles.confirmedHandTextCompact,
                  {
                    color: entry.accentColor ?? "#FFF6E5",
                  },
                ]}
              >
                {entry.displayName}：{entry.handLabel}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <Text
        style={[
          styles.guideText,
          { color: isDismissable ? playerColor.onSolidMuted : playerColor.onSolidDim },
        ]}
      >
        {resolvedGuide}
      </Text>
    </View>
  );
}

export function TurnChangeBannerOverlay({
  banner,
  isDismissable,
  guideText,
  reducedMotion,
  onTap,
}: TurnChangeBannerOverlayProps) {
  const initiallyVisible = reducedMotion && banner !== null;
  const opacityShared = useSharedValue(initiallyVisible ? 1 : 0);
  const scaleShared = useSharedValue(initiallyVisible ? 1 : 0.86);
  const flashOpacityShared = useSharedValue(0);
  const flashScaleXShared = useSharedValue(1);
  const [bandSize, setBandSize] = useState<{
    readonly key: string | null;
    readonly width: number;
    readonly height: number;
  }>({
    key: null,
    width: 0,
    height: 0,
  });
  const bannerKey = banner?.turnKey ?? null;

  const handleBandLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextWidth = Math.round(event.nativeEvent.layout.width);
      const nextHeight = Math.round(event.nativeEvent.layout.height);
      setBandSize((prev) =>
        prev.key === bannerKey && prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { key: bannerKey, width: nextWidth, height: nextHeight },
      );
    },
    [bannerKey],
  );

  useLayoutEffect(() => {
    if (bannerKey === null) {
      cancelAnimation(opacityShared);
      cancelAnimation(scaleShared);
      cancelAnimation(flashOpacityShared);
      cancelAnimation(flashScaleXShared);
      opacityShared.value = 0;
      scaleShared.value = 0.86;
      flashOpacityShared.value = 0;
      flashScaleXShared.value = 0.25;
      return;
    }

    if (reducedMotion) {
      cancelAnimation(opacityShared);
      cancelAnimation(scaleShared);
      cancelAnimation(flashOpacityShared);
      cancelAnimation(flashScaleXShared);
      opacityShared.value = 1;
      scaleShared.value = 1;
      flashOpacityShared.value = 0;
      flashScaleXShared.value = 1;
    }
  }, [bannerKey, flashOpacityShared, flashScaleXShared, opacityShared, reducedMotion, scaleShared]);

  useEffect(() => {
    if (bannerKey === null || reducedMotion) {
      return;
    }

    cancelAnimation(opacityShared);
    cancelAnimation(scaleShared);
    cancelAnimation(flashOpacityShared);
    cancelAnimation(flashScaleXShared);

    opacityShared.value = 0;
    scaleShared.value = 0.86;
    flashOpacityShared.value = 0.92;
    flashScaleXShared.value = 0.25;

    opacityShared.value = withTiming(1, { duration: 120, easing: Easing.out(Easing.cubic) });
    scaleShared.value = withSequence(
      withTiming(1.045, { duration: 145, easing: Easing.out(Easing.cubic) }),
      withTiming(1, { duration: 135, easing: Easing.out(Easing.quad) }),
    );
    flashOpacityShared.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.cubic) });
    flashScaleXShared.value = withTiming(1.15, { duration: 300, easing: Easing.out(Easing.cubic) });

    return () => {
      cancelAnimation(opacityShared);
      cancelAnimation(scaleShared);
      cancelAnimation(flashOpacityShared);
      cancelAnimation(flashScaleXShared);
    };
  }, [bannerKey, flashOpacityShared, flashScaleXShared, opacityShared, reducedMotion, scaleShared]);

  const animatedBandStyle = useAnimatedStyle(() => ({
    opacity: opacityShared.value,
    transform: [{ scale: scaleShared.value }],
  }));

  const animatedFlashStyle = useAnimatedStyle(() => ({
    opacity: flashOpacityShared.value,
    transform: [{ scaleX: flashScaleXShared.value }],
  }));

  if (banner === null) {
    return null;
  }

  const playerColor = resolvePlayerColorBySeatIndex(banner.seatOrder);
  const isParent = banner.role === "parent";
  const resolvedGuide = guideText ?? "TAP TO START";
  const accessibilityLabel = formatTurnBannerAccessibilityLabel(banner, resolvedGuide);
  const isCanvasMeasuredForBanner =
    bandSize.key === bannerKey && bandSize.width > 0 && bandSize.height > 0;

  return (
    <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled: !isDismissable }}
        onPress={onTap}
        style={[StyleSheet.absoluteFill, styles.scrim]}
      >
        <Animated.View
          onLayout={handleBandLayout}
          style={[styles.bandOuter, { backgroundColor: playerColor.gem.main }, animatedBandStyle]}
        >
          {isCanvasMeasuredForBanner ? (
            <TurnBannerGemCanvas
              bandHeight={bandSize.height}
              gem={playerColor.gem}
              isParent={isParent}
              reducedMotion={reducedMotion}
              width={bandSize.width}
            />
          ) : null}
          <TurnBannerContent
            banner={banner}
            isDismissable={isDismissable}
            playerColor={playerColor}
            resolvedGuide={resolvedGuide}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.horizontalFlash,
              {
                backgroundColor: isParent ? "#FFF8DC" : "#FFFFFF",
                shadowColor: isParent ? PARENT_GOLD_DECORATION.glowColor : playerColor.gem.glow,
              },
              animatedFlashStyle,
            ]}
          />
        </Animated.View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    backgroundColor: "rgba(7, 3, 6, 0.74)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 0,
  },
  bandOuter: {
    width: "100%",
    borderRadius: 0,
    position: "relative",
  },
  bandBody: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 24,
    paddingHorizontal: 22,
    gap: 8,
  },
  horizontalFlash: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "50%",
    marginTop: -1.5,
    height: 3,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.95,
    shadowRadius: 10,
    elevation: 6,
  },
  eyebrowText: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 2.4,
  },
  titleText: {
    fontSize: 28,
    fontWeight: "900",
    letterSpacing: 0.6,
    textAlign: "center",
    maxWidth: "100%",
  },
  titleTextDarkGemShadow: {
    textShadowColor: "rgba(0, 0, 0, 0.36)",
    textShadowOffset: { width: 0, height: 1.5 },
    textShadowRadius: 4,
  },
  confirmedHandsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 6,
    maxWidth: "100%",
  },
  parentHandPill: {
    backgroundColor: "rgba(14, 7, 11, 0.84)",
    borderWidth: 1,
    borderColor: "rgba(246, 211, 149, 0.56)",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  confirmedHandPill: {
    maxWidth: "100%",
  },
  confirmedHandPillCompact: {
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  parentHandText: {
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  confirmedHandTextCompact: {
    fontSize: 11,
  },
  guideText: {
    marginTop: 2,
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1.8,
  },
});
