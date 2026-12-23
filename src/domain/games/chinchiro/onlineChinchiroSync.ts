import type {
  TrackedActiveRound,
  VerifiedChinchiroRollRecord,
} from "@/domain/games/chinchiro/onlineRollSync";
import {
  applyVerifiedRollToRound,
  type ChinchiroRoundState,
  createChinchiroRound,
  getChinchiroTurnPlayerId,
} from "@/domain/games/chinchiro/roundState";
import type { ChinchiroHand } from "@/domain/games/chinchiro/rules";
import { buildChinchiroTurnKey } from "@/domain/games/chinchiro/turnBanner";

export interface ActiveChinchiroTurnMeta {
  readonly turnKey: string | null;
  readonly rollsUsed: number;
  readonly requiredParticipantIds: readonly string[];
}

export interface OnlineChinchiroStateSyncPayload {
  readonly roundNo: number;
  readonly parentId: string;
  readonly childIds: readonly string[];
  readonly rolls: readonly VerifiedChinchiroRollRecord[];
}

export interface ParsedChinchiroTurnKey {
  readonly roundNo: number;
  readonly phase: "PARENT_TURN" | "CHILD_TURNS";
  readonly activePlayerId: string;
}

export type TurnBannerAckSyncAction = "send_state" | "request_state" | "none";

export function resolveActiveChinchiroTurnMeta(
  trackedRound: TrackedActiveRound | null,
): ActiveChinchiroTurnMeta {
  if (trackedRound?.round.gameType !== "chinchiro") {
    return { turnKey: null, rollsUsed: 0, requiredParticipantIds: [] };
  }
  const { state } = trackedRound.round;
  if (state.phase === "SETTLED") {
    return { turnKey: null, rollsUsed: state.rollsUsed, requiredParticipantIds: [] };
  }
  const activePlayerId = getChinchiroTurnPlayerId(state);
  if (!activePlayerId) {
    return { turnKey: null, rollsUsed: state.rollsUsed, requiredParticipantIds: [] };
  }
  return {
    turnKey: buildChinchiroTurnKey({
      roundNo: trackedRound.roundNo,
      phase: state.phase,
      activePlayerId,
    }),
    rollsUsed: state.rollsUsed,
    requiredParticipantIds: [state.parentId, ...state.childIds],
  };
}

export function parseChinchiroTurnKey(turnKey: string): ParsedChinchiroTurnKey | null {
  const firstSep = turnKey.indexOf(":");
  if (firstSep <= 0) return null;
  const secondSep = turnKey.indexOf(":", firstSep + 1);
  if (secondSep <= firstSep + 1 || secondSep >= turnKey.length - 1) return null;

  const roundRaw = turnKey.slice(0, firstSep);
  const phaseRaw = turnKey.slice(firstSep + 1, secondSep);
  const activePlayerId = turnKey.slice(secondSep + 1);

  if (!/^\d+$/.test(roundRaw)) return null;
  const roundNo = Number(roundRaw);
  if (!Number.isSafeInteger(roundNo) || roundNo < 1) return null;
  if (phaseRaw !== "PARENT_TURN" && phaseRaw !== "CHILD_TURNS") return null;

  return {
    roundNo,
    phase: phaseRaw,
    activePlayerId,
  };
}

function getPhaseRank(phase: ChinchiroRoundState["phase"]): number {
  if (phase === "CHILD_TURNS") return 0;
  if (phase === "PARENT_TURN") return 1;
  return 2;
}

export function compareChinchiroRoundProgress(
  left: ChinchiroRoundState,
  right: ChinchiroRoundState,
): number {
  const phaseDiff = getPhaseRank(left.phase) - getPhaseRank(right.phase);
  if (phaseDiff !== 0) return phaseDiff;
  if (left.phase === "CHILD_TURNS" && right.phase === "CHILD_TURNS") {
    const childDiff = left.activeChildIndex - right.activeChildIndex;
    if (childDiff !== 0) return childDiff;
  }
  return left.rollsUsed - right.rollsUsed;
}

