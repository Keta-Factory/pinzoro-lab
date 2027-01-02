import { StyleSheet, Text, View } from "react-native";
import { ChipStackView } from "@/components/ChipStackView";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { PlayerRoleBadge } from "@/components/PlayerColorBadge";
import type { OfflineChinchiroHand } from "@/domain/games/chinchiro/diceRules";
import { type RoundLineup, resolveParticipantTableStatus } from "@/domain/session/participation";
import { resolveParticipantColor, resolveRosterCardColors } from "@/domain/session/playerColors";
import { PARENT_GOLD_DECORATION } from "@/domain/session/playerColors.data";
import type { SessionState } from "@/domain/session/session";
import { formatHandLabel, getHandAccentColor } from "@/features/games/chinchiro/handLabel";

type SessionParticipant = SessionState["participants"][number];

interface LocalMemberRosterCardProps {
  readonly participant: SessionParticipant;
  readonly index: number;
  readonly parentId: string;
  readonly activePlayerId: string | null;
  readonly isBetPhase: boolean;
  readonly participantBet: number | undefined;
  readonly confirmedHand?: OfflineChinchiroHand;
  readonly activeLineup: Pick<RoundLineup, "parentId" | "childIds"> | null;
  readonly shortageIds: readonly string[];
  readonly betMode: "custom" | "fixed";
  readonly baseBet: number;
  readonly acknowledgedShortageSpectatorIds: readonly string[];
}

export function LocalMemberRosterCard({
  participant,
  index,
  parentId,
  activePlayerId,
  isBetPhase,
  participantBet,
  confirmedHand,
  activeLineup,
  shortageIds,
  betMode,
  baseBet,
  acknowledgedShortageSpectatorIds,
}: LocalMemberRosterCardProps) {
  const isParent = participant.id === parentId;
  const isTurn = participant.id === activePlayerId;
  const tableStatus = resolveParticipantTableStatus({
    participant,
    activeLineup,
    fixedBetShortageIds: shortageIds,
    acknowledgedShortageSpectatorIds,
    betMode,
    baseBet,
  });
  const isSpectating = tableStatus === "spectating";
  const isPendingReturn = tableStatus === "pending_return";
  const isBetShortage = tableStatus === "bet_shortage" || shortageIds.includes(participant.id);
  const playerColor = resolveParticipantColor(participant, index);
  const showParentDecoration = !isSpectating && isParent;
  const cardColors = resolveRosterCardColors(playerColor, {
    isSpectating,
    isParent: showParentDecoration,
  });

  const cardView = (
    <View
      style={[
        styles.playerCard,
        {
          backgroundColor: cardColors.backgroundColor,
          borderWidth: 1.5,
          borderStyle: cardColors.borderStyle,
          borderColor: cardColors.borderColor,
          opacity: cardColors.cardOpacity,
        },
        showParentDecoration && styles.playerCardParentInner,
      ]}
    >
      <View style={styles.playerHeader}>
        <View style={styles.playerNameRow}>
          {isSpectating && (
            <View
              style={[
                styles.spectatingColorDot,
                { backgroundColor: playerColor.solid, borderColor: playerColor.gem.edge },
              ]}
            />
          )}
          <Text numberOfLines={1} style={[styles.playerName, { color: cardColors.nameColor }]}>
            {participant.displayName}
          </Text>
        </View>
        <View style={styles.badges}>
          {isSpectating && <Text style={[styles.badgeBase, styles.spectatingBadge]}>観戦中</Text>}
          {isPendingReturn && (
            <Text style={[styles.badgeBase, styles.pendingReturnBadge]}>次局復帰予定</Text>
          )}
          {isBetShortage && <Text style={[styles.badgeBase, styles.shortageBadge]}>BET不足</Text>}
          {confirmedHand !== undefined && (
            <Text
              style={[
                styles.badgeBase,
                styles.confirmedHandBadge,
                { color: getHandAccentColor(confirmedHand) },
              ]}
            >
              確定役：{formatHandLabel(confirmedHand)}
            </Text>
          )}
          {!isSpectating && participantBet !== undefined && (
            <Text style={[styles.badgeBase, styles.betBadge]}>
              BET {participantBet.toLocaleString("en-US")}
            </Text>
          )}
          {showParentDecoration && <PlayerRoleBadge color={playerColor} playerRole="parent" />}
          {isTurn && (
            <Text style={[styles.badgeBase, styles.turnMiniBadge]}>
              {isBetPhase ? "BET中" : "手番"}
            </Text>
          )}
        </View>
      </View>
      <View style={styles.chipTray}>
        <ChipStackView amount={participant.currentChips} compact />
      </View>
    </View>
  );

  if (showParentDecoration) {
    return <View style={[styles.playerCardParentOuter, styles.parentGoldGlow]}>{cardView}</View>;
  }
  return cardView;
}

const styles = StyleSheet.create({
  parentGoldGlow: {
    shadowColor: PARENT_GOLD_DECORATION.glowColor,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.48,
    shadowRadius: 8,
    elevation: 4,
  },
  playerCard: {
    borderRadius: 14,
    padding: 10,
    gap: 8,
  },
  playerCardParentOuter: {
    backgroundColor: PARENT_GOLD_DECORATION.outerBorder,
    borderRadius: 16,
    padding: 2.5,
  },
  playerCardParentInner: { borderRadius: 13 },
  playerHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  playerNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  spectatingColorDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  playerName: { fontSize: 15, fontWeight: "800", flexShrink: 1 },
  badges: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 6,
  },
  chipTray: {
    backgroundColor: "rgba(13, 7, 10, 0.88)",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  badgeBase: {
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  spectatingBadge: {
    backgroundColor: "rgba(14, 7, 11, 0.84)",
    color: CASINO_THEME.ivoryText,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
  },
  pendingReturnBadge: {
    backgroundColor: "rgba(6, 48, 36, 0.92)",
    color: CASINO_THEME.emeraldWin,
    borderWidth: 1,
    borderColor: "rgba(75, 255, 202, 0.55)",
  },
  shortageBadge: {
    backgroundColor: "rgba(92, 16, 28, 0.92)",
    color: "#FFD1D8",
    borderWidth: 1,
    borderColor: "rgba(255, 98, 117, 0.55)",
  },
  confirmedHandBadge: {
    backgroundColor: "rgba(14, 7, 11, 0.88)",
    borderWidth: 1,
    borderColor: "rgba(246, 211, 149, 0.45)",
  },
  betBadge: {
    backgroundColor: "rgba(14, 7, 11, 0.86)",
    color: CASINO_THEME.goldWarmText,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    fontVariant: ["tabular-nums"],
  },
  turnMiniBadge: {
    backgroundColor: "rgba(14, 7, 11, 0.9)",
    color: CASINO_THEME.goldPrimary,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorderStrong,
    paddingHorizontal: 8,
  },
});
