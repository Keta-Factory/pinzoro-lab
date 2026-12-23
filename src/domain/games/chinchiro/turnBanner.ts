import type { ParticipantRole } from "@/domain/session/playerColors.data";

export const TURN_BANNER_LINGER_MS = 550;
export const TURN_BANNER_INPUT_GUARD_MS = 280;

export interface TurnBannerConfirmedHand {
  readonly playerId: string;
  readonly displayName: string;
  readonly handLabel: string;
  readonly accentColor?: string;
}

export interface TurnBannerDescriptor {
  readonly turnKey: string;
  readonly playerId: string;
  readonly displayName: string;
  readonly role: ParticipantRole | null;
  readonly roleLabel?: string;
  readonly seatOrder: number;
  readonly parentHandLabel?: string;
  readonly parentHandPrefix?: string;
  readonly parentHandAccentColor?: string;
  readonly confirmedHands?: readonly TurnBannerConfirmedHand[];
  readonly immediate: boolean;
}

export type TurnBannerState =
  | {
      readonly phase: "hidden";
      readonly lastTurnKey: string | null;
    }
  | {
      readonly phase: "waiting_presentation";
      readonly lastTurnKey: string;
      readonly descriptor: TurnBannerDescriptor;
      readonly shouldLinger: boolean;
    }
  | {
      readonly phase: "linger";
      readonly lastTurnKey: string;
      readonly descriptor: TurnBannerDescriptor;
      readonly showAtMs: number;
    }
  | {
      readonly phase: "visible";
      readonly lastTurnKey: string;
      readonly descriptor: TurnBannerDescriptor;
      readonly shownAtMs: number;
      readonly dismissableAtMs: number;
    }
  | {
      readonly phase: "dismissed";
      readonly lastTurnKey: string;
    };

export type TurnBannerEvent =
  | {
      readonly type: "SYNC";
      readonly descriptor: TurnBannerDescriptor | null;
      readonly isPresentationBusy: boolean;
      readonly nowMs: number;
    }
  | {
      readonly type: "LINGER_ELAPSED";
      readonly nowMs: number;
    }
  | {
      readonly type: "TAP";
      readonly nowMs: number;
    };

function createVisibleState(
  descriptor: TurnBannerDescriptor,
  nowMs: number,
): Extract<TurnBannerState, { readonly phase: "visible" }> {
  return {
    phase: "visible",
    lastTurnKey: descriptor.turnKey,
    descriptor,
    shownAtMs: nowMs,
    dismissableAtMs: nowMs + TURN_BANNER_INPUT_GUARD_MS,
  };
}

function createLingerState(
  descriptor: TurnBannerDescriptor,
  nowMs: number,
): Extract<TurnBannerState, { readonly phase: "linger" }> {
  return {
    phase: "linger",
    lastTurnKey: descriptor.turnKey,
    descriptor,
    showAtMs: nowMs + TURN_BANNER_LINGER_MS,
  };
}

function createWaitingPresentationState(
  descriptor: TurnBannerDescriptor,
  shouldLinger: boolean,
): Extract<TurnBannerState, { readonly phase: "waiting_presentation" }> {
  return {
    phase: "waiting_presentation",
    lastTurnKey: descriptor.turnKey,
    descriptor,
    shouldLinger,
  };
}

export function buildChinchiroTurnKey(input: {
  readonly roundNo: number;
  readonly phase: "CHILD_TURNS" | "PARENT_TURN";
  readonly activePlayerId: string;
}): string {
  return `${input.roundNo}:${input.phase}:${input.activePlayerId}`;
}

export function createChinchiroTurnBannerDescriptor(input: {
  readonly roundNo: number;
  readonly phase: "CHILD_TURNS" | "PARENT_TURN" | "SETTLED";
  readonly activePlayer:
    | {
        readonly id: string;
        readonly displayName: string;
        readonly seatOrder: number;
      }
    | undefined;
  readonly activeChildIndex?: number;
  readonly confirmedHands?: readonly TurnBannerConfirmedHand[];
}): TurnBannerDescriptor | null {
  if (input.phase === "SETTLED" || !input.activePlayer) {
    return null;
  }
  const role: ParticipantRole = input.phase === "PARENT_TURN" ? "parent" : "child";
  const immediate = input.phase === "CHILD_TURNS" && input.activeChildIndex === 0;
  const turnKey = buildChinchiroTurnKey({
    roundNo: input.roundNo,
    phase: input.phase,
    activePlayerId: input.activePlayer.id,
  });
  const base: TurnBannerDescriptor = {
    turnKey,
    playerId: input.activePlayer.id,
    displayName: input.activePlayer.displayName,
    role,
    seatOrder: input.activePlayer.seatOrder,
    immediate,
  };
  if (
    input.phase === "PARENT_TURN" &&
    input.confirmedHands !== undefined &&
    input.confirmedHands.length > 0
  ) {
    return {
      ...base,
      confirmedHands: input.confirmedHands,
    };
  }
  return base;
}

