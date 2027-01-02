import { type ComponentRef, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  getCurrentNightActor,
  getCurrentNightChoice,
  getNightActionCandidates,
  getNightActionKind,
  getPlayerById,
} from "@/domain/games/werewolf/selectors";
import type {
  NightSession,
  NightSubmittedChoice,
  WerewolfGameState,
  WerewolfNightActionKind,
  WerewolfPlayer,
} from "@/domain/games/werewolf/types";
import { WEREWOLF_ROLE_META } from "@/features/werewolf/werewolfLabels.data";
import { werewolfStyles } from "@/features/werewolf/werewolfStyles.data";

const RESULT_CLOSE_GUARD_MS = 350;

interface WerewolfNightPhaseViewProps {
  readonly state: WerewolfGameState;
  readonly onOpenTurn: () => void;
  readonly onSubmitTarget: (targetPlayerId: string) => void;
  readonly onCompleteTurn: () => void;
  readonly onRequestExit: () => void;
}

function getActionCopy(actionKind: WerewolfNightActionKind): {
  readonly heading: string;
  readonly description: string;
} {
  switch (actionKind) {
    case "seer_inspect":
      return {
        heading: "今夜占う人を選んでください",
        description: "選んだ相手が人狼かどうか、その場で確認できます。",
      };
    case "werewolf_attack":
      return {
        heading: "今夜襲撃する人を選んでください",
        description: "人狼が複数いる場合、最後に操作した人狼の選択で決まります。",
      };
    case "werewolf_first_night_dummy":
      return {
        heading: "今夜は襲撃がありません",
        description: "周囲に役職が分からないよう、気になる相手を1人選んでください。",
      };
    case "villager_dummy":
      return {
        heading: "怪しいと思う人を選んでください",
        description: "この選択はゲームの勝敗に影響しません。",
      };
  }
}

function hasRemainingWerewolfAfterCurrent(
  night: NightSession,
  players: readonly WerewolfPlayer[],
): boolean {
  const remainingIds = night.queuePlayerIds.slice(night.currentIndex + 1);
  return remainingIds.some((playerId) => getPlayerById(players, playerId)?.role === "werewolf");
}

function NightProposalsBox({
  night,
  players,
}: {
  readonly night: NightSession;
  readonly players: readonly WerewolfPlayer[];
}) {
  if (night.werewolfProposals.length === 0) {
    return null;
  }
  return (
    <View style={werewolfStyles.calloutBox}>
      <Text style={werewolfStyles.sectionTitle}>先に選んだ仲間の希望</Text>
      {night.werewolfProposals.map((proposal) => {
        const werewolfName = getPlayerById(players, proposal.werewolfId)?.name ?? "";
        const targetName = getPlayerById(players, proposal.targetId)?.name ?? "";
        return (
          <Text key={proposal.werewolfId} style={werewolfStyles.bodyText}>
            {werewolfName} → {targetName}
          </Text>
        );
      })}
    </View>
  );
}

function NightActionSection({
  actor,
  actionKind,
  candidates,
  night,
  players,
  onSubmitTarget,
}: {
  readonly actor: WerewolfPlayer;
  readonly actionKind: WerewolfNightActionKind;
  readonly candidates: readonly WerewolfPlayer[];
  readonly night: NightSession;
  readonly players: readonly WerewolfPlayer[];
  readonly onSubmitTarget: (targetPlayerId: string) => void;
}) {
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const roleMeta = WEREWOLF_ROLE_META[actor.role];
  const actionCopy = getActionCopy(actionKind);
  const isValidSelection =
    selectedTargetId !== null && candidates.some((candidate) => candidate.id === selectedTargetId);

  return (
    <>
      <View style={werewolfStyles.card}>
        <Text style={werewolfStyles.eyebrow}>
          {actor.name} ・ {roleMeta.label}
        </Text>
        <Text style={werewolfStyles.title}>{actionCopy.heading}</Text>
        <Text style={werewolfStyles.mutedText}>{actionCopy.description}</Text>
        {actionKind === "werewolf_attack" && <NightProposalsBox night={night} players={players} />}
      </View>

      <View style={werewolfStyles.card}>
        {candidates.map((candidate) => {
          const isSelected = selectedTargetId === candidate.id;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              key={candidate.id}
              onPress={() => setSelectedTargetId(candidate.id)}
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
                {candidate.name}
              </Text>
              {isSelected && <Text style={werewolfStyles.optionCheckText}>選択中</Text>}
            </Pressable>
          );
        })}
      </View>

      <Pressable
        accessibilityRole="button"
        disabled={!isValidSelection}
        onPress={() => {
          if (isValidSelection && selectedTargetId !== null) {
            onSubmitTarget(selectedTargetId);
          }
        }}
        style={({ pressed }) => [
          werewolfStyles.primaryButton,
          !isValidSelection && werewolfStyles.buttonDisabled,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.primaryButtonText}>この相手に決定する</Text>
      </Pressable>
    </>
  );
}

