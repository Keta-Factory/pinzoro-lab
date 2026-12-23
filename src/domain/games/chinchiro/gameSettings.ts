import {
  CHINCHIRO_RATE_KEYS,
  CHINCHIRO_RATE_META,
  CHINCHIRO_RATE_SUM_EPSILON,
  CHINCHIRO_REMAINING_MENASHI_WEIGHT,
  CHINCHIRO_REMAINING_POINT_WEIGHT,
  CHINCHIRO_REMAINING_TOTAL_WEIGHT,
  CHINCHIRO_ROLL_GROUPS,
  CHINCHIRO_TOTAL_OUTCOMES,
  type ChinchiroRateKey,
  type ChinchiroRateWarningLevel,
  type VitaFrequencyPreset,
} from "@/domain/games/chinchiro/gameSettings.data";
import { type Rng, rollThreeDice } from "@/domain/games/chinchiro/probability";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";

export interface ChinchiroCustomHandRates {
  readonly arashi: number;
  readonly pinzoro: number;
  readonly hifumi: number;
  readonly shigoro: number;
}

export type ChinchiroHandRateSetting =
  | { readonly mode: "default" }
  | { readonly mode: "custom"; readonly rates: ChinchiroCustomHandRates };

export interface ChinchiroMatchSettings {
  readonly handRates: ChinchiroHandRateSetting;
  readonly vitaFrequency: VitaFrequencyPreset;
}

export type ChinchiroRateValidationResult =
  | {
      readonly valid: true;
      readonly totalPercent: number;
      readonly remainingPercent: number;
      readonly pointPercent: number;
      readonly menashiPercent: number;
    }
  | {
      readonly valid: false;
      readonly reason: "INVALID_VALUE" | "TOTAL_EXCEEDS_100";
      readonly invalidKeys: readonly ChinchiroRateKey[];
      readonly totalPercent: number;
    };

export interface EffectiveHandRatePercents {
  readonly arashi: number;
  readonly pinzoro: number;
  readonly hifumi: number;
  readonly shigoro: number;
  readonly point: number;
  readonly menashi: number;
  readonly totalSpecial: number;
  readonly remaining: number;
}

export interface ChinchiroRateDraft {
  readonly isDefault: boolean;
  readonly texts: Readonly<Record<ChinchiroRateKey, string>>;
}

export type ChinchiroRateDraftValidation =
  | {
      readonly valid: true;
      readonly setting: ChinchiroHandRateSetting;
      readonly totalPercent: number;
      readonly remainingPercent: number;
      readonly pointPercent: number;
      readonly menashiPercent: number;
      readonly numericValues: Readonly<Record<ChinchiroRateKey, number>>;
    }
  | {
      readonly valid: false;
      readonly reason: "INVALID_VALUE" | "TOTAL_EXCEEDS_100";
      readonly invalidKeys: readonly ChinchiroRateKey[];
      readonly totalPercent: number;
      readonly numericValues: Readonly<Record<ChinchiroRateKey, number | null>>;
    };

export const DEFAULT_CHINCHIRO_HAND_RATE_SETTING: ChinchiroHandRateSetting = {
  mode: "default",
};

export const DEFAULT_CHINCHIRO_MATCH_SETTINGS: ChinchiroMatchSettings = {
  handRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  vitaFrequency: "normal",
};

const WARNING_LEVEL_RANK: Readonly<Record<ChinchiroRateWarningLevel, number>> = {
  normal: 0,
  caution: 1,
  high: 2,
  extreme: 3,
  danger: 4,
};