function areChinchiroHandsEqual(
  left: ChinchiroHand | null | undefined,
  right: ChinchiroHand | null | undefined,
): boolean {
  if (!left || !right) return !left && !right;
  return (
    left.kind === right.kind && left.rank === right.rank && left.multiplier === right.multiplier
  );
}

function isCompatibleWithExistingChinchiroState(
  current: ChinchiroRoundState,
  candidate: ChinchiroRoundState,
): boolean {
  if (
    current.parentHand !== null &&
    !areChinchiroHandsEqual(current.parentHand, candidate.parentHand)
  ) {
    return false;
  }
  for (const [childId, hand] of Object.entries(current.childHands)) {
    if (!areChinchiroHandsEqual(hand, candidate.childHands[childId])) {
      return false;
    }
  }
  return true;
}

function matchesLineup(
  state: ChinchiroRoundState,
  payload: Pick<OnlineChinchiroStateSyncPayload, "parentId" | "childIds">,
): boolean {
  if (state.parentId !== payload.parentId) return false;
  if (state.childIds.length !== payload.childIds.length) return false;
  return state.childIds.every((childId, index) => childId === payload.childIds[index]);
}

export function applyOnlineChinchiroStateSync(
  trackedRound: TrackedActiveRound | null,
  payload: OnlineChinchiroStateSyncPayload,
): TrackedActiveRound | null {
  if (trackedRound?.round.gameType !== "chinchiro") return null;
  if (trackedRound.roundNo !== payload.roundNo) return null;

  const currentState = trackedRound.round.state;
  if (!matchesLineup(currentState, payload)) return null;

  const maxPossibleRolls = (1 + currentState.childIds.length) * currentState.maxRolls;
  if (payload.rolls.length === 0 || payload.rolls.length > maxPossibleRolls) {
    return null;
  }

  let replayed = createChinchiroRound({
    parentId: currentState.parentId,
    childIds: currentState.childIds,
    baseBet: currentState.baseBet,
    childBets: currentState.childBets,
    maxRolls: currentState.maxRolls,
  });

  for (const roll of payload.rolls) {
    const verified = applyVerifiedRollToRound(
      replayed,
      roll.dice,
      {
        roundNo: payload.roundNo,
        actorParticipantId: roll.actorParticipantId,
        rollIndex: roll.rollIndex,
      },
      payload.roundNo,
    );
    if (!verified.accepted) return null;
    replayed = verified.state;
  }

  if (!isCompatibleWithExistingChinchiroState(currentState, replayed)) {
    return null;
  }
  if (compareChinchiroRoundProgress(replayed, currentState) <= 0) {
    return null;
  }

  return {
    roundNo: trackedRound.roundNo,
    ...(trackedRound.cycleNo !== undefined ? { cycleNo: trackedRound.cycleNo } : {}),
    ...(trackedRound.chinchiroRates !== undefined
      ? { chinchiroRates: trackedRound.chinchiroRates }
      : {}),
    round: { gameType: "chinchiro", state: replayed },
    chinchiroRolls: payload.rolls.map((roll) => ({
      actorParticipantId: roll.actorParticipantId,
      rollIndex: roll.rollIndex,
      dice: [roll.dice[0], roll.dice[1], roll.dice[2]],
    })),
    chinchiroHistorySource: "state_sync",
  };
}

export function buildOnlineChinchiroStateSyncPayload(
  trackedRound: TrackedActiveRound | null,
): OnlineChinchiroStateSyncPayload | null {
  if (trackedRound?.round.gameType !== "chinchiro") return null;
  const rolls = trackedRound.chinchiroRolls;
  if (!rolls || rolls.length === 0) return null;
  const { state } = trackedRound.round;
  return {
    roundNo: trackedRound.roundNo,
    parentId: state.parentId,
    childIds: [...state.childIds],
    rolls: rolls.map((roll) => ({
      actorParticipantId: roll.actorParticipantId,
      rollIndex: roll.rollIndex,
      dice: [roll.dice[0], roll.dice[1], roll.dice[2]],
    })),
  };
}

