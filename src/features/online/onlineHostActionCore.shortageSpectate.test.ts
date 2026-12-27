import { describe, expect, it, vi } from "vitest";
import type { PlayingCard } from "@/domain/games/blackjack/cards";
import { applyBlackjackAction, createBlackjackRound } from "@/domain/games/blackjack/roundState";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import type { QueuedBlackjackAction } from "@/domain/session/onlineBlackjackQueue";
import type { PendingOnlineRoundStart } from "@/domain/session/onlineRoundStartEvent";
import type { GameType } from "@/domain/session/session";
import {
  createOnlineHostActionCore,
  type OnlineHostRepository,
} from "@/features/online/onlineHostActionCore";
import type { RoomEvent } from "@/infrastructure/db/mappers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";
const P4 = "44444444-4444-4444-8444-444444444444";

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

const INSTANT_SETTLED_THREE_PLAYER_BJ_DECK: readonly PlayingCard[] = [
  { suit: "spades", rank: 1 },
  { suit: "hearts", rank: 1 },
  { suit: "clubs", rank: 10 },
  { suit: "diamonds", rank: 10 },
  { suit: "spades", rank: 10 },
  { suit: "hearts", rank: 10 },
  { suit: "clubs", rank: 5 },
  { suit: "diamonds", rank: 6 },
];

function createFourPlayerSnapshot(options?: {
  readonly gameType?: GameType;
  readonly chips?: Partial<Record<string, number>>;
  readonly shortageSpectatorIds?: readonly string[];
  readonly activeRoundLineup?: RoomSnapshot["session"]["settings"]["activeRoundLineup"];
  readonly pendingSettlement?: RoomSnapshot["session"]["settings"]["pendingSettlement"];
  readonly roundCount?: number;
}): RoomSnapshot {
  const chips = options?.chips ?? {};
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
        gameType: options?.gameType ?? "chinchiro",
        initialChips: 1000,
        baseBet: 100,
        maxRolls: 3,
        allowVita: false,
        vitaTriggerRate: 0,
        presentationFrequency: "normal",
        chipTheme: "classic",
        activeRoundLineup: options?.activeRoundLineup ?? null,
        pendingSettlement: options?.pendingSettlement ?? null,
        ...(options?.shortageSpectatorIds !== undefined
          ? { shortageSpectatorIds: [...options.shortageSpectatorIds] }
          : {}),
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
        currentChips: chips[P1] ?? 1000,
      },
      {
        id: P2,
        sessionId: "session-1",
        userId: "u2",
        displayName: "子1",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: chips[P2] ?? 1000,
      },
      {
        id: P3,
        sessionId: "session-1",
        userId: "u3",
        displayName: "子2",
        seatOrder: 2,
        initialChips: 1000,
        addedChips: 0,
        currentChips: chips[P3] ?? 1000,
      },
      {
        id: P4,
        sessionId: "session-1",
        userId: "u4",
        displayName: "4人目",
        seatOrder: 3,
        initialChips: 1000,
        addedChips: 0,
        currentChips: chips[P4] ?? 1000,
      },
    ],
    roundCount: options?.roundCount ?? 1,
    lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: P1 },
  };
}

function createHarness(options: {
  initialSnapshot: RoomSnapshot;
  initialTrackedRound?: TrackedActiveRound | null;
  repository?: Partial<OnlineHostRepository>;
  refreshImpl?: () => Promise<RoomSnapshot | null>;
  createBlackjackDeck?: () => readonly PlayingCard[];
}) {
  const snapshotRef = { current: options.initialSnapshot as RoomSnapshot | null };
  const trackedRoundRef = { current: options.initialTrackedRound ?? null };
  const pendingStartRef = { current: null as PendingOnlineRoundStart | null };
  const pendingBlackjackActionsRef = { current: [] as readonly QueuedBlackjackAction[] };
  const isTransitioningRef = { current: false };
  const settlingRoundNoRef = { current: null as number | null };
  const isHostRef = { current: true };
  const broadcasted: RoomEvent[] = [];
  const errors: (string | null)[] = [];
  const lastEventTexts: string[] = [];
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
    setLastEventText: (text) => {
      lastEventTexts.push(text);
    },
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
    broadcasted,
    errors,
    lastEventTexts,
  };
}

