import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import {
  getMaxWerewolfCount,
  getMissVotesToLose,
  getWerewolfRoleCounts,
  WEREWOLF_MAX_DISCUSSION_MINUTES,
  WEREWOLF_MAX_PLAYERS,
  WEREWOLF_MIN_DISCUSSION_MINUTES,
  WEREWOLF_MIN_PLAYERS,
  WEREWOLF_MIN_WEREWOLVES,
} from "@/domain/games/werewolf/setup";
import { werewolfStyles } from "@/features/werewolf/werewolfStyles.data";

const MAX_PLAYER_NAME_LENGTH = 20;

export interface WerewolfSeatDraft {
  readonly id: string;
  readonly name: string;
}

export interface WerewolfSetupDraft {
  readonly seats: readonly WerewolfSeatDraft[];
  readonly werewolfCount: number;
  readonly discussionMinutes: number;
}

interface WerewolfSetupViewProps {
  readonly draft: WerewolfSetupDraft;
  readonly errorMessage: string | null;
  readonly onChangePlayerCount: (nextCount: number) => void;
  readonly onChangeWerewolfCount: (nextCount: number) => void;
  readonly onChangeDiscussionMinutes: (nextMinutes: number) => void;
  readonly onChangePlayerName: (seatId: string, nextName: string) => void;
  readonly onStart: () => void;
  readonly onBack: () => void;
}

interface StepperRowProps {
  readonly label: string;
  readonly valueText: string;
  readonly canDecrement: boolean;
  readonly canIncrement: boolean;
  readonly decrementLabel: string;
  readonly incrementLabel: string;
  readonly onDecrement: () => void;
  readonly onIncrement: () => void;
}

