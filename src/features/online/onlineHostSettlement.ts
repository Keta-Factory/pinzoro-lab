import type { EnsureOnlineChinchiroSettlementRequest } from "@/application/onlineChinchiro/onlineChinchiroContract";
import { getActiveRoundParentId, isActiveRoundSettled } from "@/domain/games/activeRound";
import {
  hasUnverifiedChinchiroSyncHistory,
  type TrackedActiveRound,
} from "@/domain/games/chinchiro/onlineRollSync";
import { resolveOnlinePlanCycleNo } from "@/domain/session/onlineRoundSync";
import {
  isStillCurrentSettledRound,
  needsSettlementFlushBeforeSwitch,
} from "@/features/online/onlineRoomHelpers";
import { planSnapshotNextRound } from "@/features/online/onlineRoomViewState";
import type {
  RoomSnapshot,
  supabaseSessionRepository,
} from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

export type ChinchiroHostSettlementInput = Omit<
  EnsureOnlineChinchiroSettlementRequest,
  "sessionId"
>;

export type ChinchiroHostSettlementAuthority = (
  input: ChinchiroHostSettlementInput,
) => Promise<{ readonly persisted: boolean; readonly message?: string }>;

export interface OnlineHostSettlementDeps {
  readonly sessionId: string;
  readonly channelRef: { readonly current: RoomChannel | null };
  readonly snapshotRef: { readonly current: RoomSnapshot | null };
  readonly trackedRoundRef: { readonly current: TrackedActiveRound | null };
  readonly settlingRoundNoRef: { current: number | null };
  readonly setIsSettling: (value: boolean) => void;
  readonly refresh: () => Promise<RoomSnapshot | null>;
  readonly setError: (message: string | null) => void;
  readonly repository: Pick<typeof supabaseSessionRepository, "recordOnlineRound">;
  readonly ensureChinchiroSettlementPersisted?: ChinchiroHostSettlementAuthority;
}

const FALLBACK_SETTLEMENT_ERROR = "未完了の精算を確定できませんでした。再試行してください";
const UNVERIFIED_HISTORY_SETTLEMENT_ERROR = "未検証の同期履歴を含む局は自動精算できません";

export function isPersistedSettlementSnapshot<
  TSnap extends {
    readonly roundCount: number;
    readonly session: {
      readonly settings: Pick<RoomSnapshot["session"]["settings"], "pendingSettlement">;
    };
  },
>(snap: TSnap | null, roundNo: number): snap is TSnap {
  return (
    snap !== null && snap.roundCount >= roundNo && snap.session.settings.pendingSettlement == null
  );
}

