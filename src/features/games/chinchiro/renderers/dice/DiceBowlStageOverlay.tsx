import { Pressable, StyleSheet, Text, View } from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { DICE_STAGE_LAYOUT } from "@/domain/games/chinchiro/diceMotion.data";
import type { DiceStageBannerViewModel } from "@/features/games/chinchiro/renderers/dice/diceAttemptLifecycle";

function toScaledStyle(
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  scale: number,
) {
  return {
    left: rect.x * scale,
    top: rect.y * scale,
    width: rect.w * scale,
    height: rect.h * scale,
  };
}

export function DiceBowlStageOverlay({
  canvasScale,
  bannerModel,
  announcement,
  isAnimating,
  throwDisabled,
  onPressThrow,
}: {
  readonly canvasScale: number;
  readonly bannerModel: DiceStageBannerViewModel;
  readonly announcement: string;
  readonly isAnimating: boolean;
  readonly throwDisabled: boolean;
  readonly onPressThrow: () => void;
}) {
  return (
    <>
      <View
        pointerEvents="none"
        style={[
          styles.bannerCard,
          toScaledStyle(DICE_STAGE_LAYOUT.banner, canvasScale),
          bannerModel.isAlert && styles.bannerCardAlert,
        ]}
      >
        <Text
          numberOfLines={1}
          style={[styles.bannerEyebrow, { fontSize: Math.max(9, Math.round(16 * canvasScale)) }]}
        >
          {bannerModel.eyebrow}
        </Text>
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          numberOfLines={1}
          style={[
            styles.bannerHeadline,
            {
              color: bannerModel.accentColor,
              fontSize: Math.max(14, Math.round(28 * canvasScale)),
            },
          ]}
        >
          {bannerModel.headline}
        </Text>
      </View>

      <View
        accessibilityLiveRegion="polite"
        accessible={announcement.length > 0}
        pointerEvents="none"
        style={styles.srOnly}
      >
        <Text>{announcement}</Text>
      </View>

      <Pressable
        accessibilityLabel="サイコロを3つ同時に振る"
        accessibilityRole="button"
        disabled={throwDisabled}
        onPress={onPressThrow}
        style={({ pressed }) => [
          styles.throwButton,
          toScaledStyle(DICE_STAGE_LAYOUT.actionButton, canvasScale),
          throwDisabled && styles.throwButtonDisabled,
          pressed && !throwDisabled && styles.throwButtonPressed,
        ]}
      >
        <Text
          style={[styles.throwButtonText, { fontSize: Math.max(15, Math.round(30 * canvasScale)) }]}
        >
          {isAnimating ? "振っています..." : "サイコロを振る"}
        </Text>
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  bannerCard: {
    position: "absolute",
    backgroundColor: "rgba(22, 8, 14, 0.9)",
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: CASINO_THEME.goldBorder,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    gap: 2,
  },
  bannerCardAlert: {
    backgroundColor: "rgba(46, 6, 16, 0.94)",
    borderColor: "#FF4D6D",
  },
  bannerEyebrow: {
    color: CASINO_THEME.mutedText,
    fontWeight: "800",
    letterSpacing: 1.2,
  },
  bannerHeadline: {
    fontWeight: "900",
    letterSpacing: 0.4,
    textAlign: "center",
  },
  throwButton: {
    position: "absolute",
    backgroundColor: CASINO_THEME.goldPrimary,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: "#FFF2C8",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#F6D395",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 5,
  },
  throwButtonDisabled: {
    backgroundColor: "#3D2A24",
    borderColor: "rgba(246, 211, 149, 0.28)",
    opacity: 0.6,
    shadowOpacity: 0,
  },
  throwButtonPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  throwButtonText: {
    color: CASINO_THEME.inkOnGold,
    fontWeight: "900",
    letterSpacing: 1,
  },
  srOnly: { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" },
});
