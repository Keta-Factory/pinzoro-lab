import { StyleSheet, Text, View } from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import type {
  CasualChinchiroState,
  CasualParticipantOutcome,
  CasualPlayer,
} from "@/domain/games/chinchiro/casualRules";
import {
  resolvePlayerColorBySeatIndex,
  resolveRosterCardColors,
} from "@/domain/session/playerColors";
import { formatCasualHandLabel, getHandAccentColor } from "@/features/games/chinchiro/handLabel";

function resolveEscapeBadgeColors(escapeOrder: number): {
  readonly backgroundColor: string;
  readonly borderColor: string;
  readonly color: string;
} {
  if (escapeOrder === 1) {
    return {
      backgroundColor: "rgba(246, 211, 149, 0.24)",
      borderColor: CASINO_THEME.goldPrimary,
      color: CASINO_THEME.goldWarmText,
    };
  }
  if (escapeOrder === 2) {
    return {
      backgroundColor: "rgba(226, 232, 240, 0.2)",
      borderColor: "#CBD5E1",
      color: "#F1F5F9",
    };
  }
  if (escapeOrder === 3) {
    return {
      backgroundColor: "rgba(251, 146, 60, 0.22)",
      borderColor: "#FB923C",
      color: "#FED7AA",
    };
  }
  return {
    backgroundColor: "rgba(75, 255, 202, 0.18)",
    borderColor: CASINO_THEME.emeraldWin,
    color: CASINO_THEME.emeraldWin,
  };
}

function formatCasualLossBadgeLabel(reason: "hifumi" | "shonben" | "duel"): string {
  if (reason === "hifumi") return "負け（ヒフミ）";
  if (reason === "shonben") return "負け（ションベン）";
  return "負け";
}

export function CasualStandingBadge({
  outcome,
}: {
  readonly outcome: Exclude<CasualParticipantOutcome, { readonly status: "active" }>;
}) {
  if (outcome.status === "escaped") {
    const colors = resolveEscapeBadgeColors(outcome.escapeOrder);
    return (
      <Text
        style={[
          styles.badgeBase,
          {
            backgroundColor: colors.backgroundColor,
            borderColor: colors.borderColor,
            color: colors.color,
            borderWidth: 1,
          },
        ]}
      >
        {outcome.escapeOrder}抜け
      </Text>
    );
  }
  if (outcome.status === "final_winner") {
    return <Text style={[styles.badgeBase, styles.winnerBadge]}>最終勝者</Text>;
  }
  return (
    <Text style={[styles.badgeBase, styles.loseBadge]}>
      {formatCasualLossBadgeLabel(outcome.reason)}
    </Text>
  );
}

function resolveMemberDuelMeta(stage: CasualChinchiroState["stage"], playerId: string) {
  if (stage.phase !== "FINAL_DUEL") {
    return {
      isDuelFirst: false,
      isDuelSecond: false,
      isWaitingReturn: false,
      firstRollHand: undefined,
    };
  }
  const isDuelFirst = stage.firstPlayerId === playerId;
  const isDuelSecond = stage.secondPlayerId === playerId;
  return {
    isDuelFirst,
    isDuelSecond,
    isWaitingReturn: isDuelSecond && stage.firstRoll !== null,
    firstRollHand: isDuelFirst ? stage.firstRoll?.hand : undefined,
  };
}

