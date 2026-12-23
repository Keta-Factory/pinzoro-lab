import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { InviteQrCard } from "@/components/InviteQrCard";
import { getActiveRoundParentId } from "@/domain/games/activeRound";
import { getGameCatalogEntry } from "@/domain/games/catalog.data";
import {
  areChinchiroHandRateSettingsEqual,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  getMaxHandRateWarningLevel,
} from "@/domain/games/chinchiro/gameSettings";
import type { ChinchiroRateWarningLevel } from "@/domain/games/chinchiro/gameSettings.data";
import { buildChinchiroConfirmedHandsMap } from "@/features/games/chinchiro/confirmedHands";
import { OnlineActiveRoundSection } from "@/features/online/OnlineActiveRoundSection";
import { OnlineParticipantRoster } from "@/features/online/OnlineParticipantRoster";
import { IdlePlayingPanel, SelfStatusBanner } from "@/features/online/OnlineRoomPanels";
import {
  type OnlineRoundBlock,
  resolveOnlineNextApplyRoundNo,
} from "@/features/online/onlineRoomViewState";
import { useOnlineRoomSession } from "@/features/online/useOnlineRoomSession";
import { AddChipsModal } from "@/features/session/AddChipsModal";
import { ChinchiroSettingsEntryButton } from "@/features/session/ChinchiroSettingsEntryButton";
import { ChinchiroSettingsModal } from "@/features/session/ChinchiroSettingsModal";
import { confirmFinishSession } from "@/features/session/confirmFinishSession";
import { GameSwitcherModal } from "@/features/session/GameSwitcherModal";

interface OnlineRoomViewProps {
  readonly sessionId: string;
  readonly onExit: () => void;
}

function resolveStartButtonLabel(
  roundBlock: OnlineRoundBlock | null,
  participantCount: number,
  gameShortLabel: string,
): string {
  if (roundBlock?.reason === "insufficient_players") {
    return participantCount < 2
      ? "2人以上揃うと開始できます"
      : "参加可能メンバーが2人以上揃うと開始できます";
  }
  if (roundBlock?.reason === "fixed_bet_shortage") {
    return `基本ベット（${roundBlock.requiredBet}）以上のチップが必要です`;
  }
  return `${gameShortLabel}を開始する`;
}

function RoomTopActions({
  isHost,
  status,
  isMutating,
  settingsWarningLevel,
  hasPendingSettingsChange,
  onOpenSettingsModal,
  onOpenGameModal,
  onOpenAddModal,
  onExit,
}: {
  readonly isHost: boolean;
  readonly status: "waiting" | "playing" | "finished";
  readonly isMutating: boolean;
  readonly settingsWarningLevel: ChinchiroRateWarningLevel;
  readonly hasPendingSettingsChange: boolean;
  readonly onOpenSettingsModal: () => void;
  readonly onOpenGameModal: () => void;
  readonly onOpenAddModal: () => void;
  readonly onExit: () => void;
}) {
  return (
    <View style={styles.topActions}>
      {status !== "finished" && (
        <ChinchiroSettingsEntryButton
          warningLevel={settingsWarningLevel}
          hasPendingChange={hasPendingSettingsChange}
          onPress={onOpenSettingsModal}
        />
      )}
      {isHost && status !== "finished" && (
        <Pressable
          disabled={isMutating}
          style={[styles.switchButton, isMutating && styles.disabled]}
          onPress={onOpenGameModal}
        >
          <Text style={styles.switchText}>ゲーム切替</Text>
        </Pressable>
      )}
      {isHost && status === "playing" && (
        <Pressable
          disabled={isMutating}
          style={[styles.addChipsButton, isMutating && styles.disabled]}
          onPress={onOpenAddModal}
        >
          <Text style={styles.addChipsText}>＋チップ</Text>
        </Pressable>
      )}
      <Pressable style={styles.exitButton} onPress={onExit}>
        <Text style={styles.exitText}>退出</Text>
      </Pressable>
    </View>
  );
}

function resolveOnlineSettingsTimingPhase(
  status: "waiting" | "playing" | "finished",
  currentGameType: "chinchiro" | "blackjack",
  hasActiveUnsettledChinchiro: boolean,
): "before_start" | "in_round" | "between_rounds" | "other_game" {
  if (status === "waiting") return "before_start";
  if (currentGameType !== "chinchiro") return "other_game";
  return hasActiveUnsettledChinchiro ? "in_round" : "between_rounds";
}

