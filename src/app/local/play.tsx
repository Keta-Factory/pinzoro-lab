import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CASINO_THEME } from "@/components/casino/theme.data";
import {
  type ActiveRound,
  getActiveRoundChipDeltas,
  getActiveRoundParentId,
  getActiveRoundTurnPlayerId,
  isActiveRoundSettled,
} from "@/domain/games/activeRound";
import { getGameCatalogEntry } from "@/domain/games/catalog.data";
import {
  areChinchiroMatchSettingsEqual,
  getMaxHandRateWarningLevel,
} from "@/domain/games/chinchiro/gameSettings";
import {
  findDefaultBetShortageChildIds,
  findRejoinChoiceCandidateIds,
  planNextRound,
} from "@/domain/session/participation";
import type { SessionState } from "@/domain/session/session";
import { buildChinchiroConfirmedHandsMap } from "@/features/games/chinchiro/confirmedHands";
import { claimInitialLocalTableE2eRng } from "@/features/games/chinchiro/renderers/slot/e2eSlotRng";
import { AddChipsModal } from "@/features/session/AddChipsModal";
import { ChinchiroSettingsEntryButton } from "@/features/session/ChinchiroSettingsEntryButton";
import { ChinchiroSettingsModal } from "@/features/session/ChinchiroSettingsModal";
import { confirmFinishSession } from "@/features/session/confirmFinishSession";
import { GameSwitcherModal } from "@/features/session/GameSwitcherModal";
import { LocalCasualPlayView } from "@/features/session/LocalCasualPlayView";
import { ActiveGameStageSection, MemberRosterSection } from "@/features/session/LocalPlaySections";
import { useLocalSession } from "@/features/session/LocalSessionContext";
import { extractLocalChinchiroSettings } from "@/features/session/localChinchiroSettings";
import type {
  LocalBetPhase,
  LocalRoundBlock,
  LocalSessionConfig,
} from "@/features/session/localSessionReducer";
import { SpectatorRejoinChoiceCard } from "@/features/session/SpectatorRejoinChoiceCard";

function resolveTurnIds(
  betPhase: LocalBetPhase | null,
  activeRound: ActiveRound | null,
): {
  readonly parentId: string;
  readonly activeBetChildId: string | null;
  readonly activePlayerId: string | null;
} {
  if (betPhase) {
    const activeBetChildId = betPhase.childIds[betPhase.activeChildIndex] ?? null;
    return {
      parentId: betPhase.parentId,
      activeBetChildId,
      activePlayerId: activeBetChildId,
    };
  }
  if (activeRound) {
    return {
      parentId: getActiveRoundParentId(activeRound),
      activeBetChildId: null,
      activePlayerId: getActiveRoundTurnPlayerId(activeRound),
    };
  }
  return { parentId: "", activeBetChildId: null, activePlayerId: null };
}

function resolvePausedCycleNo(input: {
  readonly session: SessionState;
  readonly config: LocalSessionConfig;
  readonly roundBlock: LocalRoundBlock | null;
  readonly shortageSpectatorIds: readonly string[];
  readonly lastRoundRecord: SessionState["rounds"][number] | null;
}): number {
  if (
    input.roundBlock?.reason === "fixed_bet_shortage" &&
    input.roundBlock.continuationLineup !== null
  ) {
    return input.roundBlock.continuationLineup.cycleNo;
  }
  const isFixedBet = input.config.gameType === "blackjack";
  const plan = planNextRound({
    participants: input.session.participants,
    lastRound: input.lastRoundRecord
      ? {
          parentParticipantId: input.lastRoundRecord.parentParticipantId,
          cycleNo: input.lastRoundRecord.cycleNo,
        }
      : null,
    betMode: isFixedBet ? "fixed" : "custom",
    baseBet: input.config.baseBet,
    acknowledgedShortageSpectatorIds: isFixedBet ? input.shortageSpectatorIds : undefined,
  });
  if (plan.status === "ready") {
    return plan.lineup.cycleNo;
  }
  if (plan.reason === "fixed_bet_shortage" && plan.continuationLineup !== null) {
    return plan.continuationLineup.cycleNo;
  }
  return input.lastRoundRecord?.cycleNo ?? input.session.cycleNo;
}

