import type { PlayingCard } from "@/domain/games/blackjack/cards";
import {
  type ApplyVerifiedBlackjackActionResult,
  applyVerifiedBlackjackAction,
  type BlackjackAction,
  type BlackjackActionAttempt,
  createBlackjackRound,
  getBlackjackTurnPlayerId,
} from "@/domain/games/blackjack/roundState";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import {
  resolveTrackedRoundForSnapshot,
  type TrackedActiveRound,
} from "@/domain/games/chinchiro/onlineRollSync";
import { createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import {
  planNextRound,
  type RoomMemberChipSnapshot,
  type RoundParentRecord,
  type RoundPlanResult,
} from "@/domain/session/participation";
import type { GameType } from "@/domain/session/session";

export interface OnlineActiveRoundLineup {
  readonly roundNo: number;
  readonly cycleNo: number;
  readonly gameType: GameType;
  readonly parentId: string;
  readonly childIds: readonly string[];
  readonly baseBet: number;
  readonly dealVersion?: number;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
}

export interface OnlineChinchiroStartEvent {
  readonly roundNo: number;
  readonly cycleNo: number;
  readonly parentId?: string;
  readonly childIds?: readonly string[];
  readonly baseBet?: number;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
}

export interface OnlineBlackjackStartEvent {
  readonly roundNo: number;
  readonly cycleNo: number;
  readonly deck: readonly PlayingCard[];
  readonly parentId?: string;
  readonly childIds?: readonly string[];
  readonly baseBet?: number;
  readonly dealVersion?: number;
}

export interface BlackjackActionAttemptIdentity {
  readonly roundNo: number;
  readonly actorParticipantId: string;
  readonly actionIndex: number;
  readonly dealVersion?: number;
}

export type ApplyOnlineBlackjackActionEventResult =
  | { readonly accepted: true; readonly trackedRound: TrackedActiveRound }
  | {
      readonly accepted: false;
      readonly reason:
        | "NO_ACTIVE_BLACKJACK"
        | "DEAL_VERSION_MISMATCH"
        | Extract<ApplyVerifiedBlackjackActionResult, { readonly accepted: false }>["reason"];
    };

export function isValidOnlineLineupForParticipants(
  lineup: Pick<OnlineActiveRoundLineup, "parentId" | "childIds">,
  participants: readonly Pick<RoomMemberChipSnapshot, "id">[],
): boolean {
  if (lineup.childIds.length === 0) return false;
  const participantIds = new Set(participants.map((participant) => participant.id));
  if (!participantIds.has(lineup.parentId)) return false;

  const seenChildren = new Set<string>();
  for (const childId of lineup.childIds) {
    if (childId === lineup.parentId) return false;
    if (!participantIds.has(childId)) return false;
    if (seenChildren.has(childId)) return false;
    seenChildren.add(childId);
  }
  return true;
}

function isPositiveInt(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

export function resolveOnlineChinchiroRoundFromSnapshot(input: {
  readonly sessionStatus: "waiting" | "playing" | "finished";
  readonly gameType: GameType;
  readonly roundCount: number;
  readonly baseBet: number;
  readonly maxRolls: number;
  readonly participants: readonly RoomMemberChipSnapshot[];
  readonly lastRound: RoundParentRecord | null;
  readonly persistedLineup: OnlineActiveRoundLineup | null | undefined;
  readonly acknowledgedShortageSpectatorIds?: readonly string[];
}): TrackedActiveRound | null {
  if (input.sessionStatus !== "playing" || input.gameType !== "chinchiro") {
    return null;
  }

  const nextRoundNo = input.roundCount + 1;

  if (input.persistedLineup === null) {
    return null;
  }

  if (input.persistedLineup !== undefined) {
    if (
      input.persistedLineup.roundNo !== nextRoundNo ||
      input.persistedLineup.gameType !== "chinchiro" ||
      !isPositiveInt(input.persistedLineup.baseBet) ||
      !isValidOnlineLineupForParticipants(input.persistedLineup, input.participants)
    ) {
      return null;
    }

    return {
      roundNo: input.persistedLineup.roundNo,
      cycleNo: input.persistedLineup.cycleNo,
      chinchiroRates: input.persistedLineup.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({
          parentId: input.persistedLineup.parentId,
          childIds: input.persistedLineup.childIds,
          baseBet: input.persistedLineup.baseBet,
          maxRolls: input.maxRolls,
        }),
      },
    };
  }

  if (!isPositiveInt(input.baseBet)) {
    return null;
  }

  const plan = planNextRound({
    participants: input.participants,
    lastRound: input.lastRound,
    betMode: "fixed",
    baseBet: input.baseBet,
    acknowledgedShortageSpectatorIds: input.acknowledgedShortageSpectatorIds,
  });
  if (plan.status !== "ready") {
    return null;
  }

  return {
    roundNo: nextRoundNo,
    cycleNo: plan.lineup.cycleNo,
    chinchiroRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    round: {
      gameType: "chinchiro",
      state: createChinchiroRound({
        parentId: plan.lineup.parentId,
        childIds: plan.lineup.childIds,
        baseBet: input.baseBet,
        maxRolls: input.maxRolls,
      }),
    },
  };
}

function resolveEventLineup(input: {
  readonly gameType: GameType;
  readonly roundNo: number;
  readonly cycleNo: number;
  readonly eventParentId?: string;
  readonly eventChildIds?: readonly string[];
  readonly eventBaseBet?: number;
  readonly baseBet: number;
  readonly participants: readonly RoomMemberChipSnapshot[];
  readonly lastRound: RoundParentRecord | null;
  readonly persistedLineup: OnlineActiveRoundLineup | null | undefined;
  readonly acknowledgedShortageSpectatorIds?: readonly string[];
}): {
  readonly parentId: string;
  readonly childIds: readonly string[];
  readonly baseBet: number;
  readonly cycleNo: number;
} | null {
  if (input.eventParentId && input.eventChildIds) {
    const baseBet = input.eventBaseBet ?? input.baseBet;
    if (
      !isPositiveInt(baseBet) ||
      !isValidOnlineLineupForParticipants(
        { parentId: input.eventParentId, childIds: input.eventChildIds },
        input.participants,
      )
    ) {
      return null;
    }
    return {
      parentId: input.eventParentId,
      childIds: input.eventChildIds,
      baseBet,
      cycleNo: input.cycleNo,
    };
  }

  if (
    input.persistedLineup &&
    input.persistedLineup.roundNo === input.roundNo &&
    input.persistedLineup.gameType === input.gameType
  ) {
    if (
      !isPositiveInt(input.persistedLineup.baseBet) ||
      !isValidOnlineLineupForParticipants(input.persistedLineup, input.participants)
    ) {
      return null;
    }
    return {
      parentId: input.persistedLineup.parentId,
      childIds: input.persistedLineup.childIds,
      baseBet: input.persistedLineup.baseBet,
      cycleNo: input.persistedLineup.cycleNo,
    };
  }

  const baseBet = input.eventBaseBet ?? input.baseBet;
  if (!isPositiveInt(baseBet)) {
    return null;
  }

  const plan = planNextRound({
    participants: input.participants,
    lastRound: input.lastRound,
    betMode: "fixed",
    baseBet,
    acknowledgedShortageSpectatorIds: input.acknowledgedShortageSpectatorIds,
  });
  if (plan.status !== "ready") {
    return null;
  }

  return {
    parentId: plan.lineup.parentId,
    childIds: plan.lineup.childIds,
    baseBet,
    cycleNo: plan.lineup.cycleNo,
  };
}

export function resolveOnlineChinchiroRoundFromEvent(input: {
  readonly sessionStatus: "waiting" | "playing" | "finished";
  readonly gameType: GameType;
  readonly roundCount: number;
  readonly baseBet: number;
  readonly maxRolls: number;
  readonly participants: readonly RoomMemberChipSnapshot[];
  readonly lastRound: RoundParentRecord | null;
  readonly persistedLineup: OnlineActiveRoundLineup | null | undefined;
  readonly event: OnlineChinchiroStartEvent;
  readonly acknowledgedShortageSpectatorIds?: readonly string[];
}): TrackedActiveRound | null {
  if (
    input.sessionStatus !== "playing" ||
    input.gameType !== "chinchiro" ||
    input.roundCount + 1 !== input.event.roundNo
  ) {
    return null;
  }

  const lineup = resolveEventLineup({
    gameType: "chinchiro",
    roundNo: input.event.roundNo,
    cycleNo: input.event.cycleNo,
    eventParentId: input.event.parentId,
    eventChildIds: input.event.childIds,
    eventBaseBet: input.event.baseBet,
    baseBet: input.baseBet,
    participants: input.participants,
    lastRound: input.lastRound,
    persistedLineup: input.persistedLineup,
    acknowledgedShortageSpectatorIds: input.acknowledgedShortageSpectatorIds,
  });
  if (!lineup) return null;

  const hasMatchingPersistedLineup =
    Boolean(input.persistedLineup) &&
    input.persistedLineup?.roundNo === input.event.roundNo &&
    input.persistedLineup?.gameType === "chinchiro";
  if (!hasMatchingPersistedLineup && input.event.chinchiroRates?.mode === "custom") {
    return null;
  }
  const resolvedRates = hasMatchingPersistedLineup
    ? (input.persistedLineup?.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING)
    : DEFAULT_CHINCHIRO_HAND_RATE_SETTING;

  return {
    roundNo: input.event.roundNo,
    cycleNo: lineup.cycleNo,
    chinchiroRates: resolvedRates,
    round: {
      gameType: "chinchiro",
      state: createChinchiroRound({
        parentId: lineup.parentId,
        childIds: lineup.childIds,
        baseBet: lineup.baseBet,
        maxRolls: input.maxRolls,
      }),
    },
  };
}

export function resolveOnlineBlackjackRoundFromEvent(input: {
  readonly sessionStatus: "waiting" | "playing" | "finished";
  readonly gameType: GameType;
  readonly roundCount: number;
  readonly participants: readonly RoomMemberChipSnapshot[];
  readonly baseBet: number;
  readonly lastRound: RoundParentRecord | null;
  readonly persistedLineup: OnlineActiveRoundLineup | null | undefined;
  readonly event: OnlineBlackjackStartEvent;
  readonly acknowledgedShortageSpectatorIds?: readonly string[];
}): TrackedActiveRound | null {
  if (
    input.sessionStatus !== "playing" ||
    input.gameType !== "blackjack" ||
    input.roundCount + 1 !== input.event.roundNo
  ) {
    return null;
  }

  const eventDealVersion = input.event.dealVersion ?? 1;
  if (
    input.persistedLineup &&
    input.persistedLineup.roundNo === input.event.roundNo &&
    input.persistedLineup.gameType === "blackjack" &&
    (input.persistedLineup.dealVersion ?? 1) > eventDealVersion
  ) {
    return null;
  }

  const lineup = resolveEventLineup({
    gameType: "blackjack",
    roundNo: input.event.roundNo,
    cycleNo: input.event.cycleNo,
    eventParentId: input.event.parentId,
    eventChildIds: input.event.childIds,
    eventBaseBet: input.event.baseBet,
    baseBet: input.baseBet,
    participants: input.participants,
    lastRound: input.lastRound,
    persistedLineup: input.persistedLineup,
    acknowledgedShortageSpectatorIds: input.acknowledgedShortageSpectatorIds,
  });
  if (!lineup) return null;

  const minimumCards = (lineup.childIds.length + 1) * 2;
  if (input.event.deck.length < minimumCards) {
    return null;
  }

  return {
    roundNo: input.event.roundNo,
    cycleNo: lineup.cycleNo,
    dealVersion: eventDealVersion,
    round: {
      gameType: "blackjack",
      state: createBlackjackRound({
        parentId: lineup.parentId,
        childIds: lineup.childIds,
        baseBet: lineup.baseBet,
        deck: input.event.deck,
      }),
    },
  };
}

export function resolveSubmittedBlackjackAttempt(input: {
  readonly selfParticipantId: string;
  readonly trackedRound: TrackedActiveRound | null;
}): BlackjackActionAttemptIdentity | null {
  const { selfParticipantId, trackedRound } = input;
  if (
    trackedRound?.round.gameType !== "blackjack" ||
    trackedRound.round.state.phase === "SETTLED"
  ) {
    return null;
  }

  const turnPlayerId = getBlackjackTurnPlayerId(trackedRound.round.state);
  if (turnPlayerId === null || turnPlayerId !== selfParticipantId) {
    return null;
  }

  return {
    roundNo: trackedRound.roundNo,
    actorParticipantId: selfParticipantId,
    actionIndex: trackedRound.round.state.actionCount,
    dealVersion: trackedRound.dealVersion ?? 1,
  };
}

export function canActorSubmitBlackjackAction(input: {
  readonly actorParticipantId: string;
  readonly trackedRound: TrackedActiveRound | null;
}): boolean {
  return (
    resolveSubmittedBlackjackAttempt({
      selfParticipantId: input.actorParticipantId,
      trackedRound: input.trackedRound,
    }) !== null
  );
}

export function applyOnlineBlackjackActionEvent(
  trackedRound: TrackedActiveRound | null,
  action: BlackjackAction,
  attempt: BlackjackActionAttempt,
): ApplyOnlineBlackjackActionEventResult {
  if (trackedRound?.round.gameType !== "blackjack") {
    return { accepted: false, reason: "NO_ACTIVE_BLACKJACK" };
  }

  if (attempt.roundNo !== undefined && attempt.roundNo !== trackedRound.roundNo) {
    return { accepted: false, reason: "ROUND_MISMATCH" };
  }

  const trackedDealVersion = trackedRound.dealVersion ?? 1;
  if (attempt.dealVersion !== undefined && attempt.dealVersion !== trackedDealVersion) {
    return { accepted: false, reason: "DEAL_VERSION_MISMATCH" };
  }

  const verified = applyVerifiedBlackjackAction(
    trackedRound.round.state,
    action,
    attempt,
    trackedRound.roundNo,
  );
  if (!verified.accepted) {
    return verified;
  }

  return {
    accepted: true,
    trackedRound: {
      roundNo: trackedRound.roundNo,
      ...(trackedRound.cycleNo !== undefined ? { cycleNo: trackedRound.cycleNo } : {}),
      ...(trackedRound.dealVersion !== undefined ? { dealVersion: trackedRound.dealVersion } : {}),
      round: { gameType: "blackjack", state: verified.state },
    },
  };
}

export function resolveOnlinePlanCycleNo(plan: RoundPlanResult | null, fallback: number): number {
  if (plan?.status === "ready") return plan.lineup.cycleNo;
  if (plan?.reason === "fixed_bet_shortage" && plan.continuationLineup !== null) {
    return plan.continuationLineup.cycleNo;
  }
  return fallback;
}

export interface OnlineRoundSnapshotSyncInput {
  readonly sessionStatus: "waiting" | "playing" | "finished";
  readonly gameType: GameType;
  readonly roundCount: number;
  readonly baseBet: number;
  readonly maxRolls: number;
  readonly participants: readonly RoomMemberChipSnapshot[];
  readonly lastRound: RoundParentRecord | null;
  readonly persistedLineup: OnlineActiveRoundLineup | null | undefined;
  readonly acknowledgedShortageSpectatorIds?: readonly string[];
}

export function reconcileTrackedRoundWithSnapshot(
  prev: TrackedActiveRound | null,
  input: OnlineRoundSnapshotSyncInput,
): TrackedActiveRound | null {
  const persisted = input.persistedLineup;
  const matchingPersisted =
    persisted && persisted.roundNo === input.roundCount + 1 && persisted.gameType === input.gameType
      ? persisted
      : null;

  const builtChinchiro = resolveOnlineChinchiroRoundFromSnapshot(input);

  return resolveTrackedRoundForSnapshot(
    prev,
    {
      sessionStatus: input.sessionStatus,
      gameType: input.gameType,
      roundCount: input.roundCount,
      expectedLineup: matchingPersisted
        ? {
            parentId: matchingPersisted.parentId,
            childIds: matchingPersisted.childIds,
            dealVersion: matchingPersisted.dealVersion,
          }
        : null,
      isExplicitlyPaused: input.persistedLineup === null,
      nextCycleNo: builtChinchiro?.cycleNo,
      nextChinchiroRates: builtChinchiro?.chinchiroRates,
    },
    () => builtChinchiro?.round ?? null,
  );
}

export function createTrackedRoundFromOnlineLineup(input: {
  readonly lineup: OnlineActiveRoundLineup;
  readonly maxRolls: number;
  readonly deck?: readonly PlayingCard[];
}): TrackedActiveRound {
  const { lineup } = input;
  if (lineup.gameType === "blackjack") {
    return {
      roundNo: lineup.roundNo,
      cycleNo: lineup.cycleNo,
      dealVersion: lineup.dealVersion ?? 1,
      round: {
        gameType: "blackjack",
        state: createBlackjackRound({
          parentId: lineup.parentId,
          childIds: lineup.childIds,
          baseBet: lineup.baseBet,
          deck: input.deck,
        }),
      },
    };
  }
  return {
    roundNo: lineup.roundNo,
    cycleNo: lineup.cycleNo,
    chinchiroRates: lineup.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    round: {
      gameType: "chinchiro",
      state: createChinchiroRound({
        parentId: lineup.parentId,
        childIds: lineup.childIds,
        baseBet: lineup.baseBet,
        maxRolls: input.maxRolls,
      }),
    },
  };
}
