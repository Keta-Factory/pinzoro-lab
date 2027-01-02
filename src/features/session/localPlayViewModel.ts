import {
  getActiveRoundChipDeltas,
  getActiveRoundParentId,
  getActiveRoundTurnPlayerId,
  isActiveRoundSettled,
  type LocalActiveRound,
} from "@/domain/games/activeRound";
import { getGameCatalogEntry } from "@/domain/games/catalog.data";
import {
  areOfflineChinchiroDiceSettingsEqual,
  type OfflineChinchiroDiceSettings,
} from "@/domain/games/chinchiro/diceSettings";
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
import {
  extractLocalChinchiroSettings,
  extractLocalDiceSettings,
} from "@/features/session/localChinchiroSettings";
import type {
  LocalBetPhase,
  LocalRoundBlock,
  LocalSessionConfig,
} from "@/features/session/localSessionReducer";

function resolveTurnIds(
  betPhase: LocalBetPhase | null,
  activeRound: LocalActiveRound | null,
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
  readonly activeRound: LocalActiveRound | null;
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
  activeRound: LocalActiveRound | null,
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

function resolveChinchiroSettingsView(input: {
  readonly config: LocalSessionConfig;
  readonly currentGameType: LocalActiveRound["gameType"];
  readonly hasActiveUnsettledChinchiro: boolean;
  readonly activeRoundChinchiroSettings: ReturnType<typeof extractLocalChinchiroSettings> | null;
  readonly activeRoundDiceSettings: OfflineChinchiroDiceSettings | null;
  readonly roundCount: number;
}) {
  const savedChinchiroSettings = extractLocalChinchiroSettings(input.config);
  const savedDiceSettings = extractLocalDiceSettings(input.config);
  const effectiveRoundChinchiroSettings =
    input.activeRoundChinchiroSettings ?? savedChinchiroSettings;
  const effectiveRoundDiceSettings = input.activeRoundDiceSettings ?? savedDiceSettings;
  const hasPendingChinchiroSettingsChange =
    input.hasActiveUnsettledChinchiro &&
    (!areChinchiroMatchSettingsEqual(effectiveRoundChinchiroSettings, savedChinchiroSettings) ||
      !areOfflineChinchiroDiceSettingsEqual(effectiveRoundDiceSettings, savedDiceSettings));
  let settingsTimingPhase: "in_round" | "between_rounds" | "other_game" = "between_rounds";
  if (input.currentGameType !== "chinchiro") {
    settingsTimingPhase = "other_game";
  } else if (input.hasActiveUnsettledChinchiro) {
    settingsTimingPhase = "in_round";
  }
  return {
    savedChinchiroSettings,
    savedDiceSettings,
    effectiveRoundChinchiroSettings,
    effectiveRoundDiceSettings,
    hasPendingChinchiroSettingsChange,
    settingsWarningLevel: getMaxHandRateWarningLevel(savedChinchiroSettings.handRates),
    nextApplyRoundNo: input.roundCount + (input.hasActiveUnsettledChinchiro ? 2 : 1),
    settingsTimingPhase,
  };
}

export function deriveLocalPlayView(input: {
  readonly session: SessionState;
  readonly config: LocalSessionConfig;
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: LocalActiveRound | null;
  readonly activeCycleNo: number | null;
  readonly activeRoundChinchiroSettings: ReturnType<typeof extractLocalChinchiroSettings> | null;
  readonly activeRoundDiceSettings: OfflineChinchiroDiceSettings | null;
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
  const hasActiveUnsettledChinchiro =
    betPhase !== null || (activeRound?.gameType === "chinchiro" && !isSettled);
  const settingsView = resolveChinchiroSettingsView({
    config,
    currentGameType,
    hasActiveUnsettledChinchiro,
    activeRoundChinchiroSettings: input.activeRoundChinchiroSettings,
    activeRoundDiceSettings: input.activeRoundDiceSettings,
    roundCount: session.rounds.length,
  });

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
    hasActiveUnsettledChinchiro,
    ...settingsView,
  };
}