function resolveDisplayCycleNo(input: {
  readonly session: SessionState;
  readonly config: LocalSessionConfig;
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: ActiveRound | null;
  readonly roundBlock: LocalRoundBlock | null;
  readonly shortageSpectatorIds: readonly string[];
  readonly isSettled: boolean;
  readonly activeCycleNo: number | null;
}): number {
  if (input.betPhase) {
    return input.betPhase.cycleNo;
  }
  const lastRoundRecord = input.session.rounds[input.session.rounds.length - 1] ?? null;
  if (!input.activeRound) {
    return resolvePausedCycleNo({
      session: input.session,
      config: input.config,
      roundBlock: input.roundBlock,
      shortageSpectatorIds: input.shortageSpectatorIds,
      lastRoundRecord,
    });
  }
  if (input.isSettled) {
    return lastRoundRecord?.cycleNo ?? input.activeCycleNo ?? input.session.cycleNo;
  }
  return input.activeCycleNo ?? input.session.cycleNo;
}

function resolveActiveLineup(
  betPhase: LocalBetPhase | null,
  activeRound: ActiveRound | null,
  isSettled: boolean,
): { readonly parentId: string; readonly childIds: readonly string[] } | null {
  if (betPhase) {
    return { parentId: betPhase.parentId, childIds: betPhase.childIds };
  }
  if (activeRound && !isSettled) {
    return { parentId: activeRound.state.parentId, childIds: activeRound.state.childIds };
  }
  return null;
}

function resolveRejoinChoice(input: {
  readonly session: SessionState;
  readonly config: LocalSessionConfig;
  readonly shortageSpectatorIds: readonly string[];
  readonly isSettled: boolean;
  readonly keepSpectatingChoice: { readonly roundCount: number; readonly ids: readonly string[] };
}) {
  const candidateIds = input.isSettled
    ? findRejoinChoiceCandidateIds({
        participants: input.session.participants,
        betMode: input.config.gameType === "blackjack" ? "fixed" : "custom",
        baseBet: input.config.baseBet,
        acknowledgedShortageSpectatorIds: input.shortageSpectatorIds,
      })
    : [];
  const keepSpectatingIds =
    input.keepSpectatingChoice.roundCount === input.session.rounds.length
      ? input.keepSpectatingChoice.ids
      : [];
  return {
    rejoinCandidates: input.session.participants.filter((participant) =>
      candidateIds.includes(participant.id),
    ),
    keepSpectatingIds,
    pendingRejoinChoiceCount: candidateIds.filter(
      (participantId) => !keepSpectatingIds.includes(participantId),
    ).length,
  };
}

