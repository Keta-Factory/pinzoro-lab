import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ParticipantTableStatus } from "@/domain/session/participation";
import type { OnlineRoundBlock } from "@/features/online/onlineRoomViewState";
import { formatContinueWithShortageSpectatorsLabel } from "@/features/session/shortageSpectateLabel";
import type { ParticipantRecord } from "@/infrastructure/db/mappers";

function formatSpectatorBannerBody(
  selfCurrentChips: number | undefined,
  baseBet: number,
  isHost: boolean,
): string {
  if (selfCurrentChips !== undefined && selfCurrentChips > 0) {
    return isHost
      ? `所持チップが基本ベット（${baseBet}）未満のため観戦モードになっています。上部の『＋チップ』から基本ベット（${baseBet}）以上に補充すると、次の局から自動で復帰します。`
      : `所持チップが基本ベット（${baseBet}）未満のため観戦モードになっています。ホストに基本ベット（${baseBet}）以上へ補充してもらうと、次の局から自動で復帰します。`;
  }
  return isHost
    ? "所持チップが0以下のため観戦モードになっています。上部の『＋チップ』から補充すると、次の局から自動で復帰します。"
    : "所持チップが0以下のため観戦モードになっています。ホストにチップを補充してもらうと、次の局から自動で復帰します。";
}

export function SelfStatusBanner({
  status,
  baseBet,
  isHost,
  isNextRoundBetShortage,
  selfCurrentChips,
}: {
  readonly status: ParticipantTableStatus | null;
  readonly baseBet: number;
  readonly isHost: boolean;
  readonly isNextRoundBetShortage: boolean;
  readonly selfCurrentChips: number | undefined;
}) {
  if (status === "spectating") {
    return (
      <View style={[styles.statusBanner, styles.spectatorBanner]}>
        <Text style={styles.spectatorBannerTitle}>観戦中（この局には参加できません）</Text>
        <Text style={styles.spectatorBannerBody}>
          {formatSpectatorBannerBody(selfCurrentChips, baseBet, isHost)}
        </Text>
      </View>
    );
  }
  if (status === "pending_return") {
    return (
      <View
        style={[
          styles.statusBanner,
          isNextRoundBetShortage ? styles.shortageBanner : styles.pendingBanner,
        ]}
      >
        <Text
          style={isNextRoundBetShortage ? styles.shortageBannerTitle : styles.pendingBannerTitle}
        >
          {isNextRoundBetShortage ? "次局復帰にチップ不足の見込み" : "次局から自動復帰予定"}
        </Text>
        <Text style={isNextRoundBetShortage ? styles.shortageBannerBody : styles.pendingBannerBody}>
          {isNextRoundBetShortage
            ? `現在の残高では次局の基本ベット（${baseBet}）に不足する見込みです（進行中局の精算結果により変わる場合があります）。追加で補充すると次の局から参加できます。`
            : "チップが補充されました。進行中の局が終わると、次の局から自動で参加します。"}
        </Text>
      </View>
    );
  }
  if (status === "bet_shortage") {
    return (
      <View style={[styles.statusBanner, styles.shortageBanner]}>
        <Text style={styles.shortageBannerTitle}>基本ベット（{baseBet}）未満のため待機中</Text>
        <Text style={styles.shortageBannerBody}>
          所持チップが基本ベットに足りていません。チップ補充または観戦にして続行後に次の局を開始できます。
        </Text>
      </View>
    );
  }
  return null;
}

function BlockedPlayingCard({
  roundBlock,
  baseBet,
  participants,
  isHost,
  isMutating,
  onOpenAddChips,
  onContinueWithShortageSpectators,
  onFinishGame,
}: {
  readonly roundBlock: OnlineRoundBlock;
  readonly baseBet: number;
  readonly participants: readonly ParticipantRecord[];
  readonly isHost: boolean;
  readonly isMutating: boolean;
  readonly onOpenAddChips: () => void;
  readonly onContinueWithShortageSpectators: () => void;
  readonly onFinishGame: () => void;
}) {
  const isShortage = roundBlock.reason === "fixed_bet_shortage";
  const continuationLineup = isShortage ? roundBlock.continuationLineup : null;
  const shortageNames = isShortage
    ? roundBlock.shortageParticipantIds
        .map((id) => participants.find((p) => p.id === id)?.displayName ?? "参加者")
        .join("・")
    : "";

  return (
    <View style={styles.eventBanner}>
      <Text style={styles.blockTitle}>
        {isShortage ? "基本ベット不足のため待機中" : "参加可能メンバーが2名未満のため待機中"}
      </Text>
      <Text style={styles.statusText}>
        {isShortage
          ? `${shortageNames} の所持チップが基本ベット（${roundBlock.requiredBet}）未満です。`
          : `基本ベット（${baseBet}）以上の参加者が2名以上揃うと次の局を開始できます。`}
      </Text>
      {isHost ? (
        <View style={styles.blockActions}>
          <Pressable
            disabled={isMutating}
            style={[styles.primaryButton, isMutating && styles.disabled]}
            onPress={onOpenAddChips}
          >
            <Text style={styles.primaryText}>＋チップ</Text>
          </Pressable>
          {isShortage && continuationLineup !== null && (
            <Pressable
              disabled={isMutating}
              style={[styles.continueButton, isMutating && styles.disabled]}
              onPress={onContinueWithShortageSpectators}
            >
              <Text style={styles.continueText}>
                {formatContinueWithShortageSpectatorsLabel({
                  shortageParticipantIds: roundBlock.shortageParticipantIds,
                  participants,
                  continuingPlayerCount: 1 + continuationLineup.childIds.length,
                })}
              </Text>
            </Pressable>
          )}
          <Pressable
            disabled={isMutating}
            style={[styles.finishButton, isMutating && styles.disabled]}
            onPress={onFinishGame}
          >
            <Text style={styles.finishText}>終了</Text>
          </Pressable>
        </View>
      ) : (
        <Text style={styles.statusText}>
          {isShortage && continuationLineup !== null
            ? "ホストがチップ補充・観戦にして続行・終了のいずれかを選択するのを待機中..."
            : "ホストがチップ補充または終了を選択するのを待機中..."}
        </Text>
      )}
    </View>
  );
}