describe("onlineHostActionCore shortage spectate", () => {
  it("4人中1人不足でcontinueWithShortageSpectatorsを呼ぶと3人局が保存・配信され、次局も止まらず親スキップ・周数整合で継続する（チンチロ・BJ）", async () => {
    const chinchiroSnap = createFourPlayerSnapshot({
      gameType: "chinchiro",
      chips: { [P2]: 50 },
    });
    const chinchiroHarness = createHarness({ initialSnapshot: chinchiroSnap });

    await chinchiroHarness.actions.continueWithShortageSpectators();

    expect(chinchiroHarness.repository.updateSessionActiveLineup).toHaveBeenCalledWith(
      "session-1",
      expect.objectContaining({ shortageSpectatorIds: [P2] }),
      expect.objectContaining({
        roundNo: 2,
        cycleNo: 1,
        gameType: "chinchiro",
        parentId: P3,
        childIds: [P1, P4],
      }),
    );
    expect(chinchiroHarness.broadcasted).toContainEqual(
      expect.objectContaining({
        type: "NEXT_ROUND_STARTED",
        roundNo: 2,
        cycleNo: 1,
        parentId: P3,
        childIds: [P1, P4],
      }),
    );
    expect(chinchiroHarness.trackedRoundRef.current?.roundNo).toBe(2);

    const advanceToNextRound = async (
      roundNo: number,
      cycleNo: number,
      parentParticipantId: string,
    ): Promise<TrackedActiveRound | null> => {
      chinchiroHarness.snapshotRef.current = {
        ...(chinchiroHarness.snapshotRef.current ?? chinchiroSnap),
        roundCount: roundNo,
        lastRound: { roundNo, cycleNo, parentParticipantId },
      };
      chinchiroHarness.trackedRoundRef.current = null;
      await chinchiroHarness.actions.nextRound();
      return chinchiroHarness.trackedRoundRef.current;
    };

    const round3 = await advanceToNextRound(2, 1, P3);
    expect(round3?.roundNo).toBe(3);
    expect(round3?.cycleNo).toBe(1);
    expect(round3?.round.state.parentId).toBe(P4);
    expect(round3?.round.state.childIds).toEqual([P1, P3]);

    const round4 = await advanceToNextRound(3, 1, P4);
    expect(round4?.roundNo).toBe(4);
    expect(round4?.cycleNo).toBe(2);
    expect(round4?.round.state.parentId).toBe(P1);
    expect(round4?.round.state.childIds).toEqual([P3, P4]);

    const bjSnap = createFourPlayerSnapshot({
      gameType: "blackjack",
      chips: { [P4]: 50 },
    });
    const bjHarness = createHarness({ initialSnapshot: bjSnap });

    await bjHarness.actions.continueWithShortageSpectators();

    expect(bjHarness.repository.updateSessionActiveLineup).toHaveBeenCalledWith(
      "session-1",
      expect.objectContaining({ shortageSpectatorIds: [P4] }),
      expect.objectContaining({
        roundNo: 2,
        cycleNo: 1,
        gameType: "blackjack",
        parentId: P2,
        childIds: [P1, P3],
        dealVersion: 1,
      }),
    );
    expect(bjHarness.broadcasted).toContainEqual(
      expect.objectContaining({
        type: "BLACKJACK_ROUND_STARTED",
        roundNo: 2,
        cycleNo: 1,
        parentId: P2,
        childIds: [P1, P3],
      }),
    );
    expect(bjHarness.trackedRoundRef.current?.round.gameType).toBe("blackjack");
  });

  it("addChipsで観戦承認済みメンバーが基本BET以上に達すると自動解除され次局で自動復帰し、中途半端リバイでは解除されない", async () => {
    const baseSnap = createFourPlayerSnapshot({
      gameType: "chinchiro",
      chips: { [P3]: 50 },
      shortageSpectatorIds: [P3],
    });
    const harness = createHarness({
      initialSnapshot: baseSnap,
      repository: {
        addChipsToParticipant: vi.fn(async ({ participantId, amount }) => {
          const cur = harness.snapshotRef.current;
          if (!cur) return;
          harness.snapshotRef.current = {
            ...cur,
            participants: cur.participants.map((p) =>
              p.id === participantId
                ? { ...p, addedChips: p.addedChips + amount, currentChips: p.currentChips + amount }
                : p,
            ),
          };
        }),
      },
    });

    await harness.actions.addChips(P3, 30);
    expect(harness.repository.updateSessionShortageSpectators).not.toHaveBeenCalled();
    expect(harness.snapshotRef.current?.session.settings.shortageSpectatorIds).toEqual([P3]);

    await harness.actions.addChips(P3, 20);
    expect(harness.repository.updateSessionShortageSpectators).toHaveBeenCalledWith(
      "session-1",
      expect.objectContaining({ shortageSpectatorIds: [P3] }),
      [],
    );
    expect(harness.snapshotRef.current?.session.settings.shortageSpectatorIds).toEqual([]);

    await harness.actions.nextRound();
    expect(harness.trackedRoundRef.current?.round.state.parentId).toBe(P2);
    expect(harness.trackedRoundRef.current?.round.state.childIds).toEqual([P1, P3, P4]);
  });

  it("残り基本BET以上が2名未満のときはcontinueWithShortageSpectatorsは何も実行しない", async () => {
    const snap = createFourPlayerSnapshot({
      gameType: "chinchiro",
      chips: { [P2]: 50, [P3]: 0, [P4]: 0 },
    });
    const harness = createHarness({ initialSnapshot: snap });

    await harness.actions.continueWithShortageSpectators();

    expect(harness.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(harness.broadcasted).toHaveLength(0);
    expect(harness.trackedRoundRef.current).toBeNull();
  });

  it("continueWithShortageSpectatorsで即SETTLEDになるBJデッキは精算保存されshortageSpectatorIdsも保持される", async () => {
    const bjSnap = createFourPlayerSnapshot({
      gameType: "blackjack",
      chips: { [P4]: 50 },
    });
    const harness = createHarness({
      initialSnapshot: bjSnap,
      createBlackjackDeck: () => INSTANT_SETTLED_THREE_PLAYER_BJ_DECK,
      repository: {
        recordOnlineRound: vi.fn(async () => {
          const cur = harness.snapshotRef.current;
          if (!cur) return;
          harness.snapshotRef.current = {
            ...cur,
            roundCount: 2,
            lastRound: { roundNo: 2, cycleNo: 1, parentParticipantId: P2 },
          };
        }),
      },
    });

    await harness.actions.continueWithShortageSpectators();

    expect(harness.trackedRoundRef.current?.round.state.phase).toBe("SETTLED");
    expect(harness.repository.updateSessionActiveLineup).toHaveBeenCalledWith(
      "session-1",
      expect.objectContaining({ shortageSpectatorIds: [P4] }),
      expect.objectContaining({ roundNo: 2, gameType: "blackjack", parentId: P2 }),
    );
    expect(harness.repository.recordOnlineRound).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "session-1",
        gameType: "blackjack",
        roundNo: 2,
        cycleNo: 1,
        parentParticipantId: P2,
      }),
    );
    expect(harness.broadcasted).toContainEqual(
      expect.objectContaining({ type: "ROUND_SETTLED", roundNo: 2, cycleNo: 1 }),
    );
    expect(harness.snapshotRef.current?.session.settings.shortageSpectatorIds).toEqual([P4]);
  });

  it("中断BJ・進行中チンチロactiveRoundLineup・pendingSettlement残存・trackedRound存在時はcontinueWithShortageSpectatorsが既存局を上書きしない", async () => {
    const interruptedBj = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "blackjack",
        chips: { [P4]: 50 },
        activeRoundLineup: {
          roundNo: 2,
          cycleNo: 1,
          gameType: "blackjack",
          parentId: P2,
          childIds: [P1, P3],
          baseBet: 100,
          dealVersion: 1,
        },
      }),
    });
    await interruptedBj.actions.continueWithShortageSpectators();
    expect(interruptedBj.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(interruptedBj.broadcasted).toHaveLength(0);

    const activeChinchiroLineup = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "chinchiro",
        chips: { [P4]: 50 },
        activeRoundLineup: {
          roundNo: 2,
          cycleNo: 1,
          gameType: "chinchiro",
          parentId: P2,
          childIds: [P1, P3],
          baseBet: 100,
          dealVersion: 1,
        },
      }),
    });
    await activeChinchiroLineup.actions.continueWithShortageSpectators();
    expect(activeChinchiroLineup.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(activeChinchiroLineup.broadcasted).toHaveLength(0);

    const withPendingSettlement = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "chinchiro",
        chips: { [P4]: 50 },
        pendingSettlement: {
          roundNo: 1,
          cycleNo: 1,
          gameType: "chinchiro",
          parentParticipantId: P1,
          chipDeltas: { [P1]: 100, [P4]: -100 },
          appliedParticipantIds: [P1],
        },
      }),
    });
    await withPendingSettlement.actions.continueWithShortageSpectators();
    expect(withPendingSettlement.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(withPendingSettlement.broadcasted).toHaveLength(0);

    const activeBjState = createBlackjackRound({
      parentId: P1,
      childIds: [P2],
      baseBet: 100,
      deck: NON_BJ_DECK,
    });
    const settledBjState = applyBlackjackAction(activeBjState, "STAND");
    expect(settledBjState.phase).toBe("SETTLED");

    const withInProgressTracked = createHarness({
      initialSnapshot: createFourPlayerSnapshot({ gameType: "blackjack", chips: { [P4]: 50 } }),
      initialTrackedRound: {
        roundNo: 1,
        cycleNo: 1,
        dealVersion: 1,
        round: { gameType: "blackjack", state: activeBjState },
      },
    });
    await withInProgressTracked.actions.continueWithShortageSpectators();
    expect(withInProgressTracked.repository.updateSessionActiveLineup).not.toHaveBeenCalled();

    const withSettledTracked = createHarness({
      initialSnapshot: createFourPlayerSnapshot({ gameType: "blackjack", chips: { [P4]: 50 } }),
      initialTrackedRound: {
        roundNo: 1,
        cycleNo: 1,
        dealVersion: 1,
        round: { gameType: "blackjack", state: settledBjState },
      },
    });
    await withSettledTracked.actions.continueWithShortageSpectators();
    expect(withSettledTracked.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
  });

  it("連続呼び出しやrefresh後の状態変化で2回目・新規不足メンバーの無断承認を弾く", async () => {
    const doubleTapHarness = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "chinchiro",
        chips: { [P2]: 50 },
      }),
    });
    await Promise.all([
      doubleTapHarness.actions.continueWithShortageSpectators(),
      doubleTapHarness.actions.continueWithShortageSpectators(),
    ]);
    expect(doubleTapHarness.repository.updateSessionActiveLineup).toHaveBeenCalledTimes(1);
    expect(doubleTapHarness.broadcasted).toHaveLength(1);

    const newShortageHarness = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "chinchiro",
        chips: { [P2]: 50 },
      }),
      refreshImpl: async () =>
        createFourPlayerSnapshot({
          gameType: "chinchiro",
          chips: { [P2]: 50, [P4]: 50 },
        }),
    });
    await newShortageHarness.actions.continueWithShortageSpectators();
    expect(newShortageHarness.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(newShortageHarness.broadcasted).toHaveLength(0);

    const advancedRoundHarness = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "chinchiro",
        chips: { [P2]: 50 },
        roundCount: 1,
      }),
      refreshImpl: async () =>
        createFourPlayerSnapshot({
          gameType: "chinchiro",
          chips: { [P2]: 50 },
          roundCount: 2,
        }),
    });
    await advancedRoundHarness.actions.continueWithShortageSpectators();
    expect(advancedRoundHarness.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(advancedRoundHarness.broadcasted).toHaveLength(0);
  });

  it("addChipsでチップ追加成功後にupdateSessionShortageSpectatorsが失敗した場合は専用エラーを設定する", async () => {
    const harness = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "chinchiro",
        chips: { [P3]: 50 },
        shortageSpectatorIds: [P3],
      }),
      repository: {
        addChipsToParticipant: vi.fn(async ({ participantId, amount }) => {
          const cur = harness.snapshotRef.current;
          if (!cur) return;
          harness.snapshotRef.current = {
            ...cur,
            participants: cur.participants.map((p) =>
              p.id === participantId
                ? { ...p, addedChips: p.addedChips + amount, currentChips: p.currentChips + amount }
                : p,
            ),
          };
        }),
        updateSessionShortageSpectators: vi.fn(async () => {
          throw new Error("spectator update failed");
        }),
      },
    });

    await harness.actions.addChips(P3, 100);

    expect(harness.repository.addChipsToParticipant).toHaveBeenCalledTimes(1);
    expect(harness.repository.addChipsToParticipant).toHaveBeenCalledWith({
      sessionId: expect.any(String),
      participantId: P3,
      amount: 100,
    });
    expect(harness.broadcasted).toContainEqual({
      type: "CHIPS_ADDED",
      participantId: P3,
      amount: 100,
    });
    expect(harness.errors).toEqual([
      "チップは追加されましたが、観戦状態の更新に失敗しました。再読み込みしてください",
    ]);
  });

  it("publishDealtRoundAsHost経由の開始時にホスト側のsetLastEventTextが更新される（チンチロ・BJ）", async () => {
    const chinchiroHarness = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "chinchiro",
        chips: { [P2]: 50 },
      }),
    });
    await chinchiroHarness.actions.continueWithShortageSpectators();
    expect(chinchiroHarness.lastEventTexts).toContain("1周目・2局目 スタート！");

    const bjHarness = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "blackjack",
        chips: { [P4]: 50 },
      }),
    });
    await bjHarness.actions.continueWithShortageSpectators();
    expect(bjHarness.lastEventTexts).toContain("1周目・2局目 ブラックジャック配札完了！");
  });

  it("continueWithShortageSpectators は refresh() が null を返した場合に古いキャッシュで続行しない", async () => {
    const harness = createHarness({
      initialSnapshot: createFourPlayerSnapshot({
        gameType: "blackjack",
        chips: { [P4]: 50 },
      }),
      refreshImpl: async () => null,
    });

    await harness.actions.continueWithShortageSpectators();

    expect(harness.repository.updateSessionActiveLineup).not.toHaveBeenCalled();
    expect(harness.broadcasted).toHaveLength(0);
    expect(harness.trackedRoundRef.current).toBeNull();
  });
});