function isValidRateValue(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

export function validateChinchiroCustomHandRates(
  rates: ChinchiroCustomHandRates,
): ChinchiroRateValidationResult {
  const invalidKeys: ChinchiroRateKey[] = [];
  let sum = 0;

  for (const key of CHINCHIRO_RATE_KEYS) {
    const value = rates[key];
    if (!isValidRateValue(value)) {
      invalidKeys.push(key);
    } else {
      sum += value;
    }
  }

  if (invalidKeys.length > 0) {
    return {
      valid: false,
      reason: "INVALID_VALUE",
      invalidKeys,
      totalPercent: sum,
    };
  }

  if (sum > 100 + CHINCHIRO_RATE_SUM_EPSILON) {
    return {
      valid: false,
      reason: "TOTAL_EXCEEDS_100",
      invalidKeys: [],
      totalPercent: sum,
    };
  }

  const clampedTotal = Math.min(100, sum);
  const remainingPercent = Math.max(0, 100 - clampedTotal);
  return {
    valid: true,
    totalPercent: clampedTotal,
    remainingPercent,
    pointPercent:
      (remainingPercent * CHINCHIRO_REMAINING_POINT_WEIGHT) / CHINCHIRO_REMAINING_TOTAL_WEIGHT,
    menashiPercent:
      (remainingPercent * CHINCHIRO_REMAINING_MENASHI_WEIGHT) / CHINCHIRO_REMAINING_TOTAL_WEIGHT,
  };
}

export function isValidChinchiroHandRateSetting(setting: ChinchiroHandRateSetting): boolean {
  if (setting.mode === "default") return true;
  return validateChinchiroCustomHandRates(setting.rates).valid;
}

export function getEffectiveHandRatePercents(
  setting: ChinchiroHandRateSetting,
): EffectiveHandRatePercents {
  if (setting.mode === "default") {
    const arashi = (CHINCHIRO_RATE_META.arashi.defaultCount / CHINCHIRO_TOTAL_OUTCOMES) * 100;
    const pinzoro = (CHINCHIRO_RATE_META.pinzoro.defaultCount / CHINCHIRO_TOTAL_OUTCOMES) * 100;
    const hifumi = (CHINCHIRO_RATE_META.hifumi.defaultCount / CHINCHIRO_TOTAL_OUTCOMES) * 100;
    const shigoro = (CHINCHIRO_RATE_META.shigoro.defaultCount / CHINCHIRO_TOTAL_OUTCOMES) * 100;
    const point = (CHINCHIRO_REMAINING_POINT_WEIGHT / CHINCHIRO_TOTAL_OUTCOMES) * 100;
    const menashi = (CHINCHIRO_REMAINING_MENASHI_WEIGHT / CHINCHIRO_TOTAL_OUTCOMES) * 100;
    return {
      arashi,
      pinzoro,
      hifumi,
      shigoro,
      point,
      menashi,
      totalSpecial: arashi + pinzoro + hifumi + shigoro,
      remaining: point + menashi,
    };
  }

  const rawTotalSpecial =
    setting.rates.arashi + setting.rates.pinzoro + setting.rates.hifumi + setting.rates.shigoro;
  const totalSpecial =
    rawTotalSpecial <= 100 + CHINCHIRO_RATE_SUM_EPSILON
      ? Math.min(100, rawTotalSpecial)
      : rawTotalSpecial;
  const remaining = Math.max(0, 100 - totalSpecial);
  return {
    arashi: setting.rates.arashi,
    pinzoro: setting.rates.pinzoro,
    hifumi: setting.rates.hifumi,
    shigoro: setting.rates.shigoro,
    point: (remaining * CHINCHIRO_REMAINING_POINT_WEIGHT) / CHINCHIRO_REMAINING_TOTAL_WEIGHT,
    menashi: (remaining * CHINCHIRO_REMAINING_MENASHI_WEIGHT) / CHINCHIRO_REMAINING_TOTAL_WEIGHT,
    totalSpecial,
    remaining,
  };
}

export function getHandRateWarningLevel(percent: number): ChinchiroRateWarningLevel {
  if (!Number.isFinite(percent) || percent < 10) return "normal";
  if (percent < 20) return "caution";
  if (percent < 30) return "high";
  if (percent < 50) return "extreme";
  return "danger";
}

function pickHigherWarningLevel(
  left: ChinchiroRateWarningLevel,
  right: ChinchiroRateWarningLevel,
): ChinchiroRateWarningLevel {
  return WARNING_LEVEL_RANK[left] >= WARNING_LEVEL_RANK[right] ? left : right;
}

export function getMaxHandRateWarningLevel(
  setting: ChinchiroHandRateSetting | undefined,
): ChinchiroRateWarningLevel {
  if (!setting || setting.mode === "default") return "normal";
  let highest: ChinchiroRateWarningLevel = "normal";
  for (const key of CHINCHIRO_RATE_KEYS) {
    const value = setting.rates[key];
    if (isValidRateValue(value)) {
      highest = pickHigherWarningLevel(highest, getHandRateWarningLevel(value));
    }
  }
  return highest;
}

export function getMaxDraftWarningLevel(
  numericValues: Readonly<Record<ChinchiroRateKey, number | null>>,
): ChinchiroRateWarningLevel {
  let highest: ChinchiroRateWarningLevel = "normal";
  for (const key of CHINCHIRO_RATE_KEYS) {
    const value = numericValues[key];
    if (value !== null && isValidRateValue(value)) {
      highest = pickHigherWarningLevel(highest, getHandRateWarningLevel(value));
    }
  }
  return highest;
}

export function resolveVitaFrequency(
  allowVita: boolean,
  vitaFrequency?: VitaFrequencyPreset,
): VitaFrequencyPreset {
  if (!allowVita) return "none";
  return vitaFrequency ?? "normal";
}

export function areChinchiroHandRateSettingsEqual(
  left: ChinchiroHandRateSetting | undefined,
  right: ChinchiroHandRateSetting | undefined,
): boolean {
  const a = left ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
  const b = right ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
  if (a.mode !== b.mode) return false;
  if (a.mode === "default" || b.mode === "default") return true;
  return CHINCHIRO_RATE_KEYS.every((key) => a.rates[key] === b.rates[key]);
}

export function areChinchiroMatchSettingsEqual(
  left: ChinchiroMatchSettings,
  right: ChinchiroMatchSettings,
): boolean {
  return (
    left.vitaFrequency === right.vitaFrequency &&
    areChinchiroHandRateSettingsEqual(left.handRates, right.handRates)
  );
}

function clampUnitRandom(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  if (raw >= 1) return 1 - Number.EPSILON;
  return raw;
}

function pickUniformRoll(rolls: readonly DiceRoll[], rng: Rng): DiceRoll {
  if (rolls.length === 1) {
    const only = rolls[0];
    return only ? [only[0], only[1], only[2]] : [1, 1, 1];
  }
  const index = Math.min(rolls.length - 1, Math.floor(clampUnitRandom(rng()) * rolls.length));
  const chosen = rolls[index] ?? rolls[0];
  return chosen ? [chosen[0], chosen[1], chosen[2]] : [1, 1, 1];
}

export function rollThreeDiceWithSettings(
  handRates: ChinchiroHandRateSetting | undefined,
  rng: Rng = Math.random,
): DiceRoll {
  if (!handRates || handRates.mode === "default") {
    return rollThreeDice(rng);
  }

  const validation = validateChinchiroCustomHandRates(handRates.rates);
  if (!validation.valid) {
    throw new Error("不正なチンチロ役確率設定です");
  }

  const buckets: { readonly rolls: readonly DiceRoll[]; readonly weight: number }[] = [];
  if (handRates.rates.arashi > 0) {
    buckets.push({ rolls: CHINCHIRO_ROLL_GROUPS.arashi, weight: handRates.rates.arashi });
  }
  if (handRates.rates.pinzoro > 0) {
    buckets.push({ rolls: CHINCHIRO_ROLL_GROUPS.pinzoro, weight: handRates.rates.pinzoro });
  }
  if (handRates.rates.hifumi > 0) {
    buckets.push({ rolls: CHINCHIRO_ROLL_GROUPS.hifumi, weight: handRates.rates.hifumi });
  }
  if (handRates.rates.shigoro > 0) {
    buckets.push({ rolls: CHINCHIRO_ROLL_GROUPS.shigoro, weight: handRates.rates.shigoro });
  }
  if (validation.remainingPercent > 0) {
    buckets.push({ rolls: CHINCHIRO_ROLL_GROUPS.point, weight: validation.pointPercent });
    buckets.push({ rolls: CHINCHIRO_ROLL_GROUPS.menashi, weight: validation.menashiPercent });
  }

  if (buckets.length === 0) {
    return rollThreeDice(rng);
  }

  const totalWeight = buckets.reduce((sum, bucket) => sum + bucket.weight, 0);
  const draw = clampUnitRandom(rng()) * totalWeight;
  let cumulative = 0;
  let selected = buckets[buckets.length - 1];
  for (const bucket of buckets) {
    cumulative += bucket.weight;
    if (draw < cumulative) {
      selected = bucket;
      break;
    }
  }

  return selected ? pickUniformRoll(selected.rolls, rng) : rollThreeDice(rng);
}

export function formatRatePercent(percent: number): string {
  if (!Number.isFinite(percent)) return "0";
  const rounded = Math.round(percent * 100) / 100;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(2).replace(/0$/, "");
}

export function parseRatePercentInput(
  raw: string,
): { readonly ok: true; readonly value: number } | { readonly ok: false } {
  const normalized = raw
    .trim()
    .replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return { ok: false };
  }
  const value = Number(normalized);
  if (!isValidRateValue(value)) {
    return { ok: false };
  }
  return { ok: true, value };
}

