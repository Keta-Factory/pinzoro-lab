import { describe, expect, it, vi } from "vitest";
import type {
  OnlineChinchiroDiceRoller,
  OnlineChinchiroService,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import {
  buildOnlineChinchiroStateSyncPayload,
  resolveActiveChinchiroTurnMeta,
  resolveChinchiroSyncRequestReplies,
} from "@/domain/games/chinchiro/onlineChinchiroSync";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  createInitialOnlineTurnBannerGateState,
  hasRecordedOnlineTurnBannerAck,
  recordOnlineTurnBannerAck,
  resolveOnlineTurnBannerGateStatus,
  shouldReplyToOnlineTurnBannerAck,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import {
  applyVerifiedRollToRound,
  createChinchiroRound,
} from "@/domain/games/chinchiro/roundState";
import { evaluateHand } from "@/domain/games/chinchiro/rules";
import { reconcileTrackedRoundWithSnapshot } from "@/domain/session/onlineRoundSync";
import { createOnlineChinchiroRoomBridge } from "@/features/online/onlineChinchiroRoomAdapter";
import {
  createOnlineHostActionCore,
  type OnlineHostRepository,
} from "@/features/online/onlineHostActionCore";
import { toSnapshotSyncFields } from "@/features/online/onlineRoomViewState";
import type { RoomEvent } from "@/infrastructure/db/mappers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

function createSnapshot(overrides?: {
  readonly roundCount?: number;
  readonly pendingSettlement?: RoomSnapshot["session"]["settings"]["pendingSettlement"];
}): RoomSnapshot {
  const roundCount = overrides?.roundCount ?? 0;
  return {
    session: {
      id: "session-1",
      mode: "online",
      status: "playing",
      inviteCode: "ABC123",
      hostUserId: "u1",
      createdAt: "2026-12-20T00:00:00Z",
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
          roundNo: roundCount + 1,
          cycleNo: 1,
          gameType: "chinchiro",
          parentId: P1,
          childIds: [P2],
          baseBet: 100,
          dealVersion: 1,
        },
        pendingSettlement: overrides?.pendingSettlement ?? null,
      },
    },
    participants: [
      {
        id: P1,
        sessionId: "session-1",
        userId: "u1",
        displayName: "ホスト親",
        seatOrder: 0,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: P2,
        sessionId: "session-1",
        userId: "u2",
        displayName: "ゲスト子",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
    ],
    roundCount,
    lastRound: null,
  };
}

