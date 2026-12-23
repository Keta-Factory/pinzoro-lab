import { describe, expect, it, vi } from "vitest";
import type { OnlineChinchiroDiceRoller } from "@/application/onlineChinchiro/onlineChinchiroContract";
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
  resolveOnlineTurnBannerGateStatus,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import { applyVerifiedRollToRound } from "@/domain/games/chinchiro/roundState";
import { evaluateHand } from "@/domain/games/chinchiro/rules";
import { buildChinchiroTurnKey } from "@/domain/games/chinchiro/turnBanner";
import { reconcileTrackedRoundWithSnapshot } from "@/domain/session/onlineRoundSync";
import { createOnlineChinchiroRoomBridge } from "@/features/online/onlineChinchiroRoomAdapter";
import {
  createOnlineHostActionCore,
  type OnlineHostRepository,
} from "@/features/online/onlineHostActionCore";
import { deriveRoomViewState, toSnapshotSyncFields } from "@/features/online/onlineRoomViewState";
import type { RoomEvent } from "@/infrastructure/db/mappers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const SPECTATOR = "33333333-3333-4333-8333-333333333333";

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
  readonly includeSpectator?: boolean;
}): RoomSnapshot {
  const roundCount = overrides?.roundCount ?? 0;
  const participants = [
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
    ...(overrides?.includeSpectator
      ? [
          {
            id: SPECTATOR,
            sessionId: "session-1",
            userId: "u3",
            displayName: "観戦者",
            seatOrder: 2,
            initialChips: 1000,
            addedChips: 0,
            currentChips: 0,
          },
        ]
      : []),
  ];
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
          roundNo: roundCount + 1,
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
    participants,
    roundCount,
    lastRound: null,
  };
}

function createGate(
  turnKey: string,
  requiredParticipantIds: readonly string[],
  acknowledgedIds: readonly string[],
) {
  let gate = syncOnlineTurnBannerGate(
    createInitialOnlineTurnBannerGateState(),
    turnKey,
    requiredParticipantIds,
  );
  for (const participantId of acknowledgedIds) {
    gate = recordOnlineTurnBannerAck(gate, { turnKey, participantId, requiredParticipantIds });
  }
  return gate;
}

function createRejoinHarness(options: {
  readonly snapshot: RoomSnapshot;
  readonly isHost?: boolean;
  readonly selfParticipantId?: string;
  readonly initialTracked?: TrackedActiveRound | null;
  readonly acknowledgedIds?: readonly string[];
  readonly rollDice?: OnlineChinchiroDiceRoller;
}) {
  let currentSnap = options.snapshot;
  const snapshotRef = { current: currentSnap as RoomSnapshot | null };
  const trackedRoundRef = {
    current:
      options.initialTracked !== undefined
        ? options.initialTracked
        : reconcileTrackedRoundWithSnapshot(null, toSnapshotSyncFields(currentSnap)),
  };
  const initialMeta = resolveActiveChinchiroTurnMeta(trackedRoundRef.current);
  const turnBannerGateRef = {
    current: initialMeta.turnKey
      ? createGate(
          initialMeta.turnKey,
          initialMeta.requiredParticipantIds,
          options.acknowledgedIds ?? [P1, P2],
        )
      : createInitialOnlineTurnBannerGateState(),
  };
  const broadcasted: RoomEvent[] = [];
  const channel: RoomChannel = {
    broadcast: vi.fn(async (event: RoomEvent) => {
      broadcasted.push(event);
    }),
    unsubscribe: vi.fn(),
  };
  const recordOnlineRound = vi.fn(async () => undefined);
  const updateSessionActiveLineup = vi.fn(
    async (_sessionId, currentSettings, activeRoundLineup) => ({
      ...currentSnap.session,
      settings: { ...currentSettings, activeRoundLineup },
    }),
  );
  const repository: OnlineHostRepository = {
    recordOnlineRound,
    updateSessionActiveLineup,
    updateSessionShortageSpectators: vi.fn(async () => currentSnap.session),
    startOnlineSessionWithLineup: vi.fn(async () => currentSnap.session),
    updateSessionGameType: vi.fn(async () => currentSnap.session),
    updateSessionChinchiroRates: vi.fn(async () => currentSnap.session),
    addChipsToParticipant: vi.fn(async () => undefined),
    updateSessionStatus: vi.fn(async () => currentSnap.session),
  };
  const settlementTasks: Promise<void>[] = [];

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
    isHostRef: { current: options.isHost ?? true },
    isTransitioningRef: { current: false },
    selfParticipantIdRef: { current: options.selfParticipantId ?? P1 },
    channelRef: { current: channel },
    snapshotRef,
    trackedRoundRef,
    turnBannerGateRef,
    requestStateSync: vi.fn(),
    updateTrackedRound,
    setLastEventText: vi.fn(),
    setError: vi.fn(),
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
        lastRound: { roundNo: targetRoundNo, cycleNo: 1, parentParticipantId: P1 },
      };
      snapshotRef.current = currentSnap;
      return currentSnap;
    },
    rollDice: options.rollDice,
  });

  const hostCore = createOnlineHostActionCore({
    sessionId: "session-1",
    isHostRef: { current: options.isHost ?? true },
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
    setError: vi.fn(),
    repository,
    ensureChinchiroSettlementPersisted: (input) => bridge.ensureRoundSettlementPersisted(input),
  });

  return {
    bridge,
    hostCore,
    snapshotRef,
    trackedRoundRef,
    turnBannerGateRef,
    broadcasted,
    recordOnlineRound,
    flushSettlements: () => Promise.all(settlementTasks),
  };
}