function deriveLocalPlayView(input: {
  readonly session: SessionState;
  readonly config: LocalSessionConfig;
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: ActiveRound | null;
  readonly activeCycleNo: number | null;
  readonly activeRoundChinchiroSettings: ReturnType<typeof extractLocalChinchiroSettings> | null;
  readonly roundBlock: LocalRoundBlock | null;
  readonly shortageSpectatorIds: readonly string[];
  readonly keepSpectatingChoice: {
    readonly roundCount: number;
    readonly ids: readonly string[];
  };
}) {
  const { session, config, betPhase, activeRound, roundBlock, shortageSpectatorIds } = input;
  const { parentId, activeBetChildId, activePlayerId } = resolveTurnIds(betPhase, activeRound);
  const parent = session.participants.find((participant) => participant.id === parentId);
  const activePlayer = session.participants.find(
    (participant) => participant.id === activePlayerId,
  );
  const isSettled = activeRound ? isActiveRoundSettled(activeRound) : false;
  const chipDeltas = activeRound ? getActiveRoundChipDeltas(activeRound) : {};
  const displayCycleNo = resolveDisplayCycleNo({
    session,
    config,
    betPhase,
    activeRound,
    roundBlock,
    shortageSpectatorIds,
    isSettled,
    activeCycleNo: input.activeCycleNo,
  });
  const currentGameType = activeRound ? activeRound.gameType : config.gameType;
  const currentGame = getGameCatalogEntry(currentGameType);
  const childBetsMap =
    activeRound?.gameType === "chinchiro" ? activeRound.state.childBets : betPhase?.bets;
  const activeLineup = resolveActiveLineup(betPhase, activeRound, isSettled);
  const betShortageChildIds = betPhase
    ? findDefaultBetShortageChildIds({
        participants: session.participants,
        childIds: betPhase.childIds,
        confirmedBets: betPhase.bets,
        baseBet: config.baseBet,
      })
    : [];
  const rosterShortageIds =
    roundBlock?.reason === "fixed_bet_shortage"
      ? roundBlock.shortageParticipantIds
      : betShortageChildIds;
  const parentDisplayName = parent?.displayName ?? (roundBlock ? "一時停止中" : "待機中");
  const isNextRoundFixedBet = config.gameType === "blackjack";
  const rejoin = resolveRejoinChoice({
    session,
    config,
    shortageSpectatorIds,
    isSettled,
    keepSpectatingChoice: input.keepSpectatingChoice,
  });
  const savedChinchiroSettings = extractLocalChinchiroSettings(config);
  const hasActiveUnsettledChinchiro =
    betPhase !== null || (activeRound?.gameType === "chinchiro" && !isSettled);
  const effectiveRoundChinchiroSettings =
    input.activeRoundChinchiroSettings ?? savedChinchiroSettings;
  const hasPendingChinchiroSettingsChange =
    hasActiveUnsettledChinchiro &&
    !areChinchiroMatchSettingsEqual(effectiveRoundChinchiroSettings, savedChinchiroSettings);
  const settingsWarningLevel = getMaxHandRateWarningLevel(savedChinchiroSettings.handRates);
  const nextApplyRoundNo = session.rounds.length + (hasActiveUnsettledChinchiro ? 2 : 1);
  let settingsTimingPhase: "in_round" | "between_rounds" | "other_game" = "between_rounds";
  if (currentGameType !== "chinchiro") {
    settingsTimingPhase = "other_game";
  } else if (hasActiveUnsettledChinchiro) {
    settingsTimingPhase = "in_round";
  }

  return {
    parentId,
    activeBetChildId,
    activePlayerId,
    activePlayer,
    isSettled,
    chipDeltas,
    displayCycleNo,
    currentGameType,
    currentGame,
    childBetsMap,
    activeLineup,
    rosterShortageIds,
    parentDisplayName,
    isNextRoundFixedBet,
    ...rejoin,
    savedChinchiroSettings,
    hasActiveUnsettledChinchiro,
    effectiveRoundChinchiroSettings,
    hasPendingChinchiroSettingsChange,
    settingsWarningLevel,
    nextApplyRoundNo,
    settingsTimingPhase,
  };
}

