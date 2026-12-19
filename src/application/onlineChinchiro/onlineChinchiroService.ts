import type {
  ApplyIncomingOnlineChinchiroRollResult,
  CommitOnlineChinchiroRollRequest,
  CommitOnlineChinchiroRollResult,
  ExecuteOnlineChinchiroRollResult,
  IncomingOnlineChinchiroRollEvent,
  OnlineChinchiroBroadcastPort,
  OnlineChinchiroDiceRoller,
  OnlineChinchiroErrorPort,
  OnlineChinchiroRollRejectReason,
  OnlineChinchiroRollRequest,
  OnlineChinchiroRollResolution,
  OnlineChinchiroRoomContext,
  OnlineChinchiroRoomStatePort,
  OnlineChinchiroService,
  OnlineChinchiroSettlementPort,
  OnlineChinchiroSettlementRecord,
  TrackedChinchiroRound,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import {
  buildEventSummary,
  buildResolution,
  buildScopedAttemptKey,
  buildSettlementKey,
  isStillCurrentSettledChinchiroRound,
  validateBaseTurnContext,
  validateRollRequest,
  validateTurnAttempt,
} from "@/application/onlineChinchiro/onlineChinchiroValidation";
import { rollThreeDice } from "@/domain/games/chinchiro/probability";
import {
  applyVerifiedRollToRound,
  type ChinchiroRollAttemptIdentity,
  parseChinchiroRollAttemptKey,
} from "@/domain/games/chinchiro/roundState";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";

export interface OnlineChinchiroServiceDeps {
  readonly statePort: OnlineChinchiroRoomStatePort;
  readonly broadcastPort: OnlineChinchiroBroadcastPort;
  readonly settlementPort: OnlineChinchiroSettlementPort;
  readonly errorPort?: OnlineChinchiroErrorPort;
  readonly rollDice?: OnlineChinchiroDiceRoller;
}

const MAX_TRACKED_COMMITTED_ATTEMPTS = 64;

export function createOnlineChinchiroService(
  deps: OnlineChinchiroServiceDeps,
): OnlineChinchiroService {
  const { statePort, broadcastPort, settlementPort, errorPort } = deps;
  const rollDice = deps.rollDice ?? (() => rollThreeDice());

  let pendingEpoch = 0;
  let pendingRoll: OnlineChinchiroRollResolution | null = null;
  let inFlightRequest: {
    readonly scopedKey: string;
    readonly epoch: number;
    readonly promise: Promise<ExecuteOnlineChinchiroRollResult>;
  } | null = null;
  const committedAttemptKeys: string[] = [];
  const committedAttemptSet = new Set<string>();
  const inFlightSettlementRounds = new Set<string>();

  const recordCommittedAttempt = (scopedKey: string) => {
    if (committedAttemptSet.has(scopedKey)) return;
    committedAttemptSet.add(scopedKey);
    committedAttemptKeys.push(scopedKey);
    while (committedAttemptKeys.length > MAX_TRACKED_COMMITTED_ATTEMPTS) {
      const oldest = committedAttemptKeys.shift();
      if (oldest !== undefined) committedAttemptSet.delete(oldest);
    }
  };

  const resetPending = () => {
    pendingEpoch += 1;
    pendingRoll = null;
    inFlightRequest = null;
    committedAttemptKeys.length = 0;
    committedAttemptSet.clear();
  };

  const settleCurrentRound = (): boolean => {
    const context = statePort.readState();
    const { activeRound } = context;
    if (
      activeRound?.state.phase !== "SETTLED" ||
      !context.isHost ||
      context.roundCount >= activeRound.roundNo
    ) {
      return false;
    }
    const settlementKey = buildSettlementKey(context.sessionId, activeRound.roundNo);
    if (inFlightSettlementRounds.has(settlementKey)) {
      return false;
    }

    const record: OnlineChinchiroSettlementRecord = {
      sessionId: context.sessionId,
      gameType: "chinchiro",
      cycleNo: activeRound.cycleNo ?? context.resolvedCycleNo,
      roundNo: activeRound.roundNo,
      parentParticipantId: activeRound.state.parentId,
      chipDeltas: activeRound.state.chipDeltas,
    };
    inFlightSettlementRounds.add(settlementKey);

    const run = async () => {
      const live = statePort.readState();
      if (!isStillCurrentSettledChinchiroRound(live, record)) return;
      await settlementPort.persistSettlement(record);
      await broadcastPort.publishRoundSettled({
        roundNo: record.roundNo,
        cycleNo: record.cycleNo,
        chipDeltas: record.chipDeltas,
      });
      await settlementPort.refreshAfterSettlement(record.roundNo);
    };

    const runner = settlementPort.runSerializedSettlement;
    void Promise.resolve()
      .then(() => (runner ? runner(record.roundNo, run) : run()))
      .catch((err: unknown) => {
        errorPort?.onSettlementError(
          err instanceof Error ? err.message : "精算の保存に失敗しました",
          err,
        );
      })
      .finally(() => {
        inFlightSettlementRounds.delete(settlementKey);
      });
    return true;
  };

  const executeFreshRoll = async (
    input: OnlineChinchiroRollRequest,
    scopedKey: string,
    capturedEpoch: number,
  ): Promise<ExecuteOnlineChinchiroRollResult> => {
    const dice = await rollDice();
    if (capturedEpoch !== pendingEpoch) {
      return { accepted: false, reason: "ROUND_MISMATCH" };
    }
    if (committedAttemptSet.has(scopedKey)) {
      return { accepted: false, reason: "ATTEMPT_MISMATCH" };
    }
    const liveContext = statePort.readState();
    const rechecked = validateRollRequest(liveContext, input);
    if (!rechecked.ok) {
      return { accepted: false, reason: rechecked.reason };
    }

    const verified = applyVerifiedRollToRound(
      rechecked.activeRound.state,
      dice,
      rechecked.attempt,
      rechecked.activeRound.roundNo,
    );
    if (!verified.accepted) {
      return { accepted: false, reason: verified.reason };
    }

    const resolution = buildResolution(
      liveContext.sessionId,
      rechecked.attempt,
      dice,
      verified.state,
    );
    pendingRoll = resolution;
    return { accepted: true, idempotentReplay: false, resolution };
  };

  const requestRoll = async (
    input: OnlineChinchiroRollRequest,
  ): Promise<ExecuteOnlineChinchiroRollResult> => {
    const context = statePort.readState();
    const validated = validateRollRequest(context, input);
    if (!validated.ok) {
      return { accepted: false, reason: validated.reason };
    }

    const scopedKey = buildScopedAttemptKey(input.sessionId, input.attemptKey);
    if (committedAttemptSet.has(scopedKey)) {
      return { accepted: false, reason: "ATTEMPT_MISMATCH" };
    }

    if (
      pendingRoll !== null &&
      pendingRoll.sessionId === input.sessionId &&
      pendingRoll.attemptKey === input.attemptKey
    ) {
      return { accepted: true, idempotentReplay: true, resolution: pendingRoll };
    }

    if (
      inFlightRequest !== null &&
      inFlightRequest.scopedKey === scopedKey &&
      inFlightRequest.epoch === pendingEpoch
    ) {
      const existing = await inFlightRequest.promise;
      return existing.accepted ? { ...existing, idempotentReplay: true } : existing;
    }

    const capturedEpoch = pendingEpoch;
    const promise = executeFreshRoll(input, scopedKey, capturedEpoch).finally(() => {
      if (inFlightRequest?.promise === promise) {
        inFlightRequest = null;
      }
    });
    inFlightRequest = { scopedKey, epoch: capturedEpoch, promise };
    return promise;
  };

  const dispatchRollCompleted = (resolution: OnlineChinchiroRollResolution) => {
    try {
      void broadcastPort
        .publishRollCompleted({
          actorParticipantId: resolution.attempt.actorParticipantId,
          roundNo: resolution.attempt.roundNo,
          rollIndex: resolution.attempt.rollIndex,
          dice: resolution.dice,
        })
        .catch((err: unknown) => {
          errorPort?.onBroadcastError(
            err instanceof Error ? err.message : "出目の送信に失敗しました",
            err,
          );
        });
    } catch (err: unknown) {
      errorPort?.onBroadcastError(
        err instanceof Error ? err.message : "出目の送信に失敗しました",
        err,
      );
    }
  };

  const resolveValidatedPendingCommit = (
    context: OnlineChinchiroRoomContext,
    input: CommitOnlineChinchiroRollRequest,
  ):
    | {
        readonly ok: true;
        readonly activeRound: TrackedChinchiroRound;
        readonly attempt: ChinchiroRollAttemptIdentity;
        readonly scopedKey: string;
        readonly dice: DiceRoll;
      }
    | {
        readonly ok: false;
        readonly reason: OnlineChinchiroRollRejectReason | "NO_PENDING_ROLL";
      } => {
    const baseError = validateBaseTurnContext(context, input.sessionId);
    if (baseError !== null || context.activeRound === null) {
      return { ok: false, reason: baseError ?? "NO_ACTIVE_CHINCHIRO" };
    }
    const parsed = parseChinchiroRollAttemptKey(input.attemptKey);
    if (!parsed) return { ok: false, reason: "INVALID_ATTEMPT_KEY" };
    if (parsed.actorParticipantId !== input.actorParticipantId) {
      return { ok: false, reason: "ACTOR_MISMATCH" };
    }
    const scopedKey = buildScopedAttemptKey(input.sessionId, input.attemptKey);
    if (committedAttemptSet.has(scopedKey)) {
      return { ok: false, reason: "ATTEMPT_MISMATCH" };
    }
    const currentPending = pendingRoll;
    if (
      currentPending === null ||
      currentPending.sessionId !== input.sessionId ||
      currentPending.attemptKey !== input.attemptKey
    ) {
      return { ok: false, reason: "NO_PENDING_ROLL" };
    }
    const turnError = validateTurnAttempt(context.activeRound, parsed);
    if (turnError !== null) {
      pendingRoll = null;
      return { ok: false, reason: turnError };
    }
    return {
      ok: true,
      activeRound: context.activeRound,
      attempt: parsed,
      scopedKey,
      dice: currentPending.dice,
    };
  };

  const commitRoll = async (
    input: CommitOnlineChinchiroRollRequest,
  ): Promise<CommitOnlineChinchiroRollResult> => {
    const context = statePort.readState();
    const candidate = resolveValidatedPendingCommit(context, input);
    if (!candidate.ok) {
      return { accepted: false, reason: candidate.reason };
    }

    const verified = applyVerifiedRollToRound(
      candidate.activeRound.state,
      candidate.dice,
      candidate.attempt,
      candidate.activeRound.roundNo,
    );
    if (!verified.accepted) {
      pendingRoll = null;
      return { accepted: false, reason: verified.reason };
    }

    pendingRoll = null;
    recordCommittedAttempt(candidate.scopedKey);

    const resolution = buildResolution(
      context.sessionId,
      candidate.attempt,
      candidate.dice,
      verified.state,
    );
    const nextRound: TrackedChinchiroRound = {
      roundNo: candidate.activeRound.roundNo,
      ...(candidate.activeRound.cycleNo !== undefined
        ? { cycleNo: candidate.activeRound.cycleNo }
        : {}),
      state: resolution.nextRoundState,
    };
    statePort.applyRoundState(nextRound, buildEventSummary(context, resolution));
    dispatchRollCompleted(resolution);

    const settlementTriggered = settleCurrentRound();
    return { accepted: true, resolution, settlementTriggered };
  };

  const applyRemoteRoll = async (
    input: IncomingOnlineChinchiroRollEvent,
  ): Promise<ApplyIncomingOnlineChinchiroRollResult> => {
    const context = statePort.readState();
    if (
      context.sessionStatus !== "playing" ||
      context.currentGameType !== "chinchiro" ||
      context.activeRound === null
    ) {
      return { accepted: false, reason: "NO_ACTIVE_CHINCHIRO" };
    }

    const verified = applyVerifiedRollToRound(
      context.activeRound.state,
      input.dice,
      {
        actorParticipantId: input.actorParticipantId,
        roundNo: input.roundNo,
        rollIndex: input.rollIndex,
      },
      context.activeRound.roundNo,
    );
    if (!verified.accepted) {
      return { accepted: false, reason: verified.reason };
    }

    const attempt: ChinchiroRollAttemptIdentity = {
      roundNo: input.roundNo ?? context.activeRound.roundNo,
      actorParticipantId: input.actorParticipantId,
      rollIndex: input.rollIndex ?? context.activeRound.state.rollsUsed,
    };
    const resolution = buildResolution(context.sessionId, attempt, input.dice, verified.state);

    if (
      pendingRoll !== null &&
      pendingRoll.sessionId === context.sessionId &&
      pendingRoll.attempt.roundNo === attempt.roundNo
    ) {
      pendingRoll = null;
    }
    if (inFlightRequest !== null) {
      pendingEpoch += 1;
      inFlightRequest = null;
    }
    recordCommittedAttempt(buildScopedAttemptKey(context.sessionId, resolution.attemptKey));

    const nextRound: TrackedChinchiroRound = {
      roundNo: context.activeRound.roundNo,
      ...(context.activeRound.cycleNo !== undefined
        ? { cycleNo: context.activeRound.cycleNo }
        : {}),
      state: resolution.nextRoundState,
    };
    statePort.applyRoundState(nextRound, buildEventSummary(context, resolution));
    const settlementTriggered = settleCurrentRound();
    return { accepted: true, resolution, settlementTriggered };
  };

  return {
    requestRoll,
    commitRoll,
    applyRemoteRoll,
    resetPending,
    settleCurrentRound,
  };
}