function StepperRow({
  label,
  valueText,
  canDecrement,
  canIncrement,
  decrementLabel,
  incrementLabel,
  onDecrement,
  onIncrement,
}: StepperRowProps) {
  return (
    <View style={werewolfStyles.stepperRow}>
      <Text style={werewolfStyles.sectionTitle}>{label}</Text>
      <View style={werewolfStyles.stepperControls}>
        <Pressable
          accessibilityLabel={decrementLabel}
          accessibilityRole="button"
          disabled={!canDecrement}
          onPress={onDecrement}
          style={[
            werewolfStyles.stepperButton,
            !canDecrement && werewolfStyles.stepperButtonDisabled,
          ]}
        >
          <Text style={werewolfStyles.stepperButtonText}>−</Text>
        </Pressable>
        <Text style={werewolfStyles.stepperValue}>{valueText}</Text>
        <Pressable
          accessibilityLabel={incrementLabel}
          accessibilityRole="button"
          disabled={!canIncrement}
          onPress={onIncrement}
          style={[
            werewolfStyles.stepperButton,
            !canIncrement && werewolfStyles.stepperButtonDisabled,
          ]}
        >
          <Text style={werewolfStyles.stepperButtonText}>＋</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function WerewolfSetupView({
  draft,
  errorMessage,
  onChangePlayerCount,
  onChangeWerewolfCount,
  onChangeDiscussionMinutes,
  onChangePlayerName,
  onStart,
  onBack,
}: WerewolfSetupViewProps) {
  const playerCount = draft.seats.length;
  const maxWerewolves = getMaxWerewolfCount(playerCount);
  const roleCounts = getWerewolfRoleCounts(playerCount, draft.werewolfCount);
  const missVotesToLose = getMissVotesToLose(playerCount, draft.werewolfCount);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={werewolfStyles.safeArea}
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={werewolfStyles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={werewolfStyles.topBar}>
          <Pressable onPress={onBack} style={werewolfStyles.backButton}>
            <Text style={werewolfStyles.backButtonText}>← ホームへ</Text>
          </Pressable>
          <View style={werewolfStyles.phaseBadge}>
            <Text style={werewolfStyles.phaseBadgeText}>PARTY WEREWOLF</Text>
          </View>
        </View>

        <View>
          <Text style={werewolfStyles.eyebrow}>OFFLINE PASS &amp; PLAY</Text>
          <Text style={werewolfStyles.title}>対面人狼セットアップ</Text>
          <Text style={werewolfStyles.mutedText}>
            スマホ1台を回して司会なしで遊べます。チップや対戦履歴には影響しません。
          </Text>
        </View>

        <View style={werewolfStyles.card}>
          <StepperRow
            canDecrement={playerCount > WEREWOLF_MIN_PLAYERS}
            canIncrement={playerCount < WEREWOLF_MAX_PLAYERS}
            decrementLabel="参加人数を減らす"
            incrementLabel="参加人数を増やす"
            label="参加人数"
            onDecrement={() => onChangePlayerCount(playerCount - 1)}
            onIncrement={() => onChangePlayerCount(playerCount + 1)}
            valueText={`${playerCount}人`}
          />

          <StepperRow
            canDecrement={draft.werewolfCount > WEREWOLF_MIN_WEREWOLVES}
            canIncrement={draft.werewolfCount < maxWerewolves}
            decrementLabel="人狼の人数を減らす"
            incrementLabel="人狼の人数を増やす"
            label={`人狼の人数（上限 ${maxWerewolves}人）`}
            onDecrement={() => onChangeWerewolfCount(draft.werewolfCount - 1)}
            onIncrement={() => onChangeWerewolfCount(draft.werewolfCount + 1)}
            valueText={`${draft.werewolfCount}人`}
          />

          <View style={werewolfStyles.pillWrapRow}>
            <View style={werewolfStyles.infoPill}>
              <Text style={werewolfStyles.infoPillText}>人狼 {roleCounts.werewolf}人</Text>
            </View>
            <View style={werewolfStyles.infoPill}>
              <Text style={werewolfStyles.infoPillText}>占い師 {roleCounts.seer}人</Text>
            </View>
            <View style={werewolfStyles.infoPill}>
              <Text style={werewolfStyles.infoPillText}>村人 {roleCounts.villager}人</Text>
            </View>
          </View>

          <View style={werewolfStyles.calloutBox}>
            <Text style={werewolfStyles.calloutValue}>
              投票を {missVotesToLose} 回外すと負ける目安
            </Text>
            <Text style={werewolfStyles.mutedText}>
              初日の夜は襲撃なし。占い師は初日の夜から占えます。
            </Text>
          </View>

          <StepperRow
            canDecrement={draft.discussionMinutes > WEREWOLF_MIN_DISCUSSION_MINUTES}
            canIncrement={draft.discussionMinutes < WEREWOLF_MAX_DISCUSSION_MINUTES}
            decrementLabel="議論時間を減らす"
            incrementLabel="議論時間を増やす"
            label="議論時間"
            onDecrement={() => onChangeDiscussionMinutes(draft.discussionMinutes - 1)}
            onIncrement={() => onChangeDiscussionMinutes(draft.discussionMinutes + 1)}
            valueText={`${draft.discussionMinutes}分`}
          />
        </View>

        <View style={werewolfStyles.card}>
          <Text style={werewolfStyles.sectionTitle}>プレイヤー名（任意・空欄は自動補完）</Text>
          {draft.seats.map((seat, index) => (
            <View key={seat.id} style={werewolfStyles.inputRow}>
              <Text style={werewolfStyles.seatIndex}>{index + 1}</Text>
              <TextInput
                accessibilityLabel={`プレイヤー${index + 1}の名前`}
                maxLength={MAX_PLAYER_NAME_LENGTH}
                onChangeText={(nextValue) => onChangePlayerName(seat.id, nextValue)}
                placeholder={`プレイヤー${index + 1}`}
                placeholderTextColor={CASINO_THEME.dimText}
                style={werewolfStyles.textInput}
                value={seat.name}
              />
            </View>
          ))}
        </View>

        {errorMessage !== null && (
          <View style={werewolfStyles.errorBox}>
            <Text style={werewolfStyles.errorText}>{errorMessage}</Text>
          </View>
        )}

        <Pressable
          accessibilityRole="button"
          onPress={onStart}
          style={({ pressed }) => [
            werewolfStyles.primaryButton,
            pressed && werewolfStyles.buttonPressed,
          ]}
        >
          <Text style={werewolfStyles.primaryButtonText}>ゲームを開始する</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
