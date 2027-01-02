import {
  DEFAULT_SHONBEN_RATE_PERCENT,
  isValidShonbenRatePercent,
} from "@/domain/games/chinchiro/diceSettings";
import {
  type ChinchiroHandRateSetting,
  isValidChinchiroHandRateSetting,
  rollThreeDiceWithSettings,
} from "@/domain/games/chinchiro/gameSettings";
import { type Rng, rollThreeDice } from "@/domain/games/chinchiro/probability";
import type { ChinchiroRoundState } from "@/domain/games/chinchiro/roundState";
import {
  type ChinchiroHand,
  type DiceRoll,
  evaluateHand,
  type MatchupResult,
} from "@/domain/games/chinchiro/rules";

export interface ShonbenHand {
  readonly kind: "SHONBEN";
  readonly rank: -20;
  readonly multiplier: 1;
}

export const SHONBEN_HAND: ShonbenHand = {
  kind: "SHONBEN",
  rank: -20,
  multiplier: 1,
};

export type OfflineChinchiroHand = ChinchiroHand | ShonbenHand;

export type SpilledDieIndex = 0 | 1 | 2;

export type OfflineChinchiroRollOutcome =
  | { readonly kind: "dice"; readonly dice: DiceRoll }
  | {
      readonly kind: "shonben";
      readonly spilledDieIndex: SpilledDieIndex;
      readonly dice: DiceRoll;
    };

export interface OfflineDiceRollConfig {
  readonly handRates?: ChinchiroHandRateSetting;
  readonly shonbenRatePercent?: number;
}

export interface OfflineDiceRollResult {
  readonly outcome: OfflineChinchiroRollOutcome;
  readonly hand: OfflineChinchiroHand;
  readonly dice: DiceRoll;
  readonly isShonben: boolean;
  readonly spilledDieIndex: SpilledDieIndex | null;
}

export interface OfflineChinchiroRoundState {
  readonly parentId: string;
  readonly childIds: readonly string[];
  readonly baseBet: number;
  readonly childBets: Readonly<Record<string, number>>;
  readonly maxRolls: number;
  readonly phase: ChinchiroRoundState["phase"];
  readonly activeChildIndex: number;
  readonly rollsUsed: number;
  readonly parentHand: OfflineChinchiroHand | null;
  readonly childHands: Readonly<Record<string, OfflineChinchiroHand>>;
  readonly chipDeltas: Readonly<Record<string, number>>;
}

function clampUnitRandom(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  if (raw >= 1) return 1 - Number.EPSILON;
  return raw;
}

export function isShonbenHand(hand: OfflineChinchiroHand): hand is ShonbenHand {
  return hand.kind === "SHONBEN";
}

function isOfflineChinchiroRollOutcome(
  input: DiceRoll | OfflineChinchiroRollOutcome,
): input is OfflineChinchiroRollOutcome {
  return !Array.isArray(input);
}

export function normalizeOfflineRollOutcome(
  input: DiceRoll | OfflineChinchiroRollOutcome,
): OfflineChinchiroRollOutcome {
  if (isOfflineChinchiroRollOutcome(input)) {
    return input;
  }
  return { kind: "dice", dice: input };
}

export function evaluateOfflineHand(outcome: OfflineChinchiroRollOutcome): OfflineChinchiroHand {
  if (outcome.kind === "shonben") {
    return SHONBEN_HAND;
  }
  return evaluateHand(outcome.dice);
}

function resolveOfflineWinningMultiplier(
  winnerHand: OfflineChinchiroHand,
  loserHand: OfflineChinchiroHand,
): number {
  if (winnerHand.kind === "HIFUMI") {
    return 1;
  }
  if (loserHand.kind === "HIFUMI") {
    return Math.max(winnerHand.multiplier, loserHand.multiplier);
  }
  return winnerHand.multiplier;
}

export function resolveOfflineMatchup(
  parentHand: OfflineChinchiroHand,
  childHand: OfflineChinchiroHand,
  baseBet: number,
): MatchupResult {
  if (parentHand.rank === childHand.rank) {
    return { winner: "draw", childChipDelta: 0, parentChipDelta: 0 };
  }

  if (parentHand.rank > childHand.rank) {
    const transfer = baseBet * resolveOfflineWinningMultiplier(parentHand, childHand);
    return { winner: "parent", childChipDelta: -transfer, parentChipDelta: transfer };
  }

  const transfer = baseBet * resolveOfflineWinningMultiplier(childHand, parentHand);
  return { winner: "child", childChipDelta: transfer, parentChipDelta: -transfer };
}

