import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActiveRound } from "@/domain/games/activeRound";
import type { BlackjackAction, BlackjackActionAttempt } from "@/domain/games/blackjack/roundState";
import { getGameCatalogEntry } from "@/domain/games/catalog.data";
import {
  areChinchiroHandRateSettingsEqual,
  type ChinchiroHandRateSetting,
} from "@/domain/games/chinchiro/gameSettings";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import type { OnlineTurnBannerGateStatus } from "@/domain/games/chinchiro/onlineTurnBannerGate";
import {
  drainPendingBlackjackActions,
  enqueuePendingBlackjackAction,
  prunePendingBlackjackActions,
  type QueuedBlackjackAction,
  shouldBufferPendingBlackjackAction,
} from "@/domain/session/onlineBlackjackQueue";
import {
  applyOnlineRoundStartEvent,
  type PendingOnlineRoundStart,
  reconcilePendingStartOnSnapshot,
} from "@/domain/session/onlineRoundStartEvent";
import {
  applyOnlineBlackjackActionEvent,
  reconcileTrackedRoundWithSnapshot,
  resolveSubmittedBlackjackAttempt,
} from "@/domain/session/onlineRoundSync";
import type { ParticipantTableStatus, RoundLineup } from "@/domain/session/participation";
import type { GameType } from "@/domain/session/session";
import { useAuth } from "@/features/auth/AuthContext";
import type { AuthoritativeChinchiroRoll } from "@/features/games/chinchiro/renderers/types";
import {
  createOnlineChinchiroRoomBridge,
  type OnlineChinchiroRoomBridge,
} from "@/features/online/onlineChinchiroRoomAdapter";
import {
  formatBlackjackActionEventText,
  needsShortageSpectatorsSyncOnStart,
} from "@/features/online/onlineRoomHelpers";
import {
  deriveRoomViewState,
  type OnlineRoundBlock,
  toSnapshotSyncFields,
} from "@/features/online/onlineRoomViewState";
import { useOnlineChinchiroTurnSync } from "@/features/online/useOnlineChinchiroTurnSync";
import { useOnlineHostActions } from "@/features/online/useOnlineHostActions";
import type { ParticipantRecord, RoomEvent } from "@/infrastructure/db/mappers";
import {
  type RoomSnapshot,
  supabaseSessionRepository,
} from "@/infrastructure/db/sessionRepository";
import { type RoomChannel, subscribeOnlineRoom } from "@/infrastructure/realtime/roomChannel";

interface OnlineRoomSessionState {
  readonly snapshot: RoomSnapshot | null;
  readonly activeRound: ActiveRound | null;
  readonly activeRoundNo: number | undefined;
  readonly activeChinchiroRates: ChinchiroHandRateSetting | null;
  readonly currentGameType: GameType;
  readonly lastEventText: string;
  readonly error: string | null;
  readonly isHost: boolean;
  readonly isSettled: boolean;
  readonly isSettling: boolean;
  readonly isMutating: boolean;
  readonly isMyTurn: boolean;
  readonly activePlayerId: string | null;
  readonly activePlayer: ParticipantRecord | undefined;
  readonly rollAttemptKey: string | undefined;
  readonly cycleNo: number;
  readonly roundBlock: OnlineRoundBlock | null;
  readonly selfParticipant: ParticipantRecord | undefined;
  readonly selfTableStatus: ParticipantTableStatus | null;
  readonly selfNextRoundBetShortage: boolean;
  readonly activeLineup: Pick<RoundLineup, "parentId" | "childIds"> | null;
  readonly shortageParticipantIds: readonly string[];
  readonly shortageSpectatorIds: readonly string[];
  readonly turnBannerGateStatus: OnlineTurnBannerGateStatus;
  acknowledgeTurnBanner(turnKey: string): void;
  startGame(): Promise<void>;
  nextRound(): Promise<void>;
  continueWithShortageSpectators(): Promise<void>;
  switchGame(gameType: GameType): Promise<void>;
  updateChinchiroRates(chinchiroRates: ChinchiroHandRateSetting): Promise<boolean>;
  requestChinchiroRoll(attemptKey: string): Promise<AuthoritativeChinchiroRoll | null>;
  commitChinchiroRoll(attemptKey: string, rollId: string): Promise<boolean>;
  submitBlackjackAction(action: BlackjackAction): boolean;
  addChips(participantId: string, amount: number): Promise<void>;
  finishGame(): Promise<void>;
}

