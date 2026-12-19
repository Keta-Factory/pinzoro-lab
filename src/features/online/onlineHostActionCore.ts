import { getActiveRoundParentId, isActiveRoundSettled } from "@/domain/games/activeRound";
import { createStandardDeck, type PlayingCard, shuffleDeck } from "@/domain/games/blackjack/cards";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  prunePendingBlackjackActions,
  type QueuedBlackjackAction,
} from "@/domain/session/onlineBlackjackQueue";
import type { PendingOnlineRoundStart } from "@/domain/session/onlineRoundStartEvent";
import {
  createTrackedRoundFromOnlineLineup,
  isValidOnlineLineupForParticipants,
  resolveOnlinePlanCycleNo,
} from "@/domain/session/onlineRoundSync";
import {
  mergeShortageSpectatorIds,
  pruneShortageSpectatorIds,
} from "@/domain/session/participation";
import type { GameType } from "@/domain/session/session";
import {
  broadcastDealtRound,
  buildActiveRoundLineup,
  isStillCurrentSettledRound,
  needsSettlementFlushBeforeSwitch,
  resolveDealLineupForHost,
  shouldPreserveActiveChinchiroRound,
} from "@/features/online/onlineRoomHelpers";
import { formatBlockMessage, planSnapshotNextRound } from "@/features/online/onlineRoomViewState";
import type {
  RoomSnapshot,
  supabaseSessionRepository,
} from "@/infrastructure/db/sessionRepository";
import type { ActiveRoundLineup } from "@/infrastructure/db/sessionSettings.schema";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

export type OnlineHostRepository = Pick<
  typeof supabaseSessionRepository,
  | "recordOnlineRound"
  | "updateSessionActiveLineup"
  | "updateSessionShortageSpectators"
  | "startOnlineSessionWithLineup"
  | "updateSessionGameType"
  | "addChipsToParticipant"
  | "updateSessionStatus"
>;

export interface OnlineHostActionCoreDeps {
  readonly sessionId: string;
  readonly isHostRef: { readonly current: boolean };
  readonly channelRef: { readonly current: RoomChannel | null };
  readonly snapshotRef: { readonly current: RoomSnapshot | null };
  readonly trackedRoundRef: { readonly current: TrackedActiveRound | null };
  readonly pendingStartRef: { current: PendingOnlineRoundStart | null };
  readonly pendingBlackjackActionsRef: { current: readonly QueuedBlackjackAction[] };
  readonly isTransitioningRef: { current: boolean };
  readonly settlingRoundNoRef: { current: number | null };
  readonly setIsSettling: (value: boolean) => void;
  readonly enqueueHostMutation: <T>(task: () => Promise<T>) => Promise<T>;
  readonly runHostMutation: (task: () => Promise<void>, fallbackMessage: string) => Promise<void>;
  readonly refresh: () => Promise<RoomSnapshot | null>;
  readonly updateSnapshot: (nextSnapshot: RoomSnapshot | null) => void;
  readonly updateTrackedRound: (nextRound: TrackedActiveRound | null) => void;
  readonly setLastEventText: (text: string) => void;
  readonly setError: (message: string | null) => void;
  readonly repository: OnlineHostRepository;
  readonly createBlackjackDeck?: () => readonly PlayingCard[];
}

function hasActivePersistedLineup(snap: RoomSnapshot): boolean {
  const persisted = snap.session.settings.activeRoundLineup;
  return Boolean(
    persisted &&
      persisted.roundNo === snap.roundCount + 1 &&
      persisted.gameType === snap.session.settings.gameType &&
      isValidOnlineLineupForParticipants(persisted, snap.participants),
  );
}

function hasSameIdSet(left: readonly string[], right: readonly string[]): boolean {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  if (leftSet.size !== rightSet.size) return false;
  for (const id of leftSet) {
    if (!rightSet.has(id)) return false;
  }
  return true;
}

