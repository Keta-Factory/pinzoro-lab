import {
  type MutableRefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import type { QueuedBlackjackAction } from "@/domain/session/onlineBlackjackQueue";
import type { PendingOnlineRoundStart } from "@/domain/session/onlineRoundStartEvent";
import { createOnlineHostActionCore } from "@/features/online/onlineHostActionCore";
import type { ChinchiroHostSettlementAuthority } from "@/features/online/onlineHostSettlement";
import {
  type RoomSnapshot,
  supabaseSessionRepository,
} from "@/infrastructure/db/sessionRepository";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

interface UseOnlineHostActionsInput {
  readonly sessionId: string;
  readonly isHostRef: MutableRefObject<boolean>;
  readonly channelRef: MutableRefObject<RoomChannel | null>;
  readonly snapshotRef: MutableRefObject<RoomSnapshot | null>;
  readonly trackedRoundRef: MutableRefObject<TrackedActiveRound | null>;
  readonly pendingStartRef: MutableRefObject<PendingOnlineRoundStart | null>;
  readonly pendingBlackjackActionsRef: MutableRefObject<readonly QueuedBlackjackAction[]>;
  readonly isTransitioningRef: MutableRefObject<boolean>;
  readonly settleIfHostRef: MutableRefObject<
    (tracked: TrackedActiveRound, snap: RoomSnapshot) => void
  >;
  readonly refresh: () => Promise<RoomSnapshot | null>;
  readonly updateSnapshot: (nextSnapshot: RoomSnapshot | null) => void;
  readonly updateTrackedRound: (nextRound: TrackedActiveRound | null) => void;
  readonly setLastEventText: (text: string) => void;
  readonly setError: (message: string | null) => void;
  readonly ensureChinchiroSettlementPersisted?: ChinchiroHostSettlementAuthority;
}

export function useOnlineHostActions(input: UseOnlineHostActionsInput) {
  const {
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
  } = input;

  const [isSettling, setIsSettling] = useState(false);
  const [isMutating, setIsMutating] = useState(false);

  const hostMutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeHostMutationsRef = useRef(0);
  const settlingRoundNoRef = useRef<number | null>(null);

  const enqueueHostMutation = useCallback(<T>(task: () => Promise<T>): Promise<T> => {
    const run = hostMutationQueueRef.current.then(task, task);
    hostMutationQueueRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }, []);

  const runHostMutation = useCallback(
    async (task: () => Promise<void>, fallbackMessage: string) => {
      activeHostMutationsRef.current += 1;
      setIsMutating(true);
      try {
        await enqueueHostMutation(async () => {
          try {
            await task();
          } catch (err: unknown) {
            setError(err instanceof Error ? err.message : fallbackMessage);
          }
        });
      } finally {
        activeHostMutationsRef.current -= 1;
        if (activeHostMutationsRef.current === 0) {
          setIsMutating(false);
        }
      }
    },
    [enqueueHostMutation, setError],
  );

  const actions = useMemo(
    () =>
      createOnlineHostActionCore({
        sessionId,
        isHostRef,
        channelRef,
        snapshotRef,
        trackedRoundRef,
        pendingStartRef,
        pendingBlackjackActionsRef,
        isTransitioningRef,
        settlingRoundNoRef,
        setIsSettling,
        enqueueHostMutation,
        runHostMutation,
        refresh,
        updateSnapshot,
        updateTrackedRound,
        setLastEventText,
        setError,
        repository: supabaseSessionRepository,
        ensureChinchiroSettlementPersisted,
      }),
    [
      sessionId,
      isHostRef,
      channelRef,
      snapshotRef,
      trackedRoundRef,
      pendingStartRef,
      pendingBlackjackActionsRef,
      isTransitioningRef,
      enqueueHostMutation,
      runHostMutation,
      refresh,
      updateSnapshot,
      updateTrackedRound,
      setLastEventText,
      setError,
      ensureChinchiroSettlementPersisted,
    ],
  );

  useLayoutEffect(() => {
    settleIfHostRef.current = actions.settleIfHost;
  }, [actions.settleIfHost, settleIfHostRef]);

  return {
    isSettling,
    isMutating,
    ...actions,
  };
}
