import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BetTableStage } from "@/components/casino/BetTableStage";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { PlayerRoleBadge } from "@/components/PlayerColorBadge";
import type { LocalActiveRound } from "@/domain/games/activeRound";
import type { BlackjackAction } from "@/domain/games/blackjack/roundState";
import type {
  OfflineChinchiroHand,
  OfflineChinchiroRollOutcome,
} from "@/domain/games/chinchiro/diceRules";
import type { ChinchiroRendererMode } from "@/domain/games/chinchiro/diceSettings";
import type { ChinchiroHandRateSetting } from "@/domain/games/chinchiro/gameSettings";
import type { VitaFrequencyPreset } from "@/domain/games/chinchiro/gameSettings.data";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { Rng } from "@/domain/games/chinchiro/probability";
import { formatChinchiroRollAttemptKey } from "@/domain/games/chinchiro/roundState";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import {
  createChinchiroTurnBannerDescriptor,
  type TurnBannerConfirmedHand,
} from "@/domain/games/chinchiro/turnBanner";
import { findDefaultBetShortageChildIds, type RoundLineup } from "@/domain/session/participation";
import {
  resolveParticipantColorById,
  resolvePlayerColorBySeatIndex,
} from "@/domain/session/playerColors";
import { PARENT_GOLD_DECORATION } from "@/domain/session/playerColors.data";
import type { GameType, SessionState } from "@/domain/session/session";
import { BlackjackTableView } from "@/features/games/blackjack/BlackjackTableView";
import { ChinchiroConfirmedHandsStrip } from "@/features/games/chinchiro/ChinchiroConfirmedHandsStrip";
import { buildChinchiroConfirmedChildHands } from "@/features/games/chinchiro/confirmedHands";
import { PresentationFrequencySelector } from "@/features/games/chinchiro/PresentationFrequencySelector";
import { DiceBowlRenderer } from "@/features/games/chinchiro/renderers/dice/DiceBowlRenderer";
import { SlotMachineRenderer } from "@/features/games/chinchiro/renderers/slot/SlotMachineRenderer";
import { BetPhaseProgressBar } from "@/features/session/BetPhaseProgressBar";
import { EditConfirmedBetModal } from "@/features/session/EditConfirmedBetModal";
import { LocalMemberRosterCard } from "@/features/session/LocalMemberRosterCard";
import { LocalPauseCard } from "@/features/session/LocalPauseCard";
import type { LocalBetPhase, LocalRoundBlock } from "@/features/session/localSessionReducer";

type SessionParticipant = SessionState["participants"][number];

function resolveChinchiroSlotMeta(activeRound: LocalActiveRound) {
  if (activeRound.gameType !== "chinchiro" || activeRound.state.phase === "SETTLED") {
    return { remainingRolls: undefined, tableLabel: undefined };
  }
  return {
    remainingRolls: activeRound.state.maxRolls - activeRound.state.rollsUsed,
    tableLabel: activeRound.state.phase === "PARENT_TURN" ? PARENT_GOLD_DECORATION.roleLabel : "子",
  };
}

