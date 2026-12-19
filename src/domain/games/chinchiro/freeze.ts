import type { StoppedReels } from "@/domain/games/chinchiro/cutin";
import {
  FREEZE_AUTO_STOP_INTERVAL_MS,
  FREEZE_AUTO_STOP_INTERVAL_REDUCED_MS,
  FREEZE_AUTO_STOP_LEAD_MS,
  FREEZE_AUTO_STOP_LEAD_REDUCED_MS,
  FREEZE_COMPLETION_HOLD_MS,
  FREEZE_COMPLETION_HOLD_REDUCED_MS,
  FREEZE_PATTERN_TIMELINES,
  FREEZE_PATTERNS,
  FREEZE_RESPIN_MS_PER_FACE,
  FREEZE_SILENT_DELAY_MAX_MS,
  FREEZE_SILENT_DELAY_MIN_MS,
  FREEZE_SILENT_DELAY_RATE,
  FREEZE_SILENT_DELAY_REDUCED_MS,
  FREEZE_TIMING_WEIGHTS,
  FREEZE_TOTAL_PROBABILITY_BY_DIE,
  type FreezePattern,
  type FreezeTargetDieValue,
  type FreezeTiming,
} from "@/domain/games/chinchiro/freeze.data";
import type {
  PresentationCue,
  ReelIndex,
  ReelRespinReason,
} from "@/domain/games/chinchiro/presentation";
import { detectReach, type ReachType, type Rng } from "@/domain/games/chinchiro/probability";
import type { DiceRoll, DieValue } from "@/domain/games/chinchiro/rules";

export interface FreezeTrigger {
  readonly pattern: FreezePattern;
  readonly timing: FreezeTiming;
  readonly targetDice: DiceRoll;
  readonly targetDieValue: FreezeTargetDieValue;
  readonly silentDelayMs: number;
  readonly respinMsPerFace: number;
}

export interface FreezeAutoStopSchedule {
  readonly respinStartDelayMs: number;
  readonly overlayDurationMs: number;
  readonly stopDelaysMs: readonly [number, number, number];
  readonly completionHoldMs: number;
}

export interface RespinPlanInput {
  readonly plannedSequence: DiceRoll;
  readonly stoppedReels: StoppedReels;
  readonly stopOrder: readonly ReelIndex[];
  readonly reelIndices: readonly ReelIndex[];
  readonly reason: ReelRespinReason;
  readonly mode: "preserve_stopped" | "override_stopped";
  readonly targetDice?: DiceRoll;
}

export interface RespinPlanResult {
  readonly nextPlanned: DiceRoll;
  readonly nextStoppedReels: StoppedReels;
  readonly nextStopOrder: readonly ReelIndex[];
  readonly reach: ReachType;
  readonly cue: PresentationCue;
  readonly isFreezeOverride: boolean;
}

const SHATTER_PRE_FINISH_STOP_OFFSET_MS = 180;

function isSameDiceRoll(a: DiceRoll, b: DiceRoll): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export function resolveFreezeTargetDieValue(dice: DiceRoll): FreezeTargetDieValue | null {
  if (dice[0] !== dice[1] || dice[1] !== dice[2]) return null;
  return dice[0];
}

export function isFreezeTargetRoll(dice: DiceRoll): boolean {
  return resolveFreezeTargetDieValue(dice) !== null;
}

export function getFreezeTotalRate(dice: DiceRoll): number {
  const dieValue = resolveFreezeTargetDieValue(dice);
  return dieValue === null ? 0 : FREEZE_TOTAL_PROBABILITY_BY_DIE[dieValue];
}

export function getFreezeConditionalRate(dice: DiceRoll, timing: FreezeTiming): number {
  const total = getFreezeTotalRate(dice);
  if (total <= 0) return 0;
  const w0 = FREEZE_TIMING_WEIGHTS.spin_start;
  const w1 = FREEZE_TIMING_WEIGHTS.first_stop;
  const w2 = FREEZE_TIMING_WEIGHTS.second_stop;
  if (timing === "spin_start") return total * w0;
  if (timing === "first_stop") return (total * w1) / (1 - total * w0);
  return (total * w2) / (1 - total * (w0 + w1));
}

