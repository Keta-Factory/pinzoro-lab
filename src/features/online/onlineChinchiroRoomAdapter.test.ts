import { describe, expect, it, vi } from "vitest";
import type {
  CommitOnlineChinchiroRollResult,
  OnlineChinchiroService,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  createInitialOnlineTurnBannerGateState,
  recordOnlineTurnBannerAck,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import { createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import { buildChinchiroTurnKey } from "@/domain/games/chinchiro/turnBanner";
import { createOnlineChinchiroRoomBridge } from "@/features/online/onlineChinchiroRoomAdapter";
import type { RoomEvent } from "@/infrastructure/db/mappers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

function createSnapshot(): RoomSnapshot {
  return {
    session: {
      id: "session-1",
      mode: "online",
      status: "playing",
      inviteCode: "ABC123",
      hostUserId: "u1",
      createdAt: "2026-12-19T00:00:00Z",
      endedAt: null,
      settings: {
        gameType: "chinchiro",
        initialChips: 1000,
        baseBet: 100,
        maxRolls: 3,
        allowVita: false,
        vitaTriggerRate: 0,
        presentationFrequency: "normal",
        chipTheme: "classic",
        activeRoundLineup: {
          roundNo: 1,
          cycleNo: 1,
          gameType: "chinchiro",
          parentId: P1,
          childIds: [P2],
          baseBet: 100,
          dealVersion: 1,
        },
        pendingSettlement: null,
      },
    },
    participants: [
      {
        id: P1,
        sessionId: "session-1",
        userId: "u1",
        displayName: "親",
        seatOrder: 0,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: P2,
        sessionId: "session-1",
        userId: "u2",
        displayName: "子",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
    ],
    roundCount: 0,
    lastRound: null,
  };
}

function createBridgeHarness(options?: {
  readonly isHost?: boolean;
  readonly selfParticipantId?: string;
  readonly bannerReady?: boolean;
  readonly rollDice?: () => readonly [
    1 | 2 | 3 | 4 | 5 | 6,
    1 | 2 | 3 | 4 | 5 | 6,
    1 | 2 | 3 | 4 | 5 | 6,
  ];
  readonly service?: OnlineChinchiroService;
}) {
  const snapshotRef = { current: createSnapshot() as RoomSnapshot | null };
  const trackedRoundRef = {
    current: {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro" as const,
        state: createChinchiroRound({
          parentId: P1,
          childIds: [P2],
          baseBet: 100,
          maxRolls: 3,
        }),
      },
    } as TrackedActiveRound | null,
  };

  const turnKey = buildChinchiroTurnKey({
    roundNo: 1,
    phase: "PARENT_TURN",
    activePlayerId: P1,
  });
  let gate = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), turnKey, [P1, P2]);
  if (options?.bannerReady !== false) {
    gate = recordOnlineTurnBannerAck(gate, {
      turnKey,
      participantId: P1,
      requiredParticipantIds: [P1, P2],
    });
    gate = recordOnlineTurnBannerAck(gate, {
      turnKey,
      participantId: P2,
      requiredParticipantIds: [P1, P2],
    });
  }
  const turnBannerGateRef = { current: gate };
  const broadcasted: RoomEvent[] = [];
  const channel: RoomChannel = {
    broadcast: vi.fn(async (event: RoomEvent) => {
      broadcasted.push(event);
    }),
    unsubscribe: vi.fn(),
  };
  const channelRef = { current: channel as RoomChannel | null };
  const recordOnlineRound = vi.fn(async () => undefined);
  const settlementTasks: Promise<void>[] = [];
  const runSerializedSettlement = vi.fn(async (_roundNo: number, task: () => Promise<void>) => {
    const run = task();
    settlementTasks.push(run);
    await run;
  });
  const refreshUntilSettledSynced = vi.fn(async (targetRoundNo: number) => {
    if (snapshotRef.current) {
      snapshotRef.current = { ...snapshotRef.current, roundCount: targetRoundNo };
    }
    return snapshotRef.current;
  });
  const events: string[] = [];
  const errors: (string | null)[] = [];

  const bridge = createOnlineChinchiroRoomBridge({
    sessionId: "session-1",
    isHostRef: { current: options?.isHost ?? true },
    isTransitioningRef: { current: false },
    selfParticipantIdRef: { current: options?.selfParticipantId ?? P1 },
    channelRef,
    snapshotRef,
    trackedRoundRef,
    turnBannerGateRef,
    updateTrackedRound: (next) => {
      trackedRoundRef.current = next;
    },
    setLastEventText: (text) => {
      events.push(text);
    },
    setError: (msg) => {
      errors.push(msg);
    },
    repository: { recordOnlineRound },
    runSerializedSettlement,
    refreshUntilSettledSynced,
    rollDice: options?.rollDice,
    service: options?.service,
  });

  return {
    bridge,
    snapshotRef,
    trackedRoundRef,
    broadcasted,
    recordOnlineRound,
    runSerializedSettlement,
    refreshUntilSettledSynced,
    events,
    errors,
    flushSettlements: async () => {
      await Promise.all(settlementTasks);
    },
  };
}

