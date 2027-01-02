import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CASINO_THEME } from "@/components/casino/theme.data";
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
import { deriveLocalPlayView } from "@/features/session/localPlayViewModel";
import { SpectatorRejoinChoiceCard } from "@/features/session/SpectatorRejoinChoiceCard";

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
    activeRoundDiceSettings,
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
    savedDiceSettings,
    hasActiveUnsettledChinchiro,
    effectiveRoundChinchiroSettings,
    effectiveRoundDiceSettings,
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
    activeRoundDiceSettings: activeRoundDiceSettings ?? null,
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
          chinchiroRendererMode={effectiveRoundDiceSettings.rendererMode}
          shonbenRatePercent={effectiveRoundDiceSettings.shonbenRatePercent}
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
        savedDiceSettings={savedDiceSettings}
        activeRoundSettings={hasActiveUnsettledChinchiro ? effectiveRoundChinchiroSettings : null}
        activeRoundDiceSettings={hasActiveUnsettledChinchiro ? effectiveRoundDiceSettings : null}
        showVitaControl
        timingPhase={settingsTimingPhase}
        applyFromRoundNo={nextApplyRoundNo}
        currentRoundNo={hasActiveUnsettledChinchiro ? session.rounds.length + 1 : null}
        onSave={(next, nextDice) => {
          updateChinchiroSettings(next, nextDice);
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
