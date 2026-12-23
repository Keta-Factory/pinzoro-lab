import { describe, expect, it, vi } from "vitest";
import type {
  CommitOnlineChinchiroRollResult,
  OnlineChinchiroDiceRoller,
  OnlineChinchiroService,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import {
  buildOnlineChinchiroStateSyncPayload,
  resolveActiveChinchiroTurnMeta,
  resolveTurnBannerAckSyncAction,
} from "@/domain/games/chinchiro/onlineChinchiroSync";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  createInitialOnlineTurnBannerGateState,
  recordOnlineTurnBannerAck,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import { applyRollToRound, createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import { buildChinchiroTurnKey } from "@/domain/games/chinchiro/turnBanner";
import { reconcileTrackedRoundWithSnapshot } from "@/domain/session/onlineRoundSync";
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
  readonly initialTracked?: TrackedActiveRound | null;
  readonly rollDice?: OnlineChinchiroDiceRoller;
  readonly service?: OnlineChinchiroService;
}) {
  const snapshotRef = { current: createSnapshot() as RoomSnapshot | null };
  const trackedRoundRef = {
    current:
      options?.initialTracked !== undefined
        ? options.initialTracked
        : ({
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
          } as TrackedActiveRound | null),
  };

  const initialMeta = resolveActiveChinchiroTurnMeta(trackedRoundRef.current);
  const turnKey =
    initialMeta.turnKey ??
    buildChinchiroTurnKey({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayerId: P2,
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

  const requestStateSync = vi.fn();
  const bridge = createOnlineChinchiroRoomBridge({
    sessionId: "session-1",
    isHostRef: { current: options?.isHost ?? true },
    isTransitioningRef: { current: false },
    selfParticipantIdRef: { current: options?.selfParticipantId ?? P2 },
    channelRef,
    snapshotRef,
    trackedRoundRef,
    turnBannerGateRef,
    requestStateSync,
    updateTrackedRound: (next) => {
      trackedRoundRef.current = next;
      const meta = resolveActiveChinchiroTurnMeta(next);
      turnBannerGateRef.current = syncOnlineTurnBannerGate(
        turnBannerGateRef.current,
        meta.turnKey,
        meta.requiredParticipantIds,
      );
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
    requestStateSync,
    turnBannerGateRef,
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
    const parentTurnTracked: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: applyRollToRound(
          createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100, maxRolls: 3 }),
          [2, 2, 4],
        ),
      },
      chinchiroRolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] }],
    };
    const harness = createBridgeHarness({
      isHost: true,
      selfParticipantId: P1,
      initialTracked: parentTurnTracked,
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

  it("同一試行の並行抽選・確定と配信の再受信で履歴を重複させず、再入室後は次の投数から続ける", async () => {
    const rollDice = vi.fn(() => [1, 4, 6] as const);
    const { bridge, trackedRoundRef, broadcasted } = createBridgeHarness({
      selfParticipantId: P2,
      rollDice,
    });
    const key = `1:${P2}:0`;
    const rolls = await Promise.all([bridge.requestMyRoll(key), bridge.requestMyRoll(key)]);
    expect(rolls[0]?.dice).toEqual([1, 4, 6]);
    expect(rolls[1]).toEqual(rolls[0]);
    expect(rollDice).toHaveBeenCalledTimes(1);
    const firstRollId = rolls[0]?.rollId ?? "";
    expect(
      await Promise.all([
        bridge.commitMyRoll(key, firstRollId),
        bridge.commitMyRoll(key, firstRollId),
      ]),
    ).toEqual([true, false]);
    expect(broadcasted).toHaveLength(1);
    const event = broadcasted[0];
    if (event?.type !== "ROLL_COMPLETED") throw new Error("出目が未送信");
    expect(await bridge.applyRemoteRoll(event)).toBe(false);
    const payload = buildOnlineChinchiroStateSyncPayload(trackedRoundRef.current);
    if (!payload) throw new Error("同期履歴がありません");
    expect(payload.rolls).toEqual([{ actorParticipantId: P2, rollIndex: 0, dice: [1, 4, 6] }]);
    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: trackedRoundRef.current,
        eventTurnKey: `1:CHILD_TURNS:${P2}`,
        eventParticipantId: P1,
        selfParticipantId: P2,
      }),
    ).toBe("send_state");
    const resumed = createBridgeHarness({
      selfParticipantId: P2,
      bannerReady: false,
      rollDice: () => [4, 5, 6],
    });
    expect(resumed.bridge.applyStateSync(payload)).toBe(true);
    expect(await resumed.bridge.requestMyRoll(key)).toBeNull();
    const secondKey = `1:${P2}:1`;
    expect(await resumed.bridge.requestMyRoll(secondKey)).toBeNull();
    for (const participantId of [P1, P2]) {
      resumed.turnBannerGateRef.current = recordOnlineTurnBannerAck(
        resumed.turnBannerGateRef.current,
        {
          turnKey: `1:CHILD_TURNS:${P2}`,
          participantId,
          requiredParticipantIds: [P1, P2],
        },
      );
    }
    const secondRoll = await resumed.bridge.requestMyRoll(secondKey);
    expect(secondRoll?.dice).toEqual([4, 5, 6]);
    expect(resumed.bridge.applyStateSync(payload)).toBe(false);
    expect(await resumed.bridge.commitMyRoll(secondKey, secondRoll?.rollId ?? "")).toBe(true);
    expect(resumed.trackedRoundRef.current?.chinchiroRolls?.map((r) => r.rollIndex)).toEqual([
      0, 1,
    ]);
    expect(resumed.trackedRoundRef.current?.round.state.phase).toBe("PARENT_TURN");
  });

  it("先行した親の出目で同期要求し、子の投数を復元して親の全員確認まで待ち未検証同期局では自動精算しない", async () => {
    const h = createBridgeHarness({ selfParticipantId: P1, rollDice: () => [1, 1, 1] });
    const parent = { actorParticipantId: P1, roundNo: 1, rollIndex: 0, dice: [1, 1, 1] as const };
    const peer = createBridgeHarness({ selfParticipantId: P2 });
    expect(await peer.bridge.applyRemoteRoll(parent)).toBe(false);
    expect(peer.requestStateSync).toHaveBeenCalledWith(1);
    expect(
      await peer.bridge.applyRemoteRoll({
        actorParticipantId: P2,
        roundNo: 1,
        rollIndex: 1,
        dice: [4, 5, 6],
      }),
    ).toBe(true);
    const payload = buildOnlineChinchiroStateSyncPayload(peer.trackedRoundRef.current);
    if (!payload) throw new Error("同期履歴がありません");
    expect(payload.rolls[0]?.rollIndex).toBe(1);
    expect(h.bridge.applyStateSync(payload)).toBe(true);
    const key = `1:${P1}:0`;
    const ack = (participantId: string) => {
      h.turnBannerGateRef.current = recordOnlineTurnBannerAck(h.turnBannerGateRef.current, {
        participantId,
        turnKey: `1:PARENT_TURN:${P1}`,
        requiredParticipantIds: [P1, P2],
      });
    };
    ack(P1);
    expect(await h.bridge.requestMyRoll(key)).toBeNull();
    ack(P2);
    const parentRoll = await h.bridge.requestMyRoll(key);
    expect(parentRoll?.dice).toEqual([1, 1, 1]);
    expect(await h.bridge.commitMyRoll(key, parentRoll?.rollId ?? "")).toBe(true);
    await h.flushSettlements();
    expect(h.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.trackedRoundRef.current?.chinchiroRolls).toHaveLength(2);
  });

  it("精算済みの同期で保留した抽選を破棄し、重複同期・遅延確定・未検証履歴からのホスト精算をすべて遮断する", async () => {
    const h = createBridgeHarness({ selfParticipantId: P2, rollDice: () => [1, 4, 6] });
    const key = `1:${P2}:0`;
    const pendingRoll = await h.bridge.requestMyRoll(key);
    expect(pendingRoll).not.toBeNull();
    const payload = {
      roundNo: 1,
      parentId: P1,
      childIds: [P2],
      rolls: [
        { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] as const },
        { actorParticipantId: P1, rollIndex: 0, dice: [1, 1, 1] as const },
      ],
    };
    expect(h.bridge.applyStateSync(payload)).toBe(true);
    expect(h.bridge.applyStateSync(payload)).toBe(false);
    expect(await h.bridge.commitMyRoll(key, pendingRoll?.rollId ?? "")).toBe(false);
    await h.flushSettlements();
    expect(h.trackedRoundRef.current?.chinchiroRolls).toEqual(payload.rolls);
    expect(h.broadcasted).toEqual([]);
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
  });

  it("切断中に次局へ進んだら再取得した親子で同期し、旧局の出目を反映しない", async () => {
    const h = createBridgeHarness({ isHost: false, selfParticipantId: P2 });
    const previous = {
      roundNo: 1,
      parentId: P1,
      childIds: [P2],
      rolls: [
        { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] as const },
        { actorParticipantId: P1, rollIndex: 0, dice: [1, 1, 1] as const },
      ],
    };
    expect(h.bridge.applyStateSync(previous)).toBe(true);
    const snapshot = createSnapshot();
    const lineup = {
      roundNo: 2,
      cycleNo: 1,
      gameType: "chinchiro" as const,
      parentId: P2,
      childIds: [P1],
      baseBet: 100,
    };
    h.snapshotRef.current = {
      ...snapshot,
      roundCount: 1,
      session: {
        ...snapshot.session,
        settings: { ...snapshot.session.settings, activeRoundLineup: lineup },
      },
    };
    h.trackedRoundRef.current = reconcileTrackedRoundWithSnapshot(h.trackedRoundRef.current, {
      sessionStatus: "playing",
      gameType: "chinchiro",
      roundCount: 1,
      baseBet: 100,
      maxRolls: 3,
      participants: snapshot.participants,
      lastRound: { parentParticipantId: P1, cycleNo: 1 },
      persistedLineup: lineup,
    });
    expect(h.bridge.applyStateSync(previous)).toBe(false);
    expect(
      h.bridge.applyStateSync({
        ...lineup,
        rolls: [{ actorParticipantId: P1, rollIndex: 0, dice: [4, 5, 6] }],
      }),
    ).toBe(true);
    expect(resolveActiveChinchiroTurnMeta(h.trackedRoundRef.current).turnKey).toBe(
      `2:PARENT_TURN:${P2}`,
    );
    expect(await h.bridge.requestMyRoll(`2:${P2}:0`)).toBeNull();
    expect(h.broadcasted).toEqual([]);
  });

  it("交代バナー未確認時は抽選要求を拒否する", async () => {
    const harness = createBridgeHarness({
      isHost: false,
      selfParticipantId: P2,
      bannerReady: false,
      rollDice: () => [4, 5, 6],
    });

    expect(await harness.bridge.requestMyRoll(`1:${P2}:0`)).toBeNull();
    expect(await harness.bridge.commitMyRoll(`1:${P2}:0`, `1:${P2}:0#1`)).toBe(false);
    expect(harness.broadcasted).toHaveLength(0);
  });

  it("外部の非同期OnlineChinchiroService実装（将来Goクライアント相当）をそのまま差し替えて画面状態も更新できる", async () => {
    const nextStateAfterChild = {
      ...createChinchiroRound({
        parentId: P1,
        childIds: [P2],
        baseBet: 100,
      }),
      phase: "PARENT_TURN" as const,
      childHands: {
        [P2]: { kind: "SHIGORO" as const, rank: 50 as const, multiplier: 2 as const },
      },
      activeChildIndex: 1,
      rollsUsed: 0,
    };
    const settledStateAfterParent = {
      ...nextStateAfterChild,
      phase: "SETTLED" as const,
      parentHand: { kind: "PINZORO" as const, rank: 100 as const, multiplier: 5 as const },
      chipDeltas: { [P1]: 500, [P2]: -500 },
    };

    const childShigoroResolution = {
      sessionId: "session-1",
      attempt: { roundNo: 1, actorParticipantId: P2, rollIndex: 0 },
      attemptKey: `1:${P2}:0`,
      dice: [4, 5, 6] as const,
      hand: { kind: "SHIGORO" as const, rank: 50 as const, multiplier: 2 as const },
      nextRoundState: nextStateAfterChild,
      nextTurnPlayerId: P1,
      settled: false,
      chipDeltas: {},
    };
    const mockRemoteService: OnlineChinchiroService = {
      requestRoll: vi.fn(async (input) => ({
        accepted: true as const,
        idempotentReplay: false,
        resolution: { ...childShigoroResolution, rollId: `go:${input.attemptKey}#1` },
      })),
      commitRoll: vi.fn(async (input) => ({
        accepted: true as const,
        resolution: { ...childShigoroResolution, rollId: input.rollId },
        settlementTriggered: false,
      })),
      applyRemoteRoll: vi.fn(async () => ({
        accepted: true as const,
        resolution: {
          rollId: `remote:1:${P1}:0`,
          sessionId: "session-1",
          attempt: { roundNo: 1, actorParticipantId: P1, rollIndex: 0 },
          attemptKey: `1:${P1}:0`,
          dice: [1, 1, 1] as const,
          hand: { kind: "PINZORO" as const, rank: 100 as const, multiplier: 5 as const },
          nextRoundState: settledStateAfterParent,
          nextTurnPlayerId: null,
          settled: true,
          chipDeltas: { [P1]: 500, [P2]: -500 },
        },
        settlementTriggered: false,
      })),
      resetPending: vi.fn(),
    };

    const harness = createBridgeHarness({ selfParticipantId: P2, service: mockRemoteService });
    const rolled = await harness.bridge.requestMyRoll(`1:${P2}:0`);
    expect(rolled).toEqual({
      rollId: `go:1:${P2}:0#1`,
      attemptKey: `1:${P2}:0`,
      dice: [4, 5, 6],
      hand: { kind: "SHIGORO", rank: 50, multiplier: 2 },
    });
    expect(await harness.bridge.commitMyRoll(`1:${P2}:0`, rolled?.rollId ?? "")).toBe(true);
    expect(harness.trackedRoundRef.current?.round.state).toEqual(nextStateAfterChild);
    expect(harness.events).toEqual(["子 の出目：[4・5・6]"]);

    expect(
      await harness.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 1, 1],
      }),
    ).toBe(true);
    expect(harness.trackedRoundRef.current?.round.state).toEqual(settledStateAfterParent);
    expect(harness.events).toEqual(["子 の出目：[4・5・6]", "親 の出目：[1・1・1]"]);
    expect(mockRemoteService.requestRoll).toHaveBeenCalledWith({
      sessionId: "session-1",
      roundNo: 1,
      actorParticipantId: P2,
      rollIndex: 0,
      attemptKey: `1:${P2}:0`,
    });
    expect(mockRemoteService.commitRoll).toHaveBeenCalledWith({
      sessionId: "session-1",
      actorParticipantId: P2,
      attemptKey: `1:${P2}:0`,
      rollId: `go:1:${P2}:0#1`,
    });
  });

  it("非同期サービスが例外を投げても安全にエラー表示してnull/falseを返す", async () => {
    const failingService: OnlineChinchiroService = {
      requestRoll: vi.fn().mockRejectedValue(new Error("server unavailable")),
      commitRoll: vi.fn().mockRejectedValue(new Error("commit timeout")),
      applyRemoteRoll: vi.fn().mockRejectedValue(new Error("remote sync failed")),
      resetPending: vi.fn(),
    };

    const harness = createBridgeHarness({ selfParticipantId: P2, service: failingService });
    expect(await harness.bridge.requestMyRoll(`1:${P2}:0`)).toBeNull();
    expect(await harness.bridge.commitMyRoll(`1:${P2}:0`, "r1")).toBe(false);
    expect(
      await harness.bridge.applyRemoteRoll({
        actorParticipantId: P2,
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
    const makeStaleResolution = (rollId: string) => ({
      rollId,
      sessionId: "session-1",
      attempt: { roundNo: 1, actorParticipantId: P2, rollIndex: 0 },
      attemptKey: `1:${P2}:0`,
      dice: [1, 4, 6] as const,
      hand: { kind: "MENASHI" as const, rank: 0 as const, multiplier: 1 as const },
      nextRoundState: staleNextState,
      nextTurnPlayerId: P2,
      settled: false,
      chipDeltas: {},
    });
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
                resolution: makeStaleResolution(`go:1:${P2}:0#1`),
                settlementTriggered: false,
              });
          }),
      ),
      applyRemoteRoll: vi.fn(async () => ({
        accepted: true as const,
        resolution: makeStaleResolution(`remote:1:${P2}:0`),
        settlementTriggered: false,
      })),
      resetPending: vi.fn(),
    };

    const harness = createBridgeHarness({ selfParticipantId: P2, service: delayedService });
    const pendingCommit = harness.bridge.commitMyRoll(`1:${P2}:0`, `go:1:${P2}:0#1`);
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
      actorParticipantId: P2,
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
    const harness = createBridgeHarness({ selfParticipantId: P2, service });
    expect(await harness.bridge.requestMyRoll(`01:${P2}:0`)).toBeNull();
    expect(requestRoll).not.toHaveBeenCalled();
  });

  it("非同期requestMyRollの解決待ち中にapplyStateSyncが割り込むと古い抽選結果を破棄する", async () => {
    let resolveDice!: (
      dice: readonly [1 | 2 | 3 | 4 | 5 | 6, 1 | 2 | 3 | 4 | 5 | 6, 1 | 2 | 3 | 4 | 5 | 6],
    ) => void;
    const harness = createBridgeHarness({
      selfParticipantId: P2,
      rollDice: () =>
        new Promise((resolve) => {
          resolveDice = resolve;
        }),
    });

    const inFlight = harness.bridge.requestMyRoll(`1:${P2}:0`);
    expect(
      harness.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [1, 4, 6] }],
      }),
    ).toBe(true);
    resolveDice([1, 1, 1]);

    expect(await inFlight).toBeNull();
    expect(await harness.bridge.commitMyRoll(`1:${P2}:0`, `1:${P2}:0#1`)).toBe(false);
    expect(resolveActiveChinchiroTurnMeta(harness.trackedRoundRef.current).rollsUsed).toBe(1);
    expect(harness.trackedRoundRef.current?.chinchiroRolls).toHaveLength(1);
  });
});