describe("onlineChinchiroRoomAdapter", () => {
  it("attemptKeyのみで抽選要求・確定し、既存ROLL_COMPLETED/ROUND_SETTLED互換とホスト精算を維持する", async () => {
    const harness = createBridgeHarness({
      isHost: true,
      selfParticipantId: P1,
      rollDice: () => [1, 1, 1],
    });

    const rolled = await harness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(rolled).toEqual({
      rollId: `1:${P1}:0#1`,
      attemptKey: `1:${P1}:0`,
      dice: [1, 1, 1],
      hand: { kind: "PINZORO", rank: 100, multiplier: 5 },
    });
    expect(harness.trackedRoundRef.current?.round.state.phase).toBe("PARENT_TURN");
    expect(harness.broadcasted).toHaveLength(0);

    const committed = await harness.bridge.commitMyRoll(`1:${P1}:0`, rolled?.rollId ?? "");
    await harness.flushSettlements();

    expect(committed).toBe(true);
    expect(harness.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(harness.events).toEqual(["親 の出目：[1・1・1]"]);
    expect(harness.broadcasted).toEqual([
      {
        type: "ROLL_COMPLETED",
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 1, 1],
      },
      {
        type: "ROUND_SETTLED",
        roundNo: 1,
        cycleNo: 1,
        chipDeltas: { [P1]: 500, [P2]: -500 },
      },
    ]);
    expect(harness.recordOnlineRound).toHaveBeenCalledTimes(1);
    expect(harness.refreshUntilSettledSynced).toHaveBeenCalledWith(1);
  });

  it("交代バナー未確認時は抽選要求を拒否する", async () => {
    const harness = createBridgeHarness({
      isHost: true,
      selfParticipantId: P1,
      bannerReady: false,
      rollDice: () => [4, 5, 6],
    });

    expect(await harness.bridge.requestMyRoll(`1:${P1}:0`)).toBeNull();
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, `1:${P1}:0#1`)).toBe(false);
    expect(harness.broadcasted).toHaveLength(0);
  });

  it("外部の非同期OnlineChinchiroService実装（将来Goクライアント相当）をそのまま差し替えて画面状態も更新できる", async () => {
    const nextStateAfterParent = {
      ...createChinchiroRound({
        parentId: P1,
        childIds: [P2],
        baseBet: 100,
      }),
      phase: "CHILD_TURNS" as const,
      parentHand: { kind: "SHIGORO" as const, rank: 50 as const, multiplier: 2 as const },
      activeChildIndex: 0,
      rollsUsed: 0,
    };
    const settledStateAfterChild = {
      ...nextStateAfterParent,
      phase: "SETTLED" as const,
      childHands: {
        [P2]: { kind: "PINZORO" as const, rank: 100 as const, multiplier: 5 as const },
      },
      chipDeltas: { [P1]: -500, [P2]: 500 },
    };

    const mockRemoteService: OnlineChinchiroService = {
      requestRoll: vi.fn(async (input) => ({
        accepted: true as const,
        idempotentReplay: false,
        resolution: {
          rollId: `go:${input.attemptKey}#1`,
          sessionId: input.sessionId,
          attempt: {
            roundNo: input.roundNo,
            actorParticipantId: input.actorParticipantId,
            rollIndex: input.rollIndex,
          },
          attemptKey: input.attemptKey,
          dice: [4, 5, 6] as const,
          hand: { kind: "SHIGORO" as const, rank: 50 as const, multiplier: 2 as const },
          nextRoundState: nextStateAfterParent,
          nextTurnPlayerId: P2,
          settled: false,
          chipDeltas: {},
        },
      })),
      commitRoll: vi.fn(async (input) => ({
        accepted: true as const,
        resolution: {
          rollId: input.rollId,
          sessionId: "session-1",
          attempt: { roundNo: 1, actorParticipantId: P1, rollIndex: 0 },
          attemptKey: `1:${P1}:0`,
          dice: [4, 5, 6] as const,
          hand: { kind: "SHIGORO" as const, rank: 50 as const, multiplier: 2 as const },
          nextRoundState: nextStateAfterParent,
          nextTurnPlayerId: P2,
          settled: false,
          chipDeltas: {},
        },
        settlementTriggered: false,
      })),
      applyRemoteRoll: vi.fn(async () => ({
        accepted: true as const,
        resolution: {
          rollId: `remote:1:${P2}:0`,
          sessionId: "session-1",
          attempt: { roundNo: 1, actorParticipantId: P2, rollIndex: 0 },
          attemptKey: `1:${P2}:0`,
          dice: [1, 1, 1] as const,
          hand: { kind: "PINZORO" as const, rank: 100 as const, multiplier: 5 as const },
          nextRoundState: settledStateAfterChild,
          nextTurnPlayerId: null,
          settled: true,
          chipDeltas: { [P1]: -500, [P2]: 500 },
        },
        settlementTriggered: false,
      })),
      resetPending: vi.fn(),
    };

    const harness = createBridgeHarness({ service: mockRemoteService });
    const rolled = await harness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(rolled).toEqual({
      rollId: `go:1:${P1}:0#1`,
      attemptKey: `1:${P1}:0`,
      dice: [4, 5, 6],
      hand: { kind: "SHIGORO", rank: 50, multiplier: 2 },
    });
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, rolled?.rollId ?? "")).toBe(true);
    expect(harness.trackedRoundRef.current?.round.state).toEqual(nextStateAfterParent);
    expect(harness.events).toEqual(["親 の出目：[4・5・6]"]);

    expect(
      await harness.bridge.applyRemoteRoll({
        actorParticipantId: P2,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 1, 1],
      }),
    ).toBe(true);
    expect(harness.trackedRoundRef.current?.round.state).toEqual(settledStateAfterChild);
    expect(harness.events).toEqual(["親 の出目：[4・5・6]", "子 の出目：[1・1・1]"]);
    expect(mockRemoteService.requestRoll).toHaveBeenCalledWith({
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: P1,
      rollIndex: 0,
      attemptKey: `1:${P1}:0`,
    });
    expect(mockRemoteService.commitRoll).toHaveBeenCalledWith({
      sessionId: "session-1",
      actorParticipantId: P1,
      attemptKey: `1:${P1}:0`,
      rollId: `go:1:${P1}:0#1`,
    });
  });

  it("非同期サービスが例外を投げても安全にエラー表示してnull/falseを返す", async () => {
    const failingService: OnlineChinchiroService = {
      requestRoll: vi.fn(async () => {
        throw new Error("server unavailable");
      }),
      commitRoll: vi.fn(async () => {
        throw new Error("commit timeout");
      }),
      applyRemoteRoll: vi.fn(async () => {
        throw new Error("remote sync failed");
      }),
      resetPending: vi.fn(),
    };

    const harness = createBridgeHarness({ service: failingService });
    expect(await harness.bridge.requestMyRoll(`1:${P1}:0`)).toBeNull();
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, "r1")).toBe(false);
    expect(
      await harness.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 1, 1],
      }),
    ).toBe(false);
    expect(harness.errors).toEqual(["server unavailable", "commit timeout", "remote sync failed"]);
  });

  it("外部serviceの遅延応答が終了・ゲーム切替・次局遷移後に届いてもUI状態を巻き戻さない", async () => {
    let resolveCommit!: () => void;
    const staleNextState = {
      ...createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      rollsUsed: 1,
    };
    const delayedService: OnlineChinchiroService = {
      requestRoll: vi.fn(async () => ({
        accepted: false as const,
        reason: "NO_ACTIVE_CHINCHIRO" as const,
      })),
      commitRoll: vi.fn(
        () =>
          new Promise<CommitOnlineChinchiroRollResult>((resolve) => {
            resolveCommit = () =>
              resolve({
                accepted: true as const,
                resolution: {
                  rollId: `go:1:${P1}:0#1`,
                  sessionId: "session-1",
                  attempt: { roundNo: 1, actorParticipantId: P1, rollIndex: 0 },
                  attemptKey: `1:${P1}:0`,
                  dice: [1, 4, 6] as const,
                  hand: { kind: "MENASHI" as const, rank: 0 as const, multiplier: 1 as const },
                  nextRoundState: staleNextState,
                  nextTurnPlayerId: P1,
                  settled: false,
                  chipDeltas: {},
                },
                settlementTriggered: false,
              });
          }),
      ),
      applyRemoteRoll: vi.fn(async () => ({
        accepted: true as const,
        resolution: {
          rollId: `remote:1:${P1}:0`,
          sessionId: "session-1",
          attempt: { roundNo: 1, actorParticipantId: P1, rollIndex: 0 },
          attemptKey: `1:${P1}:0`,
          dice: [1, 4, 6] as const,
          hand: { kind: "MENASHI" as const, rank: 0 as const, multiplier: 1 as const },
          nextRoundState: staleNextState,
          nextTurnPlayerId: P1,
          settled: false,
          chipDeltas: {},
        },
        settlementTriggered: false,
      })),
      resetPending: vi.fn(),
    };

    const harness = createBridgeHarness({ service: delayedService });
    const pendingCommit = harness.bridge.commitMyRoll(`1:${P1}:0`, `go:1:${P1}:0#1`);

    if (harness.snapshotRef.current) {
      harness.snapshotRef.current = {
        ...harness.snapshotRef.current,
        session: { ...harness.snapshotRef.current.session, status: "finished" },
      };
    }
    harness.trackedRoundRef.current = null;

    resolveCommit();
    await pendingCommit;
    expect(harness.trackedRoundRef.current).toBeNull();
    expect(harness.events).toEqual([]);

    await harness.bridge.applyRemoteRoll({
      actorParticipantId: P1,
      roundNo: 1,
      rollIndex: 0,
      dice: [1, 4, 6],
    });
    expect(harness.trackedRoundRef.current).toBeNull();
    expect(harness.events).toEqual([]);
  });

  it("非正規のattemptKeyは外部サービスへ送信する前にrequestMyRollで拒否する", async () => {
    const requestRoll = vi.fn(async () => ({
      accepted: false as const,
      reason: "INVALID_ATTEMPT_KEY" as const,
    }));
    const service: OnlineChinchiroService = {
      requestRoll,
      commitRoll: vi.fn(async () => ({
        accepted: false as const,
        reason: "NO_PENDING_ROLL" as const,
      })),
      applyRemoteRoll: vi.fn(async () => ({
        accepted: false as const,
        reason: "NO_ACTIVE_CHINCHIRO" as const,
      })),
      resetPending: vi.fn(),
    };
    const harness = createBridgeHarness({ service });
    expect(await harness.bridge.requestMyRoll(`01:${P1}:0`)).toBeNull();
    expect(requestRoll).not.toHaveBeenCalled();
  });
});
