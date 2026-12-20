import type { ActiveRound } from "@/domain/games/activeRound";
import {
  areChinchiroHandRateSettingsEqual,
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import {
  type ChinchiroRollAttemptIdentity,
  getChinchiroTurnPlayerId,
  parseChinchiroRollAttemptKey,
} from "@/domain/games/chinchiro/roundState";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import type { GameType } from "@/domain/session/session";

export interface VerifiedChinchiroRollRecord {
  readonly actorParticipantId: string;
  readonly rollIndex: number;
  readonly dice: DiceRoll;
}

export type ChinchiroRollHistorySource = "sequential" | "state_sync";

export interface TrackedActiveRound {
  readonly roundNo: number;
  readonly cycleNo?: number;
  readonly dealVersion?: number;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly round: ActiveRound;
  readonly chinchiroRolls?: readonly VerifiedChinchiroRollRecord[];
  readonly chinchiroHistorySource?: ChinchiroRollHistorySource;
}

export function hasUnverifiedChinchiroSyncHistory(
  tracked: Pick<TrackedActiveRound, "round" | "chinchiroHistorySource"> | null | undefined,
): boolean {
  return tracked?.round.gameType === "chinchiro" && tracked.chinchiroHistorySource === "state_sync";
}

export interface SnapshotRoundSyncInput {
  readonly sessionStatus: "waiting" | "playing" | "finished";
  readonly gameType: GameType;
  readonly roundCount: number;
  readonly expectedLineup?: {
    readonly parentId: string;
    readonly childIds: readonly string[];
    readonly dealVersion?: number;
  } | null;
  readonly isExplicitlyPaused?: boolean;
  readonly nextCycleNo?: number;
  readonly nextChinchiroRates?: ChinchiroHandRateSetting;
}

function matchesExpectedLineup(
  round: ActiveRound,
  expectedLineup: { readonly parentId: string; readonly childIds: readonly string[] },
): boolean {
  if (round.state.parentId !== expectedLineup.parentId) return false;
  if (round.state.childIds.length !== expectedLineup.childIds.length) return false;
  return round.state.childIds.every((childId, index) => childId === expectedLineup.childIds[index]);
}

function buildTrackedChinchiroRound(
  next: SnapshotRoundSyncInput,
  buildChinchiroRound: () => ActiveRound | null,
): TrackedActiveRound | null {
  const round = buildChinchiroRound();
  if (!round) return null;
  return {
    roundNo: next.roundCount + 1,
    ...(next.nextCycleNo !== undefined ? { cycleNo: next.nextCycleNo } : {}),
    ...(next.nextChinchiroRates !== undefined ? { chinchiroRates: next.nextChinchiroRates } : {}),
    round,
  };
}

function resolveCurrentActiveTrackedRound(
  prev: TrackedActiveRound,
  next: SnapshotRoundSyncInput,
  buildChinchiroRound: () => ActiveRound | null,
): TrackedActiveRound | null {
  if (next.gameType === "blackjack" && next.expectedLineup) {
    const prevDealVersion = prev.dealVersion ?? 1;
    const expectedDealVersion = next.expectedLineup.dealVersion ?? 1;
    if (expectedDealVersion > prevDealVersion) return null;
    if (expectedDealVersion < prevDealVersion) return prev;
  }
  if (!next.expectedLineup || matchesExpectedLineup(prev.round, next.expectedLineup)) {
    if (
      next.gameType === "chinchiro" &&
      next.expectedLineup &&
      next.nextChinchiroRates !== undefined &&
      !areChinchiroHandRateSettingsEqual(
        prev.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
        next.nextChinchiroRates,
      )
    ) {
      return { ...prev, chinchiroRates: next.nextChinchiroRates };
    }
    return prev;
  }
  return next.gameType === "chinchiro"
    ? buildTrackedChinchiroRound(next, buildChinchiroRound)
    : null;
}

function resolveSettledTrackedRound(
  prev: TrackedActiveRound,
  next: SnapshotRoundSyncInput,
  buildChinchiroRound: () => ActiveRound | null,
): TrackedActiveRound | null {
  const isReplacedBlackjackDeal =
    next.gameType === "blackjack" &&
    prev.roundNo === next.roundCount + 1 &&
    Boolean(next.expectedLineup) &&
    (next.expectedLineup?.dealVersion ?? 1) > (prev.dealVersion ?? 1);
  if (isReplacedBlackjackDeal) {
    return null;
  }
  if (next.isExplicitlyPaused && prev.roundNo === next.roundCount) {
    return null;
  }
  if (next.gameType === "chinchiro" && prev.roundNo === next.roundCount && next.expectedLineup) {
    return buildTrackedChinchiroRound(next, buildChinchiroRound);
  }
  return prev;
}

function resolveExistingTrackedRound(
  prev: TrackedActiveRound,
  next: SnapshotRoundSyncInput,
  buildChinchiroRound: () => ActiveRound | null,
): TrackedActiveRound | null | undefined {
  if (prev.round.gameType !== next.gameType) return undefined;

  const isCurrentActive =
    prev.round.state.phase !== "SETTLED" && prev.roundNo === next.roundCount + 1;
  if (isCurrentActive) {
    return resolveCurrentActiveTrackedRound(prev, next, buildChinchiroRound);
  }

  const isAwaitingNextRound =
    prev.round.state.phase === "SETTLED" &&
    (prev.roundNo === next.roundCount || prev.roundNo === next.roundCount + 1);
  if (!isAwaitingNextRound) return undefined;

  return resolveSettledTrackedRound(prev, next, buildChinchiroRound);
}

export function resolveTrackedRoundForSnapshot(
  prev: TrackedActiveRound | null,
  next: SnapshotRoundSyncInput,
  buildChinchiroRound: () => ActiveRound | null,
): TrackedActiveRound | null {
  if (next.sessionStatus !== "playing") return null;
  if (prev) {
    const resolved = resolveExistingTrackedRound(prev, next, buildChinchiroRound);
    if (resolved !== undefined) return resolved;
  }
  return next.gameType === "chinchiro"
    ? buildTrackedChinchiroRound(next, buildChinchiroRound)
    : null;
}

export function resolveSubmittedRollAttempt(input: {
  readonly selfParticipantId: string;
  readonly trackedRound: TrackedActiveRound | null;
  readonly attemptKey?: string;
}): ChinchiroRollAttemptIdentity | null {
  const { selfParticipantId, trackedRound, attemptKey } = input;
  if (
    trackedRound?.round.gameType !== "chinchiro" ||
    trackedRound.round.state.phase === "SETTLED"
  ) {
    return null;
  }

  if (getChinchiroTurnPlayerId(trackedRound.round.state) !== selfParticipantId) {
    return null;
  }

  if (attemptKey !== undefined) {
    const parsed = parseChinchiroRollAttemptKey(attemptKey);
    if (!parsed || parsed.actorParticipantId !== selfParticipantId) {
      return null;
    }
    return parsed;
  }

  return {
    roundNo: trackedRound.roundNo,
    actorParticipantId: selfParticipantId,
    rollIndex: trackedRound.round.state.rollsUsed,
  };
}

export function shouldResetPendingChinchiroRoll(
  prevRound: TrackedActiveRound | null,
  nextRound: TrackedActiveRound | null,
): boolean {
  if (nextRound === null || nextRound.round.gameType !== "chinchiro") {
    return true;
  }
  if (prevRound === null) {
    return false;
  }
  if (prevRound.round.gameType !== "chinchiro") {
    return true;
  }
  if (prevRound.roundNo !== nextRound.roundNo) {
    return true;
  }
  if (!matchesExpectedLineup(prevRound.round, nextRound.round.state)) {
    return true;
  }
  return !areChinchiroHandRateSettingsEqual(prevRound.chinchiroRates, nextRound.chinchiroRates);
}
