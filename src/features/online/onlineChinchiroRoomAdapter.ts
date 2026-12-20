import type {
  EnsureOnlineChinchiroSettlementResult,
  IncomingOnlineChinchiroRollEvent,
  OnlineChinchiroDiceRoller,
  OnlineChinchiroPendingSettlementInput,
  OnlineChinchiroRollResolution,
  OnlineChinchiroRoomContext,
  OnlineChinchiroService,
  TrackedChinchiroRound,
} from "@/application/onlineChinchiro/onlineChinchiroContract";
import { createOnlineChinchiroService } from "@/application/onlineChinchiro/onlineChinchiroService";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import {
  applyOnlineChinchiroStateSync,
  type OnlineChinchiroStateSyncPayload,
  resolveActiveChinchiroTurnMeta,
  shouldRequestChinchiroSyncOnRejectedRoll,
} from "@/domain/games/chinchiro/onlineChinchiroSync";
import {
  hasUnverifiedChinchiroSyncHistory,
  type TrackedActiveRound,
  type VerifiedChinchiroRollRecord,
} from "@/domain/games/chinchiro/onlineRollSync";
import {
  type OnlineTurnBannerGateState,
  resolveOnlineTurnBannerGateStatus,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import {
  formatChinchiroRollAttemptKey,
  getChinchiroTurnPlayerId,
  parseChinchiroRollAttemptKey,
} from "@/domain/games/chinchiro/roundState";
import { resolveOnlinePlanCycleNo } from "@/domain/session/onlineRoundSync";
import type { AuthoritativeChinchiroRoll } from "@/features/games/chinchiro/renderers/types";
import { planSnapshotNextRound } from "@/features/online/onlineRoomViewState";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import {
  type ChinchiroSettlementRepositoryPort,
  createRoomChannelChinchiroBroadcastPort,
  createSupabaseChinchiroSettlementPort,
} from "@/infrastructure/online/supabaseOnlineChinchiroPorts";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

export interface OnlineChinchiroRoomBridgeDeps {
  readonly sessionId: string;
  readonly isHostRef: { readonly current: boolean };
  readonly isTransitioningRef: { readonly current: boolean };
  readonly selfParticipantIdRef: { readonly current: string | undefined };
  readonly channelRef: { readonly current: RoomChannel | null };
  readonly snapshotRef: { readonly current: RoomSnapshot | null };
  readonly trackedRoundRef: { readonly current: TrackedActiveRound | null };
  readonly turnBannerGateRef: { readonly current: OnlineTurnBannerGateState };
  readonly updateTrackedRound: (nextRound: TrackedActiveRound | null) => void;
  readonly setLastEventText: (text: string) => void;
  readonly setError: (message: string | null) => void;
  readonly repository: ChinchiroSettlementRepositoryPort;
  readonly runSerializedSettlement: (roundNo: number, task: () => Promise<void>) => Promise<void>;
  readonly refreshUntilSettledSynced: (targetRoundNo: number) => Promise<RoomSnapshot | null>;
  readonly requestStateSync: (roundNo: number) => void;
  readonly rollDice?: OnlineChinchiroDiceRoller;
  readonly service?: OnlineChinchiroService;
}

export interface OnlineChinchiroRoomBridge {
  readonly service: OnlineChinchiroService;
  requestMyRoll(attemptKey: string): Promise<AuthoritativeChinchiroRoll | null>;
  commitMyRoll(attemptKey: string, rollId: string): Promise<boolean>;
  applyRemoteRoll(event: IncomingOnlineChinchiroRollEvent): Promise<boolean>;
  applyStateSync(payload: OnlineChinchiroStateSyncPayload): boolean;
  ensureRoundSettlementPersisted(input: {
    readonly targetRoundNo: number;
    readonly pendingSettlement?: OnlineChinchiroPendingSettlementInput | null;
  }): Promise<EnsureOnlineChinchiroSettlementResult>;
  resetPending(): void;
}

function toParticipantNamesMap(snapshot: RoomSnapshot | null): Readonly<Record<string, string>> {
  if (!snapshot) return {};
  const map: Record<string, string> = {};
  for (const participant of snapshot.participants) {
    map[participant.id] = participant.displayName;
  }
  return map;
}

function toTrackedChinchiroRound(tracked: TrackedActiveRound | null): TrackedChinchiroRound | null {
  if (tracked?.round.gameType !== "chinchiro") return null;
  return {
    roundNo: tracked.roundNo,
    ...(tracked.cycleNo !== undefined ? { cycleNo: tracked.cycleNo } : {}),
    ...(tracked.chinchiroHistorySource !== undefined
      ? { historySource: tracked.chinchiroHistorySource }
      : {}),
    state: tracked.round.state,
  };
}

function isUnverifiedSettledChinchiroTarget(
  tracked: TrackedActiveRound | null,
  snapshot: RoomSnapshot | null,
  targetRoundNo: number,
  isHost: boolean,
): boolean {
  return (
    isHost &&
    tracked !== null &&
    tracked.roundNo === targetRoundNo &&
    tracked.round.gameType === "chinchiro" &&
    tracked.round.state.phase === "SETTLED" &&
    (snapshot?.roundCount ?? 0) < targetRoundNo &&
    hasUnverifiedChinchiroSyncHistory(tracked)
  );
}

function canApplyExternalResolution(
  snapshot: RoomSnapshot | null,
  tracked: TrackedActiveRound | null,
  resolution: OnlineChinchiroRollResolution,
): boolean {
  if (
    snapshot?.session.status !== "playing" ||
    snapshot.session.settings.gameType !== "chinchiro" ||
    tracked?.round.gameType !== "chinchiro"
  ) {
    return false;
  }
  if (tracked.roundNo !== resolution.attempt.roundNo) return false;
  const { state } = tracked.round;
  if (state.phase === "SETTLED") return false;
  if (getChinchiroTurnPlayerId(state) !== resolution.attempt.actorParticipantId) return false;
  return (
    resolution.attempt.rollIndex >= state.rollsUsed && resolution.attempt.rollIndex < state.maxRolls
  );
}

export function createOnlineChinchiroRoomBridge(
  deps: OnlineChinchiroRoomBridgeDeps,
): OnlineChinchiroRoomBridge {
  const appendRoll = (
    roundNo: number,
    { actorParticipantId, rollIndex, dice }: VerifiedChinchiroRollRecord,
  ): readonly VerifiedChinchiroRollRecord[] => {
    const prevTracked = deps.trackedRoundRef.current;
    const existing =
      prevTracked && prevTracked.roundNo === roundNo ? (prevTracked.chinchiroRolls ?? []) : [];
    return [...existing, { actorParticipantId, rollIndex, dice: [dice[0], dice[1], dice[2]] }];
  };

  const applyResolutionToUi = (resolution: OnlineChinchiroRollResolution) => {
    const snap = deps.snapshotRef.current;
    const prevTracked = deps.trackedRoundRef.current;
    if (!canApplyExternalResolution(snap, prevTracked, resolution)) return;
    const cycleNo = prevTracked?.cycleNo;
    const chinchiroRates = prevTracked?.chinchiroRates;
    const preservedHistorySource =
      prevTracked && prevTracked.roundNo === resolution.attempt.roundNo
        ? prevTracked.chinchiroHistorySource
        : undefined;
    deps.updateTrackedRound({
      roundNo: resolution.attempt.roundNo,
      ...(cycleNo !== undefined ? { cycleNo } : {}),
      ...(chinchiroRates !== undefined ? { chinchiroRates } : {}),
      ...(preservedHistorySource !== undefined
        ? { chinchiroHistorySource: preservedHistorySource }
        : {}),
      round: { gameType: "chinchiro", state: resolution.nextRoundState },
      chinchiroRolls: appendRoll(resolution.attempt.roundNo, {
        ...resolution.attempt,
        dice: resolution.dice,
      }),
    });
    const actor = snap?.participants.find(
      (participant) => participant.id === resolution.attempt.actorParticipantId,
    );
    deps.setLastEventText(
      `${actor?.displayName ?? "プレイヤー"} の出目：[${resolution.dice.join("・")}]`,
    );
  };

  const resolveAdapterRates = (
    snap: RoomSnapshot | null,
    tracked: TrackedActiveRound | null,
  ): ChinchiroHandRateSetting | undefined => {
    if (tracked?.round.gameType !== "chinchiro") return undefined;
    const persisted = snap?.session.settings.activeRoundLineup;
    if (persisted && persisted.roundNo === tracked.roundNo && persisted.gameType === "chinchiro") {
      return persisted.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
    }
    if (persisted === null) {
      return DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
    }
    return tracked.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
  };

  const readState = (): OnlineChinchiroRoomContext => {
    const snap = deps.snapshotRef.current;
    const tracked = deps.trackedRoundRef.current;
    const turnMeta = resolveActiveChinchiroTurnMeta(tracked);
    const gateStatus = resolveOnlineTurnBannerGateStatus(deps.turnBannerGateRef.current, {
      turnKey: turnMeta.turnKey,
      requiredParticipantIds: turnMeta.requiredParticipantIds,
      selfParticipantId: deps.selfParticipantIdRef.current,
    });
    const resolvedCycleNo =
      tracked?.cycleNo ??
      (snap
        ? resolveOnlinePlanCycleNo(planSnapshotNextRound(snap), snap.lastRound?.cycleNo ?? 1)
        : 1);
    const activeChinchiroRates = resolveAdapterRates(snap, tracked);

    return {
      sessionId: deps.sessionId,
      sessionStatus: snap?.session.status ?? "waiting",
      currentGameType: snap?.session.settings.gameType ?? "chinchiro",
      roundCount: snap?.roundCount ?? 0,
      resolvedCycleNo,
      isHost: deps.isHostRef.current,
      isTransitioning: deps.isTransitioningRef.current,
      isTurnBannerReady: gateStatus.isReady,
      activeRound: toTrackedChinchiroRound(tracked),
      participantNames: toParticipantNamesMap(snap),
      ...(activeChinchiroRates !== undefined ? { activeChinchiroRates } : {}),
    };
  };

  const usesExternalService = deps.service !== undefined;
  const service =
    deps.service ??
    createOnlineChinchiroService({
      statePort: {
        readState,
        applyRoundState(nextRound, eventSummary) {
          const prevTracked = deps.trackedRoundRef.current;
          const preservedRates =
            prevTracked && prevTracked.roundNo === nextRound.roundNo
              ? prevTracked.chinchiroRates
              : undefined;
          const preservedHistorySource =
            nextRound.historySource ??
            (prevTracked && prevTracked.roundNo === nextRound.roundNo
              ? prevTracked.chinchiroHistorySource
              : undefined);
          deps.updateTrackedRound({
            roundNo: nextRound.roundNo,
            ...(nextRound.cycleNo !== undefined ? { cycleNo: nextRound.cycleNo } : {}),
            ...(preservedRates !== undefined ? { chinchiroRates: preservedRates } : {}),
            ...(preservedHistorySource !== undefined
              ? { chinchiroHistorySource: preservedHistorySource }
              : {}),
            round: { gameType: "chinchiro", state: nextRound.state },
            chinchiroRolls: appendRoll(nextRound.roundNo, eventSummary),
          });
          deps.setLastEventText(
            `${eventSummary.actorDisplayName} の出目：[${eventSummary.dice.join("・")}]`,
          );
        },
      },
      broadcastPort: createRoomChannelChinchiroBroadcastPort(() => deps.channelRef.current),
      settlementPort: createSupabaseChinchiroSettlementPort({
        repository: deps.repository,
        runSerializedSettlement: deps.runSerializedSettlement,
        refreshAfterSettlement: async (targetRoundNo) => {
          await deps.refreshUntilSettledSynced(targetRoundNo);
        },
      }),
      errorPort: {
        onBroadcastError(message) {
          deps.setError(message);
        },
        onSettlementError(message) {
          deps.setError(message);
        },
      },
      rollDice: deps.rollDice,
    });

  const executeEnsureSettlement = async (
    ensureSettlement: NonNullable<OnlineChinchiroService["ensureSettlementPersisted"]>,
    input: {
      readonly targetRoundNo: number;
      readonly pendingSettlement?: OnlineChinchiroPendingSettlementInput | null;
    },
  ): Promise<EnsureOnlineChinchiroSettlementResult> => {
    const unverifiedTarget =
      isUnverifiedSettledChinchiroTarget(
        deps.trackedRoundRef.current,
        deps.snapshotRef.current,
        input.targetRoundNo,
        deps.isHostRef.current,
      ) && input.pendingSettlement?.roundNo !== input.targetRoundNo;
    if (unverifiedTarget) {
      if (input.pendingSettlement) {
        const pendingResult = await ensureSettlement({
          sessionId: deps.sessionId,
          targetRoundNo: input.pendingSettlement.roundNo,
          pendingSettlement: input.pendingSettlement,
        });
        if (!pendingResult.persisted) return pendingResult;
      }
      return {
        persisted: false,
        reason: "UNVERIFIED_HISTORY",
        message: "未検証の同期履歴を含む局は自動精算できません",
      };
    }
    return ensureSettlement({
      sessionId: deps.sessionId,
      targetRoundNo: input.targetRoundNo,
      pendingSettlement: input.pendingSettlement,
    });
  };

  return {
    service,
    async requestMyRoll(attemptKey) {
      const selfId = deps.selfParticipantIdRef.current;
      if (!selfId) return null;
      const parsed = parseChinchiroRollAttemptKey(attemptKey);
      if (!parsed || formatChinchiroRollAttemptKey(parsed) !== attemptKey) return null;
      try {
        const result = await service.requestRoll({
          sessionId: deps.sessionId,
          roundNo: parsed.roundNo,
          actorParticipantId: selfId,
          rollIndex: parsed.rollIndex,
          attemptKey,
        });
        if (!result.accepted) return null;
        return {
          rollId: result.resolution.rollId,
          attemptKey: result.resolution.attemptKey,
          dice: result.resolution.dice,
          hand: result.resolution.hand,
        };
      } catch (err: unknown) {
        deps.setError(err instanceof Error ? err.message : "抽選リクエストに失敗しました");
        return null;
      }
    },
    async commitMyRoll(attemptKey, rollId) {
      const selfId = deps.selfParticipantIdRef.current;
      if (!selfId) return false;
      try {
        const result = await service.commitRoll({
          sessionId: deps.sessionId,
          actorParticipantId: selfId,
          attemptKey,
          rollId,
        });
        if (result.accepted && usesExternalService) {
          applyResolutionToUi(result.resolution);
        }
        return result.accepted;
      } catch (err: unknown) {
        deps.setError(err instanceof Error ? err.message : "出目の確定に失敗しました");
        return false;
      }
    },
    async applyRemoteRoll(event) {
      try {
        const result = await service.applyRemoteRoll(event);
        const current = deps.trackedRoundRef.current;
        if (
          !result.accepted &&
          current?.round.gameType === "chinchiro" &&
          shouldRequestChinchiroSyncOnRejectedRoll({
            rejectReason: result.reason,
            attemptRoundNo: event.roundNo,
            currentRoundNo: current.roundNo,
            actorParticipantId: event.actorParticipantId,
            selfParticipantId: deps.selfParticipantIdRef.current,
          })
        ) {
          deps.requestStateSync(current.roundNo);
        }
        if (result.accepted && usesExternalService) {
          applyResolutionToUi(result.resolution);
        }
        return result.accepted;
      } catch (err: unknown) {
        deps.setError(err instanceof Error ? err.message : "リモート出目の反映に失敗しました");
        return false;
      }
    },
    applyStateSync(payload) {
      const snapshot = deps.snapshotRef.current;
      if (
        snapshot?.session.status !== "playing" ||
        snapshot.session.settings.gameType !== "chinchiro" ||
        snapshot.roundCount >= payload.roundNo
      ) {
        return false;
      }
      const synced = applyOnlineChinchiroStateSync(deps.trackedRoundRef.current, payload);
      if (!synced) return false;
      service.resetPending();
      deps.updateTrackedRound(synced);
      return true;
    },
    async ensureRoundSettlementPersisted(input) {
      const ensureSettlement = service.ensureSettlementPersisted;
      if (!ensureSettlement) {
        const message =
          "外部サービスがホスト遷移・復旧時の精算確認に未対応のため、旧経路への保存を遮断しました";
        deps.setError(message);
        return { persisted: false, reason: "SETTLEMENT_UNSUPPORTED", message };
      }
      try {
        const result = await executeEnsureSettlement(ensureSettlement, input);
        if (!result.persisted && result.message) {
          deps.setError(result.message);
        }
        return result;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "精算の保存に失敗しました";
        deps.setError(message);
        return { persisted: false, reason: "PERSIST_FAILED", message };
      }
    },
    resetPending() {
      service.resetPending();
    },
  };
}