export function createInitialTurnBannerState(
  descriptor: TurnBannerDescriptor | null,
  isPresentationBusy: boolean,
  nowMs: number,
): TurnBannerState {
  if (descriptor === null) {
    return { phase: "hidden", lastTurnKey: null };
  }
  if (isPresentationBusy) {
    return createWaitingPresentationState(descriptor, false);
  }
  return createVisibleState(descriptor, nowMs);
}

function transitionSyncNewTurn(
  state: TurnBannerState,
  descriptor: TurnBannerDescriptor,
  isPresentationBusy: boolean,
  nowMs: number,
): TurnBannerState {
  const shouldLinger = !descriptor.immediate && state.lastTurnKey !== null;
  if (isPresentationBusy) {
    return createWaitingPresentationState(descriptor, shouldLinger);
  }
  if (shouldLinger) {
    return createLingerState(descriptor, nowMs);
  }
  return createVisibleState(descriptor, nowMs);
}

function transitionSyncSameTurn(
  state: TurnBannerState,
  descriptor: TurnBannerDescriptor,
  isPresentationBusy: boolean,
  nowMs: number,
): TurnBannerState {
  switch (state.phase) {
    case "dismissed":
      return state;
    case "waiting_presentation":
      if (isPresentationBusy) {
        return { ...state, descriptor };
      }
      if (state.shouldLinger) {
        return createLingerState(descriptor, nowMs);
      }
      return createVisibleState(descriptor, nowMs);
    case "linger":
      if (isPresentationBusy) {
        return createWaitingPresentationState(descriptor, true);
      }
      if (nowMs >= state.showAtMs) {
        return createVisibleState(descriptor, nowMs);
      }
      return { ...state, descriptor };
    case "visible":
      if (isPresentationBusy) {
        return createWaitingPresentationState(descriptor, false);
      }
      return { ...state, descriptor };
    case "hidden":
      if (isPresentationBusy) {
        return createWaitingPresentationState(descriptor, false);
      }
      return createVisibleState(descriptor, nowMs);
  }
}

export function transitionTurnBanner(
  state: TurnBannerState,
  event: TurnBannerEvent,
): TurnBannerState {
  switch (event.type) {
    case "SYNC":
      if (event.descriptor === null) {
        return { phase: "hidden", lastTurnKey: null };
      }
      if (event.descriptor.turnKey !== state.lastTurnKey) {
        return transitionSyncNewTurn(
          state,
          event.descriptor,
          event.isPresentationBusy,
          event.nowMs,
        );
      }
      return transitionSyncSameTurn(state, event.descriptor, event.isPresentationBusy, event.nowMs);
    case "LINGER_ELAPSED":
      if (state.phase === "linger" && event.nowMs >= state.showAtMs) {
        return createVisibleState(state.descriptor, event.nowMs);
      }
      return state;
    case "TAP":
      if (state.phase === "visible" && event.nowMs >= state.dismissableAtMs) {
        return { phase: "dismissed", lastTurnKey: state.lastTurnKey };
      }
      return state;
  }
}

export function isTurnBannerBlockingSlotInput(state: TurnBannerState): boolean {
  return (
    state.phase === "waiting_presentation" || state.phase === "linger" || state.phase === "visible"
  );
}

export function canDismissTurnBanner(state: TurnBannerState, nowMs: number): boolean {
  return state.phase === "visible" && nowMs >= state.dismissableAtMs;
}

export function resolveTurnBannerNextWakeDelayMs(
  state: TurnBannerState,
  nowMs: number,
): number | null {
  if (state.phase === "linger") {
    return Math.max(0, state.showAtMs - nowMs);
  }
  if (state.phase === "visible") {
    return nowMs < state.dismissableAtMs ? state.dismissableAtMs - nowMs : null;
  }
  return null;
}