export function createRateDraftFromSetting(setting: ChinchiroHandRateSetting): ChinchiroRateDraft {
  if (setting.mode === "default") {
    return {
      isDefault: true,
      texts: {
        arashi: formatRatePercent(CHINCHIRO_RATE_META.arashi.defaultDisplayPercent),
        pinzoro: formatRatePercent(CHINCHIRO_RATE_META.pinzoro.defaultDisplayPercent),
        hifumi: formatRatePercent(CHINCHIRO_RATE_META.hifumi.defaultDisplayPercent),
        shigoro: formatRatePercent(CHINCHIRO_RATE_META.shigoro.defaultDisplayPercent),
      },
    };
  }
  return {
    isDefault: false,
    texts: {
      arashi: formatRatePercent(setting.rates.arashi),
      pinzoro: formatRatePercent(setting.rates.pinzoro),
      hifumi: formatRatePercent(setting.rates.hifumi),
      shigoro: formatRatePercent(setting.rates.shigoro),
    },
  };
}

export function updateRateDraftField(
  draft: ChinchiroRateDraft,
  key: ChinchiroRateKey,
  nextText: string,
): ChinchiroRateDraft {
  return {
    isDefault: false,
    texts: {
      ...draft.texts,
      [key]: nextText,
    },
  };
}

