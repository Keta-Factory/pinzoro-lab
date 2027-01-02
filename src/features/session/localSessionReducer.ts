import { isActiveRoundSettled, type LocalActiveRound } from "@/domain/games/activeRound";
import {
  applyBlackjackAction,
  type BlackjackAction,
  createBlackjackRound,
} from "@/domain/games/blackjack/roundState";
import type { CasualChinchiroState, ChinchiroPlayMode } from "@/domain/games/chinchiro/casualRules";
import {
  applyOfflineRollToRound,
  type OfflineChinchiroRollOutcome,
} from "@/domain/games/chinchiro/diceRules";
import {
  type ChinchiroRendererMode,
  DEFAULT_CHINCHIRO_RENDERER_MODE,
  DEFAULT_SHONBEN_RATE_PERCENT,
  type OfflineChinchiroDiceSettings,
} from "@/domain/games/chinchiro/diceSettings";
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
import { createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import { mergeShortageSpectatorIds } from "@/domain/session/participation";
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
  confirmChildBetInPhase,
  type LocalBetPhase,
  resolveSkipBetPhaseAmounts,
  updateConfirmedChildBetInPhase,
} from "@/features/session/localBetPhase";
import {
  createCasualMatchFromNames,
  isCasualChinchiroConfig,
  reduceCasualRestart,
  reduceCasualRoll,
} from "@/features/session/localCasualSession";
import {
  applyLocalChinchiroSettingsUpdate,
  extractLocalChinchiroSettings,
  extractLocalDiceSettings,
} from "@/features/session/localChinchiroSettings";
import {
  type LocalRoundBlock,
  planSessionRound,
  syncShortageSpectatorIds,
  toRoundBlock,
} from "@/features/session/localSessionPlanning";

export type { LocalBetPhase } from "@/features/session/localBetPhase";
export type { LocalRoundBlock } from "@/features/session/localSessionPlanning";

export interface LocalSessionConfig {
  readonly gameType: GameType;
  readonly chinchiroPlayMode?: ChinchiroPlayMode;
  readonly chinchiroRendererMode?: ChinchiroRendererMode;
  readonly shonbenRatePercent?: number;
  readonly initialChips: number;
  readonly baseBet: number;
  readonly maxRolls: number;
  readonly allowVita: boolean;
  readonly vitaTriggerRate: number;
  readonly presentationFrequency: PresentationFrequency;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly vitaFrequency?: VitaFrequencyPreset;
}

interface LocalResumeSnapshot {
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: LocalActiveRound | null;
  readonly activeCycleNo: number | null;
  readonly activeRoundChinchiroSettings: ChinchiroMatchSettings | null;
  readonly activeRoundDiceSettings?: OfflineChinchiroDiceSettings | null;
  readonly roundBlock: LocalRoundBlock | null;
  readonly shortageSpectatorIds: readonly string[];
}

