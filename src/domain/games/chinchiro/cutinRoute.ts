import { type CutinTrigger, pickCutinMessage } from "@/domain/games/chinchiro/cutin";
import type {
  CutinKind,
  CutinProgressionMode,
  CutinStepMode,
  CutinTiming,
} from "@/domain/games/chinchiro/cutin.data";
import {
  CUTIN_EARLY_ROUTE_IDS,
  CUTIN_RED_ONWARD_ROUTE_IDS,
  CUTIN_ROUTE_BASE_PERCENT,
  CUTIN_ROUTE_IDS,
  type CutinInternalCategory,
  type CutinRouteId,
  NON_FREEZE_HIGH_EARLY_WEIGHTS,
  NON_FREEZE_HIGH_RED_ONWARD_SCALE,
  RED_CHAIN_START_TIMING_WEIGHTS,
  SINGLE_ROUTE_TIMING_WEIGHTS,
} from "@/domain/games/chinchiro/cutinRoute.data";
import { generateCutinStackPlacements } from "@/domain/games/chinchiro/cutinStack";
import {
  BANNER_STACK_DOUBLE_RATE_BY_FREQUENCY,
  DEFAULT_PRESENTATION_FREQUENCY,
  HIGH_FREQUENCY_NONE_RETENTION,
  type PresentationFrequency,
} from "@/domain/games/chinchiro/presentationFrequency.data";
import type { Rng } from "@/domain/games/chinchiro/probability";
import type { ChinchiroHand } from "@/domain/games/chinchiro/rules";

export interface ScheduledCutinPlan {
  readonly route: CutinRouteId;
  readonly startTiming: CutinTiming | null;
  readonly cuesByTiming: Readonly<Record<CutinTiming, readonly CutinTrigger[]>>;
}

const EMPTY_CUES_BY_TIMING: Readonly<Record<CutinTiming, readonly CutinTrigger[]>> = {
  spin_start: [],
  after_first_stop: [],
  after_second_stop: [],
};

export const EMPTY_CUTIN_PLAN: ScheduledCutinPlan = {
  route: "none",
  startTiming: null,
  cuesByTiming: EMPTY_CUES_BY_TIMING,
};

const CATEGORY_COLUMN_INDEX = {
  high: 0,
  point: 1,
  menashi: 2,
  hifumi: 3,
} as const;

const EARLY_WEIGHT_SUM = Object.values(NON_FREEZE_HIGH_EARLY_WEIGHTS).reduce(
  (sum, weight) => sum + weight,
  0,
);

function buildNonFreezeHighRouteProbabilities(): Readonly<Record<CutinRouteId, number>> {
  const result = {} as Record<CutinRouteId, number>;
  let redOnwardSum = 0;

  for (const route of CUTIN_RED_ONWARD_ROUTE_IDS) {
    const scaled = (CUTIN_ROUTE_BASE_PERCENT[route][0] / 100) * NON_FREEZE_HIGH_RED_ONWARD_SCALE;
    result[route] = scaled;
    redOnwardSum += scaled;
  }

  const remaining = Math.max(0, 1 - redOnwardSum);
  for (const route of CUTIN_EARLY_ROUTE_IDS) {
    result[route] = remaining * (NON_FREEZE_HIGH_EARLY_WEIGHTS[route] / EARLY_WEIGHT_SUM);
  }

  return result;
}

function buildDirectRouteProbabilities(col: 1 | 2 | 3): Readonly<Record<CutinRouteId, number>> {
  const result = {} as Record<CutinRouteId, number>;
  for (const route of CUTIN_ROUTE_IDS) {
    result[route] = CUTIN_ROUTE_BASE_PERCENT[route][col] / 100;
  }
  return result;
}

function buildHighFrequencyRouteProbabilities(
  base: Readonly<Record<CutinRouteId, number>>,
): Readonly<Record<CutinRouteId, number>> {
  const result = {} as Record<CutinRouteId, number>;
  const baseNone = base.none;
  const nextNone = baseNone * HIGH_FREQUENCY_NONE_RETENTION;
  const baseActiveSum = 1 - baseNone;
  const scale = baseActiveSum > 0 ? (1 - nextNone) / baseActiveSum : 0;

  for (const route of CUTIN_ROUTE_IDS) {
    result[route] = route === "none" ? nextNone : base[route] * scale;
  }
  return result;
}

function buildNoneRouteProbabilities(): Readonly<Record<CutinRouteId, number>> {
  const result = {} as Record<CutinRouteId, number>;
  for (const route of CUTIN_ROUTE_IDS) {
    result[route] = route === "none" ? 1 : 0;
  }
  return result;
}

const NORMAL_ROUTE_PROBABILITIES_BY_CATEGORY: Readonly<
  Record<CutinInternalCategory, Readonly<Record<CutinRouteId, number>>>