function shouldTriggerShonben(shonbenRate: number, rng: Rng): boolean {
  if (shonbenRate >= 100) return true;
  if (shonbenRate <= 0) return false;
  return clampUnitRandom(rng()) * 100 < shonbenRate;
}

export function drawOfflineDiceRoll(
  config: OfflineDiceRollConfig = {},
  rng: Rng = Math.random,
): OfflineDiceRollResult {
  const shonbenRate = config.shonbenRatePercent ?? DEFAULT_SHONBEN_RATE_PERCENT;
  if (!isValidShonbenRatePercent(shonbenRate)) {
    throw new Error("不正なションベン確率設定です");
  }
  if (config.handRates && !isValidChinchiroHandRateSetting(config.handRates)) {
    throw new Error("不正なチンチロ役確率設定です");
  }

  const isShonben = shouldTriggerShonben(shonbenRate, rng);

  if (isShonben) {
    const spilledDieIndex = Math.min(2, Math.floor(clampUnitRandom(rng()) * 3)) as SpilledDieIndex;
    const dice = rollThreeDice(rng);
    return {
      outcome: { kind: "shonben", spilledDieIndex, dice },
      hand: SHONBEN_HAND,
      dice,
      isShonben: true,
      spilledDieIndex,
    };
  }

  const dice = rollThreeDiceWithSettings(config.handRates, rng);
  return {
    outcome: { kind: "dice", dice },
    hand: evaluateHand(dice),
    dice,
    isShonben: false,
    spilledDieIndex: null,
  };
}

function settleOfflineRound(
  state: OfflineChinchiroRoundState,
  parentHand: OfflineChinchiroHand,
): OfflineChinchiroRoundState {
  if (state.childIds.length === 0) {
    throw new Error("不正なラウンド状態です");
  }
  const deltas: Record<string, number> = { [state.parentId]: 0 };

  for (const childId of state.childIds) {
    const childHand = Object.hasOwn(state.childHands, childId)
      ? state.childHands[childId]
      : undefined;
    if (!childHand) {
      throw new Error("不正なラウンド状態です");
    }
    const childBet = Object.hasOwn(state.childBets, childId)
      ? (state.childBets[childId] ?? state.baseBet)
      : state.baseBet;
    const result = resolveOfflineMatchup(parentHand, childHand, childBet);
    deltas[childId] = result.childChipDelta;
    deltas[state.parentId] = (deltas[state.parentId] ?? 0) + result.parentChipDelta;
  }

  return {
    ...state,
    phase: "SETTLED",
    parentHand,
    rollsUsed: 0,
    chipDeltas: deltas,
  };
}

export function applyOfflineRollToRound(
  state: OfflineChinchiroRoundState,
  input: DiceRoll | OfflineChinchiroRollOutcome,
): OfflineChinchiroRoundState {
  if (state.phase === "SETTLED") {
    throw new Error("精算済みのラウンドにはロールできません");
  }

  const outcome = normalizeOfflineRollOutcome(input);
  const hand = evaluateOfflineHand(outcome);
  const nextRollsUsed = state.rollsUsed + 1;

  if (state.phase === "CHILD_TURNS") {
    const activeChildId = state.childIds[state.activeChildIndex];
    if (!activeChildId) {
      throw new Error("不正なラウンド状態です");
    }

    if (hand.kind === "MENASHI" && nextRollsUsed < state.maxRolls) {
      return { ...state, rollsUsed: nextRollsUsed };
    }

    const nextChildHands: Record<string, OfflineChinchiroHand> = {
      ...state.childHands,
      [activeChildId]: hand,
    };
    const nextChildIndex = state.activeChildIndex + 1;

    if (nextChildIndex >= state.childIds.length) {
      return {
        ...state,
        phase: "PARENT_TURN",
        childHands: nextChildHands,
        activeChildIndex: state.childIds.length,
        rollsUsed: 0,
      };
    }

    return {
      ...state,
      childHands: nextChildHands,
      activeChildIndex: nextChildIndex,
      rollsUsed: 0,
    };
  }

  if (
    state.childIds.length === 0 ||
    !state.childIds.every(
      (id) => Object.hasOwn(state.childHands, id) && state.childHands[id] !== undefined,
    )
  ) {
    throw new Error("不正なラウンド状態です");
  }

  if (hand.kind === "MENASHI" && nextRollsUsed < state.maxRolls) {
    return { ...state, rollsUsed: nextRollsUsed };
  }

  return settleOfflineRound(state, hand);
}