function createHarness(options?: {
  readonly snapshot?: RoomSnapshot;
  readonly isHost?: boolean;
  readonly selfParticipantId?: string;
  readonly acknowledgedIds?: readonly string[];
  readonly rollDice?: OnlineChinchiroDiceRoller;
  readonly service?: OnlineChinchiroService;
  readonly injectSettlementAuthority?: boolean;
}) {
  let currentSnap = options?.snapshot ?? createSnapshot();
  const snapshotRef = { current: currentSnap as RoomSnapshot | null };
  const trackedRoundRef = {
    current: reconcileTrackedRoundWithSnapshot(null, toSnapshotSyncFields(currentSnap)),
  };
  const initialMeta = resolveActiveChinchiroTurnMeta(trackedRoundRef.current);
  let gate = syncOnlineTurnBannerGate(
    createInitialOnlineTurnBannerGateState(),
    initialMeta.turnKey,
    initialMeta.requiredParticipantIds,
  );
  if (initialMeta.turnKey) {
    for (const participantId of options?.acknowledgedIds ?? [P1, P2]) {
      gate = recordOnlineTurnBannerAck(gate, {
        turnKey: initialMeta.turnKey,
        participantId,
        requiredParticipantIds: initialMeta.requiredParticipantIds,
      });
    }
  }
  const turnBannerGateRef = { current: gate };
  const broadcasted: RoomEvent[] = [];
  const errors: (string | null)[] = [];
  const settlementTasks: Promise<void>[] = [];
  const channel: RoomChannel = {
    broadcast: vi.fn(async (event: RoomEvent) => {
      broadcasted.push(event);
    }),
    unsubscribe: vi.fn(),
  };
  const recordOnlineRound = vi.fn(async () => undefined);
  const repository: OnlineHostRepository = {
    recordOnlineRound,
    updateSessionActiveLineup: vi.fn(async (_sessionId, currentSettings, activeRoundLineup) => ({
      ...currentSnap.session,
      settings: { ...currentSettings, activeRoundLineup },
    })),
    updateSessionShortageSpectators: vi.fn(async () => currentSnap.session),
    startOnlineSessionWithLineup: vi.fn(async () => currentSnap.session),
    updateSessionGameType: vi.fn(async () => currentSnap.session),
    updateSessionChinchiroRates: vi.fn(async () => currentSnap.session),
    addChipsToParticipant: vi.fn(async () => undefined),
    updateSessionStatus: vi.fn(async () => currentSnap.session),
  };

  const updateTrackedRound = (next: TrackedActiveRound | null) => {
    trackedRoundRef.current = next;
    const meta = resolveActiveChinchiroTurnMeta(next);
    turnBannerGateRef.current = syncOnlineTurnBannerGate(
      turnBannerGateRef.current,
      meta.turnKey,
      meta.requiredParticipantIds,
    );
  };

  const bridge = createOnlineChinchiroRoomBridge({
    sessionId: "session-1",
    isHostRef: { current: options?.isHost ?? true },
    isTransitioningRef: { current: false },
    selfParticipantIdRef: { current: options?.selfParticipantId ?? P1 },
    channelRef: { current: channel },
    snapshotRef,
    trackedRoundRef,
    turnBannerGateRef,
    requestStateSync: vi.fn(),
    updateTrackedRound,
    setLastEventText: vi.fn(),
    setError: (msg) => {
      errors.push(msg);
    },
    repository,
    runSerializedSettlement: async (_roundNo, task) => {
      const run = task();
      settlementTasks.push(run);
      await run;
    },
    refreshUntilSettledSynced: async (targetRoundNo) => {
      currentSnap = {
        ...currentSnap,
        roundCount: targetRoundNo,
        session: {
          ...currentSnap.session,
          settings: { ...currentSnap.session.settings, pendingSettlement: null },
        },
        lastRound: { roundNo: targetRoundNo, cycleNo: 1, parentParticipantId: P1 },
      };
      snapshotRef.current = currentSnap;
      return currentSnap;
    },
    rollDice: options?.rollDice,
    service: options?.service,
  });

  const hostCore = createOnlineHostActionCore({
    sessionId: "session-1",
    isHostRef: { current: options?.isHost ?? true },
    channelRef: { current: channel },
    snapshotRef,
    trackedRoundRef,
    pendingStartRef: { current: null },
    pendingBlackjackActionsRef: { current: [] },
    isTransitioningRef: { current: false },
    settlingRoundNoRef: { current: null },
    setIsSettling: vi.fn(),
    enqueueHostMutation: (task) => task(),
    runHostMutation: async (task) => {
      await task();
    },
    refresh: async () => snapshotRef.current,
    updateSnapshot: (next) => {
      snapshotRef.current = next;
      if (next) currentSnap = next;
    },
    updateTrackedRound,
    setLastEventText: vi.fn(),
    setError: (msg) => {
      errors.push(msg);
    },
    repository,
    ensureChinchiroSettlementPersisted:
      options?.injectSettlementAuthority === false
        ? undefined
        : (input) => bridge.ensureRoundSettlementPersisted(input),
  });

  return {
    bridge,
    hostCore,
    snapshotRef,
    trackedRoundRef,
    turnBannerGateRef,
    broadcasted,
    errors,
    recordOnlineRound,
    flushSettlements: async () => {
      await Promise.all(settlementTasks);
      await Promise.resolve();
    },
  };
}