export function rollFreezeTiming(rng: Rng = Math.random): FreezeTiming {
  const raw = rng();
  const draw = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  if (draw < FREEZE_TIMING_WEIGHTS.spin_start) return "spin_start";
  if (draw < FREEZE_TIMING_WEIGHTS.spin_start + FREEZE_TIMING_WEIGHTS.first_stop) {
    return "first_stop";
  }
  return "second_stop";
}

export function rollFreezePattern(rng: Rng = Math.random): FreezePattern {
  const rawIdx = Math.floor(rng() * FREEZE_PATTERNS.length);
  const clampedIdx = Math.min(FREEZE_PATTERNS.length - 1, Math.max(0, rawIdx));
  return FREEZE_PATTERNS[clampedIdx] ?? "signature_kiss";
}

export function rollFreezeSilentDelayMs(rng: Rng = Math.random): number {
  if (rng() >= FREEZE_SILENT_DELAY_RATE) return 0;
  const span = FREEZE_SILENT_DELAY_MAX_MS - FREEZE_SILENT_DELAY_MIN_MS + 1;
  const offset = Math.min(span - 1, Math.max(0, Math.floor(rng() * span)));
  return FREEZE_SILENT_DELAY_MIN_MS + offset;
}

export function rollFreezeExemption(
  internalDice: DiceRoll,
  rng: Rng = Math.random,
): FreezeTargetDieValue | null {
  const targetDieValue = resolveFreezeTargetDieValue(internalDice);
  if (targetDieValue === null) return null;
  if (rng() >= FREEZE_TOTAL_PROBABILITY_BY_DIE[targetDieValue]) return null;
  return targetDieValue;
}

export function buildPlannedFreezeTrigger(
  targetDieValue: FreezeTargetDieValue,
  rng: Rng = Math.random,
): FreezeTrigger {
  return {
    pattern: rollFreezePattern(rng),
    timing: rollFreezeTiming(rng),
    targetDice: [targetDieValue, targetDieValue, targetDieValue],
    targetDieValue,
    silentDelayMs: rollFreezeSilentDelayMs(rng),
    respinMsPerFace: FREEZE_RESPIN_MS_PER_FACE,
  };
}

export function rollPlannedFreeze(
  internalDice: DiceRoll,
  rng: Rng = Math.random,
): FreezeTrigger | null {
  const targetDieValue = rollFreezeExemption(internalDice, rng);
  if (targetDieValue === null) return null;
  return buildPlannedFreezeTrigger(targetDieValue, rng);
}

export function resolveEffectiveSilentDelayMs(
  silentDelayMs: number,
  reducedMotion: boolean,
): number {
  if (reducedMotion || silentDelayMs <= 0) return FREEZE_SILENT_DELAY_REDUCED_MS;
  return silentDelayMs;
}

export function resolveFreezeDurationMs(pattern: FreezePattern, reducedMotion: boolean): number {
  const timeline = FREEZE_PATTERN_TIMELINES[pattern];
  return reducedMotion ? timeline.reducedDurationMs : timeline.durationMs;
}

export function resolveFreezeRespinStartDelayMs(
  pattern: FreezePattern,
  reducedMotion: boolean,
): number {
  const timeline = FREEZE_PATTERN_TIMELINES[pattern];
  return reducedMotion ? timeline.reducedRespinStartOffsetMs : timeline.respinStartOffsetMs;
}

export function resolveFreezeAutoStopSchedule(
  pattern: FreezePattern,
  reducedMotion: boolean,
): FreezeAutoStopSchedule {
  const overlayDurationMs = resolveFreezeDurationMs(pattern, reducedMotion);
  const respinStartDelayMs = resolveFreezeRespinStartDelayMs(pattern, reducedMotion);
  const lead = reducedMotion ? FREEZE_AUTO_STOP_LEAD_REDUCED_MS : FREEZE_AUTO_STOP_LEAD_MS;
  const interval = reducedMotion
    ? FREEZE_AUTO_STOP_INTERVAL_REDUCED_MS
    : FREEZE_AUTO_STOP_INTERVAL_MS;
  const completionHoldMs = reducedMotion
    ? FREEZE_COMPLETION_HOLD_REDUCED_MS
    : FREEZE_COMPLETION_HOLD_MS;
  const firstStopDelayMs =
    pattern === "shatter"
      ? Math.max(respinStartDelayMs + lead, overlayDurationMs - SHATTER_PRE_FINISH_STOP_OFFSET_MS)
      : overlayDurationMs + lead;

  return {
    respinStartDelayMs,
    overlayDurationMs,
    stopDelaysMs: [firstStopDelayMs, firstStopDelayMs + interval, firstStopDelayMs + interval * 2],
    completionHoldMs,
  };
}