function resolveIdleActionLabel(
  currentGameType: "chinchiro" | "blackjack",
  isInterruptedBlackjack: boolean,
): string {
  if (isInterruptedBlackjack) return "進行中の局を配り直す";
  if (currentGameType === "blackjack") return "カードを配って開始する";
  return "次の局を開始する";
}

function resolveIdleWaitingText(
  currentGameType: "chinchiro" | "blackjack",
  isInterruptedBlackjack: boolean,
): string {
  if (isInterruptedBlackjack) return "進行中のブラックジャック局を再同期・再配札待機中...";
  if (currentGameType === "blackjack") return "ホストがカードを配るのを待機中...";
  return "ホストが次の局を開始するのを待機中...";
}

export function IdlePlayingPanel({
  roundBlock,
  baseBet,
  participants,
  currentGameType,
  hasActivePersistedLineup,
  isHost,
  isMutating,
  onNextRound,
  onOpenAddChips,
  onContinueWithShortageSpectators,
  onFinishGame,
}: {
  readonly roundBlock: OnlineRoundBlock | null;
  readonly baseBet: number;
  readonly participants: readonly ParticipantRecord[];
  readonly currentGameType: "chinchiro" | "blackjack";
  readonly hasActivePersistedLineup: boolean;
  readonly isHost: boolean;
  readonly isMutating: boolean;
  readonly onNextRound: () => void;
  readonly onOpenAddChips: () => void;
  readonly onContinueWithShortageSpectators: () => void;
  readonly onFinishGame: () => void;
}) {
  const isInterruptedBlackjack = currentGameType === "blackjack" && hasActivePersistedLineup;

  if (roundBlock && !isInterruptedBlackjack) {
    return (
      <BlockedPlayingCard
        roundBlock={roundBlock}
        baseBet={baseBet}
        participants={participants}
        isHost={isHost}
        isMutating={isMutating}
        onOpenAddChips={onOpenAddChips}
        onContinueWithShortageSpectators={onContinueWithShortageSpectators}
        onFinishGame={onFinishGame}
      />
    );
  }

  return (
    <View style={styles.eventBanner}>
      {isHost ? (
        <View style={styles.blockActions}>
          {isInterruptedBlackjack && (
            <Text style={styles.statusText}>
              再読込により進行中のブラックジャック手札がリセットされました。同じ編成のままこの局を配り直せます。
            </Text>
          )}
          <Pressable
            disabled={isMutating}
            style={[styles.primaryButton, isMutating && styles.disabled]}
            onPress={onNextRound}
          >
            <Text style={styles.primaryText}>
              {resolveIdleActionLabel(currentGameType, isInterruptedBlackjack)}
            </Text>
          </Pressable>
          <Pressable
            disabled={isMutating}
            style={[styles.finishButton, isMutating && styles.disabled]}
            onPress={onFinishGame}
          >
            <Text style={styles.finishText}>終了</Text>
          </Pressable>
        </View>
      ) : (
        <Text style={styles.statusText}>
          {resolveIdleWaitingText(currentGameType, isInterruptedBlackjack)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  statusText: {
    color: "#D1D5DB",
    fontSize: 14,
    textAlign: "center",
  },
  eventBanner: {
    backgroundColor: "#1E1E2E",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2E2E42",
    padding: 12,
    gap: 8,
  },
  blockTitle: {
    color: "#F9FAFB",
    fontSize: 15,
    fontWeight: "800",
    textAlign: "center",
  },
  blockActions: {
    gap: 8,
    marginTop: 4,
  },
  statusBanner: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  spectatorBanner: {
    backgroundColor: "#1F2937",
    borderColor: "#6B7280",
  },
  spectatorBannerTitle: {
    color: "#F3F4F6",
    fontSize: 13,
    fontWeight: "800",
  },
  spectatorBannerBody: {
    color: "#D1D5DB",
    fontSize: 12,
    lineHeight: 18,
  },
  pendingBanner: {
    backgroundColor: "#064E3B",
    borderColor: "#34D399",
  },
  pendingBannerTitle: {
    color: "#A7F3D0",
    fontSize: 13,
    fontWeight: "800",
  },
  pendingBannerBody: {
    color: "#D1FAE5",
    fontSize: 12,
    lineHeight: 18,
  },
  shortageBanner: {
    backgroundColor: "#450A0A",
    borderColor: "#F87171",
  },
  shortageBannerTitle: {
    color: "#FECACA",
    fontSize: 13,
    fontWeight: "800",
  },
  shortageBannerBody: {
    color: "#FEE2E2",
    fontSize: 12,
    lineHeight: 18,
  },
  primaryButton: {
    backgroundColor: "#D4AF37",
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
  },
  primaryText: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "800",
  },
  continueButton: {
    backgroundColor: "#1F2937",
    borderWidth: 1,
    borderColor: "#60A5FA",
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: "center",
  },
  continueText: {
    color: "#93C5FD",
    fontSize: 14,
    fontWeight: "800",
    textAlign: "center",
  },
  finishButton: {
    backgroundColor: "#2E2E42",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  finishText: {
    color: "#F87171",
    fontSize: 14,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.5,
  },
});