function LocalChinchiroTurnCard({
  activeRound,
  participants,
  activePlayer,
  confirmedChildHands,
}: {
  readonly activeRound: Extract<LocalActiveRound, { readonly gameType: "chinchiro" }>;
  readonly participants: readonly SessionParticipant[];
  readonly activePlayer: SessionParticipant | undefined;
  readonly confirmedChildHands: readonly TurnBannerConfirmedHand[];
}) {
  const remainingRolls = activeRound.state.maxRolls - activeRound.state.rollsUsed;
  const isParent = activeRound.state.phase === "PARENT_TURN";
  const playerColor =
    resolveParticipantColorById(participants, activePlayer?.id) ??
    resolvePlayerColorBySeatIndex(activePlayer?.seatOrder ?? 0);
  const barBody = (
    <View
      style={[
        styles.compactTurnBar,
        {
          backgroundColor: playerColor.solid,
          borderWidth: 1.5,
          borderColor: isParent ? PARENT_GOLD_DECORATION.grooveBg : playerColor.border,
        },
        isParent && styles.compactTurnBarParentInner,
      ]}
    >
      <View style={styles.compactTurnMain}>
        <PlayerRoleBadge color={playerColor} playerRole={isParent ? "parent" : "child"} />
        <Text numberOfLines={1} style={[styles.compactTurnPlayer, { color: playerColor.onSolid }]}>
          {activePlayer?.displayName}
        </Text>
        <Text
          numberOfLines={1}
          style={[styles.compactRemaining, { color: playerColor.onSolidMuted }]}
        >
          残り{remainingRolls}回
        </Text>
      </View>
    </View>
  );
  const wrappedBar = isParent ? (
    <View style={[styles.parentGoldOuterBar, styles.parentGoldGlow]}>{barBody}</View>
  ) : (
    barBody
  );
  if (confirmedChildHands.length === 0) {
    return wrappedBar;
  }
  return (
    <View style={styles.turnBarStack}>
      {wrappedBar}
      <ChinchiroConfirmedHandsStrip confirmedHands={confirmedChildHands} />
    </View>
  );
}