export default function LocalPlayScreen() {
  const router = useRouter();
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addChipsTargetId, setAddChipsTargetId] = useState<string | null>(null);
  const [gameModalOpen, setGameModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [keepSpectatingChoice, setKeepSpectatingChoice] = useState<{
    readonly roundCount: number;
    readonly ids: readonly string[];
  }>({ roundCount: -1, ids: [] });
  const {
    state,
    confirmChildBet,
    updateConfirmedChildBet,
    skipBetPhaseWithDefault,
    applyRoll,
    restartCasualMatch,
    applyBlackjackAction,
    switchGame,
    setPresentationFrequency,
    updateChinchiroSettings,
    nextRound,
    continueWithShortageSpectators,
    addChips,
    finishSession,
    resetSession,
  } = useLocalSession();
  const {
    session,
    casualMatch,
    betPhase,
    activeRound,
    activeCycleNo,
    activeRoundChinchiroSettings,
    roundBlock,
    shortageSpectatorIds,
    config,
  } = state;
  const [e2eRngBinding] = useState(() =>
    session?.status === "playing"
      ? { sessionId: session.id, rng: claimInitialLocalTableE2eRng(session.id) }
      : null,
  );
  const e2eSpinRng =
    e2eRngBinding && session && e2eRngBinding.sessionId === session.id
      ? e2eRngBinding.rng
      : undefined;

  if (casualMatch !== null) {
    return (
      <LocalCasualPlayView
        casualMatch={casualMatch}
        config={config}
        onApplyRoll={applyRoll}
        onRestartMatch={restartCasualMatch}
        onChangePresentationFrequency={setPresentationFrequency}
        onUpdateChinchiroSettings={updateChinchiroSettings}
        onFinishToHome={() => {
          resetSession();
          router.replace("/");
        }}
      />
    );
  }

  if (session?.status !== "playing") {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.centered}>
          <Text style={styles.title}>テーブルが開始されていません</Text>
          <Pressable style={styles.secondaryButton} onPress={() => router.replace("/local/setup")}>
            <Text style={styles.secondaryButtonText}>セットアップへ戻る</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const {
    parentId,
    activeBetChildId,
    activePlayerId,
    activePlayer,
    isSettled,
    chipDeltas,
    displayCycleNo,
    currentGameType,
    currentGame,
    childBetsMap,
    activeLineup,
    rosterShortageIds,
    parentDisplayName,
    isNextRoundFixedBet,
    rejoinCandidates,
    keepSpectatingIds,
    pendingRejoinChoiceCount,
    savedChinchiroSettings,
    hasActiveUnsettledChinchiro,
    effectiveRoundChinchiroSettings,
    hasPendingChinchiroSettingsChange,
    settingsWarningLevel,
    nextApplyRoundNo,
    settingsTimingPhase,
  } = deriveLocalPlayView({
    session,
    config,
    betPhase,
    activeRound,
    activeCycleNo,
    activeRoundChinchiroSettings,
    roundBlock,
    shortageSpectatorIds,
    keepSpectatingChoice,
  });

  const openAddChips = (targetId: string | null) => {
    setAddChipsTargetId(targetId);
    setAddModalOpen(true);
  };

  const handleKeepSpectating = (participantId: string) => {
    const roundCount = session.rounds.length;
    setKeepSpectatingChoice((previous) => ({
      roundCount,
      ids: [...(previous.roundCount === roundCount ? previous.ids : []), participantId],
    }));
  };
  const isGameSwitchLocked = pendingRejoinChoiceCount > 0;

  const handleFinishSession = () => {
    confirmFinishSession(() => {
      finishSession();
      router.replace("/local/summary");
    });
  };

  const confirmedHandsMap =
    activeRound?.gameType === "chinchiro"
      ? buildChinchiroConfirmedHandsMap(activeRound.state)
      : undefined;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.topBar}>
          <View style={styles.topInfo}>
            <Text style={styles.meta}>
              {currentGame.shortLabel} ・ {displayCycleNo}周目・
              {session.rounds.length + (isSettled ? 0 : 1)}局目 / 基本BET {config.baseBet}
            </Text>
            <Text style={styles.parentLabel}>親：{parentDisplayName}</Text>
          </View>
          <View style={styles.topActions}>
            <ChinchiroSettingsEntryButton
              warningLevel={settingsWarningLevel}
              hasPendingChange={hasPendingChinchiroSettingsChange}
              onPress={() => setSettingsModalOpen(true)}
            />
            <Pressable
              disabled={isGameSwitchLocked}
              style={[styles.switchButton, isGameSwitchLocked && styles.disabledButton]}
              onPress={() => setGameModalOpen(true)}
            >
              <Text style={styles.switchButtonText}>ゲーム切替</Text>
            </Pressable>
            <Pressable style={styles.addChipsButton} onPress={() => openAddChips(null)}>
              <Text style={styles.addChipsButtonText}>＋チップ</Text>
            </Pressable>
            <Pressable style={styles.endButton} onPress={handleFinishSession}>
              <Text style={styles.endButtonText}>終了</Text>
            </Pressable>
          </View>
        </View>

        {hasPendingChinchiroSettingsChange && (
          <View style={styles.pendingBanner}>
            <Text style={styles.pendingBannerText}>
              チンチロ設定の変更あり：次の第{nextApplyRoundNo}局から全員に適用されます（現在の第
              {session.rounds.length + 1}局には影響しません）
            </Text>
          </View>
        )}

        <ActiveGameStageSection
          gameType={currentGameType}
          betPhase={betPhase}
          activeRound={activeRound}
          roundBlock={roundBlock}
          participants={session.participants}
          activePlayer={activePlayer}
          activeBetChildId={activeBetChildId}
          roundCount={session.rounds.length}
          isSettled={isSettled}
          chipDeltas={chipDeltas}
          baseBet={config.baseBet}
          allowVita={effectiveRoundChinchiroSettings.vitaFrequency !== "none"}
          vitaTriggerRate={config.vitaTriggerRate}
          chinchiroRates={effectiveRoundChinchiroSettings.handRates}
          vitaFrequency={effectiveRoundChinchiroSettings.vitaFrequency}
          presentationFrequency={config.presentationFrequency}
          rejoinChoice={
            <SpectatorRejoinChoiceCard
              candidates={rejoinCandidates}
              keepSpectatingIds={keepSpectatingIds}
              requiredChips={isNextRoundFixedBet ? config.baseBet : 1}
              onRejoinWithChips={openAddChips}
              onKeepSpectating={handleKeepSpectating}
            />
          }
          pendingRejoinChoiceCount={pendingRejoinChoiceCount}
          e2eSpinRng={e2eSpinRng}
          onConfirmBet={confirmChildBet}
          onUpdateConfirmedBet={updateConfirmedChildBet}
          onSkipBet={skipBetPhaseWithDefault}
          onApplyRoll={applyRoll}
          onApplyBlackjackAction={applyBlackjackAction}
          onChangePresentationFrequency={setPresentationFrequency}
          onNextRound={nextRound}
          onContinueWithShortageSpectators={continueWithShortageSpectators}
          onOpenAddChips={() => openAddChips(null)}
          onSwitchToChinchiro={() => switchGame("chinchiro")}
          onFinishSession={handleFinishSession}
        />

        <MemberRosterSection
          participants={session.participants}
          parentId={parentId}
          activePlayerId={activePlayerId}
          isBetPhase={betPhase !== null}
          childBetsMap={childBetsMap}
          confirmedHandsMap={confirmedHandsMap}
          activeLineup={activeLineup}
          shortageIds={rosterShortageIds}
          betMode={currentGameType === "blackjack" ? "fixed" : "custom"}
          baseBet={config.baseBet}
          acknowledgedShortageSpectatorIds={shortageSpectatorIds}
        />
      </ScrollView>

      <AddChipsModal
        visible={addModalOpen}
        participants={session.participants}
        preferredTargetId={addChipsTargetId}
        onAddChips={addChips}
        onClose={() => setAddModalOpen(false)}
      />

      <GameSwitcherModal
        visible={gameModalOpen}
        currentGameType={currentGameType}
        onSelectGame={switchGame}
        onClose={() => setGameModalOpen(false)}
      />

      <ChinchiroSettingsModal
        visible={settingsModalOpen}
        savedSettings={savedChinchiroSettings}
        activeRoundSettings={hasActiveUnsettledChinchiro ? effectiveRoundChinchiroSettings : null}
        showVitaControl
        timingPhase={settingsTimingPhase}
        applyFromRoundNo={nextApplyRoundNo}
        currentRoundNo={hasActiveUnsettledChinchiro ? session.rounds.length + 1 : null}
        onSave={(next) => {
          updateChinchiroSettings(next);
          return true;
        }}
        onClose={() => setSettingsModalOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: CASINO_THEME.lacquerBg,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    padding: 24,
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
  meta: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 12,
    fontWeight: "700",
  },
  parentLabel: {
    color: CASINO_THEME.ivoryText,
    fontSize: 16,
    fontWeight: "800",
  },
  topActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 6,
  },
  pendingBanner: {
    backgroundColor: "rgba(246, 211, 149, 0.12)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  pendingBannerText: {
    color: CASINO_THEME.goldWarmText,
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 16,
  },
  switchButton: {
    backgroundColor: CASINO_THEME.wineSurface,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  disabledButton: {
    opacity: 0.5,
  },
  switchButtonText: {
    color: CASINO_THEME.goldWarmText,
    fontSize: 12,
    fontWeight: "700",
  },
  addChipsButton: {
    backgroundColor: CASINO_THEME.cardElevatedBg,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldStrong,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  addChipsButtonText: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 12,
    fontWeight: "700",
  },
  endButton: {
    backgroundColor: "#33121A",
    borderWidth: 1,
    borderColor: "rgba(255, 98, 117, 0.45)",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  endButtonText: {
    color: CASINO_THEME.rubyDanger,
    fontSize: 12,
    fontWeight: "700",
  },
  title: {
    color: CASINO_THEME.ivoryText,
    fontSize: 18,
    fontWeight: "800",
  },
  secondaryButton: {
    backgroundColor: CASINO_THEME.cardBg,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
  },
  secondaryButtonText: {
    color: CASINO_THEME.goldWarmText,
    fontSize: 14,
    fontWeight: "700",
  },
});