export type TurnBannerWakeAction =
  | { readonly action: "noop" }
  | { readonly action: "reschedule" }
  | { readonly action: "transition"; readonly nextState: TurnBannerState }
  | { readonly action: "refresh_guard" };

export function resolveTurnBannerWakeAction(input: {
  readonly scheduled: TurnBannerState;
  readonly current: TurnBannerState;
  readonly isPresentationBusy: boolean;
  readonly nowMs: number;
}): TurnBannerWakeAction {
  const { scheduled, current, isPresentationBusy, nowMs } = input;
  if (scheduled.phase === "linger") {
    if (
      isPresentationBusy ||
      current.phase !== "linger" ||
      current.lastTurnKey !== scheduled.lastTurnKey ||
      current.showAtMs !== scheduled.showAtMs
    ) {
      return { action: "noop" };
    }
    if (nowMs < current.showAtMs) {
      return { action: "reschedule" };
    }
    return {
      action: "transition",
      nextState: transitionTurnBanner(current, { type: "LINGER_ELAPSED", nowMs }),
    };
  }
  if (scheduled.phase === "visible") {
    if (
      isPresentationBusy ||
      current.phase !== "visible" ||
      current.lastTurnKey !== scheduled.lastTurnKey ||
      current.dismissableAtMs !== scheduled.dismissableAtMs
    ) {
      return { action: "noop" };
    }
    return { action: "refresh_guard" };
  }
  return { action: "noop" };
}

export function shouldResetMarqueeOnTurnBannerTransition(
  prev: TurnBannerState,
  next: TurnBannerState,
): boolean {
  return next.phase === "visible" && prev.phase !== "visible";
}

export function createCasualChinchiroTurnBannerDescriptor(input: {
  readonly matchNumber: number;
  readonly turnSequence: number;
  readonly activePlayer:
    | {
        readonly id: string;
        readonly displayName: string;
        readonly seatOrder: number;
      }
    | undefined;
  readonly roleLabel: string;
  readonly immediate: boolean;
  readonly firstRollLabel?: string;
  readonly firstRollAccentColor?: string;
}): TurnBannerDescriptor | null {
  if (!input.activePlayer) {
    return null;
  }
  const base: TurnBannerDescriptor = {
    turnKey: `casual:${input.matchNumber}:${input.turnSequence}:${input.activePlayer.id}`,
    playerId: input.activePlayer.id,
    displayName: input.activePlayer.displayName,
    role: null,
    roleLabel: input.roleLabel,
    seatOrder: input.activePlayer.seatOrder,
    immediate: input.immediate,
  };
  if (input.firstRollLabel !== undefined) {
    return {
      ...base,
      parentHandPrefix: "先手",
      parentHandLabel: input.firstRollLabel,
      ...(input.firstRollAccentColor !== undefined
        ? { parentHandAccentColor: input.firstRollAccentColor }
        : {}),
    };
  }
  return base;
}

function resolveBannerRoleLabel(banner: Pick<TurnBannerDescriptor, "role" | "roleLabel">): string {
  if (banner.roleLabel !== undefined) {
    return banner.roleLabel;
  }
  if (banner.role === "parent") return "親";
  if (banner.role === "child") return "子";
  return "";
}

function resolveTurnBannerHandAnnouncement(
  banner: Pick<TurnBannerDescriptor, "parentHandLabel" | "parentHandPrefix" | "confirmedHands">,
): string {
  if (banner.parentHandLabel) {
    const handPrefix = banner.parentHandPrefix ?? "親の役";
    return `${handPrefix} ${banner.parentHandLabel}。`;
  }
  if (banner.confirmedHands && banner.confirmedHands.length > 0) {
    return `子の役 ${banner.confirmedHands.map((entry) => `${entry.displayName} ${entry.handLabel}`).join("・")}。`;
  }
  return "";
}

export function formatTurnBannerAccessibilityLabel(
  banner: Pick<
    TurnBannerDescriptor,
    "role" | "roleLabel" | "displayName" | "parentHandLabel" | "parentHandPrefix" | "confirmedHands"
  >,
  resolvedGuide: string,
): string {
  const roleLabel = resolveBannerRoleLabel(banner);
  const handAnnouncement = resolveTurnBannerHandAnnouncement(banner);
  const playerPart =
    roleLabel.length > 0 ? `${roleLabel} ${banner.displayName}` : banner.displayName;
  return `NEXT PLAYER ${playerPart}。${handAnnouncement}${resolvedGuide}`;
}
