import { Pressable, StyleSheet, Text, View } from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { PlayerRoleBadge } from "@/components/PlayerColorBadge";
import {
  buildCasualStandings,
  type CasualChinchiroState,
  type CasualPlayer,
} from "@/domain/games/chinchiro/casualRules";
import { resolvePlayerColorBySeatIndex } from "@/domain/session/playerColors";
import { formatCasualHandLabel, getHandAccentColor } from "@/features/games/chinchiro/handLabel";
import { CasualStandingBadge } from "@/features/session/LocalCasualRoster";

function findPlayerName(players: readonly CasualPlayer[], playerId: string): string {
  return players.find((player) => player.id === playerId)?.displayName ?? playerId;
}

function formatLastActionNotice(casualMatch: CasualChinchiroState): string | null {
  const { lastAction, players } = casualMatch;
  if (!lastAction) return null;
  const actorName = findPlayerName(players, lastAction.playerId);
  const handText = formatCasualHandLabel(lastAction.hand);
  switch (lastAction.outcome) {
    case "escaped":
      return `${actorName} が「${handText}」で ${lastAction.escapeOrder ?? 1}抜け（観戦へ）`;
    case "lost_hifumi":
      return `${actorName} が「ヒフミ」で即負け（観戦へ）`;
    case "lost_shonben":
      return `${actorName} が「ションベン」で即負け（観戦へ）`;
    case "continue":
      return `${actorName} は「${handText}」（続行）`;
    case "duel_first_rolled":
    case "duel_draw":
    case "duel_finished":
      return null;
  }
}