function CasualMemberRow({
  player,
  outcome,
  stage,
  activePlayerId,
}: {
  readonly player: CasualPlayer;
  readonly outcome: CasualParticipantOutcome;
  readonly stage: CasualChinchiroState["stage"];
  readonly activePlayerId: string | null;
}) {
  const isSpectating =
    stage.phase !== "FINISHED" && (outcome.status === "escaped" || outcome.status === "lost");
  const isTurn = player.id === activePlayerId;
  const playerColor = resolvePlayerColorBySeatIndex(player.seatOrder);
  const cardColors = resolveRosterCardColors(playerColor, {
    isSpectating,
    isParent: false,
  });
  const { isDuelFirst, isDuelSecond, isWaitingReturn, firstRollHand } = resolveMemberDuelMeta(
    stage,
    player.id,
  );

  return (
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
          <Text numberOfLines={1} style={[styles.memberName, { color: cardColors.nameColor }]}>
            {player.displayName}
          </Text>
        </View>
        <View style={styles.memberBadges}>
          {outcome.status !== "active" && <CasualStandingBadge outcome={outcome} />}
          {isSpectating && <Text style={[styles.badgeBase, styles.spectatingBadge]}>観戦中</Text>}
          {isDuelFirst && <Text style={[styles.badgeBase, styles.duelRoleBadge]}>先手</Text>}
          {isDuelSecond && <Text style={[styles.badgeBase, styles.duelRoleBadge]}>後手</Text>}
          {isWaitingReturn && (
            <Text style={[styles.badgeBase, styles.waitingReturnBadge]}>返し待ち</Text>
          )}
          {isTurn && <Text style={[styles.badgeBase, styles.turnMiniBadge]}>手番</Text>}
        </View>
      </View>
      {outcome.status !== "active" && (
        <Text style={[styles.memberHandMeta, { color: getHandAccentColor(outcome.hand) }]}>
          確定出目：{formatCasualHandLabel(outcome.hand)}
        </Text>
      )}
      {firstRollHand !== undefined && (
        <Text style={[styles.memberHandMeta, { color: getHandAccentColor(firstRollHand) }]}>
          先手出目：{formatCasualHandLabel(firstRollHand)}
        </Text>
      )}
    </View>
  );
}

export function CasualMemberRoster({
  casualMatch,
  activePlayerId,
}: {
  readonly casualMatch: CasualChinchiroState;
  readonly activePlayerId: string | null;
}) {
  const { players, outcomes, stage } = casualMatch;

  return (
    <View style={styles.roster}>
      <Text style={styles.rosterTitle}>参加メンバー（チップなし・座席順）</Text>
      {players.map((player) => (
        <CasualMemberRow
          key={player.id}
          player={player}
          outcome={outcomes[player.id] ?? { status: "active" }}
          stage={stage}
          activePlayerId={activePlayerId}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  roster: { gap: 10 },
  rosterTitle: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  memberCard: { borderRadius: 14, padding: 10, gap: 6 },
  memberHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  memberNameRow: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  spectatingColorDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  memberName: { fontSize: 15, fontWeight: "800", flexShrink: 1 },
  memberBadges: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 6,
  },
  memberHandMeta: { fontSize: 12, fontWeight: "700" },
  badgeBase: {
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  winnerBadge: {
    backgroundColor: "rgba(6, 48, 36, 0.92)",
    color: CASINO_THEME.emeraldWin,
    borderWidth: 1,
    borderColor: CASINO_THEME.emeraldWin,
  },
  loseBadge: {
    backgroundColor: "rgba(180, 0, 44, 0.9)",
    color: "#FFF1F3",
    borderWidth: 1,
    borderColor: "rgba(255, 98, 117, 0.8)",
  },
  spectatingBadge: {
    backgroundColor: "rgba(14, 7, 11, 0.84)",
    color: CASINO_THEME.ivoryText,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
  },
  duelRoleBadge: {
    backgroundColor: "rgba(14, 7, 11, 0.84)",
    color: CASINO_THEME.goldWarmText,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
  },
  waitingReturnBadge: {
    backgroundColor: "rgba(246, 211, 149, 0.2)",
    color: CASINO_THEME.goldWarmText,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldPrimary,
  },
  turnMiniBadge: {
    backgroundColor: "rgba(14, 7, 11, 0.9)",
    color: CASINO_THEME.goldPrimary,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorderStrong,
    paddingHorizontal: 8,
  },
});
