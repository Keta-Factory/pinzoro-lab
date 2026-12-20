import {
  type MutableRefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  buildOnlineChinchiroStateSyncPayload,
  resolveActiveChinchiroTurnMeta,
  resolveChinchiroSyncRequestReplies,
  resolveTurnBannerAckSyncAction,
} from "@/domain/games/chinchiro/onlineChinchiroSync";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  createInitialOnlineTurnBannerGateState,
  hasRecordedOnlineTurnBannerAck,
  type OnlineTurnBannerGateState,
  type OnlineTurnBannerGateStatus,
  recordOnlineTurnBannerAck,
  resolveOnlineTurnBannerGateStatus,
  shouldReplyToOnlineTurnBannerAck,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import type { RoomEvent } from "@/infrastructure/db/mappers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";

const TURN_BANNER_ACK_RETRY_MS = 3000;

interface UseOnlineChinchiroTurnSyncInput {
  readonly sessionId: string;
  readonly isChannelSubscribedRef: MutableRefObject<boolean>;
  readonly snapshotRef: MutableRefObject<RoomSnapshot | null>;
  readonly trackedRoundRef: MutableRefObject<TrackedActiveRound | null>;
  readonly trackedRound: TrackedActiveRound | null;
  readonly selfParticipantId: string | undefined;
  readonly userId: string | undefined;
  readonly broadcastFireAndForget: (event: RoomEvent, fallbackMessage: string) => void;
}

export interface OnlineChinchiroTurnSyncController {
  readonly turnBannerGateStatus: OnlineTurnBannerGateStatus;
  readonly syncTurnBannerGateForRound: (nextRound: TrackedActiveRound | null) => void;
  readonly applyTurnBannerAck: (turnKey: string, participantId: string, isReply?: boolean) => void;
  readonly acknowledgeTurnBanner: (turnKey: string) => void;
  readonly requestChinchiroStateSync: (roundNo: number, reason?: "subscribed") => void;
  readonly handleChinchiroSyncRequest: (roundNo: number, requesterParticipantId: string) => void;
  readonly turnBannerGateRef: { readonly current: OnlineTurnBannerGateState };
}

