import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { getCurrentRolePlayer, getFellowWerewolves } from "@/domain/games/werewolf/selectors";
import type { WerewolfGameState } from "@/domain/games/werewolf/types";
import { WEREWOLF_ROLE_META } from "@/features/werewolf/werewolfLabels.data";
import { werewolfStyles } from "@/features/werewolf/werewolfStyles.data";

const ACKNOWLEDGE_GUARD_MS = 350;

interface WerewolfRolePhaseViewProps {
  readonly state: WerewolfGameState;
  readonly onReveal: () => void;
  readonly onAcknowledge: () => void;
  readonly onRequestExit: () => void;
}

export function WerewolfRolePhaseView({
  state,
  onReveal,
  onAcknowledge,
  onRequestExit,
}: WerewolfRolePhaseViewProps) {
  const isRevealing = state.stage.phase === "role_reveal";
  const [acknowledgeLocked, setAcknowledgeLocked] = useState(false);

  useEffect(() => {
    if (!isRevealing) {
      setAcknowledgeLocked(false);
      return;
    }
    setAcknowledgeLocked(true);
    const timeoutId = setTimeout(() => {
      setAcknowledgeLocked(false);
    }, ACKNOWLEDGE_GUARD_MS);
    return () => clearTimeout(timeoutId);
  }, [isRevealing]);

  const player = getCurrentRolePlayer(state);
  if (!player) {
    return null;
  }

  const currentNumber =
    state.stage.phase === "role_handoff" || state.stage.phase === "role_reveal"
      ? state.stage.playerIndex + 1
      : 1;
  const roleMeta = WEREWOLF_ROLE_META[player.role];
  const fellowWerewolves = isRevealing ? getFellowWerewolves(state.players, player.id) : [];

  return (
    <ScrollView contentContainerStyle={werewolfStyles.scrollContent}>
      <View style={werewolfStyles.topBar}>
        <Pressable onPress={onRequestExit} style={werewolfStyles.backButton}>
          <Text style={werewolfStyles.backButtonText}>終了</Text>
        </Pressable>
        <View style={werewolfStyles.phaseBadge}>
          <Text style={werewolfStyles.phaseBadgeText}>
            役職確認 {currentNumber} / {state.players.length}
          </Text>
        </View>
      </View>

      {!isRevealing ? (
        <View style={werewolfStyles.accentCard}>
          <Text style={werewolfStyles.eyebrow}>PASS DEVICE</Text>
          <Text style={werewolfStyles.highlightName}>{player.name}</Text>
          <Text style={werewolfStyles.centerTitle}>さんに渡してください</Text>
          <Text style={werewolfStyles.centerMutedText}>
            他の人から画面が見えないことを確認してから、下のボタンを押してください。
          </Text>
        </View>
      ) : (
        <View style={werewolfStyles.accentCard}>
          <Text style={werewolfStyles.eyebrow}>{roleMeta.teamLabel}</Text>
          <Text style={werewolfStyles.mutedText}>{player.name} さんの役職</Text>
          <Text style={werewolfStyles.highlightName}>{roleMeta.label}</Text>
          <Text style={werewolfStyles.centerMutedText}>{roleMeta.summary}</Text>

          {player.role === "werewolf" && (
            <View style={werewolfStyles.calloutBox}>
              <Text style={werewolfStyles.sectionTitle}>仲間の人狼</Text>
              <Text style={werewolfStyles.bodyText}>
                {fellowWerewolves.length > 0
                  ? fellowWerewolves.map((fellow) => fellow.name).join("・")
                  : "あなた1人が人狼です"}
              </Text>
            </View>
          )}
        </View>
      )}

      <Pressable
        accessibilityRole="button"
        disabled={isRevealing && acknowledgeLocked}
        onPress={isRevealing ? onAcknowledge : onReveal}
        style={({ pressed }) => [
          werewolfStyles.primaryButton,
          isRevealing && acknowledgeLocked && werewolfStyles.buttonDisabled,
          pressed && werewolfStyles.buttonPressed,
        ]}
      >
        <Text style={werewolfStyles.primaryButtonText}>
          {isRevealing ? "確認した（画面を閉じる）" : "自分の役職を見る"}
        </Text>
      </Pressable>
    </ScrollView>
  );
}
