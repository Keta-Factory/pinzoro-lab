import { describe, expect, it, vi } from "vitest";
import type {
  OnlineChinchiroService,
  OnlineChinchiroSettlementRecord,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import type { PlayingCard } from "@/domain/games/blackjack/cards";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  createInitialOnlineTurnBannerGateState,
  recordOnlineTurnBannerAck,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import { createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import { buildChinchiroTurnKey } from "@/domain/games/chinchiro/turnBanner";
import { createOnlineChinchiroRoomBridge } from "@/features/online/onlineChinchiroRoomAdapter";
import {
  createOnlineHostActionCore,
  type OnlineHostRepository,
} from "@/features/online/onlineHostActionCore";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

const NON_BJ_DECK: readonly PlayingCard[] = [
  { suit: "spades", rank: 5 },
  { suit: "hearts", rank: 6 },
  { suit: "clubs", rank: 7 },
  { suit: "diamonds", rank: 8 },
  { suit: "spades", rank: 9 },
  { suit: "hearts", rank: 10 },
  { suit: "clubs", rank: 2 },
  { suit: "diamonds", rank: 3 },
];

function createSnapshot(withPendingMarker = false): RoomSnapshot {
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
        pendingSettlement: withPendingMarker
          ? {
              roundNo: 1,
              cycleNo: 1,
              gameType: "chinchiro",
              parentParticipantId: P1,
              chipDeltas: { [P1]: 500, [P2]: -500 },
              appliedParticipantIds: [],
            }
          : null,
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

function createReadyGate() {
  const turnKey = buildChinchiroTurnKey({
    roundNo: 1,
    phase: "PARENT_TURN",
    activePlayerId: P1,
  });
  let gate = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), turnKey, [P1, P2]);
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
  return gate;
}

function createSettledChinchiroTracked(): TrackedActiveRound {
  return {
    roundNo: 1,
    cycleNo: 1,
    round: {
      gameType: "chinchiro",
      state: {
        ...createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
        phase: "SETTLED",
        parentHand: { kind: "PINZORO", rank: 100, multiplier: 5 },
        chipDeltas: { [P1]: 500, [P2]: -500 },
      },
    },
  };
}

function createIntegratedHarness(options?: {
  readonly service?: OnlineChinchiroService;
  readonly withPendingMarker?: boolean;
  readonly initialTracked?: TrackedActiveRound | null;
  readonly rollDice?: () => readonly [
    1 | 2 | 3 | 4 | 5 | 6,
    1 | 2 | 3 | 4 | 5 | 6,
    1 | 2 | 3 | 4 | 5 | 6,
  ];
  readonly onUpdateGameType?: () => void;
  readonly onAddChips?: () => Promise<void>;
}) {
  const snapshotRef = {
    current: createSnapshot(options?.withPendingMarker) as RoomSnapshot | null,
  };
  const defaultTracked = options?.withPendingMarker ? null : createSettledChinchiroTracked();
  const trackedRoundRef = {
    current: options?.initialTracked !== undefined ? options.initialTracked : defaultTracked,
  };
  const turnBannerGateRef = { current: createReadyGate() };
  const isTransitioningRef = { current: false };
  const isHostRef = { current: true };
  const settlingRoundNoRef = { current: null as number | null };
  const errors: (string | null)[] = [];
  const settlingStates: boolean[] = [];
  const servicePersisted: OnlineChinchiroSettlementRecord[] = [];
  const hostRepoRecord = vi.fn(async () => undefined);
  const channel: RoomChannel = {
    broadcast: vi.fn(async () => undefined),
    unsubscribe: vi.fn(),
  };
  const channelRef = { current: channel as RoomChannel | null };

  let mutationQueue = Promise.resolve();
  const enqueueHostMutation = <T>(task: () => Promise<T>): Promise<T> => {
    const run = mutationQueue.then(task, task);
    mutationQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  const runHostMutation = async (task: () => Promise<void>, fallbackMessage: string) => {
    await enqueueHostMutation(async () => {
      try {
        await task();
      } catch (err: unknown) {
        errors.push(err instanceof Error ? err.message : fallbackMessage);
      }
    });
  };

  const hostRepo: OnlineHostRepository = {
    recordOnlineRound: hostRepoRecord,
    updateSessionActiveLineup: vi.fn(async (_id, settings, activeRoundLineup) => ({
      ...(snapshotRef.current?.session ?? createSnapshot().session),
      settings: { ...settings, activeRoundLineup },
    })),
    updateSessionShortageSpectators: vi.fn(async (_id, settings, ids) => ({
      ...(snapshotRef.current?.session ?? createSnapshot().session),
      settings: { ...settings, shortageSpectatorIds: [...ids] },
    })),
    startOnlineSessionWithLineup: vi.fn(async (_id, settings, activeRoundLineup) => ({
      ...(snapshotRef.current?.session ?? createSnapshot().session),
      status: "playing" as const,
      settings: { ...settings, activeRoundLineup },
    })),
    updateSessionGameType: vi.fn(async (_id, settings, gameType) => {
      options?.onUpdateGameType?.();
      return {
        ...(snapshotRef.current?.session ?? createSnapshot().session),
        settings: { ...settings, gameType, activeRoundLineup: null },
      };
    }),
    addChipsToParticipant: vi.fn(async () => {
      if (options?.onAddChips) await options.onAddChips();
    }),
    updateSessionStatus: vi.fn(async (_id, status) => ({
      ...(snapshotRef.current?.session ?? createSnapshot().session),
      status,
      endedAt: status === "finished" ? "2026-12-19T01:00:00Z" : null,
    })),
  };

  let bridgeRef: ReturnType<typeof createOnlineChinchiroRoomBridge> | null = null;
  const hostCore = createOnlineHostActionCore({
    sessionId: "session-1",
    isHostRef,
    channelRef,
    snapshotRef,
    trackedRoundRef,
    pendingStartRef: { current: null },
    pendingBlackjackActionsRef: { current: [] },
    isTransitioningRef,
    settlingRoundNoRef,
    setIsSettling: (val) => {
      settlingStates.push(val);
    },
    enqueueHostMutation,
    runHostMutation,
    refresh: async () => snapshotRef.current,
    updateSnapshot: (next) => {
      snapshotRef.current = next;
    },
    updateTrackedRound: (next) => {
      trackedRoundRef.current = next;
    },
    setLastEventText: vi.fn(),
    setError: (msg) => {
      errors.push(msg);
    },
    repository: hostRepo,
    createBlackjackDeck: () => NON_BJ_DECK,
    ensureChinchiroSettlementPersisted: async (input) => {
      if (!bridgeRef) return { persisted: false };
      return bridgeRef.ensureRoundSettlementPersisted(input);
    },
  });

  const serviceRecordFn = vi.fn(async (record: OnlineChinchiroSettlementRecord) => {
    servicePersisted.push(record);
    if (snapshotRef.current) {
      snapshotRef.current = {
        ...snapshotRef.current,
        roundCount: Math.max(snapshotRef.current.roundCount, record.roundNo),
        session: {
          ...snapshotRef.current.session,
          settings: { ...snapshotRef.current.session.settings, pendingSettlement: null },
        },
      };
    }
  });

  bridgeRef = createOnlineChinchiroRoomBridge({
    sessionId: "session-1",
    isHostRef,
    isTransitioningRef,
    selfParticipantIdRef: { current: P1 },
    channelRef,
    snapshotRef,
    trackedRoundRef,
    turnBannerGateRef,
    updateTrackedRound: (next) => {
      trackedRoundRef.current = next;
    },
    setLastEventText: vi.fn(),
    setError: (msg) => {
      errors.push(msg);
    },
    repository: { recordOnlineRound: serviceRecordFn },
    runSerializedSettlement: hostCore.runSerializedSettlement,
    refreshUntilSettledSynced: hostCore.refreshUntilSettledSynced,
    requestStateSync: vi.fn(),
    rollDice: options?.rollDice,
    service: options?.service,
  });

  return {
    bridge: bridgeRef,
    hostCore,
    hostRepo,
    hostRepoRecord,
    servicePersisted,
    snapshotRef,
    trackedRoundRef,
    errors,
    settlingStates,
    flushMutationQueue: () => mutationQueue,
  };
}

function createUnsupportedExternalService(): OnlineChinchiroService {
  return {
    requestRoll: vi.fn(async () => ({
      accepted: false as const,
      reason: "NO_ACTIVE_CHINCHIRO" as const,
    })),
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
}

describe("onlineChinchiro host settlement integration", () => {
  it("標準構成は次局開始・ゲーム切替・終了・中断復旧のホスト精算を同一サービス主体へ統一し、外部未対応時は全経路で旧Supabase保存を遮断して遮断メッセージを保持する", async () => {
    const standardNext = createIntegratedHarness();
    await standardNext.hostCore.nextRound();
    expect(standardNext.hostRepoRecord).not.toHaveBeenCalled();
    expect(standardNext.servicePersisted).toHaveLength(1);

    const standardSwitch = createIntegratedHarness();
    await standardSwitch.hostCore.switchGame("blackjack");
    expect(standardSwitch.hostRepoRecord).not.toHaveBeenCalled();
    expect(standardSwitch.servicePersisted).toHaveLength(1);
    expect(standardSwitch.hostRepo.updateSessionGameType).toHaveBeenCalledTimes(1);

    const standardFinish = createIntegratedHarness();
    await standardFinish.hostCore.finishGame();
    expect(standardFinish.hostRepoRecord).not.toHaveBeenCalled();
    expect(standardFinish.servicePersisted).toHaveLength(1);
    expect(standardFinish.hostRepo.updateSessionStatus).toHaveBeenCalledWith(
      "session-1",
      "finished",
    );

    const standardPendingRecovery = createIntegratedHarness({ withPendingMarker: true });
    await standardPendingRecovery.hostCore.nextRound();
    expect(standardPendingRecovery.hostRepoRecord).not.toHaveBeenCalled();
    expect(standardPendingRecovery.servicePersisted).toHaveLength(1);
    expect(standardPendingRecovery.hostRepo.updateSessionActiveLineup).toHaveBeenCalledTimes(1);

    const unsupported = createUnsupportedExternalService();

    const blockedNext = createIntegratedHarness({ service: unsupported });
    await blockedNext.hostCore.nextRound();
    expect(blockedNext.hostRepoRecord).not.toHaveBeenCalled();
    expect(blockedNext.hostRepo.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(blockedNext.errors.at(-1)).toContain("旧経路への保存を遮断");

    const blockedPendingSwitch = createIntegratedHarness({
      service: unsupported,
      withPendingMarker: true,
    });
    await blockedPendingSwitch.hostCore.switchGame("blackjack");
    expect(blockedPendingSwitch.hostRepoRecord).not.toHaveBeenCalled();
    expect(blockedPendingSwitch.hostRepo.updateSessionGameType).not.toHaveBeenCalled();
    expect(blockedPendingSwitch.errors.at(-1)).toContain("旧経路への保存を遮断");

    const blockedFinish = createIntegratedHarness({ service: unsupported });
    await blockedFinish.hostCore.finishGame();
    expect(blockedFinish.hostRepoRecord).not.toHaveBeenCalled();
    expect(blockedFinish.hostRepo.updateSessionStatus).not.toHaveBeenCalled();
    expect(blockedFinish.errors.at(-1)).toContain("旧経路への保存を遮断");
  });

  it("通常精算は同一サービス主体へ保存し、直後の次局開始・ゲーム切替・終了でも同一局を二重保存しない", async () => {
    const createActiveRoundHarness = () =>
      createIntegratedHarness({
        initialTracked: {
          roundNo: 1,
          cycleNo: 1,
          round: {
            gameType: "chinchiro",
            state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
          },
        },
        rollDice: () => [1, 1, 1],
      });

    const nextRoundHarness = createActiveRoundHarness();
    const rolledForNext = await nextRoundHarness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(rolledForNext).not.toBeNull();
    expect(
      await nextRoundHarness.bridge.commitMyRoll(`1:${P1}:0`, rolledForNext?.rollId ?? ""),
    ).toBe(true);
    await nextRoundHarness.hostCore.nextRound();
    await nextRoundHarness.flushMutationQueue();
    expect(nextRoundHarness.hostRepoRecord).not.toHaveBeenCalled();
    expect(nextRoundHarness.servicePersisted).toHaveLength(1);
    expect(nextRoundHarness.hostRepo.updateSessionActiveLineup).toHaveBeenCalledTimes(1);

    const switchHarness = createActiveRoundHarness();
    const rolledForSwitch = await switchHarness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(rolledForSwitch).not.toBeNull();
    expect(
      await switchHarness.bridge.commitMyRoll(`1:${P1}:0`, rolledForSwitch?.rollId ?? ""),
    ).toBe(true);
    await switchHarness.flushMutationQueue();
    await switchHarness.hostCore.switchGame("blackjack");
    expect(switchHarness.hostRepoRecord).not.toHaveBeenCalled();
    expect(switchHarness.servicePersisted).toHaveLength(1);
    expect(switchHarness.hostRepo.updateSessionGameType).toHaveBeenCalledTimes(1);

    const finishHarness = createActiveRoundHarness();
    const rolledForFinish = await finishHarness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(rolledForFinish).not.toBeNull();
    expect(
      await finishHarness.bridge.commitMyRoll(`1:${P1}:0`, rolledForFinish?.rollId ?? ""),
    ).toBe(true);
    await finishHarness.flushMutationQueue();
    await finishHarness.hostCore.finishGame();
    expect(finishHarness.hostRepoRecord).not.toHaveBeenCalled();
    expect(finishHarness.servicePersisted).toHaveLength(1);
    expect(finishHarness.hostRepo.updateSessionStatus).toHaveBeenCalledWith(
      "session-1",
      "finished",
    );
  });

  it("外部サービスがスナップショット未同期のままpersisted:trueを返すとnextRound・switchGame・finishGame・遷移中終局すべて安全に停止してエラー通知する", async () => {
    const staleExternal: OnlineChinchiroService = {
      ...createUnsupportedExternalService(),
      ensureSettlementPersisted: vi.fn(async () => ({ persisted: true as const })),
    };

    const staleNext = createIntegratedHarness({ service: staleExternal });
    await staleNext.hostCore.nextRound();
    expect(staleNext.hostRepoRecord).not.toHaveBeenCalled();
    expect(staleNext.hostRepo.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(staleNext.errors).toContain("未完了の精算を確定できませんでした。再試行してください");

    const staleFinish = createIntegratedHarness({ service: staleExternal });
    await staleFinish.hostCore.finishGame();
    expect(staleFinish.hostRepo.updateSessionStatus).not.toHaveBeenCalled();

    const midTransitionHarness = createIntegratedHarness({
      service: staleExternal,
      initialTracked: {
        roundNo: 1,
        cycleNo: 1,
        round: {
          gameType: "chinchiro",
          state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
        },
      },
      onUpdateGameType: () => {
        midTransitionHarness.trackedRoundRef.current = createSettledChinchiroTracked();
      },
    });
    await midTransitionHarness.hostCore.switchGame("blackjack");
    expect(midTransitionHarness.hostRepoRecord).not.toHaveBeenCalled();
    expect(midTransitionHarness.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(midTransitionHarness.errors).toContain(
      "未完了の精算を確定できませんでした。再試行してください",
    );
  });

  it("外部サービスがensureSettlementPersistedとスナップショット同期を満たせば旧経路を呼ばず遷移を完了する", async () => {
    const externalEnsure = vi.fn(async (_input: unknown) => ({ persisted: true as const }));
    const syncedExternal: OnlineChinchiroService = {
      ...createUnsupportedExternalService(),
      ensureSettlementPersisted: async (input) => {
        const res = await externalEnsure(input);
        if (harness.snapshotRef.current) {
          harness.snapshotRef.current = {
            ...harness.snapshotRef.current,
            roundCount: input.targetRoundNo,
            session: {
              ...harness.snapshotRef.current.session,
              settings: {
                ...harness.snapshotRef.current.session.settings,
                pendingSettlement: null,
              },
            },
          };
        }
        return res;
      },
    };
    const harness = createIntegratedHarness({ service: syncedExternal, withPendingMarker: true });
    await harness.hostCore.finishGame();
    expect(externalEnsure).toHaveBeenCalledTimes(1);
    expect(harness.hostRepoRecord).not.toHaveBeenCalled();
    expect(harness.hostRepo.updateSessionStatus).toHaveBeenCalledWith("session-1", "finished");
  });

  it("実物runSerializedSettlement接続時に先行mutation滞留中の旧局精算がresetPending後の同一roundNo新局精算を握り潰さない", async () => {
    let releaseBlocker!: () => void;
    let drawCount = 0;
    const harness = createIntegratedHarness({
      initialTracked: {
        roundNo: 1,
        cycleNo: 1,
        round: {
          gameType: "chinchiro",
          state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
        },
      },
      rollDice: () => (drawCount++ === 0 ? [1, 1, 1] : [1, 2, 3]),
      onAddChips: () =>
        new Promise<void>((resolve) => {
          releaseBlocker = resolve;
        }),
    });

    const blockingMutation = harness.hostCore.addChips(P1, 100);

    const oldRolled = await harness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(oldRolled).not.toBeNull();
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, oldRolled?.rollId ?? "")).toBe(true);

    harness.bridge.resetPending();
    harness.trackedRoundRef.current = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      },
    };

    const newRolled = await harness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(newRolled).not.toBeNull();
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, newRolled?.rollId ?? "")).toBe(true);

    releaseBlocker();
    await blockingMutation;
    await harness.flushMutationQueue();

    expect(harness.hostRepoRecord).not.toHaveBeenCalled();
    expect(harness.servicePersisted).toEqual([
      {
        sessionId: "session-1",
        gameType: "chinchiro",
        cycleNo: 1,
        roundNo: 1,
        parentParticipantId: P1,
        chipDeltas: { [P1]: -200, [P2]: 200 },
      },
    ]);
    expect(harness.settlingStates.at(-1)).toBe(false);
  });

  it("再入室時のapplyStateSyncは滞留中の旧世代精算・遅延rollId確定・重複投球を遮断し未検証履歴からの自動精算・再精算を行わない", async () => {
    let releaseBlocker!: () => void;
    let drawCount = 0;
    const harness = createIntegratedHarness({
      initialTracked: {
        roundNo: 1,
        cycleNo: 1,
        round: {
          gameType: "chinchiro",
          state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
        },
      },
      rollDice: () => (drawCount++ === 0 ? [1, 1, 1] : [1, 4, 6]),
      onAddChips: () =>
        new Promise<void>((resolve) => {
          releaseBlocker = resolve;
        }),
    });

    const blockingMutation = harness.hostCore.addChips(P1, 100);

    const oldRolled = await harness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(oldRolled).not.toBeNull();
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, oldRolled?.rollId ?? "")).toBe(true);

    harness.bridge.resetPending();
    harness.trackedRoundRef.current = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      },
    };

    const preSyncRolled = await harness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(preSyncRolled).not.toBeNull();

    const syncPayload = {
      roundNo: 1,
      parentId: P1,
      childIds: [P2],
      rolls: [
        { actorParticipantId: P1, rollIndex: 0, dice: [1, 4, 6] as const },
        { actorParticipantId: P1, rollIndex: 1, dice: [1, 2, 3] as const },
      ],
    };
    expect(harness.bridge.applyStateSync(syncPayload)).toBe(true);
    expect(harness.bridge.applyStateSync(syncPayload)).toBe(false);
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, oldRolled?.rollId ?? "")).toBe(false);
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, preSyncRolled?.rollId ?? "")).toBe(false);
    expect(
      await harness.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 4, 6],
      }),
    ).toBe(false);
    expect(
      await harness.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 1,
        dice: [1, 2, 3],
      }),
    ).toBe(false);

    releaseBlocker();
    await blockingMutation;
    await harness.flushMutationQueue();

    expect(harness.trackedRoundRef.current?.chinchiroRolls).toEqual(syncPayload.rolls);
    expect(harness.servicePersisted).toEqual([]);

    await harness.hostCore.nextRound();
    expect(harness.servicePersisted).toEqual([]);
    expect(harness.hostRepoRecord).not.toHaveBeenCalled();
    expect(harness.settlingStates.at(-1)).toBe(false);
  });

  it("再入室時の途中投球同期後に旧世代rollId確定と重複ROLL_COMPLETEDを拒否し次投の正当なrollIdのみ確定するが未検証履歴局は精算しない", async () => {
    let drawCount = 0;
    const harness = createIntegratedHarness({
      initialTracked: {
        roundNo: 1,
        cycleNo: 1,
        round: {
          gameType: "chinchiro",
          state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
        },
      },
      rollDice: () => (drawCount++ === 0 ? [4, 5, 6] : [1, 1, 1]),
    });

    const staleRolled = await harness.bridge.requestMyRoll(`1:${P1}:0`);
    expect(staleRolled).not.toBeNull();

    expect(
      harness.bridge.applyStateSync({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        rolls: [{ actorParticipantId: P1, rollIndex: 0, dice: [1, 4, 6] }],
      }),
    ).toBe(true);
    expect(await harness.bridge.commitMyRoll(`1:${P1}:0`, staleRolled?.rollId ?? "")).toBe(false);
    expect(
      await harness.bridge.applyRemoteRoll({
        actorParticipantId: P1,
        roundNo: 1,
        rollIndex: 0,
        dice: [1, 4, 6],
      }),
    ).toBe(false);

    const nextRolled = await harness.bridge.requestMyRoll(`1:${P1}:1`);
    expect(nextRolled).not.toBeNull();
    expect(nextRolled?.rollId).not.toBe(staleRolled?.rollId);
    expect(await harness.bridge.commitMyRoll(`1:${P1}:1`, staleRolled?.rollId ?? "")).toBe(false);
    expect(await harness.bridge.commitMyRoll(`1:${P1}:1`, nextRolled?.rollId ?? "")).toBe(true);
    await harness.flushMutationQueue();

    expect(harness.trackedRoundRef.current?.chinchiroRolls?.map((r) => r.rollIndex)).toEqual([
      0, 1,
    ]);
    expect(harness.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(harness.servicePersisted).toEqual([]);
    expect(harness.hostRepoRecord).not.toHaveBeenCalled();
  });
});
