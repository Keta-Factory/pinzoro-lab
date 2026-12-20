import { MAX_CUSTOM_BET_AMOUNT } from "@/domain/chips/customBetInput";
import { type ActiveRound, isActiveRoundSettled } from "@/domain/games/activeRound";
import {
  applyBlackjackAction,
  type BlackjackAction,
  createBlackjackRound,
} from "@/domain/games/blackjack/roundState";
import {
  type ChinchiroHandRateSetting,
  type ChinchiroMatchSettings,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import type { VitaFrequencyPreset } from "@/domain/games/chinchiro/gameSettings.data";
import {
  DEFAULT_PRESENTATION_FREQUENCY,
  type PresentationFrequency,
} from "@/domain/games/chinchiro/presentationFrequency.data";
import { applyRollToRound, createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import {
  canPlaceBetAmount,
  findDefaultBetShortageChildIds,
  mergeShortageSpectatorIds,
  planNextRound,
  pruneShortageSpectatorIds,
  type RoundLineup,
  type RoundPlanResult,
} from "@/domain/session/participation";
import {
  addChipsToParticipant,
  createSession,
  finishSession,
  type GameType,
  recordRoundAndAdvanceParent,
  resumeSession,
  type SessionState,
  type SessionSummaryEntry,
} from "@/domain/session/session";
import {
  applyLocalChinchiroSettingsUpdate,
  extractLocalChinchiroSettings,
} from "@/features/session/localChinchiroSettings";

export interface LocalSessionConfig {
  readonly gameType: GameType;
  readonly initialChips: number;
  readonly baseBet: number;
  readonly maxRolls: number;
  readonly allowVita: boolean;
  readonly vitaTriggerRate: number;
  readonly presentationFrequency: PresentationFrequency;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly vitaFrequency?: VitaFrequencyPreset;
}

export interface LocalBetPhase {
  readonly parentId: string;
  readonly childIds: readonly string[];
  readonly cycleNo: number;
  readonly activeChildIndex: number;
  readonly bets: Readonly<Record<string, number>>;
}

export type LocalRoundBlock =
  | {
      readonly reason: "insufficient_players";
      readonly eligibleParticipantIds: readonly string[];
      readonly spectatingParticipantIds: readonly string[];
    }
  | {
      readonly reason: "fixed_bet_shortage";
      readonly continuationLineup: RoundLineup | null;
      readonly shortageParticipantIds: readonly string[];
      readonly requiredBet: number;
      readonly eligibleParticipantIds: readonly string[];
      readonly spectatingParticipantIds: readonly string[];
    };

interface LocalResumeSnapshot {
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: ActiveRound | null;
  readonly activeCycleNo: number | null;
  readonly activeRoundChinchiroSettings: ChinchiroMatchSettings | null;
  readonly roundBlock: LocalRoundBlock | null;
  readonly shortageSpectatorIds: readonly string[];
}

export interface LocalSessionStoreState {
  readonly config: LocalSessionConfig;
  readonly session: SessionState | null;
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: ActiveRound | null;
  readonly activeCycleNo: number | null;
  readonly activeRoundChinchiroSettings: ChinchiroMatchSettings | null;
  readonly roundBlock: LocalRoundBlock | null;
  readonly shortageSpectatorIds: readonly string[];
  readonly resumeSnapshot: LocalResumeSnapshot | null;
  readonly summary: readonly SessionSummaryEntry[];
}

export type LocalSessionAction =
  | {
      readonly type: "START_SESSION";
      readonly playerNames: readonly string[];
      readonly config: LocalSessionConfig;
    }
  | {
      readonly type: "CONFIRM_CHILD_BET";
      readonly childId: string;
      readonly roundIndex: number;
      readonly amount: number;
    }
  | { readonly type: "SKIP_BET_PHASE_WITH_DEFAULT" }
  | { readonly type: "APPLY_ROLL"; readonly dice: DiceRoll }
  | { readonly type: "APPLY_BLACKJACK_ACTION"; readonly action: BlackjackAction }
  | { readonly type: "SWITCH_GAME"; readonly gameType: GameType }
  | {
      readonly type: "SET_PRESENTATION_FREQUENCY";
      readonly presentationFrequency: PresentationFrequency;
    }
  | { readonly type: "UPDATE_CHINCHIRO_SETTINGS"; readonly settings: ChinchiroMatchSettings }
  | { readonly type: "NEXT_ROUND" }
  | { readonly type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" }
  | { readonly type: "ADD_CHIPS"; readonly participantId: string; readonly amount: number }
  | { readonly type: "FINISH_SESSION" }
  | { readonly type: "RESUME_SESSION" }
  | { readonly type: "RESET" };

export const INITIAL_LOCAL_SESSION_STATE: LocalSessionStoreState = {
  config: {
    gameType: "chinchiro",
    initialChips: 1000,
    baseBet: 100,
    maxRolls: 3,
    allowVita: true,
    vitaTriggerRate: 0.2,
    presentationFrequency: DEFAULT_PRESENTATION_FREQUENCY,
    chinchiroRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    vitaFrequency: "normal",
  },
  session: null,
  betPhase: null,
  activeRound: null,
  activeCycleNo: null,
  activeRoundChinchiroSettings: null,
  roundBlock: null,
  shortageSpectatorIds: [],
  resumeSnapshot: null,
  summary: [],
};

function toRoundBlock(plan: Extract<RoundPlanResult, { status: "blocked" }>): LocalRoundBlock {
  if (plan.reason === "insufficient_players") {
    return {
      reason: "insufficient_players",
      eligibleParticipantIds: plan.eligibleParticipantIds,
      spectatingParticipantIds: plan.spectatingParticipantIds,
    };
  }
  return {
    reason: "fixed_bet_shortage",
    continuationLineup: plan.continuationLineup,
    shortageParticipantIds: plan.shortageParticipantIds,
    requiredBet: plan.requiredBet,
    eligibleParticipantIds: plan.eligibleParticipantIds,
    spectatingParticipantIds: plan.spectatingParticipantIds,
  };
}

function syncShortageSpectatorIds(
  session: SessionState,
  config: LocalSessionConfig,
  shortageSpectatorIds: readonly string[],
): readonly string[] {
  if (config.gameType !== "blackjack") {
    return [];
  }
  return pruneShortageSpectatorIds({
    participants: session.participants,
    baseBet: config.baseBet,
    acknowledgedIds: shortageSpectatorIds,
  });
}

function planSessionRound(
  session: SessionState,
  config: LocalSessionConfig,
  shortageSpectatorIds: readonly string[],
): RoundPlanResult {
  const lastRoundRecord = session.rounds[session.rounds.length - 1] ?? null;
  const betMode = config.gameType === "blackjack" ? "fixed" : "custom";
  return planNextRound({
    participants: session.participants,
    lastRound: lastRoundRecord
      ? {
          parentParticipantId: lastRoundRecord.parentParticipantId,
          cycleNo: lastRoundRecord.cycleNo,
        }
      : null,
    betMode,
    baseBet: config.baseBet,
    acknowledgedShortageSpectatorIds: betMode === "fixed" ? shortageSpectatorIds : [],
  });
}

function startRoundForSession(
  session: SessionState,
  config: LocalSessionConfig,
  shortageSpectatorIds: readonly string[],
): {
  readonly session: SessionState;
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: ActiveRound | null;
  readonly activeCycleNo: number | null;
  readonly activeRoundChinchiroSettings: ChinchiroMatchSettings | null;
  readonly roundBlock: LocalRoundBlock | null;
  readonly shortageSpectatorIds: readonly string[];
} {
  const nextShortageSpectatorIds = syncShortageSpectatorIds(session, config, shortageSpectatorIds);
  const plan = planSessionRound(session, config, nextShortageSpectatorIds);
  if (plan.status === "blocked") {
    return {
      session,
      betPhase: null,
      activeRound: null,
      activeCycleNo: null,
      activeRoundChinchiroSettings: null,
      roundBlock: toRoundBlock(plan),
      shortageSpectatorIds: nextShortageSpectatorIds,
    };
  }

  const { parentId, childIds, cycleNo } = plan.lineup;

  if (config.gameType === "blackjack") {
    const bjState = createBlackjackRound({
      parentId,
      childIds,
      baseBet: config.baseBet,
    });
    const activeRound: ActiveRound = { gameType: "blackjack", state: bjState };
    if (bjState.phase === "SETTLED") {
      const updatedSession = recordRoundAndAdvanceParent(session, {
        gameType: "blackjack",
        parentParticipantId: parentId,
        cycleNo,
        chipDeltas: bjState.chipDeltas,
      });
      return {
        session: updatedSession,
        betPhase: null,
        activeRound,
        activeCycleNo: cycleNo,
        activeRoundChinchiroSettings: null,
        roundBlock: null,
        shortageSpectatorIds: syncShortageSpectatorIds(
          updatedSession,
          config,
          nextShortageSpectatorIds,
        ),
      };
    }
    return {
      session,
      betPhase: null,
      activeRound,
      activeCycleNo: cycleNo,
      activeRoundChinchiroSettings: null,
      roundBlock: null,
      shortageSpectatorIds: nextShortageSpectatorIds,
    };
  }

  return {
    session,
    betPhase: {
      parentId,
      childIds,
      cycleNo,
      activeChildIndex: 0,
      bets: {},
    },
    activeRound: null,
    activeCycleNo: cycleNo,
    activeRoundChinchiroSettings: extractLocalChinchiroSettings(config),
    roundBlock: null,
    shortageSpectatorIds: nextShortageSpectatorIds,
  };
}

function openChinchiroRoundFromBetPhase(
  state: LocalSessionStoreState,
  betPhase: LocalBetPhase,
  childBets: Record<string, number>,
): LocalSessionStoreState {
  const chinchiroState = createChinchiroRound({
    parentId: betPhase.parentId,
    childIds: betPhase.childIds,
    baseBet: state.config.baseBet,
    childBets,
    maxRolls: state.config.maxRolls,
  });
  return {
    ...state,
    betPhase: null,
    activeRound: { gameType: "chinchiro", state: chinchiroState },
    activeCycleNo: betPhase.cycleNo,
    roundBlock: null,
  };
}

function reduceConfirmChildBet(
  state: LocalSessionStoreState,
  childId: string,
  roundIndex: number,
  amount: number,
): LocalSessionStoreState {
  if (state.session?.status !== "playing" || !state.betPhase) return state;
  if (state.session.rounds.length !== roundIndex) return state;

  const activeChildId = state.betPhase.childIds[state.betPhase.activeChildIndex];
  if (!activeChildId || activeChildId !== childId) return state;

  const child = state.session.participants.find((participant) => participant.id === activeChildId);
  if (!child || amount > MAX_CUSTOM_BET_AMOUNT || !canPlaceBetAmount(child.currentChips, amount)) {
    return state;
  }

  const nextBets: Record<string, number> = { ...state.betPhase.bets, [activeChildId]: amount };
  const nextIndex = state.betPhase.activeChildIndex + 1;
  if (nextIndex < state.betPhase.childIds.length) {
    return {
      ...state,
      betPhase: { ...state.betPhase, activeChildIndex: nextIndex, bets: nextBets },
    };
  }
  return openChinchiroRoundFromBetPhase(state, state.betPhase, nextBets);
}

function reduceSkipBetPhaseWithDefault(state: LocalSessionStoreState): LocalSessionStoreState {
  if (state.session?.status !== "playing" || !state.betPhase) return state;

  const shortageChildIds = findDefaultBetShortageChildIds({
    participants: state.session.participants,
    childIds: state.betPhase.childIds,
    confirmedBets: state.betPhase.bets,
    baseBet: state.config.baseBet,
  });
  if (shortageChildIds.length > 0) return state;

  const participantById = new Map(
    state.session.participants.map((participant) => [participant.id, participant]),
  );
  const resolvedBets: Record<string, number> = {};
  for (const childId of state.betPhase.childIds) {
    const confirmed = state.betPhase.bets[childId];
    if (confirmed !== undefined) {
      resolvedBets[childId] = confirmed;
      continue;
    }
    const child = participantById.get(childId);
    if (
      !child ||
      state.config.baseBet > MAX_CUSTOM_BET_AMOUNT ||
      !canPlaceBetAmount(child.currentChips, state.config.baseBet)
    ) {
      return state;
    }
    resolvedBets[childId] = state.config.baseBet;
  }
  return openChinchiroRoundFromBetPhase(state, state.betPhase, resolvedBets);
}

function reduceApplyRoll(
  state: LocalSessionStoreState,
  dice: Extract<LocalSessionAction, { type: "APPLY_ROLL" }>["dice"],
): LocalSessionStoreState {
  if (
    !state.session ||
    state.betPhase !== null ||
    !state.activeRound ||
    state.activeRound.gameType !== "chinchiro" ||
    state.activeRound.state.phase === "SETTLED"
  ) {
    return state;
  }
  const nextState = applyRollToRound(state.activeRound.state, dice);
  const nextRound: ActiveRound = { gameType: "chinchiro", state: nextState };
  if (nextState.phase !== "SETTLED") {
    return { ...state, activeRound: nextRound };
  }
  const updatedSession = recordRoundAndAdvanceParent(state.session, {
    gameType: "chinchiro",
    parentParticipantId: nextState.parentId,
    cycleNo: state.activeCycleNo ?? state.session.cycleNo,
    chipDeltas: nextState.chipDeltas,
  });
  return {
    ...state,
    session: updatedSession,
    activeRound: nextRound,
    shortageSpectatorIds: syncShortageSpectatorIds(
      updatedSession,
      state.config,
      state.shortageSpectatorIds,
    ),
  };
}

function reduceApplyBlackjackAction(
  state: LocalSessionStoreState,
  blackjackAction: Extract<LocalSessionAction, { type: "APPLY_BLACKJACK_ACTION" }>["action"],
): LocalSessionStoreState {
  if (
    !state.session ||
    !state.activeRound ||
    state.activeRound.gameType !== "blackjack" ||
    state.activeRound.state.phase === "SETTLED"
  ) {
    return state;
  }
  const nextState = applyBlackjackAction(state.activeRound.state, blackjackAction);
  const nextRound: ActiveRound = { gameType: "blackjack", state: nextState };
  if (nextState.phase !== "SETTLED") {
    return { ...state, activeRound: nextRound };
  }
  const updatedSession = recordRoundAndAdvanceParent(state.session, {
    gameType: "blackjack",
    parentParticipantId: nextState.parentId,
    cycleNo: state.activeCycleNo ?? state.session.cycleNo,
    chipDeltas: nextState.chipDeltas,
  });
  return {
    ...state,
    session: updatedSession,
    activeRound: nextRound,
    shortageSpectatorIds: syncShortageSpectatorIds(
      updatedSession,
      state.config,
      state.shortageSpectatorIds,
    ),
  };
}

function reduceSwitchGame(
  state: LocalSessionStoreState,
  gameType: GameType,
): LocalSessionStoreState {
  if (state.session?.status === "finished") {
    return state;
  }
  if (
    gameType === state.config.gameType &&
    (state.betPhase !== null || state.activeRound !== null)
  ) {
    return state;
  }
  const nextConfig: LocalSessionConfig = {
    ...state.config,
    gameType,
  };
  const nextShortageSpectatorIds = gameType === "chinchiro" ? [] : state.shortageSpectatorIds;
  if (state.session?.status !== "playing") {
    return { ...state, config: nextConfig, shortageSpectatorIds: nextShortageSpectatorIds };
  }
  return {
    ...state,
    config: nextConfig,
    ...startRoundForSession(state.session, nextConfig, nextShortageSpectatorIds),
  };
}

function reduceNextRound(state: LocalSessionStoreState): LocalSessionStoreState {
  if (state.session?.status !== "playing" || state.betPhase !== null) {
    return state;
  }
  const canStartFromSettled = state.activeRound !== null && isActiveRoundSettled(state.activeRound);
  const canResumeFromPaused = state.activeRound === null;
  if (!canStartFromSettled && !canResumeFromPaused) {
    return state;
  }
  return {
    ...state,
    ...startRoundForSession(state.session, state.config, state.shortageSpectatorIds),
  };
}

function reduceContinueWithShortageSpectators(
  state: LocalSessionStoreState,
): LocalSessionStoreState {
  if (
    state.session?.status !== "playing" ||
    state.config.gameType !== "blackjack" ||
    state.betPhase !== null ||
    state.activeRound !== null ||
    state.roundBlock?.reason !== "fixed_bet_shortage" ||
    state.roundBlock.continuationLineup === null
  ) {
    return state;
  }
  const mergedShortageSpectatorIds = mergeShortageSpectatorIds({
    participants: state.session.participants,
    baseBet: state.config.baseBet,
    existingIds: state.shortageSpectatorIds,
    newlyAcknowledgedIds: state.roundBlock.shortageParticipantIds,
  });
  return {
    ...state,
    ...startRoundForSession(state.session, state.config, mergedShortageSpectatorIds),
  };
}

function reduceAddChips(
  state: LocalSessionStoreState,
  participantId: string,
  amount: number,
): LocalSessionStoreState {
  if (state.session?.status !== "playing") {
    return state;
  }
  const isInProgressRound =
    state.betPhase !== null ||
    (state.activeRound !== null && !isActiveRoundSettled(state.activeRound));
  const updatedSession = addChipsToParticipant(state.session, participantId, amount, {
    preserveCurrentTurn: isInProgressRound,
  });
  const nextShortageSpectatorIds = syncShortageSpectatorIds(
    updatedSession,
    state.config,
    state.shortageSpectatorIds,
  );
  if (state.betPhase !== null || state.activeRound !== null) {
    return {
      ...state,
      session: updatedSession,
      shortageSpectatorIds: nextShortageSpectatorIds,
    };
  }
  const plan = planSessionRound(updatedSession, state.config, nextShortageSpectatorIds);
  return {
    ...state,
    session: updatedSession,
    roundBlock: plan.status === "blocked" ? toRoundBlock(plan) : null,
    shortageSpectatorIds: nextShortageSpectatorIds,
  };
}

function reduceFinishSession(state: LocalSessionStoreState): LocalSessionStoreState {
  if (!state.session || state.session.status === "finished") {
    return state;
  }
  const resumeSnapshot: LocalResumeSnapshot = {
    betPhase: state.betPhase,
    activeRound: state.activeRound,
    activeCycleNo: state.activeCycleNo,
    activeRoundChinchiroSettings: state.activeRoundChinchiroSettings,
    roundBlock: state.roundBlock,
    shortageSpectatorIds: state.shortageSpectatorIds,
  };
  const { session, summary } = finishSession(state.session);
  return {
    ...state,
    session,
    betPhase: null,
    activeRound: null,
    activeCycleNo: null,
    activeRoundChinchiroSettings: null,
    roundBlock: null,
    shortageSpectatorIds: [],
    resumeSnapshot,
    summary,
  };
}

function reduceResumeSession(state: LocalSessionStoreState): LocalSessionStoreState {
  if (state.session?.status !== "finished") {
    return state;
  }
  const resumedSession = resumeSession(state.session);
  if (state.resumeSnapshot) {
    return {
      ...state,
      session: resumedSession,
      betPhase: state.resumeSnapshot.betPhase,
      activeRound: state.resumeSnapshot.activeRound,
      activeCycleNo: state.resumeSnapshot.activeCycleNo,
      activeRoundChinchiroSettings: state.resumeSnapshot.activeRoundChinchiroSettings,
      roundBlock: state.resumeSnapshot.roundBlock,
      shortageSpectatorIds: syncShortageSpectatorIds(
        resumedSession,
        state.config,
        state.resumeSnapshot.shortageSpectatorIds,
      ),
      resumeSnapshot: null,
      summary: [],
    };
  }
  return {
    ...state,
    ...startRoundForSession(resumedSession, state.config, []),
    resumeSnapshot: null,
    summary: [],
  };
}

export function localSessionReducer(
  state: LocalSessionStoreState,
  action: LocalSessionAction,
): LocalSessionStoreState {
  switch (action.type) {
    case "START_SESSION": {
      const players = action.playerNames.map((name, index) => ({
        id: `local-${index + 1}`,
        userId: null,
        displayName: name.trim() || `PLAYER ${index + 1}`,
      }));
      const baseSession = createSession({
        id: `local-session-${Date.now()}`,
        mode: "local",
        initialChips: action.config.initialChips,
        players,
      });
      return {
        config: action.config,
        ...startRoundForSession(baseSession, action.config, []),
        resumeSnapshot: null,
        summary: [],
      };
    }

    case "CONFIRM_CHILD_BET":
      return reduceConfirmChildBet(state, action.childId, action.roundIndex, action.amount);

    case "SKIP_BET_PHASE_WITH_DEFAULT":
      return reduceSkipBetPhaseWithDefault(state);

    case "APPLY_ROLL":
      return reduceApplyRoll(state, action.dice);

    case "APPLY_BLACKJACK_ACTION":
      return reduceApplyBlackjackAction(state, action.action);

    case "SWITCH_GAME":
      return reduceSwitchGame(state, action.gameType);

    case "SET_PRESENTATION_FREQUENCY":
      return {
        ...state,
        config: {
          ...state.config,
          presentationFrequency: action.presentationFrequency,
        },
      };

    case "UPDATE_CHINCHIRO_SETTINGS": {
      const nextConfig = applyLocalChinchiroSettingsUpdate(state.config, action.settings);
      return nextConfig ? { ...state, config: nextConfig } : state;
    }

    case "NEXT_ROUND":
      return reduceNextRound(state);

    case "CONTINUE_WITH_SHORTAGE_SPECTATORS":
      return reduceContinueWithShortageSpectators(state);

    case "ADD_CHIPS":
      return reduceAddChips(state, action.participantId, action.amount);

    case "FINISH_SESSION":
      return reduceFinishSession(state);

    case "RESUME_SESSION":
      return reduceResumeSession(state);

    case "RESET": {
      return INITIAL_LOCAL_SESSION_STATE;
    }
  }
}
