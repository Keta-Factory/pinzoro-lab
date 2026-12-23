import { describe, expect, it, vi } from "vitest";
import type {
  OnlineChinchiroDiceRoller,
  OnlineChinchiroService,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import {
  buildOnlineChinchiroStateSyncPayload,
  resolveActiveChinchiroTurnMeta,
} from "@/domain/games/chinchiro/onlineChinchiroSync";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  createInitialOnlineTurnBannerGateState,
  recordOnlineTurnBannerAck,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import {
  applyVerifiedRollToRound,
  createChinchiroRound,
} from "@/domain/games/chinchiro/roundState";
import { evaluateHand } from "@/domain/games/chinchiro/rules";
import {
  reconcileTrackedRoundWithSnapshot,
  resolveOnlineChinchiroRoundFromEvent,
} from "@/domain/session/onlineRoundSync";
import { createOnlineChinchiroRoomBridge } from "@/features/online/onlineChinchiroRoomAdapter";
import {
  createOnlineHostActionCore,
  type OnlineHostRepository,
} from "@/features/online/onlineHostActionCore";
import { toSnapshotSyncFields } from "@/features/online/onlineRoomViewState";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

const PINZORO_100: ChinchiroHandRateSetting = {
  mode: "custom",
  rates: { arashi: 0, pinzoro: 100, hifumi: 0, shigoro: 0 },
};

const ARASHI_100: ChinchiroHandRateSetting = {
  mode: "custom",
  rates: { arashi: 100, pinzoro: 0, hifumi: 0, shigoro: 0 },
};

function createSnapshot(overrides?: {
  readonly roundCount?: number;
  readonly sessionRates?: ChinchiroHandRateSetting;
  readonly lineupRates?: ChinchiroHandRateSetting;
  readonly lineupRoundNo?: number;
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
        ...(overrides?.sessionRates ? { chinchiroRates: overrides.sessionRates } : {}),
        chipTheme: "classic",
        activeRoundLineup: {
          roundNo: overrides?.lineupRoundNo ?? roundCount + 1,
          cycleNo: 1,
          gameType: "chinchiro",
          parentId: P1,
          childIds: [P2],
          baseBet: 100,
          dealVersion: 1,
          ...(overrides?.lineupRates ? { chinchiroRates: overrides.lineupRates } : {}),
        },
        pendingSettlement: null,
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

function createBridgeForBoundary(options: {
  readonly snapshot: RoomSnapshot;
  readonly initialTracked?: TrackedActiveRound | null;
  readonly isHost?: boolean;
  readonly selfParticipantId?: string;
  readonly rollDice?: OnlineChinchiroDiceRoller;
  readonly service?: OnlineChinchiroService;
}) {
  const snapshotRef = { current: options.snapshot as RoomSnapshot | null };
  const trackedRoundRef = {
    current:
      options.initialTracked !== undefined
        ? options.initialTracked
        : reconcileTrackedRoundWithSnapshot(null, toSnapshotSyncFields(options.snapshot)),
  };
  const meta = resolveActiveChinchiroTurnMeta(trackedRoundRef.current);
  let gate = syncOnlineTurnBannerGate(
    createInitialOnlineTurnBannerGateState(),
    meta.turnKey,
    meta.requiredParticipantIds,
  );
  if (meta.turnKey) {
    for (const participantId of [P1, P2]) {
      gate = recordOnlineTurnBannerAck(gate, {
        turnKey: meta.turnKey,
        participantId,
        requiredParticipantIds: meta.requiredParticipantIds,
      });
    }
  }
  const turnBannerGateRef = { current: gate };
  const channel: RoomChannel = {
    broadcast: vi.fn(async () => undefined),
    unsubscribe: vi.fn(),
  };

  const bridge = createOnlineChinchiroRoomBridge({
    sessionId: "session-1",
    isHostRef: { current: options.isHost ?? true },
    isTransitioningRef: { current: false },
    selfParticipantIdRef: { current: options.selfParticipantId ?? P1 },
    channelRef: { current: channel },
    snapshotRef,
    trackedRoundRef,
    turnBannerGateRef,
    requestStateSync: vi.fn(),
    updateTrackedRound: (next) => {
      trackedRoundRef.current = next;
      const nextMeta = resolveActiveChinchiroTurnMeta(next);
      turnBannerGateRef.current = syncOnlineTurnBannerGate(
        turnBannerGateRef.current,
        nextMeta.turnKey,
        nextMeta.requiredParticipantIds,
      );
    },
    setLastEventText: vi.fn(),
    setError: vi.fn(),
    repository: { recordOnlineRound: vi.fn(async () => undefined) },
    runSerializedSettlement: async (_roundNo, task) => {
      await task();
    },
    refreshUntilSettledSynced: async () => snapshotRef.current,
    rollDice: options.rollDice,
    service: options.service,
  });

  return { bridge, snapshotRef, trackedRoundRef };
}

describe("online chinchiro rejoin boundary: rate healing and external service", () => {
  it("未検証カスタム率イベントをDB正本検証で遮断し、先行開始後のDB正本自己修復で修復前rollIdと進行中抽選を無効化して正本レートで再抽選できる", async () => {
    const staleLineupSnap = createSnapshot({
      roundCount: 1,
      lineupRoundNo: 1,
      sessionRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    });
    expect(
      resolveOnlineChinchiroRoundFromEvent({
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        baseBet: 100,
        maxRolls: 3,
        participants: staleLineupSnap.participants,
        lastRound: { cycleNo: 1, parentParticipantId: P1 },
        persistedLineup: staleLineupSnap.session.settings.activeRoundLineup,
        event: {
          roundNo: 2,
          cycleNo: 1,
          parentId: P1,
          childIds: [P2],
          baseBet: 100,
          chinchiroRates: PINZORO_100,
        },
      }),
    ).toBeNull();

    const provisionalRound2 = resolveOnlineChinchiroRoundFromEvent({
      sessionStatus: "playing",
      gameType: "chinchiro",
      roundCount: 1,
      baseBet: 100,
      maxRolls: 3,
      participants: staleLineupSnap.participants,
      lastRound: { cycleNo: 1, parentParticipantId: P1 },
      persistedLineup: staleLineupSnap.session.settings.activeRoundLineup,
      event: {
        roundNo: 2,
        cycleNo: 1,
        parentId: P1,
        childIds: [P2],
        baseBet: 100,
      },
    });
    if (!provisionalRound2) throw new Error("expected provisional round 2");
    expect(provisionalRound2.chinchiroRates).toEqual(DEFAULT_CHINCHIRO_HAND_RATE_SETTING);

    const h = createBridgeForBoundary({
      snapshot: staleLineupSnap,
      initialTracked: provisionalRound2,
      selfParticipantId: P2,
    });
    const provisionalRoll = await h.bridge.requestMyRoll(`2:${P2}:0`);
    expect(provisionalRoll).not.toBeNull();

    const authoritativeSnap = createSnapshot({
      roundCount: 1,
      sessionRates: ARASHI_100,
      lineupRates: ARASHI_100,
    });
    h.snapshotRef.current = authoritativeSnap;
    h.trackedRoundRef.current = reconcileTrackedRoundWithSnapshot(
      h.trackedRoundRef.current,
      toSnapshotSyncFields(authoritativeSnap),
    );
    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(ARASHI_100);

    expect(await h.bridge.commitMyRoll(`2:${P2}:0`, provisionalRoll?.rollId ?? "")).toBe(false);

    const authoritativeRoll = await h.bridge.requestMyRoll(`2:${P2}:0`);
    expect(authoritativeRoll).not.toBeNull();
    expect(authoritativeRoll?.rollId).not.toBe(provisionalRoll?.rollId);
    expect(evaluateHand(authoritativeRoll?.dice ?? [1, 2, 3]).kind).toBe("ARASHI");
    expect(await h.bridge.commitMyRoll(`2:${P2}:0`, authoritativeRoll?.rollId ?? "")).toBe(true);

    let resolveAsyncDice!: (
      dice: readonly [1 | 2 | 3 | 4 | 5 | 6, 1 | 2 | 3 | 4 | 5 | 6, 1 | 2 | 3 | 4 | 5 | 6],
    ) => void;
    const asyncHarness = createBridgeForBoundary({
      snapshot: staleLineupSnap,
      initialTracked: provisionalRound2,
      selfParticipantId: P2,
      rollDice: () =>
        new Promise((resolve) => {
          resolveAsyncDice = resolve;
        }),
    });
    const inFlight = asyncHarness.bridge.requestMyRoll(`2:${P2}:0`);
    asyncHarness.snapshotRef.current = authoritativeSnap;
    asyncHarness.trackedRoundRef.current = reconcileTrackedRoundWithSnapshot(
      asyncHarness.trackedRoundRef.current,
      toSnapshotSyncFields(authoritativeSnap),
    );
    resolveAsyncDice([1, 1, 1]);
    expect(await inFlight).toBeNull();
  });

  it("外部service差し替え経路でもcommitMyRoll/applyRemoteRoll後にchinchiroRatesとchinchiroRollsの両方を維持する", async () => {
    const snap = createSnapshot({ sessionRates: ARASHI_100, lineupRates: PINZORO_100 });
    const afterChild = applyVerifiedRollToRound(
      createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      [4, 4, 5],
      { roundNo: 1, actorParticipantId: P2, rollIndex: 0 },
      1,
    );
    if (!afterChild.accepted) throw new Error("expected child roll");
    const afterParent = applyVerifiedRollToRound(
      afterChild.state,
      [1, 1, 1],
      { roundNo: 1, actorParticipantId: P1, rollIndex: 0 },
      1,
    );
    if (!afterParent.accepted) throw new Error("expected parent roll");

    const externalService: OnlineChinchiroService = {
      requestRoll: vi.fn(async (input) => ({
        accepted: true as const,
        idempotentReplay: false,
        resolution: {
          rollId: `ext:${input.attemptKey}#1`,
          sessionId: input.sessionId,
          attempt: {
            roundNo: input.roundNo,
            actorParticipantId: input.actorParticipantId,
            rollIndex: input.rollIndex,
          },
          attemptKey: input.attemptKey,
          dice: [4, 4, 5] as const,
          hand: evaluateHand([4, 4, 5]),
          nextRoundState: afterChild.state,
          nextTurnPlayerId: P1,
          settled: false,
          chipDeltas: {},
        },
      })),
      commitRoll: vi.fn(async (input) => ({
        accepted: true as const,
        resolution: {
          rollId: input.rollId,
          sessionId: input.sessionId,
          attempt: { roundNo: 1, actorParticipantId: P2, rollIndex: 0 },
          attemptKey: input.attemptKey,
          dice: [4, 4, 5] as const,
          hand: evaluateHand([4, 4, 5]),
          nextRoundState: afterChild.state,
          nextTurnPlayerId: P1,
          settled: false,
          chipDeltas: {},
        },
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
          hand: evaluateHand([1, 1, 1]),
          nextRoundState: afterParent.state,
          nextTurnPlayerId: null,
          settled: true,
          chipDeltas: afterParent.state.chipDeltas,
        },
        settlementTriggered: false,
      })),
      resetPending: vi.fn(),
    };

    const h = createBridgeForBoundary({
      snapshot: snap,
      selfParticipantId: P2,
      service: externalService,
    });
    const rolled = await h.bridge.requestMyRoll(`1:${P2}:0`);
    expect(await h.bridge.commitMyRoll(`1:${P2}:0`, rolled?.rollId ?? "")).toBe(true);
    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(h.trackedRoundRef.current?.chinchiroRolls).toEqual([
      { actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] },
    ]);

    const midPayload = buildOnlineChinchiroStateSyncPayload(h.trackedRoundRef.current);
    if (!midPayload) throw new Error("expected mid payload");
    const peer = createBridgeForBoundary({ snapshot: snap, isHost: false, selfParticipantId: P1 });
    expect(peer.bridge.applyStateSync(midPayload)).toBe(true);
    expect(peer.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(peer.trackedRoundRef.current?.chinchiroRolls).toEqual(midPayload.rolls);

    expect(
      await h.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 1, 1],
      }),
    ).toBe(true);
    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(h.trackedRoundRef.current?.chinchiroRolls).toHaveLength(2);
  });

  it("再入室同期後にrefreshが失敗した場合、updateChinchiroRatesはfalseで中止し現在局の役確率と投球履歴を維持する", async () => {
    const snap = createSnapshot({ sessionRates: PINZORO_100, lineupRates: PINZORO_100 });
    const h = createBridgeForBoundary({ snapshot: snap });
    expect(
      h.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [1, 3, 5] }],
      }),
    ).toBe(true);

    const updateSessionChinchiroRates = vi.fn(async () => snap.session);
    const broadcast = vi.fn(async () => undefined);
    const setError = vi.fn();
    const repository: OnlineHostRepository = {
      recordOnlineRound: vi.fn(async () => undefined),
      updateSessionActiveLineup: vi.fn(async () => snap.session),
      updateSessionShortageSpectators: vi.fn(async () => snap.session),
      startOnlineSessionWithLineup: vi.fn(async () => snap.session),
      updateSessionGameType: vi.fn(async () => snap.session),
      updateSessionChinchiroRates,
      addChipsToParticipant: vi.fn(async () => undefined),
      updateSessionStatus: vi.fn(async () => snap.session),
    };
    const updateSnapshot = vi.fn((next: RoomSnapshot | null) => {
      h.snapshotRef.current = next;
    });
    const updateTrackedRound = vi.fn((next: TrackedActiveRound | null) => {
      h.trackedRoundRef.current = next;
    });
    const hostCore = createOnlineHostActionCore({
      sessionId: "session-1",
      isHostRef: { current: true },
      channelRef: { current: { broadcast, unsubscribe: vi.fn() } },
      snapshotRef: h.snapshotRef,
      trackedRoundRef: h.trackedRoundRef,
      pendingStartRef: { current: null },
      pendingBlackjackActionsRef: { current: [] },
      isTransitioningRef: { current: false },
      settlingRoundNoRef: { current: null },
      setIsSettling: vi.fn(),
      enqueueHostMutation: (task) => task(),
      runHostMutation: async (task) => {
        await task();
      },
      refresh: async () => null,
      updateSnapshot,
      updateTrackedRound,
      setLastEventText: vi.fn(),
      setError,
      repository,
    });

    expect(await hostCore.updateChinchiroRates(ARASHI_100)).toBe(false);
    expect(updateSessionChinchiroRates).not.toHaveBeenCalled();
    expect(updateSnapshot).not.toHaveBeenCalled();
    expect(updateTrackedRound).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalled();
    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(h.trackedRoundRef.current?.chinchiroRolls).toEqual([
      { actorParticipantId: P2, rollIndex: 0, dice: [1, 3, 5] },
    ]);
  });
});