export function createFreezeTriggerCues(
  trigger: FreezeTrigger,
  reelIndices: readonly ReelIndex[],
): readonly PresentationCue[] {
  return [
    {
      type: "FREEZE",
      pattern: trigger.pattern,
      timing: trigger.timing,
      targetDice: trigger.targetDice,
      silentDelayMs: trigger.silentDelayMs,
      respinMsPerFace: trigger.respinMsPerFace,
    },
    {
      type: "REEL_RESPIN",
      reelIndices,
      reason: "freeze_override",
      nextPlannedDice: trigger.targetDice,
      msPerFace: trigger.respinMsPerFace,
    },
  ];
}

function unlockReelsForRespin(
  stoppedReels: StoppedReels,
  stopOrder: readonly ReelIndex[],
  effectiveIndices: readonly ReelIndex[],
  mode: "preserve_stopped" | "override_stopped",
): { readonly nextStoppedReels: StoppedReels; readonly nextStopOrder: readonly ReelIndex[] } {
  if (mode !== "override_stopped") {
    return { nextStoppedReels: stoppedReels, nextStopOrder: stopOrder };
  }
  const unlockSet = new Set<ReelIndex>(effectiveIndices);
  return {
    nextStoppedReels: [
      unlockSet.has(0) ? null : stoppedReels[0],
      unlockSet.has(1) ? null : stoppedReels[1],
      unlockSet.has(2) ? null : stoppedReels[2],
    ],
    nextStopOrder: stopOrder.filter((idx) => !unlockSet.has(idx)),
  };
}

export function resolveRespinPlan(input: RespinPlanInput): RespinPlanResult | null {
  const { plannedSequence, stoppedReels, stopOrder, reelIndices, reason, mode, targetDice } = input;
  if (reelIndices.length === 0) return null;
  if (targetDice !== undefined && !isSameDiceRoll(targetDice, plannedSequence)) return null;

  const isFreezeOverride = reason === "freeze_override" && mode === "override_stopped";
  if (isFreezeOverride && !isFreezeTargetRoll(plannedSequence)) return null;

  const uniqueIndices = Array.from(new Set(reelIndices));
  const effectiveIndices =
    mode === "override_stopped"
      ? uniqueIndices
      : uniqueIndices.filter((idx) => stoppedReels[idx] === null);
  if (effectiveIndices.length === 0) return null;

  const { nextStoppedReels, nextStopOrder } = unlockReelsForRespin(
    stoppedReels,
    stopOrder,
    effectiveIndices,
    mode,
  );
  if (!nextStoppedReels.every((val, idx) => val === null || val === plannedSequence[idx])) {
    return null;
  }

  const fixed = nextStopOrder
    .map((idx) => nextStoppedReels[idx])
    .filter((val): val is DieValue => val !== null);
  const reach: ReachType =
    fixed[0] !== undefined && fixed[1] !== undefined ? detectReach(fixed[0], fixed[1]) : "NONE";
  const cue: PresentationCue = isFreezeOverride
    ? {
        type: "REEL_RESPIN",
        reelIndices: effectiveIndices,
        reason,
        nextPlannedDice: plannedSequence,
        msPerFace: FREEZE_RESPIN_MS_PER_FACE,
      }
    : {
        type: "REEL_RESPIN",
        reelIndices: effectiveIndices,
        reason,
        nextPlannedDice: plannedSequence,
      };
  return {
    nextPlanned: plannedSequence,
    nextStoppedReels,
    nextStopOrder,
    reach,
    cue,
    isFreezeOverride,
  };
}