function resolveOnlineSettingsViewState(room: ReturnType<typeof useOnlineRoomSession>) {
  const snapshot = room.snapshot;
  if (!snapshot) return null;
  const { status } = snapshot.session;
  const savedChinchiroRates =
    snapshot.session.settings.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
  const hasActiveUnsettledChinchiro =
    status === "playing" && room.activeRound?.gameType === "chinchiro" && !room.isSettled;
  const hasPendingSettingsChange =
    hasActiveUnsettledChinchiro &&
    room.activeChinchiroRates !== null &&
    !areChinchiroHandRateSettingsEqual(room.activeChinchiroRates, savedChinchiroRates);
  const nextApplyRoundNo = resolveOnlineNextApplyRoundNo({
    status,
    roundCount: snapshot.roundCount,
    activeRoundNo: room.activeRoundNo,
  });
  const activeRoundSettings =
    hasActiveUnsettledChinchiro && room.activeChinchiroRates
      ? { handRates: room.activeChinchiroRates, vitaFrequency: "none" as const }
      : null;
  const currentRoundNo = hasActiveUnsettledChinchiro
    ? (room.activeRoundNo ?? snapshot.roundCount + 1)
    : null;
  const parentId = room.activeRound
    ? getActiveRoundParentId(room.activeRound)
    : (room.activeLineup?.parentId ?? null);
  const displayRoundNo = snapshot.roundCount + (room.isSettled ? 0 : 1);
  return {
    savedChinchiroRates,
    hasPendingSettingsChange,
    settingsWarningLevel: getMaxHandRateWarningLevel(savedChinchiroRates),
    nextApplyRoundNo,
    settingsTimingPhase: resolveOnlineSettingsTimingPhase(
      status,
      room.currentGameType,
      hasActiveUnsettledChinchiro,
    ),
    activeRoundSettings,
    currentRoundNo,
    parentId,
    displayRoundNo,
  };
}

