import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  canDismissTurnBanner,
  createInitialTurnBannerState,
  isTurnBannerBlockingSlotInput,
  resolveTurnBannerNextWakeDelayMs,
  resolveTurnBannerWakeAction,
  shouldResetMarqueeOnTurnBannerTransition,
  type TurnBannerConfirmedHand,
  type TurnBannerDescriptor,
  type TurnBannerState,
  transitionTurnBanner,
} from "@/domain/games/chinchiro/turnBanner";

interface UseTurnChangeBannerParams {
  readonly descriptor: TurnBannerDescriptor | null | undefined;
  readonly isPresentationBusy: boolean;
  readonly onBannerShown: () => void;
  readonly onBannerDismiss?: (turnKey: string) => void;
}

interface TurnChangeBannerController {
  readonly visibleDescriptor: TurnBannerDescriptor | null;
  readonly isDismissable: boolean;
  readonly isDismissedForCurrentTurn: boolean;
  readonly isInputLocked: boolean;
  readonly handleTap: () => void;
}

function isSameTurnBannerState(prev: TurnBannerState, next: TurnBannerState): boolean {
  if (prev === next) return true;
  if (prev.phase !== next.phase || prev.lastTurnKey !== next.lastTurnKey) return false;
  switch (prev.phase) {
    case "hidden":
    case "dismissed":
      return true;
    case "waiting_presentation":
      return (
        next.phase === "waiting_presentation" &&
        prev.shouldLinger === next.shouldLinger &&
        prev.descriptor === next.descriptor
      );
    case "linger":
      return (
        next.phase === "linger" &&
        prev.showAtMs === next.showAtMs &&
        prev.descriptor === next.descriptor
      );
    case "visible":
      return (
        next.phase === "visible" &&
        prev.shownAtMs === next.shownAtMs &&
        prev.dismissableAtMs === next.dismissableAtMs &&
        prev.descriptor === next.descriptor
      );
  }
}