describe("online chinchiro review r9 regressions", () => {
  it("未検証の他端末一括履歴(終局)を受信してもホストは精算・残高保存を実行せず再精算経路も遮断する", async () => {
    const h = createHarness({ isHost: true, selfParticipantId: P1 });

    expect(
      h.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [
          { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] },
          { actorParticipantId: P1, rollIndex: 0, dice: [1, 2, 3] },
        ],
      }),
    ).toBe(true);
    await h.flushSettlements();

    expect(h.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.broadcasted.filter((event) => event.type === "ROUND_SETTLED")).toHaveLength(0);

    const ensured = await h.bridge.ensureRoundSettlementPersisted({ targetRoundNo: 1 });
    expect(ensured.persisted).toBe(false);
    expect(h.recordOnlineRound).not.toHaveBeenCalled();

    await h.hostCore.nextRound();
    await h.hostCore.switchGame("blackjack");
    await h.hostCore.finishGame();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.broadcasted.filter((event) => event.type === "ROUND_SETTLED")).toHaveLength(0);
  });

  it("未検証の部分履歴の後にホスト自身の通常投球(commitMyRoll)で終局しても残高保存・再精算しない", async () => {
    const h = createHarness({
      isHost: true,
      selfParticipantId: P1,
      acknowledgedIds: [P1, P2],
      rollDice: () => [1, 1, 1],
    });

    expect(
      h.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [
          { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] },
          { actorParticipantId: P1, rollIndex: 0, dice: [1, 3, 5] },
        ],
      }),
    ).toBe(true);
    const parentTurnKey = resolveActiveChinchiroTurnMeta(h.trackedRoundRef.current).turnKey;
    if (!parentTurnKey) throw new Error("expected parent turnKey");
    for (const participantId of [P1, P2]) {
      h.turnBannerGateRef.current = recordOnlineTurnBannerAck(h.turnBannerGateRef.current, {
        turnKey: parentTurnKey,
        participantId,
        requiredParticipantIds: [P1, P2],
      });
    }

    const rolled = await h.bridge.requestMyRoll(`1:${P1}:1`);
    expect(rolled).not.toBeNull();
    expect(await h.bridge.commitMyRoll(`1:${P1}:1`, rolled?.rollId ?? "")).toBe(true);
    await h.flushSettlements();

    expect(h.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.broadcasted.filter((event) => event.type === "ROUND_SETTLED")).toHaveLength(0);

    await h.hostCore.nextRound();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
  });

  it("未検証の部分履歴の後に他端末の通常投球(applyRemoteRoll)で終局しても残高保存・再精算せずフォールバック経路も遮断する", async () => {
    const h = createHarness({
      isHost: true,
      selfParticipantId: P1,
      injectSettlementAuthority: false,
    });

    expect(
      h.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBe(true);

    expect(
      await h.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [4, 5, 6],
      }),
    ).toBe(true);
    await h.flushSettlements();

    expect(h.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(h.recordOnlineRound).not.toHaveBeenCalled();

    if (h.trackedRoundRef.current && h.snapshotRef.current) {
      h.hostCore.settleIfHost(h.trackedRoundRef.current, h.snapshotRef.current);
    }
    await h.hostCore.nextRound();
    await h.hostCore.switchGame("blackjack");
    await h.hostCore.finishGame();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
  });

  it("DB正本のpendingSettlement再開は未検証同期後でも維持され、次局の順次投球は正常に精算される", async () => {
    const snapWithPending = createSnapshot({
      roundCount: 0,
      pendingSettlement: {
        roundNo: 1,
        cycleNo: 1,
        gameType: "chinchiro",
        parentParticipantId: P1,
        chipDeltas: { [P1]: 200, [P2]: -200 },
        appliedParticipantIds: [],
      },
    });
    const h = createHarness({ snapshot: snapWithPending, isHost: true, selfParticipantId: P1 });
    expect(
      h.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [
          { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] },
          { actorParticipantId: P1, rollIndex: 0, dice: [1, 2, 3] },
        ],
      }),
    ).toBe(true);
    expect(h.recordOnlineRound).not.toHaveBeenCalled();

    const resumed = await h.bridge.ensureRoundSettlementPersisted({
      targetRoundNo: 1,
      pendingSettlement: {
        sessionId: "session-1",
        roundNo: 1,
        cycleNo: 1,
        parentParticipantId: P1,
        chipDeltas: { [P1]: 200, [P2]: -200 },
      },
    });
    expect(resumed.persisted).toBe(true);
    expect(h.recordOnlineRound).toHaveBeenCalledTimes(1);
    expect(h.recordOnlineRound).toHaveBeenCalledWith(
      expect.objectContaining({
        roundNo: 1,
        chipDeltas: { [P1]: 200, [P2]: -200 },
      }),
    );
  });

  it("再生で復元された投数(rollsUsed>0)だけでは全員タップ確認が解除されず、実際の全員確認が揃うまで投球できない", async () => {
    const peer = createHarness({
      isHost: true,
      selfParticipantId: P1,
      acknowledgedIds: [P1, P2],
    });
    expect(
      await peer.bridge.applyRemoteRoll({
        actorParticipantId: P2,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 3, 5],
      }),
    ).toBe(true);
    const payload = buildOnlineChinchiroStateSyncPayload(peer.trackedRoundRef.current);
    if (!payload) throw new Error("expected sync payload");

    const rejoined = createHarness({
      isHost: false,
      selfParticipantId: P2,
      acknowledgedIds: [],
      rollDice: () => [4, 5, 6],
    });
    expect(rejoined.bridge.applyStateSync(payload)).toBe(true);
    expect(resolveActiveChinchiroTurnMeta(rejoined.trackedRoundRef.current).rollsUsed).toBe(1);

    const meta = resolveActiveChinchiroTurnMeta(rejoined.trackedRoundRef.current);
    const turnKey = meta.turnKey;
    if (!turnKey) throw new Error("expected turnKey");

    const statusWithoutAcks = resolveOnlineTurnBannerGateStatus(
      rejoined.turnBannerGateRef.current,
      {
        turnKey,
        requiredParticipantIds: meta.requiredParticipantIds,
        selfParticipantId: P2,
      },
    );
    expect(statusWithoutAcks).toEqual({
      turnKey,
      requiredCount: 2,
      acknowledgedCount: 0,
      selfAcknowledged: false,
      isReady: false,
    });
    expect(await rejoined.bridge.requestMyRoll(`1:${P2}:1`)).toBeNull();

    rejoined.turnBannerGateRef.current = recordOnlineTurnBannerAck(
      rejoined.turnBannerGateRef.current,
      {
        turnKey,
        participantId: P2,
        requiredParticipantIds: meta.requiredParticipantIds,
      },
    );
    expect(await rejoined.bridge.requestMyRoll(`1:${P2}:1`)).toBeNull();

    const peerHasRecordedAck = hasRecordedOnlineTurnBannerAck(peer.turnBannerGateRef.current, {
      turnKey,
      participantId: P1,
      requiredParticipantIds: meta.requiredParticipantIds,
    });
    expect(peerHasRecordedAck).toBe(true);
    expect(
      resolveChinchiroSyncRequestReplies({
        trackedRound: peer.trackedRoundRef.current,
        requestRoundNo: 1,
        requesterParticipantId: P2,
        selfParticipantId: P1,
        roomParticipantIds: [P1, P2],
        hasRecordedSelfAck: peerHasRecordedAck,
      }),
    ).toEqual({ sendState: true, sendTurnBannerAck: true });
    expect(
      shouldReplyToOnlineTurnBannerAck({
        activeTurnKey: turnKey,
        eventTurnKey: turnKey,
        eventParticipantId: P2,
        selfParticipantId: P1,
        hasRecordedSelfAck: peerHasRecordedAck,
        requiredParticipantIds: meta.requiredParticipantIds,
      }),
    ).toBe(true);

    rejoined.turnBannerGateRef.current = recordOnlineTurnBannerAck(
      rejoined.turnBannerGateRef.current,
      {
        turnKey,
        participantId: P1,
        requiredParticipantIds: meta.requiredParticipantIds,
      },
    );
    const secondRoll = await rejoined.bridge.requestMyRoll(`1:${P2}:1`);
    expect(secondRoll?.dice).toEqual([4, 5, 6]);
    expect(await rejoined.bridge.commitMyRoll(`1:${P2}:1`, secondRoll?.rollId ?? "")).toBe(true);
  });

  it("通常進行では全員確認後に1投目が目なしでも同一手番の確認が維持され2投目が再ロックされない", async () => {
    let rollCount = 0;
    const h = createHarness({
      isHost: false,
      selfParticipantId: P2,
      acknowledgedIds: [P1, P2],
      rollDice: () => (rollCount++ === 0 ? [1, 3, 5] : [4, 5, 6]),
    });

    const first = await h.bridge.requestMyRoll(`1:${P2}:0`);
    expect(first).not.toBeNull();
    expect(await h.bridge.commitMyRoll(`1:${P2}:0`, first?.rollId ?? "")).toBe(true);
    expect(resolveActiveChinchiroTurnMeta(h.trackedRoundRef.current).rollsUsed).toBe(1);

    const second = await h.bridge.requestMyRoll(`1:${P2}:1`);
    expect(second?.dice).toEqual([4, 5, 6]);
    expect(await h.bridge.commitMyRoll(`1:${P2}:1`, second?.rollId ?? "")).toBe(true);
    expect(h.trackedRoundRef.current?.round.state.phase).toBe("PARENT_TURN");
  });

  it("未検証同期から精算が遮断されても、次局のクリーンな局では順次投球から正常に精算できる", async () => {
    const h = createHarness({
      isHost: true,
      selfParticipantId: P1,
      acknowledgedIds: [P1, P2],
      rollDice: () => [1, 1, 1],
    });
    expect(
      h.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [
          { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] },
          { actorParticipantId: P1, rollIndex: 0, dice: [1, 2, 3] },
        ],
      }),
    ).toBe(true);
    await h.flushSettlements();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();

    const round2Snap = createSnapshot({ roundCount: 1 });
    h.snapshotRef.current = round2Snap;
    h.trackedRoundRef.current = {
      roundNo: 2,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100, maxRolls: 3 }),
      },
    };
    expect(
      await h.bridge.applyRemoteRoll({
        actorParticipantId: P2,
        roundNo: 2,
        rollIndex: 0,
        dice: [2, 2, 4],
      }),
    ).toBe(true);
    const meta2 = resolveActiveChinchiroTurnMeta(h.trackedRoundRef.current);
    const turnKey2 = meta2.turnKey;
    if (!turnKey2) throw new Error("expected round 2 turnKey");
    let gate2 = syncOnlineTurnBannerGate(
      h.turnBannerGateRef.current,
      turnKey2,
      meta2.requiredParticipantIds,
    );
    for (const id of [P1, P2]) {
      gate2 = recordOnlineTurnBannerAck(gate2, {
        turnKey: turnKey2,
        participantId: id,
        requiredParticipantIds: meta2.requiredParticipantIds,
      });
    }
    h.turnBannerGateRef.current = gate2;

    const r2 = await h.bridge.requestMyRoll(`2:${P1}:0`);
    expect(r2).not.toBeNull();
    expect(await h.bridge.commitMyRoll(`2:${P1}:0`, r2?.rollId ?? "")).toBe(true);
    await h.flushSettlements();
    expect(h.recordOnlineRound).toHaveBeenCalledTimes(1);
    expect(h.recordOnlineRound).toHaveBeenCalledWith(expect.objectContaining({ roundNo: 2 }));
  });

  it("外部service差し替え経路でも未検証同期(終局・部分履歴後続通常投球)からensureSettlementPersistedへ抜けない", async () => {
    const afterPartial = applyVerifiedRollToRound(
      createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      [4, 4, 5],
      { roundNo: 1, actorParticipantId: P2, rollIndex: 0 },
      1,
    );
    if (!afterPartial.accepted) throw new Error("expected partial state");
    const afterParentSettled = applyVerifiedRollToRound(
      afterPartial.state,
      [4, 5, 6],
      { roundNo: 1, actorParticipantId: P1, rollIndex: 0 },
      1,
    );
    if (!afterParentSettled.accepted) throw new Error("expected settled state");

    const ensureSettlementPersisted = vi.fn(async () => ({ persisted: true as const }));
    const externalService: OnlineChinchiroService = {
      requestRoll: vi.fn(async () => ({
        accepted: false as const,
        reason: "NO_ACTIVE_CHINCHIRO" as const,
      })),
      commitRoll: vi.fn(async () => ({
        accepted: false as const,
        reason: "NO_PENDING_ROLL" as const,
      })),
      applyRemoteRoll: vi.fn(async () => ({
        accepted: true as const,
        resolution: {
          rollId: `remote:1:${P1}:0`,
          sessionId: "session-1",
          attempt: { roundNo: 1, actorParticipantId: P1, rollIndex: 0 },
          attemptKey: `1:${P1}:0`,
          dice: [4, 5, 6] as const,
          hand: evaluateHand([4, 5, 6]),
          nextRoundState: afterParentSettled.state,
          nextTurnPlayerId: null,
          settled: true,
          chipDeltas: afterParentSettled.state.chipDeltas,
        },
        settlementTriggered: false,
      })),
      ensureSettlementPersisted,
      resetPending: vi.fn(),
    };

    const h = createHarness({ isHost: true, selfParticipantId: P1, service: externalService });
    expect(
      h.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBe(true);
    expect(
      await h.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [4, 5, 6],
      }),
    ).toBe(true);

    const direct = await h.bridge.ensureRoundSettlementPersisted({ targetRoundNo: 1 });
    expect(direct).toEqual({
      persisted: false,
      reason: "UNVERIFIED_HISTORY",
      message: "未検証の同期履歴を含む局は自動精算できません",
    });
    await h.hostCore.nextRound();
    await h.hostCore.switchGame("blackjack");
    await h.hostCore.finishGame();
    expect(ensureSettlementPersisted).not.toHaveBeenCalled();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
  });
});
