import { Pressable, ScrollView, Text, View } from "react-native";
import { getPlayerById } from "@/domain/games/werewolf/selectors";
import type { WerewolfGameState } from "@/domain/games/werewolf/types";
import { WEREWOLF_ROLE_META, WEREWOLF_WINNER_META } from "@/features/werewolf/werewolfLabels.data";
import { werewolfStyles } from "@/features/werewolf/werewolfStyles.data";

interface WerewolfFinishedViewProps {
  readonly state: WerewolfGameState;
  readonly onPlayAgain: () => void;
  readonly onBackToSetup: () => void;
  readonly onExitToHome: () => void;
}

function getVoteLogText(executedName: string | null, isFinalDay: boolean): string {
  if (executedName) {
    return `${executedName} を追放`;
  }
  if (isFinalDay) {
    return "実施なし（朝に決着）";
  }
  return "追放なし";
}

export function WerewolfFinishedView({
  state,
  onPlayAgain,
  onBackToSetup,
  onExitToHome,
}: WerewolfFinishedViewProps) {
  if (state.stage.phase !== "finished") {
    return null;
  }

  const winnerMeta = WEREWOLF_WINNER_META[state.stage.winner];

  return (
    <ScrollView contentContainerStyle={werewolfStyles.scrollContent}>
      <View style={werewolfStyles.topBar}>
        <Pressable onPress={onExitToHome} style={werewolfStyles.backButton}>
          <Text style={werewolfStyles.backButtonText}>← ホームへ</Text>
        </Pressable>
        <View style={werewolfStyles.phaseBadge}>
          <Text style={werewolfStyles.phaseBadgeText}>GAME RESULT</Text>
        </View>
      </View>

      <View style={werewolfStyles.accentCard}>
        <Text style={werewolfStyles.eyebrow}>FINAL VERDICT</Text>
        <Text
          style={
            state.stage.winner === "villager" ? werewolfStyles.safeText : werewolfStyles.dangerText
          }
        >
          {winnerMeta.title}
        </Text>
        <Text style={werewolfStyles.centerMutedText}>{winnerMeta.subtitle}</Text>
      </View>

      <View style={werewolfStyles.card}>
        <Text style={werewolfStyles.sectionTitle}>全員の役職</Text>
        {state.players.map((player, index) => (
          <View
            key={player.id}
            style={[
              werewolfStyles.listRow,
              index === state.players.length - 1 && werewolfStyles.listRowLast,
            ]}
          >
            <View style={werewolfStyles.listRowLead}>
              <Text style={werewolfStyles.bodyText}>{player.name}</Text>
              <Text
                style={
                  player.alive ? werewolfStyles.statusTagAlive : werewolfStyles.statusTagEliminated
                }
              >
                {player.alive ? "生存" : "脱落"}
              </Text>
            </View>
            <View style={werewolfStyles.infoPill}>
              <Text style={werewolfStyles.infoPillText}>
                {WEREWOLF_ROLE_META[player.role].label}
              </Text>
            </View>
          </View>
        ))}
      </View>

      {state.dayLogs.length > 0 && (
        <View style={werewolfStyles.card}>
          <Text style={werewolfStyles.sectionTitle}>日ごとの経過</Text>
          {state.dayLogs.map((entry, index) => {
            const isFinalDay = index === state.dayLogs.length - 1;
            const victimName =
              entry.morningVictimId !== null
                ? (getPlayerById(state.players, entry.morningVictimId)?.name ?? "")
                : null;
            const executedName =
              entry.executedPlayerId !== null
                ? (getPlayerById(state.players, entry.executedPlayerId)?.name ?? "")
                : null;
            return (
              <View
                key={entry.day}
                style={[werewolfStyles.listRow, isFinalDay && werewolfStyles.listRowLast]}
              >
                <Text style={werewolfStyles.sectionTitle}>{entry.day}日目</Text>
                <View style={werewolfStyles.listRowLead}>
                  <Text style={werewolfStyles.mutedText}>
                    朝: {victimName ? `${victimName} が犠牲` : "犠牲なし"}
                  </Text>
                  <Text style={werewolfStyles.mutedText}>
                    投票: {getVoteLogText(executedName, isFinalDay)}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}

      <Pressable
        accessibilityRole="button"
        onPress={onPlayAgain}
        style={({ pressed }) => [
          werewolfStyles.primaryButton,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.primaryButtonText}>同じメンバーでもう一度</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        onPress={onBackToSetup}
        style={({ pressed }) => [
          werewolfStyles.secondaryButton,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.secondaryButtonText}>設定に戻る</Text>
      </Pressable>
    </ScrollView>
  );
}