export function OnlineRoomView({ sessionId, onExit }: OnlineRoomViewProps) {
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [gameModalOpen, setGameModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const room = useOnlineRoomSession(sessionId);
  const settingsView = resolveOnlineSettingsViewState(room);

  if (!room.snapshot || !settingsView) {
    return (
      <View style={styles.centered}>
        <Text style={styles.statusText}>{room.error ?? "ルームを読み込み中..."}</Text>
        <Pressable style={styles.secondaryButton} onPress={onExit}>
          <Text style={styles.secondaryText}>戻る</Text>
        </Pressable>
      </View>
    );
  }

  const { snapshot } = room;
  const { status } = snapshot.session;
  const currentGame = getGameCatalogEntry(room.currentGameType);
  const startLabel = resolveStartButtonLabel(
    room.roundBlock,
    snapshot.participants.length,
    currentGame.shortLabel,
  );
  const startDisabled = room.roundBlock !== null || room.isMutating;
  const {
    savedChinchiroRates,
    hasPendingSettingsChange,
    settingsWarningLevel,
    nextApplyRoundNo,
    settingsTimingPhase,
    activeRoundSettings,
    currentRoundNo,
    parentId,
    displayRoundNo,
  } = settingsView;

  const handleFinishGame = () => {
    confirmFinishSession(() => void room.finishGame());
  };
  const confirmedHandsMap =
    status === "playing" && room.activeRound?.gameType === "chinchiro"
      ? buildChinchiroConfirmedHandsMap(room.activeRound.state)
      : undefined;

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.topBar}>
        <View style={styles.topInfo}>
          <Text style={styles.badge}>
            {currentGame.shortLabel} ・ {room.cycleNo}周目・
            {displayRoundNo}局目 ・ {status.toUpperCase()}
          </Text>
          {snapshot.session.inviteCode && (
            <Text style={styles.inviteCode}>招待コード：{snapshot.session.inviteCode}</Text>
          )}
        </View>
        <RoomTopActions
          isHost={room.isHost}
          status={status}
          isMutating={room.isMutating}
          settingsWarningLevel={settingsWarningLevel}
          hasPendingSettingsChange={hasPendingSettingsChange}
          onOpenSettingsModal={() => setSettingsModalOpen(true)}
          onOpenGameModal={() => setGameModalOpen(true)}
          onOpenAddModal={() => setAddModalOpen(true)}
          onExit={onExit}
        />
      </View>

      <View style={styles.eventBanner}>
        <Text style={styles.eventText}>{room.lastEventText}</Text>
        {hasPendingSettingsChange && (
          <Text style={styles.pendingSettingsText}>
            チンチロ設定の変更あり：次の第{nextApplyRoundNo}局から全員に適用されます
          </Text>
        )}
      </View>

      {status === "playing" && (
        <SelfStatusBanner
          status={room.selfTableStatus}
          baseBet={snapshot.session.settings.baseBet}
          isHost={room.isHost}
          isNextRoundBetShortage={room.selfNextRoundBetShortage}
          selfCurrentChips={room.selfParticipant?.currentChips}
        />
      )}

      {status === "waiting" && snapshot.session.inviteCode && (
        <InviteQrCard inviteCode={snapshot.session.inviteCode} />
      )}

      {status === "waiting" && room.isHost && (
        <Pressable
          disabled={startDisabled}
          onPress={() => void room.startGame()}
          style={[styles.primaryButton, startDisabled && styles.disabled]}
        >
          <Text style={styles.primaryText}>{startLabel}</Text>
        </Pressable>
      )}

      {status === "playing" && room.activeRound && (
        <OnlineActiveRoundSection
          activeRound={room.activeRound}
          activeRoundNo={room.activeRoundNo}
          participants={snapshot.participants}
          activePlayer={room.activePlayer}
          rollAttemptKey={room.rollAttemptKey}
          presentationFrequency={snapshot.session.settings.presentationFrequency}
          isHost={room.isHost}
          isSettled={room.isSettled}
          isSettling={room.isSettling}
          isMutating={room.isMutating}
          isMyTurn={room.isMyTurn}
          turnBannerGateStatus={room.turnBannerGateStatus}
          onAcknowledgeTurnBanner={room.acknowledgeTurnBanner}
          onNextRound={() => void room.nextRound()}
          onRequestRoll={room.requestChinchiroRoll}
          onCommitRoll={room.commitChinchiroRoll}
          onBlackjackAction={room.submitBlackjackAction}
          onFinishGame={handleFinishGame}
        />
      )}

      {status === "playing" && !room.activeRound && (
        <IdlePlayingPanel
          roundBlock={room.roundBlock}
          baseBet={snapshot.session.settings.baseBet}
          participants={snapshot.participants}
          currentGameType={room.currentGameType}
          hasActivePersistedLineup={room.activeLineup !== null}
          isHost={room.isHost}
          isMutating={room.isMutating}
          onNextRound={() => void room.nextRound()}
          onOpenAddChips={() => setAddModalOpen(true)}
          onContinueWithShortageSpectators={() => void room.continueWithShortageSpectators()}
          onFinishGame={handleFinishGame}
        />
      )}

      <OnlineParticipantRoster
        participants={snapshot.participants}
        activePlayerId={room.activePlayerId}
        parentId={parentId}
        activeLineup={room.activeLineup}
        shortageParticipantIds={room.shortageParticipantIds}
        baseBet={snapshot.session.settings.baseBet}
        shortageSpectatorIds={room.shortageSpectatorIds}
        confirmedHandsMap={confirmedHandsMap}
      />

      {room.error && <Text style={styles.errorText}>{room.error}</Text>}

      <AddChipsModal
        visible={addModalOpen}
        participants={snapshot.participants}
        onAddChips={(participantId, amount) => {
          void room.addChips(participantId, amount);
        }}
        onClose={() => setAddModalOpen(false)}
      />

      <GameSwitcherModal
        visible={gameModalOpen}
        currentGameType={room.currentGameType}
        onSelectGame={(gameType) => {
          void room.switchGame(gameType);
        }}
        onClose={() => setGameModalOpen(false)}
      />

      <ChinchiroSettingsModal
        visible={settingsModalOpen}
        savedSettings={{ handRates: savedChinchiroRates, vitaFrequency: "none" }}
        activeRoundSettings={activeRoundSettings}
        showVitaControl={false}
        readOnly={!room.isHost}
        busy={room.isMutating}
        timingPhase={settingsTimingPhase}
        applyFromRoundNo={nextApplyRoundNo}
        currentRoundNo={currentRoundNo}
        onSave={(next) => room.updateChinchiroRates(next.handRates)}
        onClose={() => setSettingsModalOpen(false)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 14,
  },
  statusText: {
    color: "#D1D5DB",
    fontSize: 14,
    textAlign: "center",
  },
  content: {
    padding: 16,
    gap: 14,
    paddingBottom: 40,
  },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  topInfo: {
    flex: 1,
  },
  topActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 6,
  },
  badge: {
    color: "#D4AF37",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1,
  },
  inviteCode: {
    color: "#F9FAFB",
    fontSize: 18,
    fontWeight: "900",
    letterSpacing: 2,
  },
  switchButton: {
    backgroundColor: "#1F2937",
    borderWidth: 1,
    borderColor: "#60A5FA",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  switchText: {
    color: "#93C5FD",
    fontSize: 12,
    fontWeight: "700",
  },
  addChipsButton: {
    backgroundColor: "#262338",
    borderWidth: 1,
    borderColor: "#D4AF37",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  addChipsText: {
    color: "#FACC15",
    fontSize: 12,
    fontWeight: "700",
  },
  exitButton: {
    backgroundColor: "#2E2E42",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  exitText: {
    color: "#D1D5DB",
    fontSize: 12,
    fontWeight: "700",
  },
  eventBanner: {
    backgroundColor: "#1E1E2E",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2E2E42",
    padding: 12,
    gap: 8,
  },
  eventText: {
    color: "#FACC15",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  pendingSettingsText: {
    color: "#FFE6AE",
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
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
  secondaryButton: {
    backgroundColor: "#2E2E42",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  secondaryText: {
    color: "#F9FAFB",
    fontSize: 14,
    fontWeight: "700",
  },
  errorText: {
    color: "#F87171",
    fontSize: 13,
  },
  disabled: {
    opacity: 0.5,
  },
});