export function useTurnChangeBanner({
  descriptor,
  isPresentationBusy,
  onBannerShown,
  onBannerDismiss,
}: UseTurnChangeBannerParams): TurnChangeBannerController {
  const turnKey = descriptor?.turnKey;
  const playerId = descriptor?.playerId;
  const displayName = descriptor?.displayName;
  const role = descriptor?.role;
  const roleLabel = descriptor?.roleLabel;
  const seatOrder = descriptor?.seatOrder;
  const parentHandLabel = descriptor?.parentHandLabel;
  const parentHandPrefix = descriptor?.parentHandPrefix;
  const parentHandAccentColor = descriptor?.parentHandAccentColor;
  const immediate = descriptor?.immediate;
  const confirmedHandsJson =
    descriptor?.confirmedHands && descriptor.confirmedHands.length > 0
      ? JSON.stringify(
          descriptor.confirmedHands.map((entry) => ({
            playerId: entry.playerId,
            displayName: entry.displayName,
            handLabel: entry.handLabel,
            ...(entry.accentColor !== undefined ? { accentColor: entry.accentColor } : {}),
          })),
        )
      : undefined;

  const stableConfirmedHands = useMemo<readonly TurnBannerConfirmedHand[] | undefined>(() => {
    if (confirmedHandsJson === undefined) return undefined;
    return JSON.parse(confirmedHandsJson) as readonly TurnBannerConfirmedHand[];
  }, [confirmedHandsJson]);

  const normalizedDescriptor = useMemo<TurnBannerDescriptor | null>(() => {
    if (
      turnKey === undefined ||
      playerId === undefined ||
      displayName === undefined ||
      role === undefined ||
      seatOrder === undefined ||
      immediate === undefined
    ) {
      return null;
    }
    return {
      turnKey,
      playerId,
      displayName,
      role,
      ...(roleLabel !== undefined ? { roleLabel } : {}),
      seatOrder,
      ...(parentHandLabel !== undefined ? { parentHandLabel } : {}),
      ...(parentHandPrefix !== undefined ? { parentHandPrefix } : {}),
      ...(parentHandAccentColor !== undefined ? { parentHandAccentColor } : {}),
      ...(stableConfirmedHands !== undefined ? { confirmedHands: stableConfirmedHands } : {}),
      immediate,
    };
  }, [
    turnKey,
    playerId,
    displayName,
    role,
    roleLabel,
    seatOrder,
    parentHandLabel,
    parentHandPrefix,
    parentHandAccentColor,
    stableConfirmedHands,
    immediate,
  ]);

  const [state, setState] = useState<TurnBannerState>(() =>
    createInitialTurnBannerState(normalizedDescriptor, isPresentationBusy, Date.now()),
  );
  const [guardReadyTick, setGuardReadyTick] = useState(0);
  const stateRef = useRef<TurnBannerState>(state);
  const onBannerShownRef = useRef<() => void>(onBannerShown);
  const onBannerDismissRef = useRef<((dismissedTurnKey: string) => void) | undefined>(
    onBannerDismiss,
  );
  const isPresentationBusyRef = useRef<boolean>(isPresentationBusy);

  useLayoutEffect(() => {
    onBannerShownRef.current = onBannerShown;
    onBannerDismissRef.current = onBannerDismiss;
    isPresentationBusyRef.current = isPresentationBusy;
  }, [isPresentationBusy, onBannerDismiss, onBannerShown]);

  const applyState = useCallback((next: TurnBannerState) => {
    const prev = stateRef.current;
    if (isSameTurnBannerState(prev, next)) return;
    stateRef.current = next;
    setState(next);
    if (shouldResetMarqueeOnTurnBannerTransition(prev, next)) {
      onBannerShownRef.current();
    }
  }, []);

  useEffect(() => {
    const next = transitionTurnBanner(stateRef.current, {
      type: "SYNC",
      descriptor: normalizedDescriptor,
      isPresentationBusy,
      nowMs: Date.now(),
    });
    applyState(next);
  }, [applyState, isPresentationBusy, normalizedDescriptor]);

  const hasPendingTurnChange =
    normalizedDescriptor !== null && normalizedDescriptor.turnKey !== state.lastTurnKey;
  const isInputLocked =
    normalizedDescriptor !== null && (isTurnBannerBlockingSlotInput(state) || hasPendingTurnChange);
  const visibleDescriptor =
    normalizedDescriptor !== null &&
    !isPresentationBusy &&
    state.phase === "visible" &&
    state.lastTurnKey === normalizedDescriptor.turnKey
      ? state.descriptor
      : null;
  const isDismissedForCurrentTurn =
    normalizedDescriptor !== null &&
    !isPresentationBusy &&
    state.phase === "dismissed" &&
    state.lastTurnKey === normalizedDescriptor.turnKey;
  const isDismissable = visibleDescriptor !== null && canDismissTurnBanner(state, Date.now());

  useEffect(() => {
    void guardReadyTick;
    const scheduledState = state;
    const rawDelayMs = resolveTurnBannerNextWakeDelayMs(scheduledState, Date.now());
    const delayMs = rawDelayMs ?? (visibleDescriptor !== null && !isDismissable ? 0 : null);
    if (delayMs === null) return;
    const timer = setTimeout(() => {
      const wake = resolveTurnBannerWakeAction({
        scheduled: scheduledState,
        current: stateRef.current,
        isPresentationBusy: isPresentationBusyRef.current,
        nowMs: Date.now(),
      });
      if (wake.action === "transition") {
        applyState(wake.nextState);
        return;
      }
      if (wake.action === "reschedule" || wake.action === "refresh_guard") {
        setGuardReadyTick((tick) => tick + 1);
      }
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [applyState, guardReadyTick, isDismissable, state, visibleDescriptor]);

  const handleTap = useCallback(() => {
    const prev = stateRef.current;
    const next = transitionTurnBanner(prev, {
      type: "TAP",
      nowMs: Date.now(),
    });
    applyState(next);
    if (prev.phase === "visible" && next.phase === "dismissed") {
      onBannerDismissRef.current?.(next.lastTurnKey);
    }
  }, [applyState]);

  return {
    visibleDescriptor,
    isDismissable,
    isDismissedForCurrentTurn,
    isInputLocked,
    handleTap,
  };
}

export function resolveEffectiveTurnBannerOverlay(input: {
  readonly turnBanner: TurnBannerDescriptor | null | undefined;
  readonly turnBannerGuideText: string | undefined;
  readonly turnBannerWaitingForOthers: boolean | undefined;
  readonly turnBannerWaitingGuideText: string | undefined;
  readonly isPresentationBusy: boolean;
  readonly ctrl: TurnChangeBannerController;
}) {
  const normalizedBanner = input.turnBanner ?? null;
  const waitingForOthers = Boolean(normalizedBanner && input.turnBannerWaitingForOthers);
  const isWaitingExternalAck =
    waitingForOthers && input.ctrl.isDismissedForCurrentTurn && !input.isPresentationBusy;
  const visible = input.ctrl.visibleDescriptor;
  return {
    isInputLocked: input.ctrl.isInputLocked || waitingForOthers,
    banner: visible ?? (isWaitingExternalAck ? normalizedBanner : null),
    isDismissable: visible !== null ? input.ctrl.isDismissable : false,
    guideText:
      visible !== null
        ? input.turnBannerGuideText
        : (input.turnBannerWaitingGuideText ?? input.turnBannerGuideText),
  };
}