function resolveTurnKeyOrderInRound(
  turnKey: string,
  state: Pick<ChinchiroRoundState, "parentId" | "childIds">,
  roundNo: number,
): number | null {
  const parsed = parseChinchiroTurnKey(turnKey);
  if (!parsed || parsed.roundNo !== roundNo) return null;
  if (parsed.phase === "CHILD_TURNS") {
    const childIndex = state.childIds.indexOf(parsed.activePlayerId);
    return childIndex >= 0 ? childIndex : null;
  }
  return parsed.activePlayerId === state.parentId ? state.childIds.length : null;
}

function resolveActiveTurnOrderInRound(state: ChinchiroRoundState): number {
  if (state.phase === "CHILD_TURNS") return state.activeChildIndex;
  if (state.phase === "PARENT_TURN") return state.childIds.length;
  return state.childIds.length + 1;
}

export function resolveTurnBannerAckSyncAction(input: {
  readonly trackedRound: TrackedActiveRound | null;
  readonly eventTurnKey: string;
  readonly eventParticipantId: string;
  readonly eventIsReply?: boolean;
  readonly selfParticipantId: string | null | undefined;
}): TurnBannerAckSyncAction {
  const { trackedRound, eventTurnKey, eventParticipantId, eventIsReply, selfParticipantId } = input;
  if (!selfParticipantId || eventParticipantId === selfParticipantId) {
    return "none";
  }
  if (trackedRound?.round.gameType !== "chinchiro") {
    return "none";
  }
  const { state } = trackedRound.round;
  const lineupIds = [state.parentId, ...state.childIds];
  if (!lineupIds.includes(eventParticipantId)) {
    return "none";
  }
  const eventOrder = resolveTurnKeyOrderInRound(eventTurnKey, state, trackedRound.roundNo);
  if (eventOrder === null) {
    return "none";
  }
  const activeOrder = resolveActiveTurnOrderInRound(state);
  if (eventOrder > activeOrder) {
    return "request_state";
  }
  if (eventIsReply === true) {
    return "none";
  }
  if ((trackedRound.chinchiroRolls?.length ?? 0) === 0) {
    return "none";
  }
  if (eventOrder < activeOrder || state.rollsUsed > 0) {
    return "send_state";
  }
  return "none";
}

export function resolveChinchiroSyncRequestReplies(input: {
  readonly trackedRound: TrackedActiveRound | null;
  readonly requestRoundNo: number;
  readonly requesterParticipantId: string;
  readonly selfParticipantId: string | null | undefined;
  readonly roomParticipantIds: readonly string[];
  readonly hasRecordedSelfAck: boolean;
}): {
  readonly sendState: boolean;
  readonly sendTurnBannerAck: boolean;
} {
  const {
    trackedRound,
    requestRoundNo,
    requesterParticipantId,
    selfParticipantId,
    roomParticipantIds,
    hasRecordedSelfAck,
  } = input;
  if (
    !selfParticipantId ||
    requesterParticipantId === selfParticipantId ||
    trackedRound?.round.gameType !== "chinchiro" ||
    trackedRound.roundNo !== requestRoundNo ||
    !roomParticipantIds.includes(requesterParticipantId)
  ) {
    return { sendState: false, sendTurnBannerAck: false };
  }
  const { state } = trackedRound.round;
  return {
    sendState: (trackedRound.chinchiroRolls?.length ?? 0) > 0,
    sendTurnBannerAck: hasRecordedSelfAck && state.phase !== "SETTLED",
  };
}

export function shouldRequestChinchiroSyncOnRejectedRoll(input: {
  readonly rejectReason: string;
  readonly attemptRoundNo: number | undefined;
  readonly currentRoundNo: number;
  readonly actorParticipantId: string;
  readonly selfParticipantId: string | undefined;
}): boolean {
  return (
    (input.rejectReason === "TURN_MISMATCH" || input.rejectReason === "ATTEMPT_MISMATCH") &&
    (input.attemptRoundNo === undefined || input.attemptRoundNo === input.currentRoundNo) &&
    input.actorParticipantId !== input.selfParticipantId
  );
}