export function createOnlineHostActionCore(deps: OnlineHostActionCoreDeps) {
  const { repository } = deps;
  const createBlackjackDeck = deps.createBlackjackDeck ?? (() => shuffleDeck(createStandardDeck()));

  const refreshUntilSettledSynced = async (targetRoundNo: number): Promise<RoomSnapshot | null> => {
    const refreshed = await deps.refresh();
    if (
      refreshed &&
      refreshed.roundCount >= targetRoundNo &&
      refreshed.session.settings.pendingSettlement == null
    ) {
      return refreshed;
    }
    return deps.refresh();
  };

  const persistAndBroadcastSettlement = async (
    tracked: TrackedActiveRound,
    currentSnap: RoomSnapshot,
  ) => {
    const nextCycleNo =
      tracked.cycleNo ??
      resolveOnlinePlanCycleNo(
        planSnapshotNextRound(currentSnap),
        currentSnap.lastRound?.cycleNo ?? 1,
      );
    await repository.recordOnlineRound({
      sessionId: deps.sessionId,
      gameType: tracked.round.gameType,
      cycleNo: nextCycleNo,
      roundNo: tracked.roundNo,
      parentParticipantId: getActiveRoundParentId(tracked.round),
      chipDeltas: tracked.round.state.chipDeltas,
      participants: currentSnap.participants,
    });
    await deps.channelRef.current?.broadcast({
      type: "ROUND_SETTLED",
      roundNo: tracked.roundNo,
      cycleNo: nextCycleNo,
      chipDeltas: tracked.round.state.chipDeltas,
    });
    await refreshUntilSettledSynced(tracked.roundNo);
  };

  const resumePendingSettlementIfNeeded = async (
    snap: RoomSnapshot,
  ): Promise<RoomSnapshot | null> => {
    const pending = snap.session.settings.pendingSettlement;
    if (!pending) return snap;
    deps.settlingRoundNoRef.current = pending.roundNo;
    deps.setIsSettling(true);
    try {
      await repository.recordOnlineRound({
        sessionId: deps.sessionId,
        gameType: pending.gameType,
        cycleNo: pending.cycleNo,
        roundNo: pending.roundNo,
        parentParticipantId: pending.parentParticipantId,
        chipDeltas: pending.chipDeltas,
        participants: snap.participants,
      });
      await deps.channelRef.current?.broadcast({
        type: "ROUND_SETTLED",
        roundNo: pending.roundNo,
        cycleNo: pending.cycleNo,
        chipDeltas: pending.chipDeltas,
      });
      const finalSnap = await refreshUntilSettledSynced(pending.roundNo);
      return finalSnap &&
        finalSnap.roundCount >= pending.roundNo &&
        finalSnap.session.settings.pendingSettlement == null
        ? finalSnap
        : null;
    } finally {
      if (deps.settlingRoundNoRef.current === pending.roundNo) {
        deps.settlingRoundNoRef.current = null;
      }
      deps.setIsSettling(false);
    }
  };

  const runSettleAsHost = async (tracked: TrackedActiveRound, fallbackSnap: RoomSnapshot) => {
    const currentSnap = deps.snapshotRef.current ?? fallbackSnap;
    const currentTracked = deps.trackedRoundRef.current;
    try {
      if (isStillCurrentSettledRound(tracked, currentTracked, currentSnap)) {
        await persistAndBroadcastSettlement(tracked, currentSnap);
      }
    } catch (err: unknown) {
      deps.setError(err instanceof Error ? err.message : "精算の保存に失敗しました");
    } finally {
      if (deps.settlingRoundNoRef.current === tracked.roundNo) {
        deps.settlingRoundNoRef.current = null;
      }
      deps.setIsSettling(false);
    }
  };

  const settleIfHost = (tracked: TrackedActiveRound, currentSnap: RoomSnapshot) => {
    if (
      !isActiveRoundSettled(tracked.round) ||
      !deps.isHostRef.current ||
      currentSnap.roundCount >= tracked.roundNo ||
      deps.settlingRoundNoRef.current === tracked.roundNo
    ) {
      return;
    }
    deps.settlingRoundNoRef.current = tracked.roundNo;
    deps.setIsSettling(true);
    void deps.enqueueHostMutation(() => runSettleAsHost(tracked, currentSnap));
  };

  const prepareDealtRound = (snap: RoomSnapshot, lineup: ActiveRoundLineup) => {
    const deck = lineup.gameType === "blackjack" ? createBlackjackDeck() : undefined;
    const nextTracked = shouldPreserveActiveChinchiroRound(deps.trackedRoundRef.current, lineup)
      ? deps.trackedRoundRef.current
      : createTrackedRoundFromOnlineLineup({
          lineup,
          maxRolls: snap.session.settings.maxRolls,
          deck,
        });
    if (!nextTracked) {
      throw new Error("局の初期配札を作成できませんでした");
    }
    return { deck, nextTracked };
  };

  const publishDealtRoundAsHost = async (
    nextSnap: RoomSnapshot,
    lineup: ActiveRoundLineup,
    prepared: {
      readonly deck: readonly PlayingCard[] | undefined;
      readonly nextTracked: TrackedActiveRound;
    },
  ) => {
    deps.updateSnapshot(nextSnap);
    deps.pendingStartRef.current = null;
    deps.pendingBlackjackActionsRef.current = prunePendingBlackjackActions(
      deps.pendingBlackjackActionsRef.current,
      nextSnap.roundCount,
      lineup.gameType === "blackjack"
        ? { roundNo: lineup.roundNo, dealVersion: lineup.dealVersion ?? 1 }
        : undefined,
    );

    const latestTracked = deps.trackedRoundRef.current;
    const nextTracked =
      latestTracked && shouldPreserveActiveChinchiroRound(latestTracked, lineup)
        ? latestTracked
        : prepared.nextTracked;
    deps.updateTrackedRound(nextTracked);
    deps.setLastEventText(
      lineup.gameType === "blackjack"
        ? `${lineup.cycleNo}周目・${lineup.roundNo}局目 ブラックジャック配札完了！`
        : `${lineup.cycleNo}周目・${lineup.roundNo}局目 スタート！`,
    );

    await broadcastDealtRound(deps.channelRef.current, lineup, prepared.deck);
    if (
      lineup.gameType === "blackjack" &&
      prepared.deck &&
      isActiveRoundSettled(nextTracked.round)
    ) {
      deps.settlingRoundNoRef.current = nextTracked.roundNo;
      deps.setIsSettling(true);
      await runSettleAsHost(nextTracked, nextSnap);
    }
  };

  const runDealNewRoundAsHost = async (snap: RoomSnapshot, gameType: GameType) => {
    if (snap.session.status !== "playing" || snap.session.settings.pendingSettlement != null) {
      return;
    }
    const prunedSpectatorIds = pruneShortageSpectatorIds({
      participants: snap.participants,
      baseBet: snap.session.settings.baseBet,
      acknowledgedIds: snap.session.settings.shortageSpectatorIds ?? [],
    });
    const settingsWithPruned = {
      ...snap.session.settings,
      shortageSpectatorIds: [...prunedSpectatorIds],
    };
    const resolved = resolveDealLineupForHost(snap, gameType);
    if (resolved.status === "blocked") {
      const updatedSession = await repository.updateSessionActiveLineup(
        deps.sessionId,
        settingsWithPruned,
        null,
      );
      deps.updateSnapshot({ ...snap, session: updatedSession });
      deps.pendingStartRef.current = null;
      deps.updateTrackedRound(null);
      deps.setLastEventText(formatBlockMessage(resolved.plan, "idle"));
      return;
    }

    const prepared = prepareDealtRound(snap, resolved.lineup);
    const updatedSession = await repository.updateSessionActiveLineup(
      deps.sessionId,
      settingsWithPruned,
      resolved.lineup,
    );
    await publishDealtRoundAsHost({ ...snap, session: updatedSession }, resolved.lineup, prepared);
  };

  const ensureSettledPersistedAsHost = async (
    currentTracked: TrackedActiveRound | null,
    currentSnap: RoomSnapshot,
  ): Promise<RoomSnapshot | null> => {
    let snap: RoomSnapshot | null = currentSnap;
    if (snap.session.settings.pendingSettlement != null) {
      snap = await resumePendingSettlementIfNeeded(snap);
      if (!snap || snap.session.settings.pendingSettlement != null) return null;
    }

    if (
      currentTracked &&
      isActiveRoundSettled(currentTracked.round) &&
      snap.roundCount < currentTracked.roundNo
    ) {
      deps.settlingRoundNoRef.current = currentTracked.roundNo;
      deps.setIsSettling(true);
      await runSettleAsHost(currentTracked, snap);
      const afterSettle = deps.snapshotRef.current;
      return afterSettle &&
        afterSettle.roundCount >= currentTracked.roundNo &&
        afterSettle.session.settings.pendingSettlement == null
        ? afterSettle
        : null;
    }
    return snap.session.settings.pendingSettlement == null ? snap : null;
  };

  const flushSettlementBeforeTransition = async (
    currentSnap: RoomSnapshot,
  ): Promise<RoomSnapshot | null> => {
    const currentTracked = deps.trackedRoundRef.current;
    const { hasUnpersistedSettled, hasPendingSettlement } = needsSettlementFlushBeforeSwitch(
      currentTracked,
      currentSnap,
    );
    if (!hasUnpersistedSettled && !hasPendingSettlement) {
      return currentSnap;
    }
    const settledSnap = await ensureSettledPersistedAsHost(
      hasUnpersistedSettled ? currentTracked : null,
      currentSnap,
    );
    if (
      !settledSnap ||
      settledSnap.session.settings.pendingSettlement != null ||
      settledSnap.session.status === "finished"
    ) {
      if (!settledSnap) {
        deps.setError("未完了の精算を確定できませんでした。再試行してください");
      }
      return null;
    }
    return settledSnap;
  };

  const persistSettledDuringTransitionIfNeeded = async (fallbackSnap: RoomSnapshot) => {
    const settledTracked = deps.trackedRoundRef.current;
    const currentSnap = deps.snapshotRef.current ?? fallbackSnap;
    if (
      !settledTracked ||
      !isActiveRoundSettled(settledTracked.round) ||
      currentSnap.roundCount >= settledTracked.roundNo
    ) {
      return;
    }
    deps.settlingRoundNoRef.current = settledTracked.roundNo;
    deps.setIsSettling(true);
    try {
      await persistAndBroadcastSettlement(settledTracked, currentSnap);
    } finally {
      if (deps.settlingRoundNoRef.current === settledTracked.roundNo) {
        deps.settlingRoundNoRef.current = null;
      }
      deps.setIsSettling(false);
    }
  };

  const clearTrackedRoundState = () => {
    deps.pendingStartRef.current = null;
    deps.pendingBlackjackActionsRef.current = [];
    deps.updateTrackedRound(null);
  };

  const startGame = () =>
    deps.runHostMutation(async () => {
      if (!deps.isHostRef.current) return;
      const freshBeforeStart = (await deps.refresh()) ?? deps.snapshotRef.current;
      if (freshBeforeStart?.session.status !== "waiting" || deps.trackedRoundRef.current !== null) {
        return;
      }
      const plan = planSnapshotNextRound(freshBeforeStart);
      if (plan.status === "blocked") {
        deps.setError(formatBlockMessage(plan, "start"));
        return;
      }
      const lineup = buildActiveRoundLineup(
        freshBeforeStart,
        freshBeforeStart.session.settings.gameType,
        plan.lineup,
        1,
      );
      const prepared = prepareDealtRound(freshBeforeStart, lineup);
      const updatedSession = await repository.startOnlineSessionWithLineup(
        deps.sessionId,
        freshBeforeStart.session.settings,
        lineup,
      );
      await publishDealtRoundAsHost(
        { ...freshBeforeStart, session: updatedSession },
        lineup,
        prepared,
      );
    }, "ゲーム開始に失敗しました");

  const loadTransitionTargetSnap = async (): Promise<RoomSnapshot | null> => {
    if (!deps.isHostRef.current || deps.snapshotRef.current?.session.status === "finished") {
      return null;
    }
    const currentSnap = (await deps.refresh()) ?? deps.snapshotRef.current;
    if (!currentSnap || currentSnap.session.status === "finished") return null;
    return flushSettlementBeforeTransition(currentSnap);
  };

  const canExecuteNextRound = (
    currentTracked: TrackedActiveRound | null,
    clickedRoundNo: number | null,
  ): boolean => {
    if (!deps.isHostRef.current) return false;
    if (currentTracked && !isActiveRoundSettled(currentTracked.round)) return false;
    return (currentTracked?.roundNo ?? null) === clickedRoundNo;
  };

  const executeNextRound = async (clickedRoundNo: number | null) => {
    const currentTracked = deps.trackedRoundRef.current;
    if (!canExecuteNextRound(currentTracked, clickedRoundNo)) return;

    const currentSnap = (await deps.refresh()) ?? deps.snapshotRef.current;
    if (currentSnap?.session.status !== "playing") return;
    const persistedSnap = await ensureSettledPersistedAsHost(currentTracked, currentSnap);
    if (!persistedSnap || persistedSnap.session.settings.pendingSettlement != null) return;
    await runDealNewRoundAsHost(persistedSnap, persistedSnap.session.settings.gameType);
  };

  const nextRound = () => {
    const clickedRoundNo = deps.trackedRoundRef.current?.roundNo ?? null;
    return deps.runHostMutation(() => executeNextRound(clickedRoundNo), "次局の開始に失敗しました");
  };

  const loadValidatedShortageContinuation = async (
    clickedRoundCount: number,
    expectedShortageIds: readonly string[],
  ) => {
    if (!deps.isHostRef.current || deps.trackedRoundRef.current !== null) return null;
    const fresh = await deps.refresh();
    if (!fresh || deps.trackedRoundRef.current !== null) return null;
    if (
      fresh.session.status !== "playing" ||
      fresh.session.settings.pendingSettlement != null ||
      fresh.roundCount !== clickedRoundCount ||
      hasActivePersistedLineup(fresh)
    ) {
      return null;
    }

    const plan = planSnapshotNextRound(fresh);
    if (
      plan.status !== "blocked" ||
      plan.reason !== "fixed_bet_shortage" ||
      plan.continuationLineup === null ||
      !hasSameIdSet(plan.shortageParticipantIds, expectedShortageIds)
    ) {
      return null;
    }
    return { fresh, plan, continuationLineup: plan.continuationLineup };
  };

  const continueWithShortageSpectators = () => {
    if (!deps.isHostRef.current || deps.trackedRoundRef.current !== null) {
      return Promise.resolve();
    }
    const clickedSnap = deps.snapshotRef.current;
    if (!clickedSnap) return Promise.resolve();
    const clickedPlan = planSnapshotNextRound(clickedSnap);
    if (
      clickedPlan.status !== "blocked" ||
      clickedPlan.reason !== "fixed_bet_shortage" ||
      clickedPlan.shortageParticipantIds.length === 0
    ) {
      return Promise.resolve();
    }
    const clickedRoundCount = clickedSnap.roundCount;
    const expectedShortageIds = clickedPlan.shortageParticipantIds;

    return deps.runHostMutation(async () => {
      const validated = await loadValidatedShortageContinuation(
        clickedRoundCount,
        expectedShortageIds,
      );
      if (!validated) return;

      const { fresh, plan, continuationLineup } = validated;
      const mergedSpectatorIds = mergeShortageSpectatorIds({
        participants: fresh.participants,
        baseBet: fresh.session.settings.baseBet,
        existingIds: fresh.session.settings.shortageSpectatorIds ?? [],
        newlyAcknowledgedIds: plan.shortageParticipantIds,
      });
      const lineup = buildActiveRoundLineup(
        fresh,
        fresh.session.settings.gameType,
        continuationLineup,
        1,
      );
      const prepared = prepareDealtRound(fresh, lineup);
      const updatedSession = await repository.updateSessionActiveLineup(
        deps.sessionId,
        {
          ...fresh.session.settings,
          shortageSpectatorIds: [...mergedSpectatorIds],
        },
        lineup,
      );
      await publishDealtRoundAsHost({ ...fresh, session: updatedSession }, lineup, prepared);
    }, "観戦にして続行の開始に失敗しました");
  };

  const switchGame = (gameType: GameType) =>
    deps.runHostMutation(async () => {
      const targetSnap = await loadTransitionTargetSnap();
      if (!targetSnap) return;

      deps.isTransitioningRef.current = true;
      let committedSnap: RoomSnapshot;
      try {
        const updatedSession = await repository.updateSessionGameType(
          deps.sessionId,
          targetSnap.session.settings,
          gameType,
        );
        await persistSettledDuringTransitionIfNeeded(targetSnap);
        committedSnap = {
          ...(deps.snapshotRef.current ?? targetSnap),
          session: updatedSession,
        };
        deps.updateSnapshot(committedSnap);
        clearTrackedRoundState();
      } finally {
        deps.isTransitioningRef.current = false;
      }

      await deps.channelRef.current?.broadcast({ type: "GAME_CHANGED", gameType });
      const fresh = await deps.refresh();
      if (!fresh) return;
      if (fresh.session.status !== "finished" && fresh.session.settings.gameType !== gameType) {
        deps.updateSnapshot(committedSnap);
        return;
      }
      if (fresh.session.status === "playing") await runDealNewRoundAsHost(fresh, gameType);
    }, "ゲーム切り替えに失敗しました");

  const addChips = (participantId: string, amount: number) =>
    deps.runHostMutation(async () => {
      if (!deps.isHostRef.current || deps.snapshotRef.current?.session.status !== "playing") return;
      await repository.addChipsToParticipant({ participantId, amount });
      await deps.channelRef.current?.broadcast({ type: "CHIPS_ADDED", participantId, amount });
      const fresh = await deps.refresh();
      const existingSpectators = fresh?.session.settings.shortageSpectatorIds;
      if (!fresh || !existingSpectators || existingSpectators.length === 0) return;
      const pruned = pruneShortageSpectatorIds({
        participants: fresh.participants,
        baseBet: fresh.session.settings.baseBet,
        acknowledgedIds: existingSpectators,
      });
      const hasChange =
        pruned.length !== existingSpectators.length ||
        pruned.some((id, index) => id !== existingSpectators[index]);
      if (!hasChange) return;
      try {
        const updatedSession = await repository.updateSessionShortageSpectators(
          deps.sessionId,
          fresh.session.settings,
          pruned,
        );
        deps.updateSnapshot({ ...fresh, session: updatedSession });
      } catch {
        deps.setError(
          "チップは追加されましたが、観戦状態の更新に失敗しました。再読み込みしてください",
        );
      }
    }, "チップ追加に失敗しました");

  const finishGame = () =>
    deps.runHostMutation(async () => {
      const targetSnap = await loadTransitionTargetSnap();
      if (!targetSnap) return;

      deps.isTransitioningRef.current = true;
      let finishedSnap: RoomSnapshot;
      try {
        const finishedSession = await repository.updateSessionStatus(deps.sessionId, "finished");
        await persistSettledDuringTransitionIfNeeded(targetSnap);
        finishedSnap = {
          ...(deps.snapshotRef.current ?? targetSnap),
          session: finishedSession,
        };
        deps.updateSnapshot(finishedSnap);
        clearTrackedRoundState();
      } finally {
        deps.isTransitioningRef.current = false;
      }

      const fresh = await deps.refresh();
      if (fresh && fresh.session.status !== "finished") {
        deps.updateSnapshot(finishedSnap);
      }
    }, "セッション終了に失敗しました");

  const runSerializedSettlement = async (
    roundNo: number,
    task: () => Promise<void>,
  ): Promise<void> => {
    if (!deps.isHostRef.current || deps.settlingRoundNoRef.current === roundNo) {
      return;
    }
    deps.settlingRoundNoRef.current = roundNo;
    deps.setIsSettling(true);
    await deps.enqueueHostMutation(async () => {
      try {
        await task();
      } finally {
        if (deps.settlingRoundNoRef.current === roundNo) {
          deps.settlingRoundNoRef.current = null;
        }
        deps.setIsSettling(false);
      }
    });
  };

  return {
    settleIfHost,
    runSerializedSettlement,
    refreshUntilSettledSynced,
    startGame,
    nextRound,
    continueWithShortageSpectators,
    switchGame,
    addChips,
    finishGame,
  };
}