export function LocalCasualStatusSection({
  casualMatch,
  activePlayer,
  roleLabel,
  onRestartMatch,
  onFinishToHome,
}: {
  readonly casualMatch: CasualChinchiroState;
  readonly activePlayer: CasualPlayer | undefined;
  readonly roleLabel: string;
  readonly onRestartMatch: () => void;
  readonly onFinishToHome: () => void;
}) {
  const { stage, players } = casualMatch;

  if (stage.phase === "FINISHED") {
    const standings = buildCasualStandings(casualMatch);
    const winnerName = findPlayerName(players, stage.finalWinnerId);
    const loserName = findPlayerName(players, stage.finalLoserId);
    return (
      <View style={styles.resultCard}>
        <Text style={styles.resultBadge}>CASUAL RESULT</Text>
        <Text style={styles.resultHeading}>決着！ 最終勝者：{winnerName}</Text>
        <Text style={styles.resultSub}>
          最終対決 第{stage.duelRoundNo}巡：{winnerName}（
          {formatCasualHandLabel(stage.winningRoll.hand)}） vs {loserName}（
          {formatCasualHandLabel(stage.losingRoll.hand)}）
        </Text>
        <View style={styles.standingList}>
          {standings.map((entry) => (
            <View
              key={entry.player.id}
              style={[
                styles.standingRow,
                entry.outcome.status === "final_winner" && styles.standingRowWinner,
              ]}
            >
              <View style={styles.standingLeft}>
                <CasualStandingBadge outcome={entry.outcome} />
                <Text style={styles.standingName}>{entry.player.displayName}</Text>
              </View>
              <Text
                style={[styles.standingHand, { color: getHandAccentColor(entry.outcome.hand) }]}
              >
                {formatCasualHandLabel(entry.outcome.hand)}
              </Text>
            </View>
          ))}
        </View>
        <View style={styles.resultActions}>
          <Pressable
            accessibilityRole="button"
            onPress={onRestartMatch}
            style={({ pressed }) => [styles.rematchButton, pressed && styles.buttonPressed]}
          >
            <Text style={styles.rematchButtonText}>もう一度勝負</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="結果を閉じて終了"
            accessibilityRole="button"
            onPress={onFinishToHome}
            style={({ pressed }) => [styles.finishResultButton, pressed && styles.buttonPressed]}
          >
            <Text style={styles.finishResultButtonText}>終了</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const playerColor = resolvePlayerColorBySeatIndex(activePlayer?.seatOrder ?? 0);
  const lastActionNotice = formatLastActionNotice(casualMatch);

  return (
    <View style={styles.statusGroup}>
      <View
        style={[
          styles.compactTurnBar,
          {
            backgroundColor: playerColor.solid,
            borderWidth: 1.5,
            borderColor: playerColor.border,
          },
        ]}
      >
        <View style={styles.compactTurnMain}>
          <PlayerRoleBadge color={playerColor} label={roleLabel} playerRole={null} />
          <Text
            numberOfLines={1}
            style={[styles.compactTurnPlayer, { color: playerColor.onSolid }]}
          >
            {activePlayer?.displayName}
          </Text>
        </View>
        <Text
          numberOfLines={1}
          style={[styles.compactTurnSub, { color: playerColor.onSolidMuted }]}
        >
          {stage.phase === "FINAL_DUEL" && stage.firstRoll !== null ? "返し待ち" : "1投勝負"}
        </Text>
      </View>

      {stage.phase === "FINAL_DUEL" && stage.firstRoll !== null && (
        <View style={styles.duelWaitingCard}>
          <View style={styles.duelWaitingHeader}>
            <Text style={styles.duelWaitingBadge}>最終対決 第{stage.duelRoundNo}巡</Text>
            <Text style={styles.duelWaitingTag}>返し待ち</Text>
          </View>
          <View style={styles.duelWaitingBody}>
            <Text style={styles.duelFirstLabel}>
              先手 {findPlayerName(players, stage.firstPlayerId)} の出目
            </Text>
            <Text
              style={[styles.duelFirstHand, { color: getHandAccentColor(stage.firstRoll.hand) }]}
            >
              {formatCasualHandLabel(stage.firstRoll.hand)}
            </Text>
          </View>
          <Text style={styles.duelWaitingHint}>
            後手 {findPlayerName(players, stage.secondPlayerId)}{" "}
            が1投して勝敗を決定（同ランクは引き分けで次巡へ）
          </Text>
        </View>
      )}

      {stage.phase === "FINAL_DUEL" && stage.firstRoll === null && stage.lastDraw !== null && (
        <View style={styles.noticeBanner}>
          <Text style={styles.noticeBannerText}>
            第{stage.lastDraw.duelRoundNo}巡は引き分け（
            {findPlayerName(players, stage.lastDraw.firstRoll.playerId)}：
            {formatCasualHandLabel(stage.lastDraw.firstRoll.hand)} vs{" "}
            {findPlayerName(players, stage.lastDraw.secondRoll.playerId)}：
            {formatCasualHandLabel(stage.lastDraw.secondRoll.hand)}）→ 第{stage.duelRoundNo}巡へ
          </Text>
        </View>
      )}

      {lastActionNotice !== null && (
        <View style={styles.noticeBanner}>
          <Text style={styles.noticeBannerText}>{lastActionNotice}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  statusGroup: { gap: 8 },
  compactTurnBar: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  compactTurnMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  compactTurnPlayer: { flexShrink: 1, fontSize: 14, fontWeight: "800" },
  compactTurnSub: { flexShrink: 0, fontSize: 12, fontWeight: "800" },
  duelWaitingCard: {
    backgroundColor: CASINO_THEME.cardElevatedBg,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: CASINO_THEME.goldPrimary,
    padding: 12,
    gap: 6,
  },
  duelWaitingHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  duelWaitingBadge: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.6,
  },
  duelWaitingTag: {
    backgroundColor: "rgba(246, 211, 149, 0.2)",
    color: CASINO_THEME.goldWarmText,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldPrimary,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    fontSize: 11,
    fontWeight: "800",
    overflow: "hidden",
  },
  duelWaitingBody: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  duelFirstLabel: { color: CASINO_THEME.ivoryText, fontSize: 13, fontWeight: "700" },
  duelFirstHand: { fontSize: 18, fontWeight: "900" },
  duelWaitingHint: { color: CASINO_THEME.mutedText, fontSize: 11, lineHeight: 16 },
  noticeBanner: {
    backgroundColor: "rgba(246, 211, 149, 0.1)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  noticeBannerText: { color: CASINO_THEME.goldWarmText, fontSize: 12, fontWeight: "700" },
  resultCard: {
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: CASINO_THEME.goldPrimary,
    padding: 16,
    gap: 10,
  },
  resultBadge: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.6,
  },
  resultHeading: { color: CASINO_THEME.ivoryText, fontSize: 20, fontWeight: "900" },
  resultSub: { color: CASINO_THEME.mutedText, fontSize: 12, lineHeight: 18 },
  standingList: { gap: 8, marginTop: 2 },
  standingRow: {
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  standingRowWinner: {
    borderColor: CASINO_THEME.emeraldWin,
    backgroundColor: "rgba(6, 48, 36, 0.42)",
  },
  standingLeft: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  standingName: { color: CASINO_THEME.ivoryText, fontSize: 15, fontWeight: "800", flexShrink: 1 },
  standingHand: { fontSize: 14, fontWeight: "800" },
  resultActions: { flexDirection: "row", gap: 10, marginTop: 6 },
  rematchButton: {
    flex: 1,
    backgroundColor: CASINO_THEME.goldPrimary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  rematchButtonText: { color: CASINO_THEME.inkOnGold, fontSize: 15, fontWeight: "900" },
  finishResultButton: {
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 22,
    alignItems: "center",
  },
  finishResultButtonText: { color: CASINO_THEME.ivoryText, fontSize: 15, fontWeight: "800" },
  buttonPressed: { opacity: 0.84 },
});
