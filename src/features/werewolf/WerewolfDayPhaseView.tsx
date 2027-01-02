import { type ComponentRef, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  formatDiscussionRemaining,
  getAlivePlayers,
  getDiscussionRemainingSeconds,
  getPlayerById,
} from "@/domain/games/werewolf/selectors";
import type { WerewolfGameState, WerewolfPlayer } from "@/domain/games/werewolf/types";
import { werewolfStyles } from "@/features/werewolf/werewolfStyles.data";

type VoteSelection =
  | { readonly kind: "none" }
  | { readonly kind: "no_exile" }
  | { readonly kind: "player"; readonly playerId: string };

interface WerewolfDayPhaseViewProps {
  readonly state: WerewolfGameState;
  readonly nowMs: number;
  readonly onProceedFromMorning: () => void;
  readonly onStartTimer: () => void;
  readonly onPauseTimer: () => void;
  readonly onExtendTimer: () => void;
  readonly onOpenVote: () => void;
  readonly onReturnToDiscussion: () => void;
  readonly onConfirmVote: (targetPlayerId: string | null) => void;
  readonly onRequestExit: () => void;
}

function getVoteConfirmLabel(selection: VoteSelection, players: readonly WerewolfPlayer[]): string {
  if (selection.kind === "no_exile") {
    return "追放なしで確定する";
  }
  if (selection.kind === "player") {
    const targetName = getPlayerById(players, selection.playerId)?.name ?? "";
    return `${targetName} さんを追放して確定`;
  }
  return "追放する相手を選んでください";
}