export function stepRateDraftField(
  draft: ChinchiroRateDraft,
  key: ChinchiroRateKey,
  delta: number,
): ChinchiroRateDraft {
  const parsed = parseRatePercentInput(draft.texts[key]);
  const base = parsed.ok ? parsed.value : 0;
  const next = Math.min(100, Math.max(0, Math.round((base + delta) * 100) / 100));
  return updateRateDraftField(draft, key, formatRatePercent(next));
}

export function validateRateDraft(draft: ChinchiroRateDraft): ChinchiroRateDraftValidation {
  if (draft.isDefault) {
    const effective = getEffectiveHandRatePercents(DEFAULT_CHINCHIRO_HAND_RATE_SETTING);
    return {
      valid: true,
      setting: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
      totalPercent: effective.totalSpecial,
      remainingPercent: effective.remaining,
      pointPercent: effective.point,
      menashiPercent: effective.menashi,
      numericValues: {
        arashi: CHINCHIRO_RATE_META.arashi.defaultDisplayPercent,
        pinzoro: CHINCHIRO_RATE_META.pinzoro.defaultDisplayPercent,
        hifumi: CHINCHIRO_RATE_META.hifumi.defaultDisplayPercent,
        shigoro: CHINCHIRO_RATE_META.shigoro.defaultDisplayPercent,
      },
    };
  }

  const invalidKeys: ChinchiroRateKey[] = [];
  const parsedValues: Record<ChinchiroRateKey, number | null> = {
    arashi: null,
    pinzoro: null,
    hifumi: null,
    shigoro: null,
  };
  let sum = 0;

  for (const key of CHINCHIRO_RATE_KEYS) {
    const parsed = parseRatePercentInput(draft.texts[key]);
    if (!parsed.ok) {
      invalidKeys.push(key);
    } else {
      parsedValues[key] = parsed.value;
      sum += parsed.value;
    }
  }

  if (invalidKeys.length > 0) {
    return {
      valid: false,
      reason: "INVALID_VALUE",
      invalidKeys,
      totalPercent: sum,
      numericValues: parsedValues,
    };
  }

  const rates: ChinchiroCustomHandRates = {
    arashi: parsedValues.arashi ?? 0,
    pinzoro: parsedValues.pinzoro ?? 0,
    hifumi: parsedValues.hifumi ?? 0,
    shigoro: parsedValues.shigoro ?? 0,
  };
  const checked = validateChinchiroCustomHandRates(rates);
  if (!checked.valid) {
    return {
      valid: false,
      reason: checked.reason,
      invalidKeys: checked.invalidKeys,
      totalPercent: checked.totalPercent,
      numericValues: parsedValues,
    };
  }

  return {
    valid: true,
    setting: { mode: "custom", rates },
    totalPercent: checked.totalPercent,
    remainingPercent: checked.remainingPercent,
    pointPercent: checked.pointPercent,
    menashiPercent: checked.menashiPercent,
    numericValues: rates,
  };
}

export function formatChinchiroApplyTimingText(input: {
  readonly phase:
    | "before_start"
    | "casual_before_start"
    | "in_round"
    | "between_rounds"
    | "other_game"
    | "casual_next_roll";
  readonly applyFromRoundNo: number;
  readonly currentRoundNo?: number | null;
}): string {
  if (input.phase === "before_start") {
    return "開始前設定：第1局から全員に適用されます";
  }
  if (input.phase === "casual_before_start") {
    return "開始前設定：最初の1投から全員に適用されます";
  }
  if (input.phase === "casual_next_roll") {
    return "変更は次の1投から全員に適用されます";
  }
  if (input.phase === "other_game") {
    return "変更は次にチンチロを開始する局から全員に適用されます";
  }
  if (input.phase === "in_round" && input.currentRoundNo != null) {
    return `対局中の変更は次の局（第${input.applyFromRoundNo}局）から全員に適用されます（現在の第${input.currentRoundNo}局の再投・復帰・精算には影響しません）`;
  }
  return `変更は次の局（第${input.applyFromRoundNo}局）から全員に適用されます`;
}