> = {
  high: buildNonFreezeHighRouteProbabilities(),
  point: buildDirectRouteProbabilities(CATEGORY_COLUMN_INDEX.point),
  menashi: buildDirectRouteProbabilities(CATEGORY_COLUMN_INDEX.menashi),
  hifumi: buildDirectRouteProbabilities(CATEGORY_COLUMN_INDEX.hifumi),
};

const HIGH_ROUTE_PROBABILITIES_BY_CATEGORY: Readonly<
  Record<CutinInternalCategory, Readonly<Record<CutinRouteId, number>>>
> = {
  high: buildHighFrequencyRouteProbabilities(NORMAL_ROUTE_PROBABILITIES_BY_CATEGORY.high),
  point: buildHighFrequencyRouteProbabilities(NORMAL_ROUTE_PROBABILITIES_BY_CATEGORY.point),
  menashi: buildHighFrequencyRouteProbabilities(NORMAL_ROUTE_PROBABILITIES_BY_CATEGORY.menashi),
  hifumi: buildHighFrequencyRouteProbabilities(NORMAL_ROUTE_PROBABILITIES_BY_CATEGORY.hifumi),
};

const NONE_ROUTE_PROBABILITIES: Readonly<Record<CutinRouteId, number>> =
  buildNoneRouteProbabilities();

export function classifyCutinInternalCategory(hand: ChinchiroHand): CutinInternalCategory {
  if (hand.kind === "PINZORO" || hand.kind === "ARASHI" || hand.kind === "SHIGORO") {
    return "high";
  }
  if (hand.kind === "POINT") return "point";
  if (hand.kind === "MENASHI") return "menashi";
  return "hifumi";
}

export function getCutinRouteProbabilities(
  category: CutinInternalCategory,
  frequency: PresentationFrequency = DEFAULT_PRESENTATION_FREQUENCY,
): Readonly<Record<CutinRouteId, number>> {
  if (frequency === "none") return NONE_ROUTE_PROBABILITIES;
  if (frequency === "high") return HIGH_ROUTE_PROBABILITIES_BY_CATEGORY[category];
  return NORMAL_ROUTE_PROBABILITIES_BY_CATEGORY[category];
}

export function rollCutinRoute(
  hand: ChinchiroHand,
  rng: Rng = Math.random,
  frequency: PresentationFrequency = DEFAULT_PRESENTATION_FREQUENCY,
): CutinRouteId {
  if (frequency === "none") return "none";
  const probs = getCutinRouteProbabilities(classifyCutinInternalCategory(hand), frequency);
  const raw = rng();
  const draw = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  let cumulative = 0;
  let fallback: CutinRouteId = "none";

  for (const route of CUTIN_ROUTE_IDS) {
    const p = probs[route];
    if (p <= 0) continue;
    fallback = route;
    cumulative += p;
    if (draw < cumulative) return route;
  }

  return fallback;
}

function pickWeightedTiming(weights: Readonly<Record<CutinTiming, number>>, rng: Rng): CutinTiming {
  const raw = rng();
  const draw = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  if (draw < weights.spin_start) return "spin_start";
  if (draw < weights.spin_start + weights.after_first_stop) return "after_first_stop";
  return "after_second_stop";
}

function resolveProgressionMode(stepCount: number, stepMode: CutinStepMode): CutinProgressionMode {
  if (stepCount === 1) return "single";
  return stepMode === "auto" ? "auto_burst" : "tap_step";
}

function buildCutinTrigger(
  timing: CutinTiming,
  kinds: readonly CutinKind[],
  stepMode: CutinStepMode,
  usedMessages: Set<string>,
  rng: Rng,
): CutinTrigger {
  const placements = generateCutinStackPlacements(kinds, rng);
  const steps = kinds.map((kind, index) => {
    const message = pickCutinMessage(kind, rng, usedMessages) ?? pickCutinMessage(kind, rng) ?? "";
    usedMessages.add(message);
    return {
      kind,
      mode: stepMode,
      message,
      placement: placements[index] ?? null,
    };
  });
  const last = steps[steps.length - 1];
  const progressionMode = resolveProgressionMode(steps.length, stepMode);

  return {
    kind: last?.kind ?? kinds[0] ?? "blue",
    timing,
    message: last?.message ?? "",
    steps,
    progressionMode,
  };
}

function resolveOptionalStackKinds(
  kind: "blue" | "green" | "yellow" | "red",
  frequency: PresentationFrequency,
  rng: Rng,
): readonly CutinKind[] {
  return rng() < BANNER_STACK_DOUBLE_RATE_BY_FREQUENCY[frequency] ? [kind, kind] : [kind];
}