export function useOnlineRoomSession(sessionId: string): OnlineRoomSessionState {
  const { user } = useAuth();
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [trackedRound, setTrackedRound] = useState<TrackedActiveRound | null>(null);
  const [lastEventText, setLastEventText] = useState<string>("ルーム待機中");
  const [error, setError] = useState<string | null>(null);

  const channelRef = useRef<RoomChannel | null>(null);
  const isChannelSubscribedRef = useRef(false);
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  const trackedRoundRef = useRef<TrackedActiveRound | null>(null);
  const refreshSeqRef = useRef(0);
  const latestRefreshRef = useRef<{
    readonly seq: number;
    readonly promise: Promise<RoomSnapshot | null>;
  } | null>(null);
  const pendingStartRef = useRef<PendingOnlineRoundStart | null>(null);
  const pendingBlackjackActionsRef = useRef<readonly QueuedBlackjackAction[]>([]);
  const isTransitioningRef = useRef(false);
  const isHostRef = useRef(false);
  const selfParticipantIdRef = useRef<string | undefined>(undefined);
  const settleIfHostRef = useRef<(tracked: TrackedActiveRound, snap: RoomSnapshot) => void>(
    () => undefined,
  );
  const chinchiroBridgeRef = useRef<OnlineChinchiroRoomBridge | null>(null);

  const isHost = Boolean(user && snapshot && user.id === snapshot.session.hostUserId);
  const view = deriveRoomViewState(snapshot, trackedRound, user?.id);
  const selfParticipantId = view.selfParticipant?.id;

  useLayoutEffect(() => {
    isHostRef.current = isHost;
    selfParticipantIdRef.current = selfParticipantId;
  }, [isHost, selfParticipantId]);

  const applySnapshotState = useCallback((nextSnapshot: RoomSnapshot | null) => {
    snapshotRef.current = nextSnapshot;
    setSnapshot(nextSnapshot);
  }, []);

  const updateSnapshot = useCallback(
    (nextSnapshot: RoomSnapshot | null) => {
      refreshSeqRef.current += 1;
      latestRefreshRef.current = null;
      applySnapshotState(nextSnapshot);
    },
    [applySnapshotState],
  );

  const broadcastFireAndForget = useCallback((event: RoomEvent, fallbackMessage: string) => {
    void channelRef.current?.broadcast(event).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : fallbackMessage);
    });
  }, []);

  const turnSync = useOnlineChinchiroTurnSync({
    sessionId,
    isChannelSubscribedRef,
    snapshotRef,
    trackedRoundRef,
    trackedRound,
    selfParticipantId,
    userId: user?.id,
    broadcastFireAndForget,
  });

  const updateTrackedRound = useCallback(
    (nextRound: TrackedActiveRound | null) => {
      const prevRound = trackedRoundRef.current;
      trackedRoundRef.current = nextRound;
      setTrackedRound(nextRound);
      const lineupChanged =
        prevRound?.round.gameType === "chinchiro" &&
        nextRound?.round.gameType === "chinchiro" &&
        (prevRound.round.state.parentId !== nextRound.round.state.parentId ||
          prevRound.round.state.childIds.length !== nextRound.round.state.childIds.length ||
          prevRound.round.state.childIds.some(
            (id, index) => id !== nextRound.round.state.childIds[index],
          ));
      const ratesChanged =
        prevRound?.round.gameType === "chinchiro" &&
        nextRound?.round.gameType === "chinchiro" &&
        !areChinchiroHandRateSettingsEqual(prevRound.chinchiroRates, nextRound.chinchiroRates);
      if (
        nextRound === null ||
        nextRound.round.gameType !== "chinchiro" ||
        (prevRound !== null && prevRound.roundNo !== nextRound.roundNo) ||
        lineupChanged ||
        ratesChanged
      ) {
        chinchiroBridgeRef.current?.resetPending();
      }
      turnSync.syncTurnBannerGateForRound(nextRound);
    },
    [turnSync.syncTurnBannerGateForRound],
  );

  const applyDrainedBlackjackState = useCallback(
    (
      nextTracked: TrackedActiveRound | null,
      currentSnap: RoomSnapshot | null,
    ): TrackedActiveRound | null => {
      if (currentSnap) {
        pendingBlackjackActionsRef.current = prunePendingBlackjackActions(
          pendingBlackjackActionsRef.current,
          currentSnap.roundCount,
          nextTracked?.round.gameType === "blackjack"
            ? { roundNo: nextTracked.roundNo, dealVersion: nextTracked.dealVersion ?? 1 }
            : undefined,
        );
      }
      if (nextTracked?.round.gameType !== "blackjack") {
        updateTrackedRound(nextTracked);
        return nextTracked;
      }

      const drained = drainPendingBlackjackActions(nextTracked, pendingBlackjackActionsRef.current);
      pendingBlackjackActionsRef.current = drained.remainingQueue;
      const finalTracked = drained.trackedRound ?? nextTracked;
      updateTrackedRound(finalTracked);

      const lastDrained = drained.appliedActions[drained.appliedActions.length - 1];
      if (lastDrained && currentSnap) {
        setLastEventText(
          formatBlackjackActionEventText(
            currentSnap.participants,
            lastDrained.actorParticipantId,
            lastDrained.action,
          ),
        );
        settleIfHostRef.current(finalTracked, currentSnap);
      }
      return finalTracked;
    },
    [updateTrackedRound],
  );

  const commitLoadedSnapshot = useCallback(
    (next: RoomSnapshot): RoomSnapshot => {
      const prevTracked = trackedRoundRef.current;
      applySnapshotState(next);
      if (next.session.status === "finished") {
        pendingStartRef.current = null;
        pendingBlackjackActionsRef.current = [];
        updateTrackedRound(null);
        setError(null);
        return next;
      }
      const syncFields = toSnapshotSyncFields(next);
      const reconciled = reconcileTrackedRoundWithSnapshot(prevTracked, syncFields);
      const { trackedRound: nextTracked, nextPending } = reconcilePendingStartOnSnapshot(
        reconciled,
        syncFields,
        pendingStartRef.current,
      );
      pendingStartRef.current = nextPending;
      applyDrainedBlackjackState(nextTracked, next);
      if (
        isChannelSubscribedRef.current &&
        nextTracked?.round.gameType === "chinchiro" &&
        nextTracked.round.state.phase !== "SETTLED" &&
        (prevTracked?.round.gameType !== "chinchiro" ||
          prevTracked.roundNo !== nextTracked.roundNo) &&
        (nextTracked.chinchiroRolls?.length ?? 0) === 0
      ) {
        turnSync.requestChinchiroStateSync(nextTracked.roundNo);
      }
      setError(null);
      return next;
    },
    [
      applyDrainedBlackjackState,
      applySnapshotState,
      turnSync.requestChinchiroStateSync,
      updateTrackedRound,
    ],
  );

  const awaitSupersededRefresh = useCallback((seq: number): Promise<RoomSnapshot | null> => {
    const latest = latestRefreshRef.current;
    return latest && latest.seq > seq ? latest.promise : Promise.resolve(snapshotRef.current);
  }, []);

  const refresh = useCallback(async (): Promise<RoomSnapshot | null> => {
    if (!sessionId) {
      setError("無効なルームIDです");
      return null;
    }
    const seq = refreshSeqRef.current + 1;
    refreshSeqRef.current = seq;
    const run = (async (): Promise<RoomSnapshot | null> => {
      try {
        const next = await supabaseSessionRepository.loadRoomSnapshot(sessionId);
        if (seq !== refreshSeqRef.current) return awaitSupersededRefresh(seq);
        return commitLoadedSnapshot(next);
      } catch (err: unknown) {
        if (seq !== refreshSeqRef.current) return awaitSupersededRefresh(seq);
        setError(err instanceof Error ? err.message : "ルーム情報の取得に失敗しました");
        return null;
      }
    })();
    latestRefreshRef.current = { seq, promise: run };
    return run;
  }, [awaitSupersededRefresh, commitLoadedSnapshot, sessionId]);

  const ensureChinchiroSettlementPersisted = useCallback(
    async (input: {
      readonly targetRoundNo: number;
      readonly pendingSettlement?: {
        readonly sessionId: string;
        readonly roundNo: number;
        readonly cycleNo: number;
        readonly parentParticipantId: string;
        readonly chipDeltas: Readonly<Record<string, number>>;
      } | null;
    }) => {
      const bridge = chinchiroBridgeRef.current;
      if (!bridge) {
        return {
          persisted: false,
          message: "オンラインチンチロの精算管理が未初期化のため保存を遮断しました",
        };
      }
      return bridge.ensureRoundSettlementPersisted(input);
    },
    [],
  );

  const hostActions = useOnlineHostActions({
    sessionId,
    isHostRef,
    channelRef,
    snapshotRef,
    trackedRoundRef,
    pendingStartRef,
    pendingBlackjackActionsRef,
    isTransitioningRef,
    settleIfHostRef,
    refresh,
    updateSnapshot,
    updateTrackedRound,
    setLastEventText,
    setError,
    ensureChinchiroSettlementPersisted,
  });

  const chinchiroBridge = useMemo(
    () =>
      createOnlineChinchiroRoomBridge({
        sessionId,
        isHostRef,
        isTransitioningRef,
        selfParticipantIdRef,
        channelRef,
        snapshotRef,
        trackedRoundRef,
        turnBannerGateRef: turnSync.turnBannerGateRef,
        requestStateSync: turnSync.requestChinchiroStateSync,
        updateTrackedRound,
        setLastEventText,
        setError,
        repository: supabaseSessionRepository,
        runSerializedSettlement: hostActions.runSerializedSettlement,
        refreshUntilSettledSynced: hostActions.refreshUntilSettledSynced,
      }),
    [
      turnSync.turnBannerGateRef,
      turnSync.requestChinchiroStateSync,
      hostActions.refreshUntilSettledSynced,
      hostActions.runSerializedSettlement,
      sessionId,
      updateTrackedRound,
    ],
  );

  useLayoutEffect(() => {
    chinchiroBridgeRef.current = chinchiroBridge;
  }, [chinchiroBridge]);

  const bufferRejectedBlackjackAction = useCallback(
    (
      action: BlackjackAction,
      attempt: BlackjackActionAttempt,
      rejectReason: Extract<
        ReturnType<typeof applyOnlineBlackjackActionEvent>,
        { readonly accepted: false }
      >["reason"],
      currentSnap: RoomSnapshot | null,
    ) => {
      if (attempt.roundNo === undefined || attempt.actionIndex === undefined) return;
      const shouldBuffer = shouldBufferPendingBlackjackAction({
        trackedRound: trackedRoundRef.current,
        snapshotRoundCount: currentSnap?.roundCount ?? 0,
        pendingStart: pendingStartRef.current,
        attempt,
        rejectReason,
      });
      if (!shouldBuffer) return;

      pendingBlackjackActionsRef.current = enqueuePendingBlackjackAction(
        pendingBlackjackActionsRef.current,
        {
          roundNo: attempt.roundNo,
          actionIndex: attempt.actionIndex,
          actorParticipantId: attempt.actorParticipantId,
          action,
          ...(attempt.dealVersion !== undefined ? { dealVersion: attempt.dealVersion } : {}),
        },
      );
    },
    [],
  );

  const applySyncedBlackjackAction = useCallback(
    (action: BlackjackAction, attempt: BlackjackActionAttempt): boolean => {
      const currentSnap = snapshotRef.current;
      const verified = applyOnlineBlackjackActionEvent(trackedRoundRef.current, action, attempt);
      if (!verified.accepted) {
        bufferRejectedBlackjackAction(action, attempt, verified.reason, currentSnap);
        return false;
      }

      if (!currentSnap) return false;
      const drained = drainPendingBlackjackActions(
        verified.trackedRound,
        pendingBlackjackActionsRef.current,
      );
      pendingBlackjackActionsRef.current = drained.remainingQueue;
      const finalTracked = drained.trackedRound ?? verified.trackedRound;
      updateTrackedRound(finalTracked);
      const lastDrained = drained.appliedActions[drained.appliedActions.length - 1];
      setLastEventText(
        formatBlackjackActionEventText(
          currentSnap.participants,
          lastDrained?.actorParticipantId ?? attempt.actorParticipantId,
          lastDrained?.action ?? action,
        ),
      );
      hostActions.settleIfHost(finalTracked, currentSnap);
      return true;
    },
    [bufferRejectedBlackjackAction, hostActions.settleIfHost, updateTrackedRound],
  );

  const handleRoundStartEvent = useCallback(
    (event: PendingOnlineRoundStart) => {
      const currentSnap = snapshotRef.current;
      const result = applyOnlineRoundStartEvent({
        currentTracked: trackedRoundRef.current,
        snapshot: currentSnap ? toSnapshotSyncFields(currentSnap) : null,
        event,
        currentPending: pendingStartRef.current,
      });
      if (result.action === "ignore") return;

      setLastEventText(
        event.type === "BLACKJACK_ROUND_STARTED"
          ? `${event.cycleNo}周目・${event.roundNo}局目 ブラックジャック配札完了！`
          : `${event.cycleNo}周目・${event.roundNo}局目 スタート！`,
      );
      if (result.action === "apply") {
        pendingStartRef.current = null;
        applyDrainedBlackjackState(result.trackedRound, currentSnap);
        if (needsShortageSpectatorsSyncOnStart(currentSnap, result.trackedRound)) {
          void refresh();
        }
        return;
      }
      pendingStartRef.current = result.pending;
      if (result.clearTracked) updateTrackedRound(null);
      void refresh();
    },
    [applyDrainedBlackjackState, refresh, updateTrackedRound],
  );

  useEffect(() => {
    void refresh();
    if (!sessionId) return;
    isChannelSubscribedRef.current = false;
    const channel = subscribeOnlineRoom(sessionId, {
      onEvent(event: RoomEvent) {
        switch (event.type) {
          case "ROLL_COMPLETED":
            void chinchiroBridge.applyRemoteRoll({
              actorParticipantId: event.actorParticipantId,
              dice: event.dice,
              roundNo: event.roundNo,
              rollIndex: event.rollIndex,
            });
            return;
          case "BLACKJACK_ACTION":
            applySyncedBlackjackAction(event.action, {
              actorParticipantId: event.actorParticipantId,
              roundNo: event.roundNo,
              actionIndex: event.actionIndex,
              dealVersion: event.dealVersion,
            });
            return;
          case "BLACKJACK_ROUND_STARTED":
          case "NEXT_ROUND_STARTED":
            handleRoundStartEvent(event);
            return;
          case "GAME_CHANGED":
            setLastEventText(
              `ゲームを「${getGameCatalogEntry(event.gameType).shortLabel}」に切り替えました`,
            );
            pendingStartRef.current = null;
            pendingBlackjackActionsRef.current = [];
            updateTrackedRound(null);
            void refresh();
            return;
          case "ROUND_SETTLED":
            setLastEventText(`${event.cycleNo}周目・${event.roundNo}局目が精算されました`);
            void refresh();
            return;
          case "CHIPS_ADDED":
            setLastEventText(`+${event.amount} チップ追加`);
            void refresh();
            return;
          case "CHINCHIRO_SETTINGS_UPDATED":
            setLastEventText(
              snapshotRef.current?.session.status === "playing"
                ? "チンチロ設定が更新されました（次の局から全員に適用）"
                : "チンチロ設定が更新されました",
            );
            void refresh();
            return;
          case "TURN_BANNER_ACK":
            turnSync.applyTurnBannerAck(event.turnKey, event.participantId, event.isReply);
            return;
          case "CHINCHIRO_SYNC_REQUEST":
            turnSync.handleChinchiroSyncRequest(event.roundNo, event.requesterParticipantId);
            return;
          case "CHINCHIRO_STATE_SYNC":
            chinchiroBridge.applyStateSync(event);
            return;
        }
      },
      onDatabaseChange() {
        void refresh();
      },
      onSubscribed() {
        if (isChannelSubscribedRef.current || snapshotRef.current) void refresh();
        isChannelSubscribedRef.current = true;
        const current = trackedRoundRef.current;
        if (current?.round.gameType === "chinchiro" && current.round.state.phase !== "SETTLED") {
          turnSync.requestChinchiroStateSync(current.roundNo, "subscribed");
        }
      },
    });
    channelRef.current = channel;
    return () => {
      isChannelSubscribedRef.current = false;
      channel.unsubscribe();
      channelRef.current = null;
    };
  }, [
    sessionId,
    refresh,
    chinchiroBridge,
    applySyncedBlackjackAction,
    turnSync.applyTurnBannerAck,
    turnSync.handleChinchiroSyncRequest,
    turnSync.requestChinchiroStateSync,
    handleRoundStartEvent,
    updateTrackedRound,
  ]);

  const requestChinchiroRoll = useCallback(
    (attemptKey: string): Promise<AuthoritativeChinchiroRoll | null> =>
      chinchiroBridge.requestMyRoll(attemptKey),
    [chinchiroBridge],
  );

  const commitChinchiroRoll = useCallback(
    (attemptKey: string, rollId: string): Promise<boolean> =>
      chinchiroBridge.commitMyRoll(attemptKey, rollId),
    [chinchiroBridge],
  );

  const submitBlackjackAction = useCallback(
    (action: BlackjackAction): boolean => {
      if (isTransitioningRef.current || !view.selfParticipant) return false;
      const attempt = resolveSubmittedBlackjackAttempt({
        selfParticipantId: view.selfParticipant.id,
        trackedRound: trackedRoundRef.current,
      });
      if (!attempt || !applySyncedBlackjackAction(action, attempt)) return false;

      broadcastFireAndForget(
        {
          type: "BLACKJACK_ACTION",
          actorParticipantId: attempt.actorParticipantId,
          action,
          roundNo: attempt.roundNo,
          actionIndex: attempt.actionIndex,
          ...(attempt.dealVersion !== undefined ? { dealVersion: attempt.dealVersion } : {}),
        },
        "アクションの送信に失敗しました",
      );
      return true;
    },
    [view.selfParticipant, applySyncedBlackjackAction, broadcastFireAndForget],
  );

  return {
    snapshot,
    ...view,
    lastEventText,
    error,
    isHost,
    isSettling: hostActions.isSettling,
    isMutating: hostActions.isMutating,
    turnBannerGateStatus: turnSync.turnBannerGateStatus,
    acknowledgeTurnBanner: turnSync.acknowledgeTurnBanner,
    startGame: hostActions.startGame,
    nextRound: hostActions.nextRound,
    continueWithShortageSpectators: hostActions.continueWithShortageSpectators,
    switchGame: hostActions.switchGame,
    updateChinchiroRates: hostActions.updateChinchiroRates,
    requestChinchiroRoll,
    commitChinchiroRoll,
    submitBlackjackAction,
    addChips: hostActions.addChips,
    finishGame: hostActions.finishGame,
  };
}
