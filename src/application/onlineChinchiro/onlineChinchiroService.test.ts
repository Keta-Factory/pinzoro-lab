import { describe, expect, it, vi } from "vitest";
import type {
  OnlineChinchiroBroadcastPort,
  OnlineChinchiroErrorPort,
  OnlineChinchiroEventSummary,
  OnlineChinchiroRollCompletedMessage,
  OnlineChinchiroRollRequest,
  OnlineChinchiroRoomContext,
  OnlineChinchiroRoundSettledMessage,
  OnlineChinchiroSettlementPort,
  OnlineChinchiroSettlementRecord,
  TrackedChinchiroRound,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import { createOnlineChinchiroService } from "@/application/onlineChinchiro/onlineChinchiroService";
import {
  resolveSubmittedRollAttempt,
  type TrackedActiveRound,
} from "@/domain/games/chinchiro/onlineRollSync";
import {
  applyVerifiedRollToRound,
  createChinchiroRound,
  formatChinchiroRollAttemptKey,
  getChinchiroTurnPlayerId,
} from "@/domain/games/chinchiro/roundState";
import { type DiceRoll, evaluateHand } from "@/domain/games/chinchiro/rules";

function createMemoryHarness(
  initialContext: OnlineChinchiroRoomContext,
  options?: {
    readonly rollDice?: () => DiceRoll | Promise<DiceRoll>;
    readonly persistSettlement?: (record: OnlineChinchiroSettlementRecord) => Promise<void>;
    readonly publishRollCompleted?: (msg: OnlineChinchiroRollCompletedMessage) => Promise<void>;
    readonly runSerializedSettlement?: (
      roundNo: number,
      task: () => Promise<void>,
    ) => Promise<void>;
  },
) {
  let context = initialContext;
  const appliedSummaries: OnlineChinchiroEventSummary[] = [];
  const rollCompletedMessages: OnlineChinchiroRollCompletedMessage[] = [];
  const roundSettledMessages: OnlineChinchiroRoundSettledMessage[] = [];
  const persistedSettlements: OnlineChinchiroSettlementRecord[] = [];
  const refreshedRoundNos: number[] = [];
  const broadcastErrors: string[] = [];
  const settlementErrors: string[] = [];
  const settlementTasks: Promise<void>[] = [];

  const broadcastPort: OnlineChinchiroBroadcastPort = {
    publishRollCompleted: vi.fn(async (msg) => {
      rollCompletedMessages.push(msg);
      if (options?.publishRollCompleted) {
        await options.publishRollCompleted(msg);
      }
    }),
    publishRoundSettled: vi.fn(async (msg) => {
      roundSettledMessages.push(msg);
    }),
  };

  const settlementPort: OnlineChinchiroSettlementPort = {
    runSerializedSettlement: async (roundNo, task) => {
      const run = options?.runSerializedSettlement
        ? options.runSerializedSettlement(roundNo, task)
        : task();
      settlementTasks.push(run.catch(() => undefined));
      await run;
    },
    persistSettlement: vi.fn(async (record) => {
      persistedSettlements.push(record);
      if (options?.persistSettlement) {
        await options.persistSettlement(record);
      }
    }),
    refreshAfterSettlement: vi.fn(async (roundNo) => {
      refreshedRoundNos.push(roundNo);
      context = { ...context, roundCount: Math.max(context.roundCount, roundNo) };
    }),
  };

  const errorPort: OnlineChinchiroErrorPort = {
    onBroadcastError(message) {
      broadcastErrors.push(message);
    },
    onSettlementError(message) {
      settlementErrors.push(message);
    },
  };

  const service = createOnlineChinchiroService({
    statePort: {
      readState: () => context,
      applyRoundState(nextRound: TrackedChinchiroRound, summary: OnlineChinchiroEventSummary) {
        context = { ...context, activeRound: nextRound };
        appliedSummaries.push(summary);
      },
    },
    broadcastPort,
    settlementPort,
    errorPort,
    rollDice: options?.rollDice,
  });

  return {
    service,
    getContext: () => context,
    setContext: (next: OnlineChinchiroRoomContext) => {
      context = next;
    },
    appliedSummaries,
    rollCompletedMessages,
    roundSettledMessages,
    persistedSettlements,
    refreshedRoundNos,
    broadcastErrors,
    settlementErrors,
    flushSettlements: async () => {
      await Promise.all(settlementTasks);
      await Promise.resolve();
    },
  };
}

function makePlayingContext(
  overrides?: Partial<OnlineChinchiroRoomContext>,
): OnlineChinchiroRoomContext {
  return {
    sessionId: "session-1",
    sessionStatus: "playing",
    currentGameType: "chinchiro",
    roundCount: 0,
    resolvedCycleNo: 1,
    isHost: true,
    isTransitioning: false,
    isTurnBannerReady: true,
    activeRound: {
      roundNo: 1,
      cycleNo: 1,
      state: createChinchiroRound({
        parentId: "p1",
        childIds: ["p2", "p3"],
        baseBet: 100,
        maxRolls: 3,
      }),
    },
    participantNames: { p1: "親", p2: "子A", p3: "子B" },
    ...overrides,
  };
}

function advanceLegacyChinchiroRoll(
  tracked: TrackedActiveRound,
  actorId: string,
  attemptKey: string,
  dice: DiceRoll,
): TrackedActiveRound {
  const attempt = resolveSubmittedRollAttempt({
    selfParticipantId: actorId,
    trackedRound: tracked,
    attemptKey,
  });
  if (!attempt || tracked.round.gameType !== "chinchiro") {
    throw new Error("expected valid legacy attempt");
  }
  const applied = applyVerifiedRollToRound(tracked.round.state, dice, attempt, tracked.roundNo);
  if (!applied.accepted) {
    throw new Error("expected accepted legacy roll");
  }
  return {
    ...tracked,
    round: { gameType: "chinchiro", state: applied.state },
  };
}

describe("OnlineChinchiroService", () => {
  it("複数手番・目なし再試行・精算までの新旧挙動が完全に一致する", async () => {
    const diceSequence: readonly DiceRoll[] = [
      [1, 4, 6],
      [2, 2, 4],
      [1, 4, 5],
      [1, 1, 4],
      [5, 5, 5],
    ];
    let drawIndex = 0;

    let legacyTracked: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({
          parentId: "p1",
          childIds: ["p2", "p3"],
          baseBet: 100,
          maxRolls: 3,
        }),
      },
    };
    const harness = createMemoryHarness(makePlayingContext(), {
      rollDice: () => diceSequence[drawIndex++] ?? [1, 1, 1],
    });

    for (const expectedDice of diceSequence) {
      const liveRound = harness.getContext().activeRound;
      if (!liveRound) throw new Error("expected active round");
      const actorId = getChinchiroTurnPlayerId(liveRound.state);
      if (!actorId) throw new Error("expected turn actor");
      const attemptKey = formatChinchiroRollAttemptKey({
        roundNo: liveRound.roundNo,
        actorParticipantId: actorId,
        rollIndex: liveRound.state.rollsUsed,
      });

      legacyTracked = advanceLegacyChinchiroRoll(legacyTracked, actorId, attemptKey, expectedDice);
      const requested = await harness.service.requestRoll({
        sessionId: "session-1",
        roundNo: liveRound.roundNo,
        actorParticipantId: actorId,
        rollIndex: liveRound.state.rollsUsed,
        attemptKey,
      });
      expect(requested.accepted).toBe(true);
      if (!requested.accepted) throw new Error("expected accepted request");
      expect(requested.resolution.dice).toEqual(expectedDice);
      expect(requested.resolution.hand).toEqual(evaluateHand(expectedDice));

      const committed = await harness.service.commitRoll({
        sessionId: "session-1",
        actorParticipantId: actorId,
        attemptKey,
      });
      expect(committed.accepted).toBe(true);
      if (!committed.accepted) throw new Error("expected accepted commit");
      expect(committed.resolution.nextRoundState).toEqual(legacyTracked.round.state);
      expect(harness.getContext().activeRound?.state).toEqual(legacyTracked.round.state);
    }

    await harness.flushSettlements();
    expect(harness.rollCompletedMessages).toHaveLength(diceSequence.length);
    expect(harness.persistedSettlements).toEqual([
      {
        sessionId: "session-1",
        gameType: "chinchiro",
        cycleNo: 1,
        roundNo: 1,
        parentParticipantId: "p1",
        chipDeltas: { p1: -300, p2: 0, p3: 300 },
      },
    ]);
    expect(harness.roundSettledMessages).toEqual([
      {
        roundNo: 1,
        cycleNo: 1,
        chipDeltas: { p1: -300, p2: 0, p3: 300 },
      },
    ]);
  });

  it("同一attemptKeyの再試行と並行リクエストは再抽選せず冪等に同一出目を返し、二重送信・二重精算を防ぐ", async () => {
    let resolveRoll!: (dice: DiceRoll) => void;
    const rollDice = vi.fn(
      () =>
        new Promise<DiceRoll>((resolve) => {
          resolveRoll = resolve;
        }),
    );
    const harness = createMemoryHarness(makePlayingContext(), { rollDice });

    const req: OnlineChinchiroRollRequest = {
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: "p1",
      rollIndex: 0,
      attemptKey: "1:p1:0",
    };

    const firstPending = harness.service.requestRoll(req);
    const concurrentPending = harness.service.requestRoll(req);
    resolveRoll([1, 1, 1]);

    const [first, concurrent] = await Promise.all([firstPending, concurrentPending]);
    expect(rollDice).toHaveBeenCalledTimes(1);
    expect(first.accepted).toBe(true);
    expect(concurrent.accepted).toBe(true);
    if (first.accepted && concurrent.accepted) {
      expect(first.idempotentReplay).toBe(false);
      expect(concurrent.idempotentReplay).toBe(true);
      expect(concurrent.resolution).toEqual(first.resolution);
    }

    const retried = await harness.service.requestRoll(req);
    expect(rollDice).toHaveBeenCalledTimes(1);
    expect(retried.accepted).toBe(true);
    if (retried.accepted && first.accepted) {
      expect(retried.idempotentReplay).toBe(true);
      expect(retried.resolution).toEqual(first.resolution);
    }

    const commit1 = await harness.service.commitRoll({
      sessionId: "session-1",
      actorParticipantId: "p1",
      attemptKey: "1:p1:0",
    });
    const commit2 = await harness.service.commitRoll({
      sessionId: "session-1",
      actorParticipantId: "p1",
      attemptKey: "1:p1:0",
    });
    const remoteEcho = await harness.service.applyRemoteRoll({
      actorParticipantId: "p1",
      roundNo: 1,
      rollIndex: 0,
      dice: [1, 1, 1],
    });

    await harness.flushSettlements();
    expect(commit1.accepted).toBe(true);
    expect(commit2).toEqual({ accepted: false, reason: "ROUND_SETTLED" });
    expect(remoteEcho).toEqual({ accepted: false, reason: "ROUND_SETTLED" });
    expect(harness.rollCompletedMessages).toHaveLength(1);
    expect(harness.persistedSettlements).toHaveLength(1);
    expect(harness.roundSettledMessages).toHaveLength(1);
  });

  it("非同期抽選中のresetPending・リモート反映・局変更による古い結果を拒否し、抽選失敗後は再試行できる", async () => {
    let resolveRoll!: (dice: DiceRoll) => void;
    const harness = createMemoryHarness(makePlayingContext(), {
      rollDice: () =>
        new Promise<DiceRoll>((resolve) => {
          resolveRoll = resolve;
        }),
    });

    const staleByRemote = harness.service.requestRoll({
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: "p1",
      rollIndex: 0,
      attemptKey: "1:p1:0",
    });
    const remoteApplied = await harness.service.applyRemoteRoll({
      actorParticipantId: "p1",
      roundNo: 1,
      rollIndex: 0,
      dice: [1, 4, 6],
    });
    expect(remoteApplied.accepted).toBe(true);
    resolveRoll([1, 1, 1]);
    expect(await staleByRemote).toEqual({ accepted: false, reason: "ROUND_MISMATCH" });

    let shouldFail = true;
    const retryHarness = createMemoryHarness(makePlayingContext(), {
      rollDice: async () => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error("rng error");
        }
        return [4, 5, 6];
      },
    });
    await expect(
      retryHarness.service.requestRoll({
        sessionId: "session-1",
        roundNo: 1,
        actorParticipantId: "p1",
        rollIndex: 0,
        attemptKey: "1:p1:0",
      }),
    ).rejects.toThrow("rng error");

    const recovered = await retryHarness.service.requestRoll({
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: "p1",
      rollIndex: 0,
      attemptKey: "1:p1:0",
    });
    expect(recovered.accepted).toBe(true);
    if (recovered.accepted) {
      expect(recovered.resolution.dice).toEqual([4, 5, 6]);
    }

    retryHarness.setContext(
      makePlayingContext({
        activeRound: {
          roundNo: 2,
          cycleNo: 1,
          state: createChinchiroRound({
            parentId: "p2",
            childIds: ["p1", "p3"],
            baseBet: 100,
          }),
        },
      }),
    );
    expect(
      await retryHarness.service.commitRoll({
        sessionId: "session-1",
        actorParticipantId: "p1",
        attemptKey: "1:p1:0",
      }),
    ).toEqual({ accepted: false, reason: "ROUND_MISMATCH" });
    expect(retryHarness.rollCompletedMessages).toHaveLength(0);
  });

  it("runSerializedSettlementが早期returnまたは例外を起こしてもロックが残留せず再精算できる", async () => {
    let skipFirst = true;
    const harness = createMemoryHarness(makePlayingContext({ isHost: true }), {
      rollDice: () => [1, 1, 1],
      runSerializedSettlement: async (_roundNo, task) => {
        if (skipFirst) {
          skipFirst = false;
          return;
        }
        await task();
      },
    });

    await harness.service.requestRoll({
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: "p1",
      rollIndex: 0,
      attemptKey: "1:p1:0",
    });
    await harness.service.commitRoll({
      sessionId: "session-1",
      actorParticipantId: "p1",
      attemptKey: "1:p1:0",
    });
    await harness.flushSettlements();
    expect(harness.persistedSettlements).toHaveLength(0);

    harness.setContext(makePlayingContext({ isHost: true }));
    const retryRemote = await harness.service.applyRemoteRoll({
      actorParticipantId: "p1",
      roundNo: 1,
      rollIndex: 0,
      dice: [1, 1, 1],
    });
    await harness.flushSettlements();
    expect(retryRemote.accepted).toBe(true);
    if (retryRemote.accepted) {
      expect(retryRemote.settlementTriggered).toBe(true);
    }
    expect(harness.persistedSettlements).toHaveLength(1);
  });

  it("配信失敗・精算失敗をerrorPortへ通知し状態を壊さない", async () => {
    const harness = createMemoryHarness(makePlayingContext({ isHost: true }), {
      rollDice: () => [1, 1, 1],
      publishRollCompleted: async () => {
        throw new Error("broadcast boom");
      },
      persistSettlement: async () => {
        throw new Error("settlement boom");
      },
    });

    await harness.service.requestRoll({
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: "p1",
      rollIndex: 0,
      attemptKey: "1:p1:0",
    });
    const committed = await harness.service.commitRoll({
      sessionId: "session-1",
      actorParticipantId: "p1",
      attemptKey: "1:p1:0",
    });
    await harness.flushSettlements();

    expect(committed.accepted).toBe(true);
    expect(harness.getContext().activeRound?.state.phase).toBe("SETTLED");
    expect(harness.broadcastErrors).toEqual(["broadcast boom"]);
    expect(harness.settlementErrors).toEqual(["settlement boom"]);
    expect(harness.roundSettledMessages).toHaveLength(0);
  });

  it("未精算局からresetPending（ゲーム切替・再配札）後に同一roundNoで再開しても同一attemptKeyで再度ロールできる", async () => {
    const harness = createMemoryHarness(makePlayingContext({ isHost: true }), {
      rollDice: () => [1, 4, 6],
    });

    const firstReq = await harness.service.requestRoll({
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: "p1",
      rollIndex: 0,
      attemptKey: "1:p1:0",
    });
    expect(firstReq.accepted).toBe(true);
    const firstCommit = await harness.service.commitRoll({
      sessionId: "session-1",
      actorParticipantId: "p1",
      attemptKey: "1:p1:0",
    });
    expect(firstCommit.accepted).toBe(true);
    expect(harness.getContext().activeRound?.state.rollsUsed).toBe(1);

    harness.service.resetPending();
    harness.setContext(makePlayingContext({ isHost: true }));

    const restartedReq = await harness.service.requestRoll({
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: "p1",
      rollIndex: 0,
      attemptKey: "1:p1:0",
    });
    expect(restartedReq.accepted).toBe(true);
    const restartedCommit = await harness.service.commitRoll({
      sessionId: "session-1",
      actorParticipantId: "p1",
      attemptKey: "1:p1:0",
    });
    expect(restartedCommit.accepted).toBe(true);
  });
});
