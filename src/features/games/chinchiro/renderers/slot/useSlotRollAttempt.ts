import { type MutableRefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import type { SlotSpinState } from "@/domain/games/chinchiro/slotSession";
import { shouldAcceptAuthoritativeRollResult } from "@/features/games/chinchiro/renderers/slot/slotAttemptLifecycle";
import type {
  AuthoritativeRollCommitHandler,
  AuthoritativeRollRequestHandler,
  ChinchiroRendererProps,
  ChinchiroRollCompleteHandler,
} from "@/features/games/chinchiro/renderers/types";

type SlotRollModeHandlers =
  | {
      readonly mode: "local";
      readonly onRollComplete: ChinchiroRollCompleteHandler;
    }
  | {
      readonly mode: "authoritative";
      readonly onRequestRoll: AuthoritativeRollRequestHandler;
      readonly onCommitRoll: AuthoritativeRollCommitHandler;
    };

function resolveSlotRollModeHandlers(props: ChinchiroRendererProps): SlotRollModeHandlers {
  if (props.rollMode === "authoritative") {
    return {
      mode: "authoritative",
      onRequestRoll: props.onRequestRoll,
      onCommitRoll: props.onCommitRoll,
    };
  }
  return {
    mode: "local",
    onRollComplete: props.onRollComplete,
  };
}

export interface UseSlotRollAttemptParams {
  readonly rendererProps: ChinchiroRendererProps;
  readonly spinStateRef: MutableRefObject<SlotSpinState>;
  readonly isFreezeLockedRef: MutableRefObject<boolean>;
  readonly isTurnBannerLockedRef: MutableRefObject<boolean>;
  readonly cutinQueueCountRef: MutableRefObject<number>;
  readonly isMounted: () => boolean;
  readonly onStartSpinWithDice: (predeterminedDice?: DiceRoll, rollId?: string | null) => void;
  readonly onResetUncommittedSpin: () => void;
}

export function useSlotRollAttempt({
  rendererProps,
  spinStateRef,
  isFreezeLockedRef,
  isTurnBannerLockedRef,
  cutinQueueCountRef,
  isMounted,
  onStartSpinWithDice,
  onResetUncommittedSpin,
}: UseSlotRollAttemptParams) {
  const { disabled, rollAttemptKey } = rendererProps;
  const handlers = resolveSlotRollModeHandlers(rendererProps);
  const [isResultCommitted, setIsResultCommitted] = useState(false);
  const [isRequestingRoll, setIsRequestingRoll] = useState(false);
  const [isCommittingRoll, setIsCommittingRoll] = useState(false);

  const resultCommittedRef = useRef(false);
  const isRequestingRollRef = useRef(false);
  const isCommittingRollRef = useRef(false);
  const inFlightAttemptKeyRef = useRef<string | null>(null);
  const inFlightRollIdRef = useRef<string | null>(null);
  const lastCommittedAttemptKeyRef = useRef<string | null>(null);
  const activeRequestKeyRef = useRef<string | null>(null);
  const rollAttemptKeyRef = useRef<string | undefined>(rollAttemptKey);
  const disabledRef = useRef(disabled);
  const requestSeqRef = useRef(0);
  const commitSeqRef = useRef(0);
  const handlersRef = useRef(handlers);
  const callbacksRef = useRef({ onStartSpinWithDice, onResetUncommittedSpin });

  useLayoutEffect(() => {
    handlersRef.current = handlers;
    callbacksRef.current = { onStartSpinWithDice, onResetUncommittedSpin };
  }, [handlers, onResetUncommittedSpin, onStartSpinWithDice]);

  useLayoutEffect(() => {
    disabledRef.current = disabled;
    rollAttemptKeyRef.current = rollAttemptKey;
    if (rollAttemptKey !== lastCommittedAttemptKeyRef.current) {
      lastCommittedAttemptKeyRef.current = null;
    }
    if (activeRequestKeyRef.current !== null && rollAttemptKey !== activeRequestKeyRef.current) {
      requestSeqRef.current += 1;
      activeRequestKeyRef.current = null;
      isRequestingRollRef.current = false;
      setIsRequestingRoll(false);
    }
  }, [disabled, rollAttemptKey]);

  const clearAttemptState = useCallback(() => {
    requestSeqRef.current += 1;
    commitSeqRef.current += 1;
    activeRequestKeyRef.current = null;
    isRequestingRollRef.current = false;
    isCommittingRollRef.current = false;
    setIsRequestingRoll(false);
    setIsCommittingRoll(false);
    inFlightAttemptKeyRef.current = null;
    inFlightRollIdRef.current = null;
    lastCommittedAttemptKeyRef.current = null;
    resultCommittedRef.current = false;
    setIsResultCommitted(false);
  }, []);

  const clearCompletedCommittedFlag = useCallback(() => {
    resultCommittedRef.current = false;
    setIsResultCommitted(false);
  }, []);

  const markSpinStarted = useCallback((rollId?: string | null) => {
    inFlightAttemptKeyRef.current = rollAttemptKeyRef.current ?? null;
    inFlightRollIdRef.current = rollId ?? null;
    resultCommittedRef.current = false;
    setIsResultCommitted(false);
  }, []);

  const markCommitted = useCallback((capturedKey: string | null) => {
    lastCommittedAttemptKeyRef.current = capturedKey;
    inFlightAttemptKeyRef.current = null;
    inFlightRollIdRef.current = null;
    resultCommittedRef.current = true;
    setIsResultCommitted(true);
  }, []);

  const canStartSpin = useCallback((): boolean => {
    if (
      disabledRef.current ||
      isFreezeLockedRef.current ||
      isTurnBannerLockedRef.current ||
      isRequestingRollRef.current ||
      isCommittingRollRef.current ||
      spinStateRef.current.phase === "spinning" ||
      cutinQueueCountRef.current > 0
    ) {
      return false;
    }
    return !(
      rollAttemptKeyRef.current !== undefined &&
      rollAttemptKeyRef.current === lastCommittedAttemptKeyRef.current
    );
  }, [cutinQueueCountRef, isFreezeLockedRef, isTurnBannerLockedRef, spinStateRef]);

  const requestStartSpin = useCallback(() => {
    if (!canStartSpin()) return;
    const activeHandlers = handlersRef.current;
    if (activeHandlers.mode === "local") {
      callbacksRef.current.onStartSpinWithDice(undefined);
      return;
    }

    const capturedKey = rollAttemptKeyRef.current;
    if (!capturedKey) return;
    requestSeqRef.current += 1;
    const seq = requestSeqRef.current;
    activeRequestKeyRef.current = capturedKey;
    isRequestingRollRef.current = true;
    setIsRequestingRoll(true);

    void (async () => {
      const resolved = await Promise.resolve()
        .then(() => activeHandlers.onRequestRoll(capturedKey))
        .catch(() => null);
      if (requestSeqRef.current === seq) {
        activeRequestKeyRef.current = null;
        isRequestingRollRef.current = false;
        if (isMounted()) setIsRequestingRoll(false);
      }

      const acceptable = shouldAcceptAuthoritativeRollResult({
        isMounted: isMounted(),
        isLatestRequest: requestSeqRef.current === seq,
        disabled: disabledRef.current,
        isFreezeLocked: isFreezeLockedRef.current,
        isTurnBannerLocked: isTurnBannerLockedRef.current,
        spinPhase: spinStateRef.current.phase,
        expectedAttemptKey: capturedKey,
        currentAttemptKey: rollAttemptKeyRef.current,
        responseAttemptKey: resolved?.attemptKey ?? null,
      });
      if (!acceptable || resolved === null || cutinQueueCountRef.current > 0) return;
      callbacksRef.current.onStartSpinWithDice(resolved.dice, resolved.rollId);
    })();
  }, [
    canStartSpin,
    cutinQueueCountRef,
    isFreezeLockedRef,
    isMounted,
    isTurnBannerLockedRef,
    spinStateRef,
  ]);

  const commitAuthoritativeResult = useCallback(
    (
      capturedKey: string,
      capturedRollId: string,
      onCommitRoll: AuthoritativeRollCommitHandler,
    ): boolean => {
      let outcome: Promise<boolean> | boolean;
      try {
        outcome = onCommitRoll(capturedKey, capturedRollId);
      } catch {
        callbacksRef.current.onResetUncommittedSpin();
        return false;
      }

      if (typeof outcome === "boolean") {
        if (!outcome) {
          callbacksRef.current.onResetUncommittedSpin();
          return false;
        }
        markCommitted(capturedKey);
        return true;
      }

      commitSeqRef.current += 1;
      const seq = commitSeqRef.current;
      isCommittingRollRef.current = true;
      setIsCommittingRoll(true);
      void outcome.then(
        (accepted) => {
          if (commitSeqRef.current === seq) {
            isCommittingRollRef.current = false;
            if (isMounted()) setIsCommittingRoll(false);
          }
          if (!isMounted() || commitSeqRef.current !== seq) return;
          if (accepted) {
            markCommitted(capturedKey);
            return;
          }
          callbacksRef.current.onResetUncommittedSpin();
        },
        () => {
          if (commitSeqRef.current === seq) {
            isCommittingRollRef.current = false;
            if (isMounted()) setIsCommittingRoll(false);
          }
          if (!isMounted() || commitSeqRef.current !== seq) return;
          callbacksRef.current.onResetUncommittedSpin();
        },
      );
      return true;
    },
    [isMounted, markCommitted],
  );

  const verifyAndCommitCompletedRoll = useCallback(
    (nextState: SlotSpinState): boolean => {
      if (nextState.phase !== "completed" || nextState.finalDice === null) return true;
      const capturedKey = inFlightAttemptKeyRef.current;
      if (capturedKey !== null && rollAttemptKeyRef.current !== capturedKey) {
        callbacksRef.current.onResetUncommittedSpin();
        return false;
      }
      const activeHandlers = handlersRef.current;
      if (activeHandlers.mode === "authoritative") {
        const capturedRollId = inFlightRollIdRef.current;
        if (capturedKey === null || capturedRollId === null) {
          callbacksRef.current.onResetUncommittedSpin();
          return false;
        }
        return commitAuthoritativeResult(capturedKey, capturedRollId, activeHandlers.onCommitRoll);
      }

      const accepted =
        activeHandlers.onRollComplete(nextState.finalDice, capturedKey ?? undefined) !== false;
      if (!accepted) {
        callbacksRef.current.onResetUncommittedSpin();
        return false;
      }
      markCommitted(capturedKey);
      return true;
    },
    [commitAuthoritativeResult, markCommitted],
  );

  return {
    isResultCommitted,
    isResultDisplayed: isResultCommitted || isCommittingRoll,
    isRollBusy: isRequestingRoll || isCommittingRoll,
    resultCommittedRef,
    isCommittingRollRef,
    inFlightAttemptKeyRef,
    disabledRef,
    clearAttemptState,
    clearCompletedCommittedFlag,
    markSpinStarted,
    requestStartSpin,
    verifyAndCommitCompletedRoll,
  };
}
