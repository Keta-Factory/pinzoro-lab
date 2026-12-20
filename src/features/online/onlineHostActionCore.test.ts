import { describe, expect, it, vi } from "vitest";
import type { PlayingCard } from "@/domain/games/blackjack/cards";
import { applyBlackjackAction, createBlackjackRound } from "@/domain/games/blackjack/roundState";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import { applyRollToRound, createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import type { QueuedBlackjackAction } from "@/domain/session/onlineBlackjackQueue";
import type { PendingOnlineRoundStart } from "@/domain/session/onlineRoundStartEvent";
import {
  createOnlineHostActionCore,
  type OnlineHostRepository,
} from "@/features/online/onlineHostActionCore";
import type { RoomEvent, SessionRecord } from "@/infrastructure/db/mappers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";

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

function createSnapshot(overrides?: Partial<RoomSnapshot>): RoomSnapshot {
  return {
    session: {
      id: "session-1",
      mode: "online",
      status: "playing",
      inviteCode: "ABC123",
      hostUserId: "u1",
      createdAt: "2026-12-15T00:00:00Z",
      endedAt: null,
      settings: {
        gameType: "blackjack",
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
          gameType: "blackjack",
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
      {
        id: P3,
        sessionId: "session-1",
        userId: "u3",
        displayName: "復帰者",
        seatOrder: 2,
        initialChips: 1000,
        addedChips: 1000,
        currentChips: 1000,
      },
    ],
    roundCount: 0,
    lastRound: null,
    ...overrides,
  };
}

function createHarness(options: {
  initialSnapshot: RoomSnapshot;
  initialTrackedRound?: TrackedActiveRound | null;
  initialPendingStart?: PendingOnlineRoundStart | null;
  initialPendingActions?: readonly QueuedBlackjackAction[];
  repository?: Partial<OnlineHostRepository>;
  refreshImpl?: () => Promise<RoomSnapshot | null>;
  createBlackjackDeck?: () => readonly PlayingCard[];
}) {
  const snapshotRef = { current: options.initialSnapshot as RoomSnapshot | null };
  const trackedRoundRef = { current: options.initialTrackedRound ?? null };
  const pendingStartRef = { current: options.initialPendingStart ?? null };
  const pendingBlackjackActionsRef = { current: options.initialPendingActions ?? [] };
  const isTransitioningRef = { current: false };
  const settlingRoundNoRef = { current: null as number | null };
  const isHostRef = { current: true };
  const broadcasted: RoomEvent[] = [];
  const errors: (string | null)[] = [];
  const channel: RoomChannel = {
    broadcast: vi.fn(async (event: RoomEvent) => {
      broadcasted.push(event);
    }),
    unsubscribe: vi.fn(),
  };
  const channelRef = { current: channel as RoomChannel | null };

  const repository: OnlineHostRepository = {
    recordOnlineRound: vi.fn(async () => undefined),
    updateSessionActiveLineup: vi.fn(async (_sessionId, currentSettings, activeRoundLineup) => ({
      ...(snapshotRef.current?.session ?? options.initialSnapshot.session),
      settings: { ...currentSettings, activeRoundLineup },
    })),
    updateSessionShortageSpectators: vi.fn(
      async (_sessionId, currentSettings, shortageSpectatorIds) => ({
        ...(snapshotRef.current?.session ?? options.initialSnapshot.session),
        settings: { ...currentSettings, shortageSpectatorIds: [...shortageSpectatorIds] },
      }),
    ),
    startOnlineSessionWithLineup: vi.fn(async (_sessionId, currentSettings, activeRoundLineup) => ({
      ...(snapshotRef.current?.session ?? options.initialSnapshot.session),
      status: "playing" as const,
      settings: { ...currentSettings, activeRoundLineup },
    })),
    updateSessionGameType: vi.fn(async (_sessionId, currentSettings, gameType) => ({
      ...(snapshotRef.current?.session ?? options.initialSnapshot.session),
      settings: { ...currentSettings, gameType, activeRoundLineup: null },
    })),
    addChipsToParticipant: vi.fn(async () => undefined),
    updateSessionStatus: vi.fn(async (_sessionId, status) => ({
      ...(snapshotRef.current?.session ?? options.initialSnapshot.session),
      status,
      endedAt: status === "finished" ? "2026-12-15T01:00:00Z" : null,
    })),
    ...options.repository,
  };

  let queue = Promise.resolve();
  const enqueueHostMutation = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.then(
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

  const refresh = vi.fn(
    options.refreshImpl ??
      (async () => {
        return snapshotRef.current;
      }),
  );

  const actions = createOnlineHostActionCore({
    sessionId: "session-1",
    isHostRef,
    channelRef,
    snapshotRef,
    trackedRoundRef,
    pendingStartRef,
    pendingBlackjackActionsRef,
    isTransitioningRef,
    settlingRoundNoRef,
    setIsSettling: vi.fn(),
    enqueueHostMutation,
    runHostMutation,
    refresh,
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
    repository,
    createBlackjackDeck: options.createBlackjackDeck ?? (() => NON_BJ_DECK),
  });

  return {
    actions,
    repository,
    refresh,
    snapshotRef,
    trackedRoundRef,
    pendingStartRef,
    pendingBlackjackActionsRef,
    isTransitioningRef,
    broadcasted,
    errors,
  };
}

describe("onlineHostActionCore regressions", () => {
  it("再読込したホストが進行中BJを再開すると保存済み編成を維持しdealVersion=2で再配札し、待機状態ではdealVersion=1で新規配札する", async () => {
    const interrupted = createHarness({
      initialSnapshot: createSnapshot(),
      initialTrackedRound: null,
    });

    await interrupted.actions.nextRound();

    expect(interrupted.repository.updateSessionActiveLineup).toHaveBeenCalledWith(
      "session-1",
      expect.anything(),
      expect.objectContaining({
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        dealVersion: 2,
      }),
    );
    expect(interrupted.trackedRoundRef.current?.dealVersion).toBe(2);
    expect(interrupted.broadcasted).toContainEqual(
      expect.objectContaining({
        type: "BLACKJACK_ROUND_STARTED",
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        dealVersion: 2,
      }),
    );

    const idleSnap = createSnapshot({
      session: {
        ...createSnapshot().session,
        settings: {
          ...createSnapshot().session.settings,
          activeRoundLineup: null,
        },
      },
    });
    const idle = createHarness({
      initialSnapshot: idleSnap,
      initialTrackedRound: null,
    });

    await idle.actions.nextRound();

    expect(idle.repository.updateSessionActiveLineup).toHaveBeenCalledWith(
      "session-1",
      expect.anything(),
      expect.objectContaining({
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        dealVersion: 1,
      }),
    );
    expect(idle.trackedRoundRef.current?.dealVersion).toBe(1);
  });

  it("switchGame / finishGame のDB更新が拒否されても進行中BJと保留イベントを破棄せず保持する", async () => {
    const activeBj: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      dealVersion: 1,
      round: {
        gameType: "blackjack",
        state: createBlackjackRound({
          parentId: P1,
          childIds: [P2],
          baseBet: 100,
          deck: NON_BJ_DECK,
        }),
      },
    };
    const pendingAction: QueuedBlackjackAction = {
      roundNo: 1,
      actionIndex: 1,
      actorParticipantId: P2,
      action: "STAND",
      dealVersion: 1,
    };

    let sawTransitioningDuringSwitch = false;
    const switchHarness = createHarness({
      initialSnapshot: createSnapshot(),
      initialTrackedRound: activeBj,
      initialPendingActions: [pendingAction],
      repository: {
        updateSessionGameType: vi.fn(async () => {
          sawTransitioningDuringSwitch = switchHarness.isTransitioningRef.current;
          throw new Error("DB game switch rejected");
        }),
      },
    });

    await switchHarness.actions.switchGame("chinchiro");

    expect(sawTransitioningDuringSwitch).toBe(true);
    expect(switchHarness.isTransitioningRef.current).toBe(false);
    expect(switchHarness.trackedRoundRef.current).toBe(activeBj);
    expect(switchHarness.pendingBlackjackActionsRef.current).toEqual([pendingAction]);
    expect(switchHarness.errors).toContain("DB game switch rejected");

    let sawTransitioningDuringFinish = false;
    const finishHarness = createHarness({
      initialSnapshot: createSnapshot(),
      initialTrackedRound: activeBj,
      initialPendingActions: [pendingAction],
      repository: {
        updateSessionStatus: vi.fn(async () => {
          sawTransitioningDuringFinish = finishHarness.isTransitioningRef.current;
          throw new Error("DB finish rejected");
        }),
      },
    });

    await finishHarness.actions.finishGame();

    expect(sawTransitioningDuringFinish).toBe(true);
    expect(finishHarness.isTransitioningRef.current).toBe(false);
    expect(finishHarness.trackedRoundRef.current).toBe(activeBj);
    expect(finishHarness.pendingBlackjackActionsRef.current).toEqual([pendingAction]);
    expect(finishHarness.errors).toContain("DB finish rejected");
  });

  it("finishGame は未完了のpendingSettlementを先に確定してから終了し、精算確定に失敗した場合は終了しない", async () => {
    const pendingSnap = createSnapshot({
      session: {
        ...createSnapshot().session,
        settings: {
          ...createSnapshot().session.settings,
          pendingSettlement: {
            roundNo: 1,
            cycleNo: 1,
            gameType: "blackjack",
            parentParticipantId: P1,
            chipDeltas: { [P1]: 100, [P2]: -100 },
            appliedParticipantIds: [P1],
          },
        },
      },
    });

    const callOrder: string[] = [];
    let settled = false;
    const okHarness = createHarness({
      initialSnapshot: pendingSnap,
      repository: {
        recordOnlineRound: vi.fn(async () => {
          callOrder.push("recordOnlineRound");
          settled = true;
        }),
        updateSessionStatus: vi.fn(async (_id, status): Promise<SessionRecord> => {
          callOrder.push(`updateSessionStatus:${status}`);
          return {
            ...pendingSnap.session,
            status,
            endedAt: "2026-12-15T01:00:00Z",
            settings: { ...pendingSnap.session.settings, pendingSettlement: null },
          };
        }),
      },
      refreshImpl: async () => {
        if (!settled) return pendingSnap;
        const nextSnap: RoomSnapshot = {
          ...pendingSnap,
          roundCount: 1,
          session: {
            ...pendingSnap.session,
            status: okHarness.snapshotRef.current?.session.status ?? "playing",
            settings: { ...pendingSnap.session.settings, pendingSettlement: null },
          },
        };
        okHarness.snapshotRef.current = nextSnap;
        return nextSnap;
      },
    });

    await okHarness.actions.finishGame();

    expect(callOrder).toEqual(["recordOnlineRound", "updateSessionStatus:finished"]);
    expect(okHarness.snapshotRef.current?.session.status).toBe("finished");

    const failHarness = createHarness({
      initialSnapshot: pendingSnap,
      repository: {
        recordOnlineRound: vi.fn(async () => {
          throw new Error("settlement retry failed");
        }),
      },
    });

    await failHarness.actions.finishGame();

    expect(failHarness.repository.updateSessionStatus).not.toHaveBeenCalled();
    expect(failHarness.snapshotRef.current?.session.status).toBe("playing");
    expect(failHarness.errors).toContain("settlement retry failed");
  });

  it("finishGame で終了保存後にrefreshが失敗してもローカル状態へfinishedを即時反映し、後続のaddChipsとswitchGameを拒否する", async () => {
    let refreshCount = 0;
    const harness = createHarness({
      initialSnapshot: createSnapshot(),
      refreshImpl: async () => {
        refreshCount += 1;
        if (refreshCount === 1) {
          return harness.snapshotRef.current;
        }
        return null;
      },
    });

    await harness.actions.finishGame();

    expect(harness.repository.updateSessionStatus).toHaveBeenCalledWith("session-1", "finished");
    expect(harness.snapshotRef.current?.session.status).toBe("finished");
    expect(harness.trackedRoundRef.current).toBeNull();

    await harness.actions.addChips(P2, 500);
    await harness.actions.switchGame("chinchiro");

    expect(harness.repository.addChipsToParticipant).not.toHaveBeenCalled();
    expect(harness.repository.updateSessionGameType).not.toHaveBeenCalled();
  });

  it("初期配札の作成に失敗する場合はDBへ編成を保存しない（nextRound・startGame共通）", async () => {
    const shortDeck = () => NON_BJ_DECK.slice(0, 2);
    const dealHarness = createHarness({
      initialSnapshot: createSnapshot(),
      initialTrackedRound: null,
      createBlackjackDeck: shortDeck,
    });

    await dealHarness.actions.nextRound();

    expect(dealHarness.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(dealHarness.broadcasted).toHaveLength(0);
    expect(dealHarness.errors.length).toBeGreaterThan(0);

    const waitingSnap = createSnapshot({
      session: {
        ...createSnapshot().session,
        status: "waiting",
        settings: {
          ...createSnapshot().session.settings,
          activeRoundLineup: null,
        },
      },
    });
    const startHarness = createHarness({
      initialSnapshot: waitingSnap,
      initialTrackedRound: null,
      createBlackjackDeck: shortDeck,
    });

    await startHarness.actions.startGame();

    expect(startHarness.repository.startOnlineSessionWithLineup).not.toHaveBeenCalled();
    expect(startHarness.broadcasted).toHaveLength(0);
    expect(startHarness.errors.length).toBeGreaterThan(0);
  });

  it("切替・終了の保存待ち中に進行中局がSETTLEDへ確定した場合は破棄せず精算保存してから完了し、精算失敗時は破棄しない", async () => {
    const initialState = createBlackjackRound({
      parentId: P1,
      childIds: [P2],
      baseBet: 100,
      deck: NON_BJ_DECK,
    });
    const settledState = applyBlackjackAction(initialState, "STAND");
    expect(settledState.phase).toBe("SETTLED");

    const activeBj: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      dealVersion: 1,
      round: { gameType: "blackjack", state: initialState },
    };
    const settledBj: TrackedActiveRound = {
      ...activeBj,
      round: { gameType: "blackjack", state: settledState },
    };

    const switchHarness = createHarness({
      initialSnapshot: createSnapshot(),
      initialTrackedRound: activeBj,
      repository: {
        updateSessionGameType: vi.fn(async (_id, settings, gameType) => {
          switchHarness.trackedRoundRef.current = settledBj;
          return {
            ...createSnapshot().session,
            settings: { ...settings, gameType, activeRoundLineup: null },
          };
        }),
        recordOnlineRound: vi.fn(async () => {
          if (switchHarness.snapshotRef.current) {
            switchHarness.snapshotRef.current = {
              ...switchHarness.snapshotRef.current,
              roundCount: 1,
            };
          }
        }),
      },
    });

    await switchHarness.actions.switchGame("chinchiro");

    expect(switchHarness.repository.recordOnlineRound).toHaveBeenCalledWith(
      expect.objectContaining({
        roundNo: 1,
        gameType: "blackjack",
        parentParticipantId: P1,
        chipDeltas: settledState.chipDeltas,
      }),
    );
    expect(switchHarness.broadcasted).toContainEqual(
      expect.objectContaining({
        type: "ROUND_SETTLED",
        roundNo: 1,
      }),
    );

    const finishFailHarness = createHarness({
      initialSnapshot: createSnapshot(),
      initialTrackedRound: activeBj,
      repository: {
        updateSessionStatus: vi.fn(async (_id, status) => {
          finishFailHarness.trackedRoundRef.current = settledBj;
          return { ...createSnapshot().session, status, endedAt: "2026-12-15T01:00:00Z" };
        }),
        recordOnlineRound: vi.fn(async () => {
          throw new Error("mid-transition settlement failed");
        }),
      },
    });

    await finishFailHarness.actions.finishGame();

    expect(finishFailHarness.repository.recordOnlineRound).toHaveBeenCalledTimes(1);
    expect(finishFailHarness.trackedRoundRef.current).toBe(settledBj);
    expect(finishFailHarness.errors).toContain("mid-transition settlement failed");
  });

  it("switchGame / finishGame 後の再取得が古い状態を返しても切替直後・終了直後の状態を上書きしない", async () => {
    const staleBlackjackSnap = createSnapshot();
    let switchRefreshCalls = 0;
    const switchHarness = createHarness({
      initialSnapshot: staleBlackjackSnap,
      refreshImpl: async () => {
        switchRefreshCalls += 1;
        if (switchRefreshCalls === 1) {
          return staleBlackjackSnap;
        }
        return staleBlackjackSnap;
      },
    });

    await switchHarness.actions.switchGame("chinchiro");

    expect(switchHarness.snapshotRef.current?.session.settings.gameType).toBe("chinchiro");
    expect(switchHarness.snapshotRef.current?.session.settings.activeRoundLineup).toBeNull();
    expect(switchHarness.repository.updateSessionActiveLineup).not.toHaveBeenCalled();

    let finishRefreshCalls = 0;
    const finishHarness = createHarness({
      initialSnapshot: staleBlackjackSnap,
      refreshImpl: async () => {
        finishRefreshCalls += 1;
        if (finishRefreshCalls === 1) {
          return staleBlackjackSnap;
        }
        return staleBlackjackSnap;
      },
    });

    await finishHarness.actions.finishGame();

    expect(finishHarness.snapshotRef.current?.session.status).toBe("finished");
  });

  it("チンチロ編成の保存待ち中に受理されたロール結果を上書きせず保持する", async () => {
    const chinchiroSnap = createSnapshot({
      session: {
        ...createSnapshot().session,
        settings: {
          ...createSnapshot().session.settings,
          gameType: "chinchiro",
          activeRoundLineup: null,
        },
      },
    });
    const rolledDuringSave: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: applyRollToRound(
          createChinchiroRound({ parentId: P1, childIds: [P2, P3], baseBet: 100 }),
          [1, 2, 4],
        ),
      },
    };

    const harness = createHarness({
      initialSnapshot: chinchiroSnap,
      initialTrackedRound: null,
      repository: {
        updateSessionActiveLineup: vi.fn(async (_id, settings, lineup) => {
          harness.trackedRoundRef.current = rolledDuringSave;
          return {
            ...chinchiroSnap.session,
            settings: { ...settings, activeRoundLineup: lineup },
          };
        }),
      },
    });

    await harness.actions.nextRound();

    expect(harness.trackedRoundRef.current).toBe(rolledDuringSave);
    expect(harness.trackedRoundRef.current?.round.gameType).toBe("chinchiro");
    if (harness.trackedRoundRef.current?.round.gameType === "chinchiro") {
      expect(harness.trackedRoundRef.current.round.state.rollsUsed).toBe(1);
    }
  });
});
