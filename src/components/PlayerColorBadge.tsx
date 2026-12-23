import { useId } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import {
  PARENT_GOLD_DECORATION,
  type ParticipantRole,
  type PlayerColorToken,
} from "@/domain/session/playerColors.data";

interface PlayerRoleBadgeProps {
  readonly playerRole: ParticipantRole | null;
  readonly color: PlayerColorToken;
  readonly label?: string;
  readonly size?: "xs" | "sm" | "md";
}

const PARENT_BADGE_STOPS = [
  { offset: "0%", color: PARENT_GOLD_DECORATION.badgeGradientStops[0] },
  { offset: "38%", color: PARENT_GOLD_DECORATION.badgeGradientStops[1] },
  { offset: "72%", color: PARENT_GOLD_DECORATION.badgeGradientStops[2] },
  { offset: "100%", color: PARENT_GOLD_DECORATION.badgeGradientStops[3] },
] as const;

function resolveBadgeSizeStyle(size: "xs" | "sm" | "md") {
  if (size === "md") return { pill: styles.pillMd, text: styles.textMd };
  if (size === "xs") return { pill: styles.pillXs, text: styles.textXs };
  return { pill: styles.pillSm, text: styles.textSm };
}

export function PlayerRoleBadge({ playerRole, color, label, size = "sm" }: PlayerRoleBadgeProps) {
  const rawId = useId();
  const gradientId = `parent-gold-badge-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const { pill, text } = resolveBadgeSizeStyle(size);
  const maxFontSizeMultiplier = size === "xs" ? 1.1 : 1.25;

  if (playerRole === "parent") {
    return (
      <View style={[styles.parentShadowWrap, size === "sm" && styles.parentShadowWrapSm]}>
        <View style={[styles.parentPill, pill, size === "xs" && styles.parentPillXs]}>
          <Svg
            pointerEvents="none"
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
            viewBox="0 0 100 100"
          >
            <Defs>
              <LinearGradient id={gradientId} x1="0%" x2="0%" y1="0%" y2="100%">
                {PARENT_BADGE_STOPS.map((stop) => (
                  <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
                ))}
              </LinearGradient>
            </Defs>
            <Rect fill={`url(#${gradientId})`} height="100" width="100" x="0" y="0" />
          </Svg>
          <View pointerEvents="none" style={styles.parentTopSpecular} />
          <Text maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.parentText, text]}>
            {label ?? PARENT_GOLD_DECORATION.roleLabel}
          </Text>
        </View>
      </View>
    );
  }

  const resolvedLabel = label ?? (playerRole === "child" ? "子" : null);
  if (!resolvedLabel) {
    return null;
  }

  return (
    <View
      style={[
        styles.childPill,
        pill,
        { backgroundColor: color.badgeBg, borderColor: color.badgeBorder },
      ]}
    >
      <Text
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        style={[styles.childText, text, { color: color.onSolid }]}
      >
        {resolvedLabel}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pillXs: {
    paddingHorizontal: 6,
    paddingVertical: 0,
    borderRadius: 999,
  },
  pillSm: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  pillMd: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: 999,
  },
  parentShadowWrap: {
    borderRadius: 999,
    shadowColor: "#1A0D02",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.48,
    shadowRadius: 3.5,
    elevation: 3,
  },
  parentShadowWrapSm: {
    borderRadius: 6,
  },
  parentPill: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: PARENT_GOLD_DECORATION.badgeBg,
    borderWidth: 1.5,
    borderTopColor: "rgba(255, 250, 224, 0.88)",
    borderLeftColor: "rgba(255, 240, 190, 0.72)",
    borderRightColor: "rgba(214, 162, 58, 0.78)",
    borderBottomColor: "#6B4206",
  },
  parentPillXs: {
    borderWidth: 1,
  },
  parentTopSpecular: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.65)",
  },
  parentText: {
    color: PARENT_GOLD_DECORATION.badgeText,
    fontWeight: "900",
    letterSpacing: 0.6,
  },
  childPill: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  childText: {
    fontWeight: "900",
    letterSpacing: 0.4,
  },
  textXs: {
    fontSize: 10,
    lineHeight: 12,
    includeFontPadding: false,
  },
  textSm: {
    fontSize: 11,
  },
  textMd: {
    fontSize: 13,
  },
});
