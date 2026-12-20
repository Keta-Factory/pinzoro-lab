import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  type OnlineBlackjackStartEvent,
  type OnlineChinchiroStartEvent,
  type OnlineRoundSnapshotSyncInput,
  resolveOnlineBlackjackRoundFromEvent,
  resolveOnlineChinchiroRoundFromEvent,
} from "@/domain/session/onlineRoundSync";
import type { GameType } from "@/domain/session/session";

export type PendingOnlineRoundStart =
  | ({ readonly type: "NEXT_ROUND_STARTED" } & OnlineChinchiroStartEvent)
  | ({ readonly type: "BLACKJACK_ROUND_STARTED" } & OnlineBlackjackStartEvent);

type ApplyOnlineRoundStartEventResult =
  | { readonly action: "ignore" }
  | { readonly action: "apply"; readonly trackedRound: TrackedActiveRound }
  | {
      readonly action: "defer";
      readonly pending: PendingOnlineRoundStart;
      readonly clearTracked: boolean;
    };

function isPositiveInt(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function getEventDealVersion(event: PendingOnlineRoundStart): number {
  return event.type === "BLACKJACK_ROUND_STARTED" ? (event.dealVersion ?? 1) : 1;
}

function isEventOlderThanPending(
  event: PendingOnlineRoundStart,
  pending: PendingOnlineRoundStart,
): boolean {
  if (event.roundNo !== pending.roundNo) {
    return event.roundNo < pending.roundNo;
  }
  return getEventDealVersion(event) < getEventDealVersion(pending);
}

function isEventSupersededByPending(
  event: PendingOnlineRoundStart,
  pending: PendingOnlineRoundStart,
): boolean {
  if (event.roundNo !== pending.roundNo) {
    return event.roundNo < pending.roundNo;
  }
  return getEventDealVersion(event) <= getEventDealVersion(pending);
}

function isEventOlderThanTrackedRound(
  currentTracked: TrackedActiveRound | null,
  event: PendingOnlineRoundStart,
): boolean {
  if (!currentTracked) {
    return false;
  }
  if (currentTracked.roundNo > event.roundNo) {
    return true;
  }
  return (
    currentTracked.roundNo === event.roundNo &&
    event.type === "BLACKJACK_ROUND_STARTED" &&
    currentTracked.round.gameType === "blackjack" &&
    getEventDealVersion(event) < (currentTracked.dealVersion ?? 1)
  );
}

function matchesCurrentTrackedRoundForEvent(
  currentTracked: TrackedActiveRound | null,
  event: PendingOnlineRoundStart,
): boolean {
  if (!currentTracked) {
    return false;
  }
  const expectedGame: GameType =
    event.type === "BLACKJACK_ROUND_STARTED" ? "blackjack" : "chinchiro";
  if (currentTracked.roundNo !== event.roundNo || currentTracked.round.gameType !== expectedGame) {
    return false;
  }
  if (
    event.type === "BLACKJACK_ROUND_STARTED" &&
    getEventDealVersion(event) > (currentTracked.dealVersion ?? 1)
  ) {
    return false;
  }
  if (!event.parentId || !event.childIds) {
    return true;
  }
  const { parentId, childIds } = currentTracked.round.state;
  return (
    parentId === event.parentId &&
    childIds.length === event.childIds.length &&
    childIds.every((childId, index) => childId === event.childIds?.[index])
  );
}

function hasEnoughBlackjackDeckCards(
  event: PendingOnlineRoundStart,
  childCount: number | null,
): boolean {
  if (event.type !== "BLACKJACK_ROUND_STARTED") {
    return true;
  }
  const requiredCards = childCount !== null ? (childCount + 1) * 2 : 4;
  return event.deck.length >= Math.max(4, requiredCards);
}

function hasDistinctLineupMembers(parentId: string, childIds: readonly string[]): boolean {
  if (childIds.length === 0) {
    return false;
  }
  const seen = new Set<string>();
  for (const childId of childIds) {
    if (childId === parentId || seen.has(childId)) {
      return false;
    }
    seen.add(childId);
  }
  return true;
}

function isStaleBlackjackDealVersion(
  event: PendingOnlineRoundStart,
  snapshot: OnlineRoundSnapshotSyncInput,
): boolean {
  return Boolean(
    event.type === "BLACKJACK_ROUND_STARTED" &&
      snapshot.persistedLineup &&
      snapshot.persistedLineup.roundNo === event.roundNo &&
      snapshot.persistedLineup.gameType === "blackjack" &&
      (snapshot.persistedLineup.dealVersion ?? 1) > getEventDealVersion(event),
  );
}

function canEventRecoverAfterSnapshotRefresh(
  event: PendingOnlineRoundStart,
  snapshot: OnlineRoundSnapshotSyncInput,
): boolean {
  if (event.baseBet !== undefined && !isPositiveInt(event.baseBet)) {
    return false;
  }
  if (isStaleBlackjackDealVersion(event, snapshot)) {
    return false;
  }
  if (!event.parentId || !event.childIds) {
    const persistedChildCount =
      snapshot.persistedLineup &&
      snapshot.persistedLineup.roundNo === event.roundNo &&
      snapshot.persistedLineup.gameType === "blackjack"
        ? snapshot.persistedLineup.childIds.length
        : null;
    return hasEnoughBlackjackDeckCards(event, persistedChildCount);
  }
  if (
    !hasDistinctLineupMembers(event.parentId, event.childIds) ||
    !hasEnoughBlackjackDeckCards(event, event.childIds.length)
  ) {
    return false;
  }
  const knownIds = new Set(snapshot.participants.map((participant) => participant.id));
  return !knownIds.has(event.parentId) || event.childIds.some((childId) => !knownIds.has(childId));
}

function deferIfNotSuperseded(
  event: PendingOnlineRoundStart,
  currentPending: PendingOnlineRoundStart | null | undefined,
  clearTracked: boolean,
): ApplyOnlineRoundStartEventResult {
  if (currentPending && isEventSupersededByPending(event, currentPending)) {
    return { action: "ignore" };
  }
  return {
    action: "defer",
    pending: event,
    clearTracked,
  };
}

function resolvePendingOnlineRoundStart(
  input: OnlineRoundSnapshotSyncInput & { readonly pending: PendingOnlineRoundStart },
): { readonly resolved: TrackedActiveRound | null; readonly consumed: boolean } {
  const { pending } = input;
  if (input.sessionStatus !== "playing") return { resolved: null, consumed: false };
  if (input.roundCount >= pending.roundNo) return { resolved: null, consumed: true };

  const expectedGame: GameType =
    pending.type === "BLACKJACK_ROUND_STARTED" ? "blackjack" : "chinchiro";
  if (input.gameType !== expectedGame || input.roundCount + 1 !== pending.roundNo) {
    return { resolved: null, consumed: false };
  }

  const resolved =
    pending.type === "BLACKJACK_ROUND_STARTED"
      ? resolveOnlineBlackjackRoundFromEvent({ ...input, event: pending })
      : resolveOnlineChinchiroRoundFromEvent({ ...input, event: pending });
  return { resolved, consumed: true };
}

function needsDbLineupForCustomChinchiroRates(
  event: PendingOnlineRoundStart,
  snapshot: OnlineRoundSnapshotSyncInput,
): boolean {
  if (event.type !== "NEXT_ROUND_STARTED" || event.chinchiroRates?.mode !== "custom") {
    return false;
  }
  const persisted = snapshot.persistedLineup;
  return !(persisted && persisted.roundNo === event.roundNo && persisted.gameType === "chinchiro");
}

export function applyOnlineRoundStartEvent(input: {
  readonly currentTracked: TrackedActiveRound | null;
  readonly snapshot: OnlineRoundSnapshotSyncInput | null;
  readonly event: PendingOnlineRoundStart;
  readonly currentPending?: PendingOnlineRoundStart | null;
}): ApplyOnlineRoundStartEventResult {
  const { currentTracked, snapshot, event, currentPending } = input;
  if (snapshot === null) {
    return deferIfNotSuperseded(event, currentPending, false);
  }
  if (snapshot.roundCount >= event.roundNo) {
    return { action: "ignore" };
  }
  if (isEventOlderThanTrackedRound(currentTracked, event)) {
    return { action: "ignore" };
  }
  if (currentPending && isEventOlderThanPending(event, currentPending)) {
    return { action: "ignore" };
  }
  if (matchesCurrentTrackedRoundForEvent(currentTracked, event)) {
    return { action: "ignore" };
  }
  if (needsDbLineupForCustomChinchiroRates(event, snapshot)) {
    return deferIfNotSuperseded(event, currentPending, false);
  }

  const { resolved, consumed } = resolvePendingOnlineRoundStart({ ...snapshot, pending: event });
  if (resolved) {
    return { action: "apply", trackedRound: resolved };
  }
  if (consumed) {
    if (canEventRecoverAfterSnapshotRefresh(event, snapshot)) {
      return deferIfNotSuperseded(event, currentPending, false);
    }
    return { action: "ignore" };
  }
  return deferIfNotSuperseded(
    event,
    currentPending,
    Boolean(currentTracked && currentTracked.round.state.phase === "SETTLED"),
  );
}

export function reconcilePendingStartOnSnapshot(
  reconciled: TrackedActiveRound | null,
  syncFields: OnlineRoundSnapshotSyncInput,
  pending: PendingOnlineRoundStart | null,
): {
  readonly trackedRound: TrackedActiveRound | null;
  readonly nextPending: PendingOnlineRoundStart | null;
} {
  if (!pending) {
    return { trackedRound: reconciled, nextPending: null };
  }
  if (syncFields.sessionStatus === "finished") {
    return { trackedRound: reconciled, nextPending: null };
  }
  if (isEventOlderThanTrackedRound(reconciled, pending)) {
    return { trackedRound: reconciled, nextPending: null };
  }
  if (matchesCurrentTrackedRoundForEvent(reconciled, pending)) {
    return { trackedRound: reconciled, nextPending: null };
  }
  if (
    syncFields.persistedLineup === null &&
    needsDbLineupForCustomChinchiroRates(pending, syncFields)
  ) {
    return { trackedRound: reconciled, nextPending: null };
  }
  const { resolved, consumed } = resolvePendingOnlineRoundStart({ ...syncFields, pending });
  if (resolved) {
    return { trackedRound: resolved, nextPending: null };
  }
  if (
    consumed &&
    syncFields.sessionStatus === "playing" &&
    syncFields.roundCount < pending.roundNo &&
    canEventRecoverAfterSnapshotRefresh(pending, syncFields)
  ) {
    return { trackedRound: reconciled, nextPending: pending };
  }
  return {
    trackedRound: reconciled,
    nextPending: consumed ? null : pending,
  };
}
