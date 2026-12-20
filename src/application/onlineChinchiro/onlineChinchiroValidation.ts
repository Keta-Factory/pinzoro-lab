import type {
  OnlineChinchiroEventSummary,
  OnlineChinchiroRollRejectReason,
  OnlineChinchiroRollRequest,
  OnlineChinchiroRollResolution,
  OnlineChinchiroRoomContext,
  OnlineChinchiroSettlementRecord,
  TrackedChinchiroRound,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import {
  type ChinchiroRollAttemptIdentity,
  type ChinchiroRoundState,
  formatChinchiroRollAttemptKey,
  getChinchiroTurnPlayerId,
  parseChinchiroRollAttemptKey,
} from "@/domain/games/chinchiro/roundState";
import { type DiceRoll, evaluateHand } from "@/domain/games/chinchiro/rules";

export type ContextValidationResult =
  | {
      readonly ok: true;
      readonly activeRound: TrackedChinchiroRound;
      readonly attempt: ChinchiroRollAttemptIdentity;
    }
  | {
      readonly ok: false;
      readonly reason: OnlineChinchiroRollRejectReason;
    };

export function buildScopedAttemptKey(sessionId: string, attemptKey: string): string {
  return `${sessionId}::${attemptKey}`;
}

export function buildSettlementKey(sessionId: string, roundNo: number, epoch: number): string {
  return `${sessionId}::${roundNo}::${epoch}`;
}

export function validateBaseTurnContext(
  context: OnlineChinchiroRoomContext,
  sessionId: string,
): OnlineChinchiroRollRejectReason | null {
  if (context.isTransitioning) return "TRANSITIONING";
  if (
    context.sessionId !== sessionId ||
    context.sessionStatus !== "playing" ||
    context.currentGameType !== "chinchiro" ||
    context.activeRound === null
  ) {
    return "NO_ACTIVE_CHINCHIRO";
  }
  if (context.activeRound.state.phase === "SETTLED") return "ROUND_SETTLED";
  if (!context.isTurnBannerReady) return "TURN_BANNER_NOT_READY";
  return null;
}

export function validateTurnAttempt(
  activeRound: TrackedChinchiroRound,
  attempt: ChinchiroRollAttemptIdentity,
): OnlineChinchiroRollRejectReason | null {
  if (attempt.roundNo !== activeRound.roundNo) return "ROUND_MISMATCH";
  const currentTurnPlayerId = getChinchiroTurnPlayerId(activeRound.state);
  if (currentTurnPlayerId === null || attempt.actorParticipantId !== currentTurnPlayerId) {
    return "TURN_MISMATCH";
  }
  if (
    attempt.rollIndex !== activeRound.state.rollsUsed ||
    attempt.rollIndex >= activeRound.state.maxRolls
  ) {
    return "ATTEMPT_MISMATCH";
  }
  return null;
}

export function validateRollRequest(
  context: OnlineChinchiroRoomContext,
  input: OnlineChinchiroRollRequest,
): ContextValidationResult {
  const baseError = validateBaseTurnContext(context, input.sessionId);
  if (baseError !== null || context.activeRound === null) {
    return { ok: false, reason: baseError ?? "NO_ACTIVE_CHINCHIRO" };
  }

  const parsed = parseChinchiroRollAttemptKey(input.attemptKey);
  if (!parsed || formatChinchiroRollAttemptKey(parsed) !== input.attemptKey) {
    return { ok: false, reason: "INVALID_ATTEMPT_KEY" };
  }
  if (parsed.actorParticipantId !== input.actorParticipantId) {
    return { ok: false, reason: "ACTOR_MISMATCH" };
  }
  if (parsed.roundNo !== input.roundNo || parsed.rollIndex !== input.rollIndex) {
    return { ok: false, reason: "INVALID_ATTEMPT_KEY" };
  }

  const turnError = validateTurnAttempt(context.activeRound, parsed);
  if (turnError !== null) return { ok: false, reason: turnError };
  return { ok: true, activeRound: context.activeRound, attempt: parsed };
}

export function buildResolution(
  rollId: string,
  sessionId: string,
  attempt: ChinchiroRollAttemptIdentity,
  dice: DiceRoll,
  nextRoundState: ChinchiroRoundState,
): OnlineChinchiroRollResolution {
  const normalizedDice: DiceRoll = [dice[0], dice[1], dice[2]];
  return {
    rollId,
    sessionId,
    attempt,
    attemptKey: formatChinchiroRollAttemptKey(attempt),
    dice: normalizedDice,
    hand: evaluateHand(normalizedDice),
    nextRoundState,
    nextTurnPlayerId: getChinchiroTurnPlayerId(nextRoundState),
    settled: nextRoundState.phase === "SETTLED",
    chipDeltas: nextRoundState.chipDeltas,
  };
}

export function buildEventSummary(
  context: OnlineChinchiroRoomContext,
  resolution: OnlineChinchiroRollResolution,
): OnlineChinchiroEventSummary {
  const actorId = resolution.attempt.actorParticipantId;
  return {
    actorParticipantId: actorId,
    rollIndex: resolution.attempt.rollIndex,
    actorDisplayName: context.participantNames[actorId] ?? "プレイヤー",
    dice: resolution.dice,
    hand: resolution.hand,
  };
}

export function isChinchiroRoundVerifiedForSettlement(
  activeRound: TrackedChinchiroRound | null,
): boolean {
  return activeRound !== null && activeRound.historySource !== "state_sync";
}

export function isStillCurrentSettledChinchiroRound(
  live: OnlineChinchiroRoomContext,
  record: OnlineChinchiroSettlementRecord,
): boolean {
  return (
    live.sessionId === record.sessionId &&
    live.sessionStatus === "playing" &&
    live.currentGameType === "chinchiro" &&
    live.roundCount < record.roundNo &&
    live.activeRound !== null &&
    isChinchiroRoundVerifiedForSettlement(live.activeRound) &&
    live.activeRound.roundNo === record.roundNo &&
    live.activeRound.state.phase === "SETTLED" &&
    live.activeRound.state.parentId === record.parentParticipantId
  );
}
