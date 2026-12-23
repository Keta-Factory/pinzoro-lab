import { StyleSheet, Text, View } from "react-native";
import { ChipStackView } from "@/components/ChipStackView";
import { PlayerRoleBadge } from "@/components/PlayerColorBadge";
import type { ChinchiroHand } from "@/domain/games/chinchiro/rules";
import {
  type ParticipantTableStatus,
  type RoundLineup,
  resolveParticipantTableStatus,
} from "@/domain/session/participation";
import { resolveParticipantColor, resolveRosterCardColors } from "@/domain/session/playerColors";
import { PARENT_GOLD_DECORATION } from "@/domain/session/playerColors.data";
import { formatHandLabel, getHandAccentColor } from "@/features/games/chinchiro/handLabel";
import type { ParticipantRecord } from "@/infrastructure/db/mappers";

interface OnlineParticipantRosterProps {
  readonly participants: readonly ParticipantRecord[];
  readonly activePlayerId: string | null;
  readonly parentId: string | null;
  readonly activeLineup: Pick<RoundLineup, "parentId" | "childIds"> | null;
  readonly shortageParticipantIds: readonly string[];
  readonly baseBet: number;
  readonly shortageSpectatorIds: readonly string[];
  readonly confirmedHandsMap?: Readonly<Record<string, ChinchiroHand>>;
}

function StatusBadge({ status }: { readonly status: ParticipantTableStatus }) {
  if (status === "spectating") {
    return <Text style={styles.spectatingBadge}>観戦中</Text>;
  }
  if (status === "pending_return") {
    return <Text style={styles.pendingReturnBadge}>次局復帰予定</Text>;
  }
  if (status === "bet_shortage") {
    return <Text style={styles.shortageBadge}>BET不足</Text>;
  }
  return null;
}

export function OnlineParticipantRoster({
  participants,
  activePlayerId,
  parentId,
  activeLineup,
  shortageParticipantIds,
  baseBet,
  shortageSpectatorIds,
  confirmedHandsMap,
}: OnlineParticipantRosterProps) {
  return (
    <View style={styles.roster}>
      <Text style={styles.rosterTitle}>参加メンバー（{participants.length}名）</Text>
      {participants.map((participant, index) => {
        const isTurn = participant.id === activePlayerId;
        const isParent = participant.id === parentId;
        const confirmedHand = confirmedHandsMap?.[participant.id];
        const status = resolveParticipantTableStatus({
          participant,
          activeLineup,
          fixedBetShortageIds: shortageParticipantIds,
          acknowledgedShortageSpectatorIds: shortageSpectatorIds,
          betMode: "fixed",
          baseBet,
        });
        const isSpectating = status === "spectating";
        const playerColor = resolveParticipantColor(participant, index);
        const showParentDecoration = isParent && !isSpectating;
        const cardColors = resolveRosterCardColors(playerColor, {
          isSpectating,
          isParent: showParentDecoration,
        });
        const cardView = (
          <View
            style={[
              styles.memberCard,
              {
                backgroundColor: cardColors.backgroundColor,
                borderWidth: 1.5,
                borderStyle: cardColors.borderStyle,
                borderColor: cardColors.borderColor,
                opacity: cardColors.cardOpacity,
              },
              showParentDecoration && styles.memberCardParentInner,
            ]}
          >
            <View style={styles.memberHeader}>
              <View style={styles.memberNameRow}>
                {isSpectating && (
                  <View
                    style={[
                      styles.spectatingColorDot,
                      { backgroundColor: playerColor.solid, borderColor: playerColor.gem.edge },
                    ]}
                  />
                )}
                <Text
                  numberOfLines={1}
                  style={[styles.memberName, { color: cardColors.nameColor }]}
                >
                  {participant.displayName}
                </Text>
              </View>
              <View style={styles.badges}>
                <StatusBadge status={status} />
                {confirmedHand !== undefined && (
                  <Text
                    style={[
                      styles.confirmedHandBadge,
                      { color: getHandAccentColor(confirmedHand) },
                    ]}
                  >
                    確定役：{formatHandLabel(confirmedHand)}
                  </Text>
                )}
                {showParentDecoration && (
                  <PlayerRoleBadge color={playerColor} playerRole="parent" />
                )}
                {isTurn && <Text style={styles.turnBadge}>手番</Text>}
              </View>
            </View>
            <View style={styles.chipTray}>
              <ChipStackView amount={participant.currentChips} compact />
            </View>
          </View>
        );
        if (showParentDecoration) {
          return (
            <View
              key={participant.id}
              style={[styles.memberCardParentOuter, styles.memberCardParentGlow]}
            >
              {cardView}
            </View>
          );
        }
        return <View key={participant.id}>{cardView}</View>;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  roster: {
    gap: 10,
  },
  rosterTitle: {
    color: "#9CA3AF",
    fontSize: 12,
    fontWeight: "700",
  },
  memberCard: {
    borderRadius: 14,
    padding: 10,
    gap: 8,
  },
  memberCardParentOuter: {
    backgroundColor: PARENT_GOLD_DECORATION.outerBorder,
    borderRadius: 16,
    padding: 2.5,
  },
  memberCardParentInner: {
    borderRadius: 13,
  },
  memberCardParentGlow: {
    shadowColor: PARENT_GOLD_DECORATION.glowColor,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 8,
    elevation: 4,
  },
  memberHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  memberNameRow: {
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
  memberName: {
    fontSize: 15,
    fontWeight: "800",
    flexShrink: 1,
  },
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
  confirmedHandBadge: {
    backgroundColor: "rgba(14, 7, 11, 0.88)",
    borderWidth: 1,
    borderColor: "rgba(246, 211, 149, 0.45)",
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  turnBadge: {
    backgroundColor: "rgba(17, 24, 39, 0.9)",
    color: "#F6D395",
    borderWidth: 1,
    borderColor: "rgba(246, 211, 149, 0.65)",
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  spectatingBadge: {
    backgroundColor: "rgba(17, 24, 39, 0.86)",
    color: "#E5E7EB",
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  pendingReturnBadge: {
    backgroundColor: "rgba(6, 78, 59, 0.92)",
    color: "#A7F3D0",
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  shortageBadge: {
    backgroundColor: "rgba(127, 29, 29, 0.92)",
    color: "#FECACA",
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
});