export function useOnlineChinchiroTurnSync({
  sessionId,
  isChannelSubscribedRef,
  snapshotRef,
  trackedRoundRef,
  trackedRound,
  selfParticipantId,
  userId,
  broadcastFireAndForget,
}: UseOnlineChinchiroTurnSyncInput): OnlineChinchiroTurnSyncController {
  const [turnBannerGate, setTurnBannerGate] = useState<OnlineTurnBannerGateState>(() =>
    createInitialOnlineTurnBannerGateState(),
  );
  const turnBannerGateRef = useRef<OnlineTurnBannerGateState>(turnBannerGate);
  const selfParticipantIdRef = useRef<string | undefined>(selfParticipantId);
  const userIdRef = useRef<string | undefined>(userId);
  const lastSyncRequestRef = useRef<{ readonly roundNo: number; readonly atMs: number } | null>(
    null,
  );
  const pendingSelfAckTurnKeyRef = useRef<string | null>(null);
  const hasRequestedSyncForSessionRef = useRef(false);

  useLayoutEffect(() => {
    selfParticipantIdRef.current = selfParticipantId;
    userIdRef.current = userId;
  }, [selfParticipantId, userId]);

  const resolveSelfParticipantId = useCallback((): string | undefined => {
    if (selfParticipantIdRef.current) return selfParticipantIdRef.current;
    const currentUserId = userIdRef.current;
    if (!currentUserId) return undefined;
    return snapshotRef.current?.participants.find((p) => p.userId === currentUserId)?.id;
  }, [snapshotRef]);

  const updateTurnBannerGate = useCallback((nextGate: OnlineTurnBannerGateState) => {
    if (nextGate === turnBannerGateRef.current) return;
    turnBannerGateRef.current = nextGate;
    setTurnBannerGate(nextGate);
  }, []);

  useEffect(() => {
    void sessionId;
    lastSyncRequestRef.current = null;
    pendingSelfAckTurnKeyRef.current = null;
    hasRequestedSyncForSessionRef.current = false;
    const initial = createInitialOnlineTurnBannerGateState();
    turnBannerGateRef.current = initial;
    setTurnBannerGate(initial);
  }, [sessionId]);

  const syncTurnBannerGateForRound = useCallback(
    (nextRound: TrackedActiveRound | null) => {
      const { turnKey, requiredParticipantIds } = resolveActiveChinchiroTurnMeta(nextRound);
      updateTurnBannerGate(
        syncOnlineTurnBannerGate(turnBannerGateRef.current, turnKey, requiredParticipantIds),
      );
    },
    [updateTurnBannerGate],
  );

  const broadcastChinchiroStateSync = useCallback(
    (currentTracked: TrackedActiveRound | null) => {
      const payload = buildOnlineChinchiroStateSyncPayload(currentTracked);
      if (!payload) return;
      broadcastFireAndForget(
        {
          type: "CHINCHIRO_STATE_SYNC",
          roundNo: payload.roundNo,
          parentId: payload.parentId,
          childIds: [...payload.childIds],
          rolls: payload.rolls.map((roll) => ({
            actorParticipantId: roll.actorParticipantId,
            rollIndex: roll.rollIndex,
            dice: [roll.dice[0], roll.dice[1], roll.dice[2]],
          })),
        },
        "局状態の同期送信に失敗しました",
      );
    },
    [broadcastFireAndForget],
  );

  const requestChinchiroStateSync = useCallback(
    (roundNo: number, reason?: "subscribed") => {
      const selfId = resolveSelfParticipantId();
      if (!selfId) return;
      const nowMs = Date.now();
      const last = lastSyncRequestRef.current;
      if (
        reason !== "subscribed" &&
        last &&
        last.roundNo === roundNo &&
        nowMs - last.atMs < TURN_BANNER_ACK_RETRY_MS
      ) {
        return;
      }
      lastSyncRequestRef.current = { roundNo, atMs: nowMs };
      hasRequestedSyncForSessionRef.current = true;
      broadcastFireAndForget(
        { type: "CHINCHIRO_SYNC_REQUEST", roundNo, requesterParticipantId: selfId },
        "局状態の同期要求に失敗しました",
      );
    },
    [broadcastFireAndForget, resolveSelfParticipantId],
  );

  const applyTurnBannerAck = useCallback(
    (turnKey: string, participantId: string, isReply?: boolean) => {
      const currentSnap = snapshotRef.current;
      if (currentSnap && !currentSnap.participants.some((p) => p.id === participantId)) {
        return;
      }
      const currentTracked = trackedRoundRef.current;
      const { turnKey: activeTurnKey, requiredParticipantIds } =
        resolveActiveChinchiroTurnMeta(currentTracked);
      const synced = syncOnlineTurnBannerGate(
        turnBannerGateRef.current,
        activeTurnKey,
        requiredParticipantIds,
      );
      const nextGate = recordOnlineTurnBannerAck(synced, {
        turnKey,
        participantId,
        requiredParticipantIds,
        pendingParticipantLimit: currentSnap?.participants.length,
      });
      updateTurnBannerGate(nextGate);

      const selfId = resolveSelfParticipantId();
      const hasRecordedSelfAck = hasRecordedOnlineTurnBannerAck(nextGate, {
        turnKey: activeTurnKey,
        participantId: selfId,
        requiredParticipantIds,
      });

      if (
        selfId &&
        shouldReplyToOnlineTurnBannerAck({
          activeTurnKey,
          eventTurnKey: turnKey,
          eventParticipantId: participantId,
          eventIsReply: isReply,
          selfParticipantId: selfId,
          hasRecordedSelfAck,
          requiredParticipantIds,
        })
      ) {
        broadcastFireAndForget(
          { type: "TURN_BANNER_ACK", turnKey, participantId: selfId, isReply: true },
          "交代確認の応答送信に失敗しました",
        );
      }

      const syncAction = resolveTurnBannerAckSyncAction({
        trackedRound: currentTracked,
        eventTurnKey: turnKey,
        eventParticipantId: participantId,
        eventIsReply: isReply,
        selfParticipantId: selfId,
      });
      if (syncAction === "send_state") {
        broadcastChinchiroStateSync(currentTracked);
        if (selfId && activeTurnKey !== null && activeTurnKey !== turnKey && hasRecordedSelfAck) {
          broadcastFireAndForget(
            {
              type: "TURN_BANNER_ACK",
              turnKey: activeTurnKey,
              participantId: selfId,
              isReply: true,
            },
            "交代確認の応答送信に失敗しました",
          );
        }
        return;
      }
      if (syncAction === "request_state" && currentTracked?.round.gameType === "chinchiro") {
        requestChinchiroStateSync(currentTracked.roundNo);
      }
    },
    [
      broadcastChinchiroStateSync,
      broadcastFireAndForget,
      requestChinchiroStateSync,
      resolveSelfParticipantId,
      snapshotRef,
      trackedRoundRef,
      updateTurnBannerGate,
    ],
  );

  const handleChinchiroSyncRequest = useCallback(
    (roundNo: number, requesterParticipantId: string) => {
      const currentTracked = trackedRoundRef.current;
      const currentSnap = snapshotRef.current;
      const selfId = resolveSelfParticipantId();
      if (!currentSnap || !selfId) return;

      const { turnKey: activeTurnKey, requiredParticipantIds } =
        resolveActiveChinchiroTurnMeta(currentTracked);
      const hasRecordedSelfAck = hasRecordedOnlineTurnBannerAck(turnBannerGateRef.current, {
        turnKey: activeTurnKey,
        participantId: selfId,
        requiredParticipantIds,
      });
      const replies = resolveChinchiroSyncRequestReplies({
        trackedRound: currentTracked,
        requestRoundNo: roundNo,
        requesterParticipantId,
        selfParticipantId: selfId,
        roomParticipantIds: currentSnap.participants.map((p) => p.id),
        hasRecordedSelfAck,
      });
      if (replies.sendState) {
        broadcastChinchiroStateSync(currentTracked);
      }
      if (replies.sendTurnBannerAck && activeTurnKey !== null) {
        broadcastFireAndForget(
          { type: "TURN_BANNER_ACK", turnKey: activeTurnKey, participantId: selfId, isReply: true },
          "交代確認の応答送信に失敗しました",
        );
      }
    },
    [
      broadcastChinchiroStateSync,
      broadcastFireAndForget,
      resolveSelfParticipantId,
      snapshotRef,
      trackedRoundRef,
    ],
  );

  const activeTurnMeta = resolveActiveChinchiroTurnMeta(trackedRound);
  const turnBannerGateStatus = resolveOnlineTurnBannerGateStatus(turnBannerGate, {
    turnKey: activeTurnMeta.turnKey,
    requiredParticipantIds: activeTurnMeta.requiredParticipantIds,
    selfParticipantId,
  });

  const acknowledgeTurnBanner = useCallback(
    (turnKey: string) => {
      const selfId = resolveSelfParticipantId();
      if (!selfId) {
        pendingSelfAckTurnKeyRef.current = turnKey;
        return;
      }
      pendingSelfAckTurnKeyRef.current = null;
      applyTurnBannerAck(turnKey, selfId);
      broadcastFireAndForget(
        { type: "TURN_BANNER_ACK", turnKey, participantId: selfId },
        "交代確認の送信に失敗しました",
      );
    },
    [applyTurnBannerAck, broadcastFireAndForget, resolveSelfParticipantId],
  );

  useEffect(() => {
    void trackedRound;
    if (!selfParticipantId) return;
    const pendingTurnKey = pendingSelfAckTurnKeyRef.current;
    if (pendingTurnKey !== null) {
      pendingSelfAckTurnKeyRef.current = null;
      const { turnKey: currentTurnKey } = resolveActiveChinchiroTurnMeta(trackedRoundRef.current);
      if (currentTurnKey === pendingTurnKey) {
        applyTurnBannerAck(pendingTurnKey, selfParticipantId);
        broadcastFireAndForget(
          { type: "TURN_BANNER_ACK", turnKey: pendingTurnKey, participantId: selfParticipantId },
          "交代確認の送信に失敗しました",
        );
      }
    }
    if (isChannelSubscribedRef.current && !hasRequestedSyncForSessionRef.current) {
      const current = trackedRoundRef.current;
      if (current?.round.gameType === "chinchiro" && current.round.state.phase !== "SETTLED") {
        requestChinchiroStateSync(current.roundNo);
      }
    }
  }, [
    applyTurnBannerAck,
    broadcastFireAndForget,
    isChannelSubscribedRef,
    requestChinchiroStateSync,
    selfParticipantId,
    trackedRound,
    trackedRoundRef,
  ]);

  useEffect(() => {
    const pendingTurnKey = turnBannerGateStatus.turnKey;
    if (
      !selfParticipantId ||
      pendingTurnKey === null ||
      !turnBannerGateStatus.selfAcknowledged ||
      turnBannerGateStatus.isReady
    ) {
      return;
    }
    const timer = setInterval(() => {
      broadcastFireAndForget(
        { type: "TURN_BANNER_ACK", turnKey: pendingTurnKey, participantId: selfParticipantId },
        "交代確認の送信に失敗しました",
      );
    }, TURN_BANNER_ACK_RETRY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [
    broadcastFireAndForget,
    selfParticipantId,
    turnBannerGateStatus.isReady,
    turnBannerGateStatus.selfAcknowledged,
    turnBannerGateStatus.turnKey,
  ]);

  return {
    turnBannerGateStatus,
    syncTurnBannerGateForRound,
    applyTurnBannerAck,
    acknowledgeTurnBanner,
    requestChinchiroStateSync,
    handleChinchiroSyncRequest,
    turnBannerGateRef,
  };
}