describe("online chinchiro rejoin settings preservation and idempotent settlement", () => {
  it("再入室後の投球履歴同期とスナップショット再取得で対局設定が欠落・変更されず、再抽選と重複精算を防ぎ次局へ新設定を反映する", async () => {
    const snap = createSnapshot({ sessionRates: ARASHI_100, lineupRates: PINZORO_100 });
    const peerBase = reconcileTrackedRoundWithSnapshot(null, toSnapshotSyncFields(snap));
    if (peerBase?.round.gameType !== "chinchiro") throw new Error("expected chinchiro round");
    const afterChild = applyVerifiedRollToRound(
      peerBase.round.state,
      [2, 2, 4],
      { roundNo: 1, actorParticipantId: P2, rollIndex: 0 },
      1,
    );
    if (!afterChild.accepted) throw new Error("expected accepted child roll");
    const afterMenashi = applyVerifiedRollToRound(
      afterChild.state,
      [1, 3, 5],
      { roundNo: 1, actorParticipantId: P1, rollIndex: 0 },
      1,
    );
    if (!afterMenashi.accepted) throw new Error("expected accepted roll");
    const syncPayload = buildOnlineChinchiroStateSyncPayload({
      ...peerBase,
      round: { gameType: "chinchiro", state: afterMenashi.state },
      chinchiroRolls: [
        { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] },
        { actorParticipantId: P1, rollIndex: 0, dice: [1, 3, 5] },
      ],
    });
    if (!syncPayload) throw new Error("expected payload");

    const parentTurnTracked: TrackedActiveRound = {
      ...peerBase,
      round: { gameType: "chinchiro", state: afterChild.state },
      chinchiroRolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] }],
    };
    const h = createRejoinHarness({ snapshot: snap, initialTracked: parentTurnTracked });
    const stalePreSyncRoll = await h.bridge.requestMyRoll(`1:${P1}:0`);
    expect(stalePreSyncRoll).not.toBeNull();

    expect(h.bridge.applyStateSync(syncPayload)).toBe(true);
    expect(h.bridge.applyStateSync(syncPayload)).toBe(false);
    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(h.trackedRoundRef.current?.chinchiroRolls).toEqual(syncPayload.rolls);
    expect(
      deriveRoomViewState(h.snapshotRef.current, h.trackedRoundRef.current, "u1")
        .activeChinchiroRates,
    ).toEqual(PINZORO_100);

    const afterRefresh = reconcileTrackedRoundWithSnapshot(
      h.trackedRoundRef.current,
      toSnapshotSyncFields(snap),
    );
    expect(afterRefresh?.chinchiroRates).toEqual(PINZORO_100);
    expect(afterRefresh?.chinchiroRolls).toEqual(syncPayload.rolls);
    h.trackedRoundRef.current = afterRefresh;

    expect(await h.bridge.requestMyRoll(`1:${P1}:0`)).toBeNull();
    expect(await h.bridge.commitMyRoll(`1:${P1}:0`, stalePreSyncRoll?.rollId ?? "")).toBe(false);
    expect(
      await h.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 3, 5],
      }),
    ).toBe(false);

    const secondRoll = await h.bridge.requestMyRoll(`1:${P1}:1`);
    expect(secondRoll?.dice).toEqual([1, 1, 1]);
    expect(await h.bridge.commitMyRoll(`1:${P1}:1`, stalePreSyncRoll?.rollId ?? "")).toBe(false);
    expect(await h.bridge.commitMyRoll(`1:${P1}:1`, secondRoll?.rollId ?? "")).toBe(true);
    await h.flushSettlements();

    expect(h.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.broadcasted.filter((event) => event.type === "ROUND_SETTLED")).toHaveLength(0);

    await h.hostCore.nextRound();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.trackedRoundRef.current?.roundNo).toBe(1);

    h.snapshotRef.current = {
      ...(h.snapshotRef.current ?? snap),
      roundCount: 1,
      lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: P1 },
    };
    await h.hostCore.nextRound();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.snapshotRef.current?.session.settings.activeRoundLineup?.chinchiroRates).toEqual(
      ARASHI_100,
    );
    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(ARASHI_100);

    const round2TurnKey = buildChinchiroTurnKey({
      roundNo: 2,
      phase: "CHILD_TURNS",
      activePlayerId: P1,
    });
    const round2Harness = createRejoinHarness({
      snapshot: h.snapshotRef.current ?? snap,
      selfParticipantId: P1,
      initialTracked: h.trackedRoundRef.current,
      acknowledgedIds: [P1, P2],
    });
    round2Harness.turnBannerGateRef.current = createGate(round2TurnKey, [P2, P1], [P1, P2]);
    const round2Roll = await round2Harness.bridge.requestMyRoll(`2:${P1}:0`);
    expect(round2Roll).not.toBeNull();
    expect(evaluateHand(round2Roll?.dice ?? [1, 2, 3]).kind).toBe("ARASHI");
  });

  it("親手番での再入室同期後も全員タップ必須と現在局の役確率を維持し、未検証の精算済み同期から自動精算しない", async () => {
    const h = createRejoinHarness({
      snapshot: createSnapshot({ sessionRates: ARASHI_100, lineupRates: PINZORO_100 }),
      selfParticipantId: P1,
    });

    expect(
      h.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBe(true);
    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(resolveActiveChinchiroTurnMeta(h.trackedRoundRef.current).turnKey).toBe(
      `1:PARENT_TURN:${P1}`,
    );

    h.turnBannerGateRef.current = recordOnlineTurnBannerAck(h.turnBannerGateRef.current, {
      turnKey: `1:PARENT_TURN:${P1}`,
      participantId: P1,
      requiredParticipantIds: [P1, P2],
    });
    expect(await h.bridge.requestMyRoll(`1:${P1}:0`)).toBeNull();

    h.turnBannerGateRef.current = recordOnlineTurnBannerAck(h.turnBannerGateRef.current, {
      turnKey: `1:PARENT_TURN:${P1}`,
      participantId: P2,
      requiredParticipantIds: [P1, P2],
    });
    const parentRoll = await h.bridge.requestMyRoll(`1:${P1}:0`);
    expect(parentRoll?.dice).toEqual([1, 1, 1]);

    const settledSync = {
      roundNo: 1,
      parentId: P1,
      childIds: [P2],
      rolls: [
        { actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] as const },
        { actorParticipantId: P1, rollIndex: 0, dice: [4, 5, 6] as const },
      ],
    };
    expect(h.bridge.applyStateSync(settledSync)).toBe(true);
    expect(h.bridge.applyStateSync(settledSync)).toBe(false);
    expect(await h.bridge.commitMyRoll(`1:${P1}:0`, parentRoll?.rollId ?? "")).toBe(false);
    await h.flushSettlements();

    expect(h.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(h.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.broadcasted.filter((event) => event.type === "ROUND_SETTLED")).toHaveLength(0);
  });

  it("デフォルト開始→カスタム変更およびカスタム開始→デフォルト復元でも再入室同期で現在局設定を維持しDB精算後に次局へ切り替える", async () => {
    const defaultStartSnap = createSnapshot({
      sessionRates: ARASHI_100,
      lineupRates: undefined,
    });
    const seenRates: (ChinchiroHandRateSetting | undefined)[] = [];
    const defaultHarness = createRejoinHarness({
      snapshot: defaultStartSnap,
      selfParticipantId: P2,
      rollDice: (rates) => {
        seenRates.push(rates);
        return [1, 1, 1];
      },
    });
    expect(
      defaultHarness.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [1, 3, 5] }],
      }),
    ).toBe(true);
    expect(defaultHarness.trackedRoundRef.current?.chinchiroRates).toEqual(
      DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    );
    const defaultRoll = await defaultHarness.bridge.requestMyRoll(`1:${P2}:1`);
    expect(defaultRoll).not.toBeNull();
    expect(seenRates).toEqual([DEFAULT_CHINCHIRO_HAND_RATE_SETTING]);

    const resetToDefaultSnap = createSnapshot({
      sessionRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
      lineupRates: PINZORO_100,
    });
    const customHarness = createRejoinHarness({
      snapshot: resetToDefaultSnap,
      selfParticipantId: P1,
    });
    expect(
      customHarness.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [
          { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] },
          { actorParticipantId: P1, rollIndex: 0, dice: [1, 3, 5] },
        ],
      }),
    ).toBe(true);
    customHarness.turnBannerGateRef.current = createGate(`1:PARENT_TURN:${P1}`, [P1, P2], [P1, P2]);
    expect(customHarness.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    const customRoll = await customHarness.bridge.requestMyRoll(`1:${P1}:1`);
    expect(customRoll?.dice).toEqual([1, 1, 1]);
    expect(await customHarness.bridge.commitMyRoll(`1:${P1}:1`, customRoll?.rollId ?? "")).toBe(
      true,
    );
    await customHarness.flushSettlements();
    expect(customHarness.recordOnlineRound).not.toHaveBeenCalled();

    customHarness.snapshotRef.current = {
      ...(customHarness.snapshotRef.current ?? resetToDefaultSnap),
      roundCount: 1,
      lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: P1 },
    };
    await customHarness.hostCore.nextRound();
    expect(
      customHarness.snapshotRef.current?.session.settings.activeRoundLineup?.chinchiroRates,
    ).toBeUndefined();
    expect(customHarness.trackedRoundRef.current?.chinchiroRates).toEqual(
      DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    );
  });

  it("観戦者の再入室同期で対局設定と投球履歴を維持しつつ全員タップ必須の対象に観戦者が混入しない", () => {
    const snap = createSnapshot({
      sessionRates: ARASHI_100,
      lineupRates: PINZORO_100,
      includeSpectator: true,
    });
    const spectatorHarness = createRejoinHarness({
      snapshot: snap,
      isHost: false,
      selfParticipantId: SPECTATOR,
      acknowledgedIds: [],
    });

    expect(
      spectatorHarness.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBe(true);
    expect(spectatorHarness.trackedRoundRef.current?.chinchiroRates).toEqual(PINZORO_100);
    expect(spectatorHarness.trackedRoundRef.current?.chinchiroRolls).toHaveLength(1);
    expect(
      deriveRoomViewState(
        spectatorHarness.snapshotRef.current,
        spectatorHarness.trackedRoundRef.current,
        "u3",
      ).activeChinchiroRates,
    ).toEqual(PINZORO_100);

    const meta = resolveActiveChinchiroTurnMeta(spectatorHarness.trackedRoundRef.current);
    expect(meta.turnKey).toBe(`1:PARENT_TURN:${P1}`);
    expect(meta.requiredParticipantIds).toEqual([P1, P2]);
    expect(meta.requiredParticipantIds).not.toContain(SPECTATOR);

    let gate = spectatorHarness.turnBannerGateRef.current;
    gate = recordOnlineTurnBannerAck(gate, {
      turnKey: `1:PARENT_TURN:${P1}`,
      participantId: P1,
      requiredParticipantIds: meta.requiredParticipantIds,
    });
    gate = recordOnlineTurnBannerAck(gate, {
      turnKey: `1:PARENT_TURN:${P1}`,
      participantId: P2,
      requiredParticipantIds: meta.requiredParticipantIds,
    });
    const status = resolveOnlineTurnBannerGateStatus(gate, {
      turnKey: meta.turnKey,
      requiredParticipantIds: meta.requiredParticipantIds,
      selfParticipantId: SPECTATOR,
    });
    expect(status.requiredCount).toBe(2);
    expect(status.acknowledgedCount).toBe(2);
    expect(status.isReady).toBe(true);
  });
});
