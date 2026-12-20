export interface OnlineTurnBannerGateState {
  readonly turnKey: string | null;
  readonly acknowledgedParticipantIds: readonly string[];
  readonly pendingAcksByTurnKey: Readonly<Record<string, readonly string[]>>;
}

export interface OnlineTurnBannerGateStatus {
  readonly turnKey: string | null;
  readonly requiredCount: number;
  readonly acknowledgedCount: number;
  readonly selfAcknowledged: boolean;
  readonly isReady: boolean;
}

const MAX_PENDING_TURN_KEYS = 4;
const MAX_PENDING_PARTICIPANTS_PER_KEY = 32;

export function createInitialOnlineTurnBannerGateState(): OnlineTurnBannerGateState {
  return {
    turnKey: null,
    acknowledgedParticipantIds: [],
    pendingAcksByTurnKey: {},
  };
}

export function syncOnlineTurnBannerGate(
  state: OnlineTurnBannerGateState,
  turnKey: string | null,
  requiredParticipantIds?: readonly string[],
): OnlineTurnBannerGateState {
  if (state.turnKey === turnKey) {
    return state;
  }
  if (turnKey === null) {
    return {
      turnKey: null,
      acknowledgedParticipantIds: [],
      pendingAcksByTurnKey: state.pendingAcksByTurnKey,
    };
  }
  const buffered = state.pendingAcksByTurnKey[turnKey];
  if (!buffered) {
    return {
      turnKey,
      acknowledgedParticipantIds: [],
      pendingAcksByTurnKey: state.pendingAcksByTurnKey,
    };
  }
  const { [turnKey]: _consumed, ...remainingPending } = state.pendingAcksByTurnKey;
  const restored = requiredParticipantIds
    ? buffered.filter((id) => requiredParticipantIds.includes(id))
    : buffered;
  return {
    turnKey,
    acknowledgedParticipantIds: Array.from(new Set(restored)),
    pendingAcksByTurnKey: remainingPending,
  };
}

function bufferPendingTurnBannerAck(
  pending: Readonly<Record<string, readonly string[]>>,
  turnKey: string,
  participantId: string,
  maxParticipants: number,
): Readonly<Record<string, readonly string[]>> {
  const existing = pending[turnKey] ?? [];
  if (existing.includes(participantId) || existing.length >= maxParticipants) {
    return pending;
  }
  const nextEntries = Object.entries(pending).filter(([key]) => key !== turnKey);
  while (nextEntries.length >= MAX_PENDING_TURN_KEYS) {
    nextEntries.shift();
  }
  nextEntries.push([turnKey, [...existing, participantId]]);
  return Object.fromEntries(nextEntries);
}

export function recordOnlineTurnBannerAck(
  state: OnlineTurnBannerGateState,
  input: {
    readonly turnKey: string;
    readonly participantId: string;
    readonly requiredParticipantIds: readonly string[];
    readonly pendingParticipantLimit?: number;
  },
): OnlineTurnBannerGateState {
  if (state.turnKey !== input.turnKey) {
    const nextPending = bufferPendingTurnBannerAck(
      state.pendingAcksByTurnKey,
      input.turnKey,
      input.participantId,
      Math.max(
        MAX_PENDING_PARTICIPANTS_PER_KEY,
        new Set(input.requiredParticipantIds).size,
        input.pendingParticipantLimit ?? 0,
      ),
    );
    if (nextPending === state.pendingAcksByTurnKey) {
      return state;
    }
    return {
      ...state,
      pendingAcksByTurnKey: nextPending,
    };
  }
  if (!input.requiredParticipantIds.includes(input.participantId)) {
    return state;
  }
  if (state.acknowledgedParticipantIds.includes(input.participantId)) {
    return state;
  }
  return {
    ...state,
    acknowledgedParticipantIds: [...state.acknowledgedParticipantIds, input.participantId],
  };
}

export function hasRecordedOnlineTurnBannerAck(
  state: OnlineTurnBannerGateState,
  input: {
    readonly turnKey: string | null;
    readonly participantId: string | null | undefined;
    readonly requiredParticipantIds: readonly string[];
  },
): boolean {
  if (input.turnKey === null || !input.participantId) {
    return false;
  }
  return (
    state.turnKey === input.turnKey &&
    input.requiredParticipantIds.includes(input.participantId) &&
    state.acknowledgedParticipantIds.includes(input.participantId)
  );
}

export function shouldReplyToOnlineTurnBannerAck(input: {
  readonly activeTurnKey: string | null;
  readonly eventTurnKey: string;
  readonly eventParticipantId: string;
  readonly eventIsReply?: boolean;
  readonly selfParticipantId: string | null | undefined;
  readonly hasRecordedSelfAck: boolean;
  readonly requiredParticipantIds?: readonly string[];
}): boolean {
  if (input.eventIsReply === true) {
    return false;
  }
  if (!input.selfParticipantId || !input.hasRecordedSelfAck) {
    return false;
  }
  if (input.activeTurnKey === null || input.activeTurnKey !== input.eventTurnKey) {
    return false;
  }
  if (
    input.requiredParticipantIds &&
    !input.requiredParticipantIds.includes(input.eventParticipantId)
  ) {
    return false;
  }
  return input.eventParticipantId !== input.selfParticipantId;
}

export function resolveOnlineTurnBannerGateStatus(
  state: OnlineTurnBannerGateState,
  input: {
    readonly turnKey: string | null;
    readonly requiredParticipantIds: readonly string[];
    readonly selfParticipantId: string | null | undefined;
  },
): OnlineTurnBannerGateStatus {
  const uniqueRequired = Array.from(new Set(input.requiredParticipantIds));
  if (input.turnKey === null || uniqueRequired.length === 0) {
    return {
      turnKey: input.turnKey,
      requiredCount: uniqueRequired.length,
      acknowledgedCount: uniqueRequired.length,
      selfAcknowledged: true,
      isReady: true,
    };
  }
  if (state.turnKey !== input.turnKey) {
    return {
      turnKey: input.turnKey,
      requiredCount: uniqueRequired.length,
      acknowledgedCount: 0,
      selfAcknowledged: false,
      isReady: false,
    };
  }
  const stateAckedSet = new Set(state.acknowledgedParticipantIds);
  const ackedSet = new Set(uniqueRequired.filter((id) => stateAckedSet.has(id)));
  const acknowledgedCount = ackedSet.size;
  const selfAcknowledged = Boolean(
    input.selfParticipantId && ackedSet.has(input.selfParticipantId),
  );
  return {
    turnKey: input.turnKey,
    requiredCount: uniqueRequired.length,
    acknowledgedCount,
    selfAcknowledged,
    isReady: acknowledgedCount >= uniqueRequired.length,
  };
}

export function formatOnlineTurnBannerWaitingText(
  status: Pick<OnlineTurnBannerGateStatus, "acknowledgedCount" | "requiredCount">,
): string {
  return `他のメンバーの確認待ち（${status.acknowledgedCount}/${status.requiredCount}）`;
}