function buildRedChainPlan(
  route: "red_stop" | "red_rainbow_stop" | "red_rainbow_vip",
  frequency: PresentationFrequency,
  usedMessages: Set<string>,
  rng: Rng,
): ScheduledCutinPlan {
  const startTiming = pickWeightedTiming(RED_CHAIN_START_TIMING_WEIGHTS, rng);
  const buckets: Record<CutinTiming, CutinTrigger[]> = {
    spin_start: [],
    after_first_stop: [],
    after_second_stop: [],
  };

  if (route === "red_stop") {
    const kinds = resolveOptionalStackKinds("red", frequency, rng);
    const stepMode: CutinStepMode = kinds.length > 1 && rng() < 0.5 ? "tap" : "auto";
    buckets[startTiming].push(buildCutinTrigger(startTiming, kinds, stepMode, usedMessages, rng));
    return { route, startTiming, cuesByTiming: buckets };
  }

  if (route === "red_rainbow_stop") {
    if (startTiming === "spin_start") {
      buckets.spin_start.push(buildCutinTrigger("spin_start", ["red"], "auto", usedMessages, rng));
      buckets.after_first_stop.push(
        buildCutinTrigger("after_first_stop", ["rainbow"], "auto", usedMessages, rng),
      );
    } else if (startTiming === "after_first_stop") {
      buckets.after_first_stop.push(
        buildCutinTrigger("after_first_stop", ["red"], "auto", usedMessages, rng),
      );
      buckets.after_second_stop.push(
        buildCutinTrigger("after_second_stop", ["rainbow"], "auto", usedMessages, rng),
      );
    } else {
      buckets.after_second_stop.push(
        buildCutinTrigger("after_second_stop", ["red", "rainbow"], "auto", usedMessages, rng),
      );
    }
    return { route, startTiming, cuesByTiming: buckets };
  }

  const vipKind: "vip_hip" | "vip_cleavage" = rng() < 0.5 ? "vip_hip" : "vip_cleavage";
  if (startTiming === "spin_start") {
    buckets.spin_start.push(buildCutinTrigger("spin_start", ["red"], "auto", usedMessages, rng));
    buckets.after_first_stop.push(
      buildCutinTrigger("after_first_stop", ["rainbow"], "auto", usedMessages, rng),
    );
    buckets.after_second_stop.push(
      buildCutinTrigger("after_second_stop", [vipKind], "auto", usedMessages, rng),
    );
  } else if (startTiming === "after_first_stop") {
    buckets.after_first_stop.push(
      buildCutinTrigger("after_first_stop", ["red"], "auto", usedMessages, rng),
    );
    buckets.after_second_stop.push(
      buildCutinTrigger("after_second_stop", ["rainbow"], "auto", usedMessages, rng),
      buildCutinTrigger("after_second_stop", [vipKind], "auto", usedMessages, rng),
    );
  } else {
    buckets.after_second_stop.push(
      buildCutinTrigger("after_second_stop", ["red", "rainbow"], "auto", usedMessages, rng),
      buildCutinTrigger("after_second_stop", [vipKind], "auto", usedMessages, rng),
    );
  }
  return { route, startTiming, cuesByTiming: buckets };
}

export function buildCutinPlanForSpin(
  internalHand: ChinchiroHand,
  freezePlanned: boolean,
  rng: Rng = Math.random,
  frequency: PresentationFrequency = DEFAULT_PRESENTATION_FREQUENCY,
): ScheduledCutinPlan {
  if (freezePlanned || frequency === "none") return EMPTY_CUTIN_PLAN;
  const route = rollCutinRoute(internalHand, rng, frequency);
  if (route === "none") return EMPTY_CUTIN_PLAN;

  const usedMessages = new Set<string>();
  if (route === "red_stop" || route === "red_rainbow_stop" || route === "red_rainbow_vip") {
    return buildRedChainPlan(route, frequency, usedMessages, rng);
  }

  const startTiming = pickWeightedTiming(SINGLE_ROUTE_TIMING_WEIGHTS, rng);
  const buckets: Record<CutinTiming, CutinTrigger[]> = {
    spin_start: [],
    after_first_stop: [],
    after_second_stop: [],
  };

  if (route === "blue" || route === "green" || route === "yellow") {
    const kinds = resolveOptionalStackKinds(route, frequency, rng);
    const stepMode: CutinStepMode = kinds.length > 1 && rng() < 0.5 ? "tap" : "auto";
    buckets[startTiming].push(buildCutinTrigger(startTiming, kinds, stepMode, usedMessages, rng));
  } else {
    buckets[startTiming].push(buildCutinTrigger(startTiming, [route], "auto", usedMessages, rng));
  }

  return { route, startTiming, cuesByTiming: buckets };
}
