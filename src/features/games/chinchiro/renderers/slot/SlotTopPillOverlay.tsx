import { StyleSheet, Text, View } from "react-native";
import { PlayerRoleBadge } from "@/components/PlayerColorBadge";
import type { SlotRect } from "@/domain/games/chinchiro/slotMotion.data";
import {
  PARENT_GOLD_DECORATION,
  type ParticipantRole,
  type PlayerColorToken,
} from "@/domain/session/playerColors.data";

interface SlotTopPillOverlayProps {
  readonly rect: SlotRect;
  readonly canvasScale: number;
  readonly text: string;
  readonly playerColor: PlayerColorToken | null;
  readonly isParent: boolean;
  readonly role?: ParticipantRole | null;
  readonly roleLabel?: string;
  readonly isVitaPresentationActive: boolean;
}

export function SlotTopPillOverlay({
  rect,
  canvasScale,
  text,
  playerColor,
  isParent,
  role,
  roleLabel,
  isVitaPresentationActive,
}: SlotTopPillOverlayProps) {
  if (text.length === 0 && playerColor === null) {
    return null;
  }

  const height = rect.h * canvasScale;
  const fontSize = Math.max(10, Math.round(18 * canvasScale));
  const paddingHorizontal = Math.max(10, Math.round(18 * canvasScale));
  const borderWidth = isParent
    ? Math.max(2, Math.round(3 * canvasScale))
    : Math.max(1, Math.round(1.5 * canvasScale));
  const fallbackRole: ParticipantRole = isParent ? "parent" : "child";
  const resolvedRole: ParticipantRole | null = role !== undefined ? role : fallbackRole;

  return (
    <View
      pointerEvents="none"
      style={[
        styles.overlay,
        {
          left: rect.x * canvasScale,
          top: rect.y * canvasScale,
          width: rect.w * canvasScale,
          height,
          paddingHorizontal,
          borderRadius: height / 2,
        },
        playerColor && {
          backgroundColor: playerColor.solid,
          borderWidth,
          borderColor: isParent ? PARENT_GOLD_DECORATION.outerBorder : playerColor.border,
        },
      ]}
    >
      {playerColor ? (
        <PlayerRoleBadge
          color={playerColor}
          label={roleLabel}
          playerRole={resolvedRole}
          size="xs"
        />
      ) : null}
      {text.length > 0 ? (
        <Text
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.15}
          minimumFontScale={0.75}
          numberOfLines={1}
          style={[
            styles.text,
            { fontSize },
            playerColor
              ? { color: playerColor.onSolid }
              : isVitaPresentationActive && styles.textVita,
          ]}
        >
          {text}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    overflow: "hidden",
  },
  text: {
    color: "#fff5d6",
    fontWeight: "700",
    letterSpacing: 0.4,
    textAlign: "center",
    flexShrink: 1,
  },
  textVita: {
    color: "#ffd1ec",
  },
});
