import type {
  ApplyIncomingOnlineChinchiroRollResult,
  CommitOnlineChinchiroRollRequest,
  CommitOnlineChinchiroRollResult,
  EnsureOnlineChinchiroSettlementRequest,
  EnsureOnlineChinchiroSettlementResult,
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
  isChinchiroRoundVerifiedForSettlement,
  isStillCurrentSettledChinchiroRound,
  validateBaseTurnContext,
  validateRollRequest,
  validateTurnAttempt,
} from "@/application/onlineChinchiro/onlineChinchiroValidation";
import {
  areChinchiroHandRateSettingsEqual,
  type ChinchiroHandRateSetting,
  rollThreeDiceWithSettings,
} from "@/domain/games/chinchiro/gameSettings";
import {
  applyVerifiedRollToRound,
  type ChinchiroRollAttemptIdentity,
  formatChinchiroRollAttemptKey,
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
  const rollDice: OnlineChinchiroDiceRoller =
    deps.rollDice ?? ((handRates) => rollThreeDiceWithSettings(handRates));

  let pendingEpoch = 0;
  let rollSeq = 0;
  let pendingRoll: OnlineChinchiroRollResolution | null = null;
  let pendingRollRates: ChinchiroHandRateSetting | undefined;
  let inFlightRequest: {
    readonly scopedKey: string;
    readonly epoch: number;
    readonly handRates: ChinchiroHandRateSetting | undefined;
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
    pendingRollRates = undefined;
    inFlightRequest = null;
    committedAttemptKeys.length = 0;
    committedAttemptSet.clear();
  };

  const persistAndBroadcastRecord = async (record: OnlineChinchiroSettlementRecord) => {
    await settlementPort.persistSettlement(record);
    try {
      await broadcastPort.publishRoundSettled({
        roundNo: record.roundNo,
        cycleNo: record.cycleNo,
        chipDeltas: record.chipDeltas,
      });
    } catch (err: unknown) {
      errorPort?.onBroadcastError(
        err instanceof Error ? err.message : "精算通知の送信に失敗しました",
        err,
      );
    }
    await settlementPort.refreshAfterSettlement(record.roundNo);
  };

  const settleCurrentRound = (): boolean => {
    const context = statePort.readState();
    const { activeRound } = context;
    if (
      activeRound?.state.phase !== "SETTLED" ||
      !isChinchiroRoundVerifiedForSettlement(activeRound) ||
      !context.isHost ||
      context.roundCount >= activeRound.roundNo
    ) {
      return false;
    }
    const capturedEpoch = pendingEpoch;
    const settlementKey = buildSettlementKey(context.sessionId, activeRound.roundNo, capturedEpoch);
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
      if (capturedEpoch !== pendingEpoch) return;
      const live = statePort.readState();
      if (!isStillCurrentSettledChinchiroRound(live, record)) return;
      await persistAndBroadcastRecord(record);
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
    requestedRates: ChinchiroHandRateSetting | undefined,
  ): Promise<ExecuteOnlineChinchiroRollResult> => {
    const dice = await rollDice(requestedRates);
    if (capturedEpoch !== pendingEpoch) {
      return { accepted: false, reason: "ROUND_MISMATCH" };
    }
    if (committedAttemptSet.has(scopedKey)) {
      return { accepted: false, reason: "ATTEMPT_MISMATCH" };
    }
    const liveContext = statePort.readState();
    if (!areChinchiroHandRateSettingsEqual(requestedRates, liveContext.activeChinchiroRates)) {
      return { accepted: false, reason: "ROUND_MISMATCH" };
    }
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

    rollSeq += 1;
    const rollId = `${formatChinchiroRollAttemptKey(rechecked.attempt)}#${rollSeq}`;
    const resolution = buildResolution(
      rollId,
      liveContext.sessionId,
      rechecked.attempt,
      dice,
      verified.state,
    );
    pendingRoll = resolution;
    pendingRollRates = liveContext.activeChinchiroRates;
    return { accepted: true, idempotentReplay: false, resolution };
  };

  const resolveReusablePendingRoll = (
    input: OnlineChinchiroRollRequest,
    activeRates: ChinchiroHandRateSetting | undefined,
  ): OnlineChinchiroRollResolution | null => {
    if (
      pendingRoll === null ||
      pendingRoll.sessionId !== input.sessionId ||
      pendingRoll.attemptKey !== input.attemptKey
    ) {
      return null;
    }
    if (areChinchiroHandRateSettingsEqual(pendingRollRates, activeRates)) {
      return pendingRoll;
    }
    pendingRoll = null;
    pendingRollRates = undefined;
    return null;
  };

  const resolveReusableInFlightPromise = (
    scopedKey: string,
    activeRates: ChinchiroHandRateSetting | undefined,
  ): Promise<ExecuteOnlineChinchiroRollResult> | null => {
    if (
      inFlightRequest === null ||
      inFlightRequest.scopedKey !== scopedKey ||
      inFlightRequest.epoch !== pendingEpoch
    ) {
      return null;
    }
    if (areChinchiroHandRateSettingsEqual(inFlightRequest.handRates, activeRates)) {
      return inFlightRequest.promise;
    }
    pendingEpoch += 1;
    inFlightRequest = null;
    return null;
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

    const reusablePending = resolveReusablePendingRoll(input, context.activeChinchiroRates);
    if (reusablePending !== null) {
      return { accepted: true, idempotentReplay: true, resolution: reusablePending };
    }

    const reusableInFlight = resolveReusableInFlightPromise(
      scopedKey,
      context.activeChinchiroRates,
    );
    if (reusableInFlight !== null) {
      const existing = await reusableInFlight;
      return existing.accepted ? { ...existing, idempotentReplay: true } : existing;
    }

    const capturedEpoch = pendingEpoch;
    const requestedRates = context.activeChinchiroRates;
    const promise = executeFreshRoll(input, scopedKey, capturedEpoch, requestedRates).finally(
      () => {
        if (inFlightRequest?.promise === promise) {
          inFlightRequest = null;
        }
      },
    );
    inFlightRequest = { scopedKey, epoch: capturedEpoch, handRates: requestedRates, promise };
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

  const matchPendingRoll = (
    input: CommitOnlineChinchiroRollRequest,
    activeRates: ChinchiroHandRateSetting | undefined,
  ):
    | { readonly ok: true; readonly pending: OnlineChinchiroRollResolution }
    | {
        readonly ok: false;
        readonly reason: "NO_PENDING_ROLL" | "ROLL_ID_MISMATCH" | "ROUND_MISMATCH";
      } => {
    const currentPending = pendingRoll;
    if (
      currentPending === null ||
      currentPending.sessionId !== input.sessionId ||
      currentPending.attemptKey !== input.attemptKey
    ) {
      return { ok: false, reason: "NO_PENDING_ROLL" };
    }
    if (currentPending.rollId !== input.rollId) {
      return { ok: false, reason: "ROLL_ID_MISMATCH" };
    }
    if (!areChinchiroHandRateSettingsEqual(pendingRollRates, activeRates)) {
      pendingRoll = null;
      pendingRollRates = undefined;
      return { ok: false, reason: "ROUND_MISMATCH" };
    }
    return { ok: true, pending: currentPending };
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
        readonly rollId: string;
        readonly dice: DiceRoll;
      }
    | {
        readonly ok: false;
        readonly reason: OnlineChinchiroRollRejectReason | "NO_PENDING_ROLL" | "ROLL_ID_MISMATCH";
      } => {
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
    const scopedKey = buildScopedAttemptKey(input.sessionId, input.attemptKey);
    if (committedAttemptSet.has(scopedKey)) {
      return { ok: false, reason: "ATTEMPT_MISMATCH" };
    }
    const matched = matchPendingRoll(input, context.activeChinchiroRates);
    if (!matched.ok) return matched;

    const turnError = validateTurnAttempt(context.activeRound, parsed);
    if (turnError !== null) {
      pendingRoll = null;
      pendingRollRates = undefined;
      return { ok: false, reason: turnError };
    }
    return {
      ok: true,
      activeRound: context.activeRound,
      attempt: parsed,
      scopedKey,
      rollId: matched.pending.rollId,
      dice: matched.pending.dice,
    };
  };

  const buildNextTrackedRound = (
    current: TrackedChinchiroRound,
    nextState: OnlineChinchiroRollResolution["nextRoundState"],
  ): TrackedChinchiroRound => ({
    roundNo: current.roundNo,
    ...(current.cycleNo !== undefined ? { cycleNo: current.cycleNo } : {}),
    ...(current.historySource !== undefined ? { historySource: current.historySource } : {}),
    state: nextState,
  });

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
      pendingRollRates = undefined;
      return { accepted: false, reason: verified.reason };
    }

    pendingRoll = null;
    pendingRollRates = undefined;
    recordCommittedAttempt(candidate.scopedKey);

    const resolution = buildResolution(
      candidate.rollId,
      context.sessionId,
      candidate.attempt,
      candidate.dice,
      verified.state,
    );
    const nextRound = buildNextTrackedRound(candidate.activeRound, resolution.nextRoundState);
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
    const canonicalKey = formatChinchiroRollAttemptKey(attempt);
    const resolution = buildResolution(
      `remote:${canonicalKey}`,
      context.sessionId,
      attempt,
      input.dice,
      verified.state,
    );

    if (
      pendingRoll !== null &&
      pendingRoll.sessionId === context.sessionId &&
      pendingRoll.attempt.roundNo === attempt.roundNo
    ) {
      pendingRoll = null;
      pendingRollRates = undefined;
    }
    if (inFlightRequest !== null) {
      pendingEpoch += 1;
      inFlightRequest = null;
    }
    recordCommittedAttempt(buildScopedAttemptKey(context.sessionId, resolution.attemptKey));

    const nextRound = buildNextTrackedRound(context.activeRound, resolution.nextRoundState);
    statePort.applyRoundState(nextRound, buildEventSummary(context, resolution));
    const settlementTriggered = settleCurrentRound();
    return { accepted: true, resolution, settlementTriggered };
  };

  const resolveActiveRoundSettlementAction = (
    context: OnlineChinchiroRoomContext,
    targetRoundNo: number,
  ):
    | { readonly kind: "none" }
    | { readonly kind: "unverified" }
    | { readonly kind: "persist"; readonly record: OnlineChinchiroSettlementRecord } => {
    const active = context.activeRound;
    if (
      active === null ||
      active.roundNo !== targetRoundNo ||
      active.state.phase !== "SETTLED" ||
      context.roundCount >= targetRoundNo
    ) {
      return { kind: "none" };
    }
    if (!isChinchiroRoundVerifiedForSettlement(active)) {
      return { kind: "unverified" };
    }
    return {
      kind: "persist",
      record: {
        sessionId: context.sessionId,
        gameType: "chinchiro",
        cycleNo: active.cycleNo ?? context.resolvedCycleNo,
        roundNo: active.roundNo,
        parentParticipantId: active.state.parentId,
        chipDeltas: active.state.chipDeltas,
      },
    };
  };

  const validateSettlementAuthority = (
    context: OnlineChinchiroRoomContext,
    input: EnsureOnlineChinchiroSettlementRequest,
  ): EnsureOnlineChinchiroSettlementResult | null => {
    if (!context.isHost) return { persisted: false, reason: "NOT_HOST" };
    if (context.sessionId !== input.sessionId) {
      return { persisted: false, reason: "SESSION_MISMATCH" };
    }
    if (input.pendingSettlement && input.pendingSettlement.sessionId !== input.sessionId) {
      return { persisted: false, reason: "SESSION_MISMATCH" };
    }
    return null;
  };

  const persistActiveRoundIfNeeded = async (
    targetRoundNo: number,
  ): Promise<EnsureOnlineChinchiroSettlementResult> => {
    const action = resolveActiveRoundSettlementAction(statePort.readState(), targetRoundNo);
    if (action.kind === "unverified") {
      return {
        persisted: false,
        reason: "UNVERIFIED_HISTORY",
        message: "未検証の同期履歴を含む局は自動精算できません",
      };
    }
    if (action.kind === "persist") {
      await persistAndBroadcastRecord(action.record);
    }
    return { persisted: true };
  };

  const ensureSettlementPersisted = async (
    input: EnsureOnlineChinchiroSettlementRequest,
  ): Promise<EnsureOnlineChinchiroSettlementResult> => {
    const authorityError = validateSettlementAuthority(statePort.readState(), input);
    if (authorityError !== null) return authorityError;

    try {
      const pending = input.pendingSettlement;
      if (pending) {
        await persistAndBroadcastRecord({
          sessionId: pending.sessionId,
          gameType: "chinchiro",
          cycleNo: pending.cycleNo,
          roundNo: pending.roundNo,
          parentParticipantId: pending.parentParticipantId,
          chipDeltas: pending.chipDeltas,
        });
      }

      if (!pending || pending.roundNo !== input.targetRoundNo) {
        return await persistActiveRoundIfNeeded(input.targetRoundNo);
      }
      return { persisted: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "精算の保存に失敗しました";
      errorPort?.onSettlementError(message, err);
      return { persisted: false, reason: "PERSIST_FAILED", message };
    }
  };

  return {
    requestRoll,
    commitRoll,
    applyRemoteRoll,
    ensureSettlementPersisted,
    resetPending,
    settleCurrentRound,
  };
}
