import { MAX_CUSTOM_BET_AMOUNT } from "@/domain/chips/customBetInput";
import { canPlaceBetAmount, findDefaultBetShortageChildIds } from "@/domain/session/participation";
import type { SessionState } from "@/domain/session/session";

export interface LocalBetPhase {
  readonly parentId: string;
  readonly childIds: readonly string[];
  readonly cycleNo: number;
  readonly activeChildIndex: number;
  readonly bets: Readonly<Record<string, number>>;
}

export function isValidChildBetAmount(currentChips: number, amount: number): boolean {
  return amount <= MAX_CUSTOM_BET_AMOUNT && canPlaceBetAmount(currentChips, amount);
}

export function confirmChildBetInPhase(input: {
  readonly session: SessionState;
  readonly betPhase: LocalBetPhase;
  readonly childId: string;
  readonly roundIndex: number;
  readonly amount: number;
}):
  | { readonly status: "ignored" }
  | { readonly status: "continue"; readonly betPhase: LocalBetPhase }
  | { readonly status: "ready"; readonly childBets: Record<string, number> } {
  if (input.session.status !== "playing" || input.session.rounds.length !== input.roundIndex) {
    return { status: "ignored" };
  }

  const activeChildId = input.betPhase.childIds[input.betPhase.activeChildIndex];
  if (!activeChildId || activeChildId !== input.childId) {
    return { status: "ignored" };
  }

  const child = input.session.participants.find((participant) => participant.id === activeChildId);
  if (!child || !isValidChildBetAmount(child.currentChips, input.amount)) {
    return { status: "ignored" };
  }

  const nextBets: Record<string, number> = {
    ...input.betPhase.bets,
    [activeChildId]: input.amount,
  };
  const nextIndex = input.betPhase.activeChildIndex + 1;
  if (nextIndex < input.betPhase.childIds.length) {
    return {
      status: "continue",
      betPhase: { ...input.betPhase, activeChildIndex: nextIndex, bets: nextBets },
    };
  }
  return { status: "ready", childBets: nextBets };
}

export function updateConfirmedChildBetInPhase(input: {
  readonly session: SessionState;
  readonly betPhase: LocalBetPhase;
  readonly childId: string;
  readonly roundIndex: number;
  readonly amount: number;
}): LocalBetPhase | null {
  if (input.session.status !== "playing" || input.session.rounds.length !== input.roundIndex) {
    return null;
  }

  const childIndex = input.betPhase.childIds.indexOf(input.childId);
  if (childIndex < 0 || childIndex >= input.betPhase.activeChildIndex) {
    return null;
  }

  if (!Object.hasOwn(input.betPhase.bets, input.childId)) {
    return null;
  }
  const existingBet = input.betPhase.bets[input.childId];
  if (existingBet === undefined) {
    return null;
  }

  const child = input.session.participants.find((participant) => participant.id === input.childId);
  if (!child || !isValidChildBetAmount(child.currentChips, input.amount)) {
    return null;
  }

  if (existingBet === input.amount) {
    return null;
  }

  return {
    ...input.betPhase,
    bets: {
      ...input.betPhase.bets,
      [input.childId]: input.amount,
    },
  };
}

export function resolveSkipBetPhaseAmounts(input: {
  readonly session: SessionState;
  readonly betPhase: LocalBetPhase;
  readonly baseBet: number;
}): Record<string, number> | null {
  if (input.session.status !== "playing") {
    return null;
  }

  const shortageChildIds = findDefaultBetShortageChildIds({
    participants: input.session.participants,
    childIds: input.betPhase.childIds,
    confirmedBets: input.betPhase.bets,
    baseBet: input.baseBet,
  });
  if (shortageChildIds.length > 0) {
    return null;
  }

  const participantById = new Map(
    input.session.participants.map((participant) => [participant.id, participant]),
  );
  const resolvedBets: Record<string, number> = {};
  for (const childId of input.betPhase.childIds) {
    const confirmed = Object.hasOwn(input.betPhase.bets, childId)
      ? input.betPhase.bets[childId]
      : undefined;
    if (confirmed !== undefined) {
      resolvedBets[childId] = confirmed;
      continue;
    }
    const child = participantById.get(childId);
    if (!child || !isValidChildBetAmount(child.currentChips, input.baseBet)) {
      return null;
    }
    resolvedBets[childId] = input.baseBet;
  }
  return resolvedBets;
}