export function createOnlineHostSettlementCoordinator(deps: OnlineHostSettlementDeps) {
  let reportedChinchiroError = false;

  const refreshUntilSettledSynced = async (targetRoundNo: number): Promise<RoomSnapshot | null> => {
    const refreshed = await deps.refresh();
    if (isPersistedSettlementSnapshot(refreshed, targetRoundNo)) return refreshed;
    return deps.refresh();
  };

  const withSettlingLock = async <T>(roundNo: number, task: () => Promise<T>): Promise<T> => {
    deps.settlingRoundNoRef.current = roundNo;
    deps.setIsSettling(true);
    try {
      return await task();
    } finally {
      if (deps.settlingRoundNoRef.current === roundNo) {
        deps.settlingRoundNoRef.current = null;
      }
      deps.setIsSettling(false);
    }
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
    await deps.repository.recordOnlineRound({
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

  const delegateChinchiroSettlement = async (
    input: ChinchiroHostSettlementInput,
  ): Promise<{ readonly persisted: boolean; readonly message?: string }> => {
    const authority = deps.ensureChinchiroSettlementPersisted;
    if (!authority) return { persisted: false };
    return withSettlingLock(input.targetRoundNo, () => authority(input));
  };

  const verifyChinchiroSettlementSynced = async (
    input: ChinchiroHostSettlementInput,
  ): Promise<{ readonly snapshot: RoomSnapshot | null; readonly errorMessage?: string }> => {
    const res = await delegateChinchiroSettlement(input);
    if (!res.persisted) {
      const errorMessage = res.message ?? FALLBACK_SETTLEMENT_ERROR;
      deps.setError(errorMessage);
      reportedChinchiroError = true;
      return { snapshot: null, errorMessage };
    }
    const live = deps.snapshotRef.current;
    const synced = isPersistedSettlementSnapshot(live, input.targetRoundNo)
      ? live
      : await refreshUntilSettledSynced(input.targetRoundNo);
    if (!isPersistedSettlementSnapshot(synced, input.targetRoundNo)) {
      deps.setError(FALLBACK_SETTLEMENT_ERROR);
      reportedChinchiroError = true;
      return { snapshot: null, errorMessage: FALLBACK_SETTLEMENT_ERROR };
    }
    return { snapshot: synced };
  };

  const resumePendingSettlementIfNeeded = async (
    snap: RoomSnapshot,
  ): Promise<RoomSnapshot | null> => {
    const pending = snap.session.settings.pendingSettlement;
    if (!pending) return snap;
    if (pending.gameType === "chinchiro" && deps.ensureChinchiroSettlementPersisted) {
      const verified = await verifyChinchiroSettlementSynced({
        targetRoundNo: pending.roundNo,
        pendingSettlement: {
          sessionId: deps.sessionId,
          roundNo: pending.roundNo,
          cycleNo: pending.cycleNo,
          parentParticipantId: pending.parentParticipantId,
          chipDeltas: pending.chipDeltas,
        },
      });
      return verified.snapshot;
    }
    return withSettlingLock(pending.roundNo, async () => {
      await deps.repository.recordOnlineRound({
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
      return isPersistedSettlementSnapshot(finalSnap, pending.roundNo) ? finalSnap : null;
    });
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

  const persistActiveSettledRoundAsHost = async (
    currentTracked: TrackedActiveRound,
    snap: RoomSnapshot,
  ): Promise<RoomSnapshot | null> => {
    if (hasUnverifiedChinchiroSyncHistory(currentTracked)) {
      deps.setError(UNVERIFIED_HISTORY_SETTLEMENT_ERROR);
      reportedChinchiroError = true;
      return null;
    }
    if (currentTracked.round.gameType === "chinchiro" && deps.ensureChinchiroSettlementPersisted) {
      const verified = await verifyChinchiroSettlementSynced({
        targetRoundNo: currentTracked.roundNo,
      });
      return verified.snapshot;
    }
    deps.settlingRoundNoRef.current = currentTracked.roundNo;
    deps.setIsSettling(true);
    await runSettleAsHost(currentTracked, snap);
    const afterSettle = deps.snapshotRef.current;
    return isPersistedSettlementSnapshot(afterSettle, currentTracked.roundNo) ? afterSettle : null;
  };

  const ensureSettledPersistedAsHost = async (
    currentTracked: TrackedActiveRound | null,
    currentSnap: RoomSnapshot,
  ): Promise<RoomSnapshot | null> => {
    reportedChinchiroError = false;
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
      return persistActiveSettledRoundAsHost(currentTracked, snap);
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
      if (!settledSnap && !reportedChinchiroError) {
        deps.setError(FALLBACK_SETTLEMENT_ERROR);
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
    if (hasUnverifiedChinchiroSyncHistory(settledTracked)) {
      throw new Error(UNVERIFIED_HISTORY_SETTLEMENT_ERROR);
    }
    if (settledTracked.round.gameType === "chinchiro" && deps.ensureChinchiroSettlementPersisted) {
      const verified = await verifyChinchiroSettlementSynced({
        targetRoundNo: settledTracked.roundNo,
      });
      if (!verified.snapshot) {
        throw new Error(verified.errorMessage ?? FALLBACK_SETTLEMENT_ERROR);
      }
      return;
    }
    await withSettlingLock(settledTracked.roundNo, () =>
      persistAndBroadcastSettlement(settledTracked, currentSnap),
    );
  };

  return {
    refreshUntilSettledSynced,
    runSettleAsHost,
    ensureSettledPersistedAsHost,
    flushSettlementBeforeTransition,
    persistSettledDuringTransitionIfNeeded,
  };
}