export interface LocalSessionStoreState {
  readonly config: LocalSessionConfig;
  readonly session: SessionState | null;
  readonly casualMatch: CasualChinchiroState | null;
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: LocalActiveRound | null;
  readonly activeCycleNo: number | null;
  readonly activeRoundChinchiroSettings: ChinchiroMatchSettings | null;
  readonly activeRoundDiceSettings?: OfflineChinchiroDiceSettings | null;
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
  | {
      readonly type: "UPDATE_CONFIRMED_CHILD_BET";
      readonly childId: string;
      readonly roundIndex: number;
      readonly amount: number;
    }
  | { readonly type: "SKIP_BET_PHASE_WITH_DEFAULT" }
  | { readonly type: "APPLY_ROLL"; readonly dice: DiceRoll | OfflineChinchiroRollOutcome }
  | { readonly type: "RESTART_CASUAL_MATCH" }
  | { readonly type: "APPLY_BLACKJACK_ACTION"; readonly action: BlackjackAction }
  | { readonly type: "SWITCH_GAME"; readonly gameType: GameType }
  | {
      readonly type: "SET_PRESENTATION_FREQUENCY";
      readonly presentationFrequency: PresentationFrequency;
    }
  | {
      readonly type: "UPDATE_CHINCHIRO_SETTINGS";
      readonly settings: ChinchiroMatchSettings;
      readonly diceSettings?: OfflineChinchiroDiceSettings;
    }
  | { readonly type: "NEXT_ROUND" }
  | { readonly type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" }
  | { readonly type: "ADD_CHIPS"; readonly participantId: string; readonly amount: number }
  | { readonly type: "FINISH_SESSION" }
  | { readonly type: "RESUME_SESSION" }
  | { readonly type: "RESET" };

export const INITIAL_LOCAL_SESSION_STATE: LocalSessionStoreState = {
  config: {
    gameType: "chinchiro",
    chinchiroPlayMode: "standard",
    chinchiroRendererMode: DEFAULT_CHINCHIRO_RENDERER_MODE,
    shonbenRatePercent: DEFAULT_SHONBEN_RATE_PERCENT,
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
  casualMatch: null,
  betPhase: null,
  activeRound: null,
  activeCycleNo: null,
  activeRoundChinchiroSettings: null,
  activeRoundDiceSettings: null,
  roundBlock: null,
  shortageSpectatorIds: [],
  resumeSnapshot: null,
  summary: [],
};

function startRoundForSession(
  session: SessionState,
  config: LocalSessionConfig,
  shortageSpectatorIds: readonly string[],
): {
  readonly session: SessionState;
  readonly betPhase: LocalBetPhase | null;
  readonly activeRound: LocalActiveRound | null;
  readonly activeCycleNo: number | null;
  readonly activeRoundChinchiroSettings: ChinchiroMatchSettings | null;
  readonly activeRoundDiceSettings: OfflineChinchiroDiceSettings | null;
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
      activeRoundDiceSettings: null,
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
    const activeRound: LocalActiveRound = { gameType: "blackjack", state: bjState };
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
        activeRoundDiceSettings: null,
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
      activeRoundDiceSettings: null,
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
    activeRoundDiceSettings: extractLocalDiceSettings(config),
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
  const result = confirmChildBetInPhase({
    session: state.session,
    betPhase: state.betPhase,
    childId,
    roundIndex,
    amount,
  });
  if (result.status === "ignored") return state;
  if (result.status === "continue") {
    return { ...state, betPhase: result.betPhase };
  }
  return openChinchiroRoundFromBetPhase(state, state.betPhase, result.childBets);
}

function reduceUpdateConfirmedChildBet(
  state: LocalSessionStoreState,
  childId: string,
  roundIndex: number,
  amount: number,
): LocalSessionStoreState {
  if (
    state.session?.status !== "playing" ||
    state.config.gameType !== "chinchiro" ||
    !state.betPhase ||
    state.activeRound !== null
  ) {
    return state;
  }
  const nextBetPhase = updateConfirmedChildBetInPhase({
    session: state.session,
    betPhase: state.betPhase,
    childId,
    roundIndex,
    amount,
  });
  return nextBetPhase ? { ...state, betPhase: nextBetPhase } : state;
}

function reduceSkipBetPhaseWithDefault(state: LocalSessionStoreState): LocalSessionStoreState {
  if (state.session?.status !== "playing" || !state.betPhase) return state;
  const resolvedBets = resolveSkipBetPhaseAmounts({
    session: state.session,
    betPhase: state.betPhase,
    baseBet: state.config.baseBet,
  });
  return resolvedBets ? openChinchiroRoundFromBetPhase(state, state.betPhase, resolvedBets) : state;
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
  const nextState = applyOfflineRollToRound(state.activeRound.state, dice);
  const nextRound: LocalActiveRound = { gameType: "chinchiro", state: nextState };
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
  const nextRound: LocalActiveRound = { gameType: "blackjack", state: nextState };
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
    activeRoundDiceSettings: state.activeRoundDiceSettings ?? null,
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
    activeRoundDiceSettings: null,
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
      activeRoundDiceSettings: state.resumeSnapshot.activeRoundDiceSettings ?? null,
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
      const normalizedDice = extractLocalDiceSettings(action.config);
      if (isCasualChinchiroConfig(action.config)) {
        return {
          ...INITIAL_LOCAL_SESSION_STATE,
          config: {
            ...action.config,
            chinchiroPlayMode: "casual",
            chinchiroRendererMode: normalizedDice.rendererMode,
            shonbenRatePercent: normalizedDice.shonbenRatePercent,
          },
          casualMatch: createCasualMatchFromNames(action.playerNames),
        };
      }
      const players = action.playerNames.map((name, index) => ({
        id: `local-${index + 1}`,
        userId: null,
        displayName: name.trim() || `PLAYER ${index + 1}`,
      }));
      const normalizedConfig: LocalSessionConfig = {
        ...action.config,
        chinchiroPlayMode: "standard",
        chinchiroRendererMode: normalizedDice.rendererMode,
        shonbenRatePercent: normalizedDice.shonbenRatePercent,
      };
      const baseSession = createSession({
        id: `local-session-${Date.now()}`,
        mode: "local",
        initialChips: normalizedConfig.initialChips,
        players,
      });
      return {
        config: normalizedConfig,
        casualMatch: null,
        ...startRoundForSession(baseSession, normalizedConfig, []),
        resumeSnapshot: null,
        summary: [],
      };
    }

    case "CONFIRM_CHILD_BET":
      return reduceConfirmChildBet(state, action.childId, action.roundIndex, action.amount);

    case "UPDATE_CONFIRMED_CHILD_BET":
      return reduceUpdateConfirmedChildBet(state, action.childId, action.roundIndex, action.amount);

    case "SKIP_BET_PHASE_WITH_DEFAULT":
      return reduceSkipBetPhaseWithDefault(state);

    case "APPLY_ROLL":
      if (state.casualMatch !== null) {
        return { ...state, casualMatch: reduceCasualRoll(state.casualMatch, action.dice) };
      }
      return reduceApplyRoll(state, action.dice);

    case "RESTART_CASUAL_MATCH":
      if (state.casualMatch === null) {
        return state;
      }
      return { ...state, casualMatch: reduceCasualRestart(state.casualMatch) };

    case "APPLY_BLACKJACK_ACTION":
      return reduceApplyBlackjackAction(state, action.action);

    case "SWITCH_GAME":
      if (state.casualMatch !== null) {
        return state;
      }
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
      const nextConfig = applyLocalChinchiroSettingsUpdate(
        state.config,
        action.settings,
        action.diceSettings,
      );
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