function MorningSection({
  state,
  aliveCount,
  onProceed,
}: {
  readonly state: WerewolfGameState;
  readonly aliveCount: number;
  readonly onProceed: () => void;
}) {
  if (state.stage.phase !== "morning") {
    return null;
  }
  const victim =
    state.stage.morningVictimId !== null
      ? getPlayerById(state.players, state.stage.morningVictimId)
      : undefined;

  let morningHeadline = "昨夜の犠牲者はいませんでした";
  if (victim) {
    morningHeadline = `${victim.name} さんが犠牲になりました`;
  } else if (state.day === 1) {
    morningHeadline = "初日のため昨夜の襲撃はありませんでした";
  }

  return (
    <>
      <View style={werewolfStyles.accentCard}>
        <Text style={werewolfStyles.eyebrow}>MORNING REPORT</Text>
        <Text style={werewolfStyles.centerTitle}>{morningHeadline}</Text>
        <Text style={werewolfStyles.centerMutedText}>
          生存者 {aliveCount} / {state.players.length}人（役職はゲーム終了まで非公開）
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={onProceed}
        style={({ pressed }) => [
          werewolfStyles.primaryButton,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.primaryButtonText}>
          {state.stage.winner !== null ? "勝敗結果を見る" : "昼の議論へ進む"}
        </Text>
      </Pressable>
    </>
  );
}

function DiscussionSection({
  state,
  nowMs,
  alivePlayers,
  onStartTimer,
  onPauseTimer,
  onExtendTimer,
  onOpenVote,
}: {
  readonly state: WerewolfGameState;
  readonly nowMs: number;
  readonly alivePlayers: readonly WerewolfPlayer[];
  readonly onStartTimer: () => void;
  readonly onPauseTimer: () => void;
  readonly onExtendTimer: () => void;
  readonly onOpenVote: () => void;
}) {
  if (state.stage.phase !== "discussion") {
    return null;
  }
  const remainingSeconds = getDiscussionRemainingSeconds(state.stage.timer, nowMs);
  const timerRunning = state.stage.timer.status === "running" && remainingSeconds > 0;
  const canToggleTimer = remainingSeconds > 0;

  return (
    <>
      <View style={werewolfStyles.accentCard}>
        <Text style={werewolfStyles.eyebrow}>DISCUSSION TIMER</Text>
        <Text style={werewolfStyles.timerText} testID="werewolf-discussion-timer">
          {formatDiscussionRemaining(remainingSeconds)}
        </Text>
        <Text style={werewolfStyles.centerMutedText}>
          {remainingSeconds === 0
            ? "議論時間が終了しました。投票へ進んでください。"
            : "口頭で話し合い、怪しい人を見つけましょう。"}
        </Text>

        <View style={werewolfStyles.buttonRow}>
          <Pressable
            accessibilityRole="button"
            disabled={!canToggleTimer}
            onPress={timerRunning ? onPauseTimer : onStartTimer}
            style={({ pressed }) => [
              werewolfStyles.secondaryButton,
              werewolfStyles.flexButton,
              !canToggleTimer && werewolfStyles.buttonDisabled,
              pressed && werewolfStyles.buttonPressed,
            ]}
          >
            <Text style={werewolfStyles.secondaryButtonText}>
              {timerRunning ? "一時停止" : "開始"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onExtendTimer}
            style={({ pressed }) => [
              werewolfStyles.secondaryButton,
              werewolfStyles.flexButton,
              pressed && werewolfStyles.buttonPressed,
            ]}
          >
            <Text style={werewolfStyles.secondaryButtonText}>＋1分</Text>
          </Pressable>
        </View>
      </View>

      <View style={werewolfStyles.card}>
        <Text style={werewolfStyles.sectionTitle}>生存プレイヤー（{alivePlayers.length}人）</Text>
        <View style={werewolfStyles.pillWrapRow}>
          {alivePlayers.map((player) => (
            <View key={player.id} style={werewolfStyles.infoPill}>
              <Text style={werewolfStyles.infoPillText}>{player.name}</Text>
            </View>
          ))}
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={onOpenVote}
        style={({ pressed }) => [
          werewolfStyles.primaryButton,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.primaryButtonText}>投票へ進む</Text>
      </Pressable>
    </>
  );
}

function VoteSection({
  alivePlayers,
  players,
  onConfirmVote,
  onReturnToDiscussion,
}: {
  readonly alivePlayers: readonly WerewolfPlayer[];
  readonly players: readonly WerewolfPlayer[];
  readonly onConfirmVote: (targetPlayerId: string | null) => void;
  readonly onReturnToDiscussion: () => void;
}) {
  const [voteSelection, setVoteSelection] = useState<VoteSelection>({ kind: "none" });

  return (
    <>
      <View style={werewolfStyles.card}>
        <Text style={werewolfStyles.eyebrow}>DAY VOTE</Text>
        <Text style={werewolfStyles.title}>追放する人を選んでください</Text>
        <Text style={werewolfStyles.mutedText}>
          口頭と指差しで決定した追放先を1つ選び、下のボタンで確定します。
        </Text>
      </View>

      <View style={werewolfStyles.card}>
        {alivePlayers.map((player) => {
          const isSelected =
            voteSelection.kind === "player" && voteSelection.playerId === player.id;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              key={player.id}
              onPress={() => setVoteSelection({ kind: "player", playerId: player.id })}
              style={[
                werewolfStyles.optionButton,
                isSelected && werewolfStyles.optionButtonSelected,
              ]}
            >
              <Text
                style={[
                  werewolfStyles.optionButtonText,
                  isSelected && werewolfStyles.optionButtonTextSelected,
                ]}
              >
                {player.name}
              </Text>
              {isSelected && <Text style={werewolfStyles.optionCheckText}>選択中</Text>}
            </Pressable>
          );
        })}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: voteSelection.kind === "no_exile" }}
          onPress={() => setVoteSelection({ kind: "no_exile" })}
          style={[
            werewolfStyles.optionButton,
            voteSelection.kind === "no_exile" && werewolfStyles.optionButtonSelected,
          ]}
        >
          <Text
            style={[
              werewolfStyles.optionButtonText,
              voteSelection.kind === "no_exile" && werewolfStyles.optionButtonTextSelected,
            ]}
          >
            追放なし
          </Text>
          {voteSelection.kind === "no_exile" && (
            <Text style={werewolfStyles.optionCheckText}>選択中</Text>
          )}
        </Pressable>
      </View>

      <Pressable
        accessibilityRole="button"
        disabled={voteSelection.kind === "none"}
        onPress={() => {
          if (voteSelection.kind === "no_exile") {
            onConfirmVote(null);
          } else if (voteSelection.kind === "player") {
            onConfirmVote(voteSelection.playerId);
          }
        }}
        style={({ pressed }) => [
          werewolfStyles.primaryButton,
          voteSelection.kind === "none" && werewolfStyles.buttonDisabled,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.primaryButtonText}>
          {getVoteConfirmLabel(voteSelection, players)}
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        onPress={onReturnToDiscussion}
        style={({ pressed }) => [
          werewolfStyles.secondaryButton,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.secondaryButtonText}>議論に戻る（残り時間を保持）</Text>
      </Pressable>
    </>
  );
}

export function WerewolfDayPhaseView({
  state,
  nowMs,
  onProceedFromMorning,
  onStartTimer,
  onPauseTimer,
  onExtendTimer,
  onOpenVote,
  onReturnToDiscussion,
  onConfirmVote,
  onRequestExit,
}: WerewolfDayPhaseViewProps) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const stagePhase = state.stage.phase;

  useEffect(() => {
    if (stagePhase === "morning" || stagePhase === "discussion" || stagePhase === "vote") {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [stagePhase]);

  const alivePlayers = getAlivePlayers(state);
  let phaseLabel = `${state.day}日目の朝`;
  if (stagePhase === "discussion") {
    phaseLabel = `${state.day}日目の昼（議論）`;
  } else if (stagePhase === "vote") {
    phaseLabel = `${state.day}日目の投票`;
  }

  return (
    <ScrollView contentContainerStyle={werewolfStyles.scrollContent} ref={scrollRef}>
      <View style={werewolfStyles.topBar}>
        <Pressable onPress={onRequestExit} style={werewolfStyles.backButton}>
          <Text style={werewolfStyles.backButtonText}>終了</Text>
        </Pressable>
        <View style={werewolfStyles.phaseBadge}>
          <Text style={werewolfStyles.phaseBadgeText}>{phaseLabel}</Text>
        </View>
      </View>

      {stagePhase === "morning" && (
        <MorningSection
          aliveCount={alivePlayers.length}
          onProceed={onProceedFromMorning}
          state={state}
        />
      )}

      {stagePhase === "discussion" && (
        <DiscussionSection
          alivePlayers={alivePlayers}
          nowMs={nowMs}
          onExtendTimer={onExtendTimer}
          onOpenVote={onOpenVote}
          onPauseTimer={onPauseTimer}
          onStartTimer={onStartTimer}
          state={state}
        />
      )}

      {stagePhase === "vote" && (
        <VoteSection
          alivePlayers={alivePlayers}
          onConfirmVote={onConfirmVote}
          onReturnToDiscussion={onReturnToDiscussion}
          players={state.players}
        />
      )}
    </ScrollView>
  );
}