function NightResultSection({
  actor,
  choice,
  hasLaterWerewolf,
  players,
  onCompleteTurn,
}: {
  readonly actor: WerewolfPlayer;
  readonly choice: NightSubmittedChoice;
  readonly hasLaterWerewolf: boolean;
  readonly players: readonly WerewolfPlayer[];
  readonly onCompleteTurn: () => void;
}) {
  const [closeLocked, setCloseLocked] = useState(true);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setCloseLocked(false);
    }, RESULT_CLOSE_GUARD_MS);
    return () => clearTimeout(timeoutId);
  }, []);

  const targetName = getPlayerById(players, choice.targetId)?.name ?? "";

  let cardContent = (
    <View style={werewolfStyles.accentCard}>
      <Text style={werewolfStyles.eyebrow}>操作完了</Text>
      <Text style={werewolfStyles.highlightName}>{targetName}</Text>
      <Text style={werewolfStyles.centerTitle}>さんを選択しました</Text>
      <Text style={werewolfStyles.centerMutedText}>
        {actor.role === "werewolf"
          ? "初日の夜は襲撃がありません。画面を閉じて次の人へ渡してください。"
          : "選択を記録しました。画面を閉じて次の人へ渡してください。"}
      </Text>
    </View>
  );

  if (choice.kind === "seer_inspect") {
    cardContent = (
      <View style={werewolfStyles.accentCard}>
        <Text style={werewolfStyles.eyebrow}>占い結果</Text>
        <Text style={werewolfStyles.centerTitle}>{targetName} さんは</Text>
        <Text style={choice.isWerewolf ? werewolfStyles.dangerText : werewolfStyles.safeText}>
          {choice.isWerewolf ? "人狼です" : "人狼ではありません"}
        </Text>
        <Text style={werewolfStyles.centerMutedText}>
          決定済みのため選び直せません。画面を閉じて次の人へ渡してください。
        </Text>
      </View>
    );
  } else if (choice.kind === "werewolf_attack") {
    cardContent = (
      <View style={werewolfStyles.accentCard}>
        <Text style={werewolfStyles.eyebrow}>
          {hasLaterWerewolf ? "襲撃希望を記録" : "襲撃先を決定"}
        </Text>
        <Text style={werewolfStyles.highlightName}>{targetName}</Text>
        <Text style={werewolfStyles.centerTitle}>さんを選択しました</Text>
        <Text style={werewolfStyles.centerMutedText}>
          {hasLaterWerewolf
            ? "後ろに控える仲間の人狼が上書きしなければ、この相手を襲撃します。"
            : "決定済みのため選び直せません。画面を閉じて次の人へ渡してください。"}
        </Text>
      </View>
    );
  }

  return (
    <>
      {cardContent}
      <Pressable
        accessibilityRole="button"
        disabled={closeLocked}
        onPress={onCompleteTurn}
        style={({ pressed }) => [
          werewolfStyles.primaryButton,
          closeLocked && werewolfStyles.buttonDisabled,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.primaryButtonText}>完了して画面を閉じる</Text>
      </Pressable>
    </>
  );
}

export function WerewolfNightPhaseView({
  state,
  onOpenTurn,
  onSubmitTarget,
  onCompleteTurn,
  onRequestExit,
}: WerewolfNightPhaseViewProps) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const night = state.stage.phase === "night" ? state.stage.night : null;
  const actor = getCurrentNightActor(state);
  const scrollKey = `${actor?.id ?? ""}:${night?.screen ?? ""}`;

  useEffect(() => {
    if (scrollKey.length > 1) {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [scrollKey]);

  if (!night || !actor) {
    return null;
  }

  const actionKind = getNightActionKind(state, actor.id);
  const candidates = getNightActionCandidates(state, actor.id);
  const submittedChoice = getCurrentNightChoice(state);

  return (
    <ScrollView contentContainerStyle={werewolfStyles.scrollContent} ref={scrollRef}>
      <View style={werewolfStyles.topBar}>
        <Pressable onPress={onRequestExit} style={werewolfStyles.backButton}>
          <Text style={werewolfStyles.backButtonText}>終了</Text>
        </Pressable>
        <View style={werewolfStyles.phaseBadge}>
          <Text style={werewolfStyles.phaseBadgeText}>
            {state.day}日目の夜 {night.currentIndex + 1} / {night.queuePlayerIds.length}
          </Text>
        </View>
      </View>

      {night.screen === "handoff" && (
        <>
          <View style={werewolfStyles.accentCard}>
            <Text style={werewolfStyles.eyebrow}>PASS DEVICE</Text>
            <Text style={werewolfStyles.highlightName}>{actor.name}</Text>
            <Text style={werewolfStyles.centerTitle}>さんに渡してください</Text>
            <Text style={werewolfStyles.centerMutedText}>
              他の人から画面が見えないことを確認してから、夜の画面を開いてください。
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={onOpenTurn}
            style={({ pressed }) => [
              werewolfStyles.primaryButton,
              pressed && werewolfStyles.buttonPressed,
            ]}
          >
            <Text style={werewolfStyles.primaryButtonText}>夜の画面を開く</Text>
          </Pressable>
        </>
      )}

      {night.screen === "action" && actionKind !== null && (
        <NightActionSection
          actionKind={actionKind}
          actor={actor}
          candidates={candidates}
          key={actor.id}
          night={night}
          onSubmitTarget={onSubmitTarget}
          players={state.players}
        />
      )}

      {night.screen === "result" && submittedChoice !== null && (
        <NightResultSection
          actor={actor}
          choice={submittedChoice}
          hasLaterWerewolf={hasRemainingWerewolfAfterCurrent(night, state.players)}
          key={actor.id}
          onCompleteTurn={onCompleteTurn}
          players={state.players}
        />
      )}
    </ScrollView>
  );
}