function TurnStatusCard({
  activeRound,
  participants,
  activePlayer,
  confirmedChildHands,
  isSettled,
  chipDeltas,
  rejoinChoice,
  pendingRejoinChoiceCount,
  onNextRound,
}: {
  readonly activeRound: LocalActiveRound;
  readonly participants: readonly SessionParticipant[];
  readonly activePlayer: SessionParticipant | undefined;
  readonly confirmedChildHands: readonly TurnBannerConfirmedHand[];
  readonly isSettled: boolean;
  readonly chipDeltas: Readonly<Record<string, number>>;
  readonly rejoinChoice: ReactNode;
  readonly pendingRejoinChoiceCount: number;
  readonly onNextRound: () => void;
}) {
  if (isSettled) {
    const participatingIds = new Set<string>([
      activeRound.state.parentId,
      ...activeRound.state.childIds,
    ]);
    const isWaitingRejoinChoice = pendingRejoinChoiceCount > 0;
    return (
      <View style={styles.turnCard}>
        <Text style={styles.turnBadge}>SETTLED</Text>
        <Text style={styles.turnHeading}>精算完了</Text>
        <View style={styles.deltaList}>
          {participants.map((participant) => {
            if (!participatingIds.has(participant.id)) {
              return (
                <View key={participant.id} style={styles.deltaRow}>
                  <Text style={styles.deltaNameMuted}>{participant.displayName}</Text>
                  <Text style={styles.deltaSpectating}>観戦（対象外）</Text>
                </View>
              );
            }
            const delta = chipDeltas[participant.id] ?? 0;
            return (
              <View key={participant.id} style={styles.deltaRow}>
                <Text style={styles.deltaName}>{participant.displayName}</Text>
                <Text
                  style={[
                    styles.deltaValue,
                    delta > 0 && styles.deltaPlus,
                    delta < 0 && styles.deltaMinus,
                  ]}
                >
                  {delta > 0 ? `+${delta.toLocaleString("en-US")}` : delta.toLocaleString("en-US")}
                </Text>
              </View>
            );
          })}
        </View>
        {rejoinChoice}
        <Pressable
          disabled={isWaitingRejoinChoice}
          style={[styles.nextRoundButton, isWaitingRejoinChoice && styles.nextRoundDisabled]}
          onPress={onNextRound}
        >
          <Text style={styles.nextRoundText}>
            {isWaitingRejoinChoice
              ? `観戦中メンバーの選択待ち（残り${pendingRejoinChoiceCount}名）`
              : "次の局へ（親交代）"}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (activeRound.gameType === "chinchiro") {
    return (
      <LocalChinchiroTurnCard
        activeRound={activeRound}
        participants={participants}
        activePlayer={activePlayer}
        confirmedChildHands={confirmedChildHands}
      />
    );
  }

  return (
    <View style={styles.turnCard}>
      <Text style={styles.turnBadge}>ブラックジャック ・ 子のターン</Text>
      <Text style={styles.turnHeading}>{activePlayer?.displayName} の番</Text>
    </View>
  );
}

function resolveEditableBetTarget(input: {
  readonly betPhase: LocalBetPhase | null;
  readonly participants: readonly SessionParticipant[];
  readonly roundCount: number;
  readonly editingTarget: { readonly childId: string; readonly roundIndex: number } | null;
}): {
  readonly childId: string;
  readonly roundIndex: number;
  readonly childName: string;
  readonly currentBet: number;
  readonly currentChips: number;
} | null {
  const { betPhase, participants, roundCount, editingTarget } = input;
  if (!betPhase || !editingTarget || editingTarget.roundIndex !== roundCount) {
    return null;
  }
  const childIndex = betPhase.childIds.indexOf(editingTarget.childId);
  if (childIndex < 0 || childIndex >= betPhase.activeChildIndex) {
    return null;
  }
  if (!Object.hasOwn(betPhase.bets, editingTarget.childId)) {
    return null;
  }
  const currentBet = betPhase.bets[editingTarget.childId];
  if (currentBet === undefined) {
    return null;
  }
  const participant = participants.find((item) => item.id === editingTarget.childId);
  if (!participant) {
    return null;
  }
  return {
    childId: participant.id,
    roundIndex: editingTarget.roundIndex,
    childName: participant.displayName,
    currentBet,
    currentChips: participant.currentChips,
  };
}

function resolveQuickStartShortage(
  participants: readonly SessionParticipant[],
  betPhase: LocalBetPhase,
  baseBet: number,
): { readonly disabled: boolean; readonly hint: string | null } {
  const shortageChildIds = findDefaultBetShortageChildIds({
    participants,
    childIds: betPhase.childIds,
    confirmedBets: betPhase.bets,
    baseBet,
  });
  if (shortageChildIds.length === 0) {
    return { disabled: false, hint: null };
  }
  const shortageNames = shortageChildIds
    .map((id) => participants.find((participant) => participant.id === id)?.displayName)
    .filter((name): name is string => Boolean(name));
  return {
    disabled: true,
    hint: `${shortageNames.join("・")} は所持チップが基本BET（${baseBet.toLocaleString("en-US")}）未満のため一括開始できません`,
  };
}

function resolveLocalChinchiroStageMeta(
  activeRound: LocalActiveRound,
  participants: readonly SessionParticipant[],
  activePlayer: SessionParticipant | undefined,
  roundCount: number,
) {
  if (activeRound.gameType !== "chinchiro") {
    return {
      remainingRolls: undefined,
      tableLabel: undefined,
      rollAttemptKey: undefined,
      confirmedChildHands: [] as readonly TurnBannerConfirmedHand[],
      turnBanner: null,
    };
  }
  const { phase, activeChildIndex, childIds, childHands } = activeRound.state;
  const slotMeta = resolveChinchiroSlotMeta(activeRound);
  const rollAttemptKey =
    phase !== "SETTLED" && activePlayer
      ? formatChinchiroRollAttemptKey({
          roundNo: roundCount + 1,
          actorParticipantId: activePlayer.id,
          rollIndex: activeRound.state.rollsUsed,
        })
      : undefined;
  const confirmedChildHands = buildChinchiroConfirmedChildHands({
    childIds,
    childHands,
    participants,
  });
  const turnBanner = createChinchiroTurnBannerDescriptor({
    roundNo: roundCount + 1,
    phase,
    activePlayer,
    activeChildIndex,
    confirmedHands: confirmedChildHands,
  });
  return { ...slotMeta, rollAttemptKey, confirmedChildHands, turnBanner };
}

function BetPhaseStageSection({
  betPhase,
  participants,
  activePlayer,
  activeBetChildId,
  roundCount,
  baseBet,
  onConfirmBet,
  onUpdateConfirmedBet,
  onSkipBet,
}: {
  readonly betPhase: LocalBetPhase;
  readonly participants: readonly SessionParticipant[];
  readonly activePlayer: SessionParticipant | undefined;
  readonly activeBetChildId: string | null;
  readonly roundCount: number;
  readonly baseBet: number;
  readonly onConfirmBet: (childId: string, roundIndex: number, amount: number) => void;
  readonly onUpdateConfirmedBet: (childId: string, roundIndex: number, amount: number) => void;
  readonly onSkipBet: () => void;
}) {
  const [editingTarget, setEditingTarget] = useState<{
    readonly childId: string;
    readonly roundIndex: number;
  } | null>(null);
  const resolvedEditTarget = resolveEditableBetTarget({
    betPhase,
    participants,
    roundCount,
    editingTarget,
  });
  if (editingTarget !== null && resolvedEditTarget === null) {
    setEditingTarget(null);
  }

  const currentChildId = activeBetChildId ?? betPhase.childIds[betPhase.activeChildIndex] ?? null;
  const hasConfirmedBets = Object.keys(betPhase.bets).length > 0;
  const quickStartPrefix = hasConfirmedBets ? "残りをデフォルトBET" : "全員デフォルトBET";
  const quickStartShortage = resolveQuickStartShortage(participants, betPhase, baseBet);
  const editModalTargetKey = resolvedEditTarget
    ? `${resolvedEditTarget.childId}:${resolvedEditTarget.roundIndex}:${resolvedEditTarget.currentBet}`
    : null;

  return (
    <View style={styles.betSection}>
      <BetPhaseProgressBar
        betPhase={betPhase}
        participants={participants}
        onSelectConfirmedChild={(childId) => setEditingTarget({ childId, roundIndex: roundCount })}
      />
      <BetTableStage
        turnKey={`${roundCount}-${betPhase.activeChildIndex}-${currentChildId ?? "bet"}`}
        initialAmount={baseBet}
        playerBadge={`子 ${betPhase.activeChildIndex + 1}/${betPhase.childIds.length}`}
        playerName={activePlayer?.displayName ?? "子プレイヤー"}
        playerChips={activePlayer?.currentChips}
        confirmGuardMs={betPhase.activeChildIndex > 0 ? 400 : 0}
        onConfirmBet={
          currentChildId ? (amount) => onConfirmBet(currentChildId, roundCount, amount) : undefined
        }
        quickStartLabel={`${quickStartPrefix}（${baseBet.toLocaleString("en-US")}）で即開始`}
        quickStartDisabled={quickStartShortage.disabled}
        quickStartHint={quickStartShortage.hint}
        onQuickStart={onSkipBet}
      />
      <EditConfirmedBetModal
        visible={resolvedEditTarget !== null}
        targetKey={editModalTargetKey}
        childName={resolvedEditTarget?.childName ?? ""}
        currentBet={resolvedEditTarget?.currentBet ?? baseBet}
        currentChips={resolvedEditTarget?.currentChips ?? 0}
        onSave={(amount) => {
          if (!resolvedEditTarget) return;
          onUpdateConfirmedBet(resolvedEditTarget.childId, resolvedEditTarget.roundIndex, amount);
          setEditingTarget(null);
        }}
        onClose={() => setEditingTarget(null)}
      />
    </View>
  );
}

export function ActiveGameStageSection({
  gameType,
  betPhase,
  activeRound,
  roundBlock,
  participants,
  activePlayer,
  activeBetChildId,
  roundCount,
  isSettled,
  chipDeltas,
  baseBet,
  allowVita,
  vitaTriggerRate,
  chinchiroRates,
  vitaFrequency,
  chinchiroRendererMode = "slot",
  shonbenRatePercent = 0,
  presentationFrequency,
  rejoinChoice,
  pendingRejoinChoiceCount,
  e2eSpinRng,
  onConfirmBet,
  onUpdateConfirmedBet,
  onSkipBet,
  onApplyRoll,
  onApplyBlackjackAction,
  onChangePresentationFrequency,
  onNextRound,
  onContinueWithShortageSpectators,
  onOpenAddChips,
  onSwitchToChinchiro,
  onFinishSession,
}: {
  readonly gameType: GameType;
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: LocalActiveRound | null;
  readonly roundBlock: LocalRoundBlock | null;
  readonly participants: readonly SessionParticipant[];
  readonly activePlayer: SessionParticipant | undefined;
  readonly activeBetChildId: string | null;
  readonly roundCount: number;
  readonly isSettled: boolean;
  readonly chipDeltas: Readonly<Record<string, number>>;
  readonly baseBet: number;
  readonly allowVita: boolean;
  readonly vitaTriggerRate: number;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly vitaFrequency?: VitaFrequencyPreset;
  readonly chinchiroRendererMode?: ChinchiroRendererMode;
  readonly shonbenRatePercent?: number;
  readonly presentationFrequency: PresentationFrequency;
  readonly rejoinChoice: ReactNode;
  readonly pendingRejoinChoiceCount: number;
  readonly e2eSpinRng?: Rng;
  readonly onConfirmBet: (childId: string, roundIndex: number, amount: number) => void;
  readonly onUpdateConfirmedBet: (childId: string, roundIndex: number, amount: number) => void;
  readonly onSkipBet: () => void;
  readonly onApplyRoll: (dice: DiceRoll | OfflineChinchiroRollOutcome) => void;
  readonly onApplyBlackjackAction: (action: BlackjackAction) => void;
  readonly onChangePresentationFrequency: (frequency: PresentationFrequency) => void;
  readonly onNextRound: () => void;
  readonly onContinueWithShortageSpectators: () => void;
  readonly onOpenAddChips: () => void;
  readonly onSwitchToChinchiro: () => void;
  readonly onFinishSession: () => void;
}) {
  if (betPhase) {
    return (
      <BetPhaseStageSection
        betPhase={betPhase}
        participants={participants}
        activePlayer={activePlayer}
        activeBetChildId={activeBetChildId}
        roundCount={roundCount}
        baseBet={baseBet}
        onConfirmBet={onConfirmBet}
        onUpdateConfirmedBet={onUpdateConfirmedBet}
        onSkipBet={onSkipBet}
      />
    );
  }
  if (!activeRound) {
    return (
      <LocalPauseCard
        gameType={gameType}
        baseBet={baseBet}
        roundBlock={roundBlock}
        participants={participants}
        onNextRound={onNextRound}
        onContinueWithShortageSpectators={onContinueWithShortageSpectators}
        onOpenAddChips={onOpenAddChips}
        onSwitchToChinchiro={onSwitchToChinchiro}
        onFinishSession={onFinishSession}
      />
    );
  }
  const { remainingRolls, tableLabel, rollAttemptKey, confirmedChildHands, turnBanner } =
    resolveLocalChinchiroStageMeta(activeRound, participants, activePlayer, roundCount);
  const chinchiroStage =
    chinchiroRendererMode === "dice" ? (
      <View style={styles.slotStageExpand}>
        <DiceBowlRenderer
          disabled={isSettled}
          chinchiroRates={chinchiroRates}
          shonbenRatePercent={shonbenRatePercent}
          e2eSpinRng={e2eSpinRng}
          rollAttemptKey={rollAttemptKey}
          playerName={activePlayer?.displayName}
          remainingRolls={remainingRolls}
          tableLabel={tableLabel}
          turnBanner={turnBanner}
          onRollComplete={onApplyRoll}
        />
      </View>
    ) : (
      <>
        <View style={styles.slotStageExpand}>
          <SlotMachineRenderer
            disabled={isSettled}
            allowVita={allowVita}
            vitaTriggerRate={vitaTriggerRate}
            chinchiroRates={chinchiroRates}
            vitaFrequency={vitaFrequency}
            presentationFrequency={presentationFrequency}
            e2eSpinRng={e2eSpinRng}
            rollAttemptKey={rollAttemptKey}
            playerName={activePlayer?.displayName}
            remainingRolls={remainingRolls}
            tableLabel={tableLabel}
            turnBanner={turnBanner}
            onRollComplete={onApplyRoll}
          />
        </View>
        <PresentationFrequencySelector
          compact
          value={presentationFrequency}
          onChange={onChangePresentationFrequency}
        />
      </>
    );

  return (
    <>
      <TurnStatusCard
        activeRound={activeRound}
        participants={participants}
        activePlayer={activePlayer}
        confirmedChildHands={confirmedChildHands}
        isSettled={isSettled}
        chipDeltas={chipDeltas}
        rejoinChoice={rejoinChoice}
        pendingRejoinChoiceCount={pendingRejoinChoiceCount}
        onNextRound={onNextRound}
      />

      {activeRound.gameType === "chinchiro" ? (
        chinchiroStage
      ) : (
        <BlackjackTableView
          round={activeRound.state}
          participants={participants}
          disabled={isSettled}
          onAction={onApplyBlackjackAction}
        />
      )}
    </>
  );
}

export function MemberRosterSection({
  participants,
  parentId,
  activePlayerId,
  isBetPhase,
  childBetsMap,
  confirmedHandsMap,
  activeLineup,
  shortageIds,
  betMode,
  baseBet,
  acknowledgedShortageSpectatorIds,
}: {
  readonly participants: readonly SessionParticipant[];
  readonly parentId: string;
  readonly activePlayerId: string | null;
  readonly isBetPhase: boolean;
  readonly childBetsMap: Readonly<Record<string, number>> | undefined;
  readonly confirmedHandsMap?: Readonly<Record<string, OfflineChinchiroHand>>;
  readonly activeLineup: Pick<RoundLineup, "parentId" | "childIds"> | null;
  readonly shortageIds: readonly string[];
  readonly betMode: "custom" | "fixed";
  readonly baseBet: number;
  readonly acknowledgedShortageSpectatorIds: readonly string[];
}) {
  return (
    <View style={styles.roster}>
      <Text style={styles.rosterTitle}>参加メンバーの持ちチップ</Text>
      {participants.map((participant, index) => (
        <LocalMemberRosterCard
          key={participant.id}
          acknowledgedShortageSpectatorIds={acknowledgedShortageSpectatorIds}
          activeLineup={activeLineup}
          activePlayerId={activePlayerId}
          baseBet={baseBet}
          betMode={betMode}
          confirmedHand={confirmedHandsMap?.[participant.id]}
          index={index}
          isBetPhase={isBetPhase}
          parentId={parentId}
          participant={participant}
          participantBet={childBetsMap?.[participant.id]}
          shortageIds={shortageIds}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  betSection: { gap: 10 },
  turnBarStack: { gap: 6 },
  turnCard: {
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    padding: 14,
    gap: 8,
  },
  compactTurnBar: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  compactTurnBarParentInner: { borderRadius: 10 },
  parentGoldOuterBar: {
    backgroundColor: PARENT_GOLD_DECORATION.outerBorder,
    borderRadius: 13,
    padding: 2.5,
  },
  parentGoldGlow: {
    shadowColor: PARENT_GOLD_DECORATION.glowColor,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.48,
    shadowRadius: 8,
    elevation: 4,
  },
  compactTurnMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  compactTurnPlayer: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "800",
  },
  compactRemaining: {
    flexShrink: 0,
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  slotStageExpand: { marginHorizontal: -8 },
  turnBadge: { color: CASINO_THEME.goldPrimary, fontSize: 12, fontWeight: "700" },
  turnHeading: { color: CASINO_THEME.ivoryText, fontSize: 20, fontWeight: "900" },
  deltaList: { gap: 6 },
  deltaRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  deltaName: { color: CASINO_THEME.ivoryText, fontSize: 14, fontWeight: "600" },
  deltaNameMuted: { color: CASINO_THEME.dimText, fontSize: 14, fontWeight: "600" },
  deltaValue: {
    color: CASINO_THEME.mutedText,
    fontSize: 15,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  deltaSpectating: { color: CASINO_THEME.dimText, fontSize: 12, fontWeight: "700" },
  deltaPlus: { color: CASINO_THEME.emeraldWin },
  deltaMinus: { color: CASINO_THEME.rubyDanger },
  nextRoundButton: {
    marginTop: 6,
    backgroundColor: CASINO_THEME.goldPrimary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  nextRoundDisabled: { opacity: 0.5 },
  nextRoundText: { color: CASINO_THEME.inkOnGold, fontSize: 15, fontWeight: "900" },
  roster: { gap: 10 },
  rosterTitle: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
});
