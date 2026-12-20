import { type DiceRoll, type DieValue, evaluateHand } from "@/domain/games/chinchiro/rules";
import {
  VITA_TRIGGER_RATE_BY_HAND,
  type VitaEligibleHandKind,
} from "@/domain/games/chinchiro/vita.data";

export const CHINCHIRO_RATE_KEYS = ["arashi", "pinzoro", "hifumi", "shigoro"] as const;
export type ChinchiroRateKey = (typeof CHINCHIRO_RATE_KEYS)[number];

export const VITA_FREQUENCY_PRESETS = ["none", "low", "normal", "high", "always"] as const;
export type VitaFrequencyPreset = (typeof VITA_FREQUENCY_PRESETS)[number];

export type ChinchiroRateWarningLevel = "normal" | "caution" | "high" | "extreme" | "danger";

export const CHINCHIRO_RATE_SUM_EPSILON = 1e-9;
export const CHINCHIRO_TOTAL_OUTCOMES = 216;
export const CHINCHIRO_REMAINING_POINT_WEIGHT = 90;
export const CHINCHIRO_REMAINING_MENASHI_WEIGHT = 108;
export const CHINCHIRO_REMAINING_TOTAL_WEIGHT =
  CHINCHIRO_REMAINING_POINT_WEIGHT + CHINCHIRO_REMAINING_MENASHI_WEIGHT;

export const CHINCHIRO_DANGER_BANNER_TEXT = "⚠️ DANGER ⚠️";

export interface ChinchiroRateKeyMeta {
  readonly key: ChinchiroRateKey;
  readonly label: string;
  readonly shortLabel: string;
  readonly defaultCount: number;
  readonly defaultFractionLabel: string;
  readonly defaultDisplayPercent: number;
}

export const CHINCHIRO_RATE_META: Readonly<Record<ChinchiroRateKey, ChinchiroRateKeyMeta>> = {
  arashi: {
    key: "arashi",
    label: "嵐 (222〜666)",
    shortLabel: "嵐",
    defaultCount: 5,
    defaultFractionLabel: "5/216",
    defaultDisplayPercent: 2.31,
  },
  pinzoro: {
    key: "pinzoro",
    label: "ピンゾロ (111)",
    shortLabel: "ピンゾロ",
    defaultCount: 1,
    defaultFractionLabel: "1/216",
    defaultDisplayPercent: 0.46,
  },
  hifumi: {
    key: "hifumi",
    label: "ヒフミ (123)",
    shortLabel: "ヒフミ",
    defaultCount: 6,
    defaultFractionLabel: "6/216",
    defaultDisplayPercent: 2.78,
  },
  shigoro: {
    key: "shigoro",
    label: "シゴロ (456)",
    shortLabel: "シゴロ",
    defaultCount: 6,
    defaultFractionLabel: "6/216",
    defaultDisplayPercent: 2.78,
  },
};

export interface VitaFrequencyPresetMeta {
  readonly value: VitaFrequencyPreset;
  readonly label: string;
  readonly description: string;
  readonly rates: Readonly<Record<VitaEligibleHandKind, number>>;
}

export const VITA_FREQUENCY_META: Readonly<Record<VitaFrequencyPreset, VitaFrequencyPresetMeta>> = {
  none: {
    value: "none",
    label: "なし",
    description: "ビタ押しを発生させません（全役 0%）",
    rates: { ARASHI: 0, PINZORO: 0, HIFUMI: 0, SHIGORO: 0 },
  },
  low: {
    value: "low",
    label: "少なめ",
    description: "嵐 20% ・ ピンゾロ 25% ・ ヒフミ 25% ・ シゴロ 15%（フリーズ時は免除）",
    rates: { ARASHI: 0.2, PINZORO: 0.25, HIFUMI: 0.25, SHIGORO: 0.15 },
  },
  normal: {
    value: "normal",
    label: "通常",
    description: "嵐 40% ・ ピンゾロ 50% ・ ヒフミ 50% ・ シゴロ 30%（フリーズ時は免除）",
    rates: VITA_TRIGGER_RATE_BY_HAND,
  },
  high: {
    value: "high",
    label: "多め",
    description: "嵐 60% ・ ピンゾロ 75% ・ ヒフミ 75% ・ シゴロ 45%（フリーズ時は免除）",
    rates: { ARASHI: 0.6, PINZORO: 0.75, HIFUMI: 0.75, SHIGORO: 0.45 },
  },
  always: {
    value: "always",
    label: "必ず発生",
    description:
      "嵐・ピンゾロ・ヒフミ・シゴロで 100% 発生（フリーズ時は免除／通常役・目なしは対象外）",
    rates: { ARASHI: 1, PINZORO: 1, HIFUMI: 1, SHIGORO: 1 },
  },
};

export interface ChinchiroRateWarningMeta {
  readonly level: ChinchiroRateWarningLevel;
  readonly minPercent: number;
  readonly shortLabel: string | null;
  readonly entryBadge: string | null;
  readonly accentColor: string;
  readonly borderColor: string;
  readonly surfaceBg: string;
  readonly glowColor: string | null;
  readonly showDangerBanner: boolean;
  readonly redGlow: boolean;
}

export const CHINCHIRO_RATE_WARNING_META: Readonly<
  Record<ChinchiroRateWarningLevel, ChinchiroRateWarningMeta>
> = {
  normal: {
    level: "normal",
    minPercent: 0,
    shortLabel: null,
    entryBadge: null,
    accentColor: "#F6D395",
    borderColor: "rgba(246, 211, 149, 0.34)",
    surfaceBg: "#14090E",
    glowColor: null,
    showDangerBanner: false,
    redGlow: false,
  },
  caution: {
    level: "caution",
    minPercent: 10,
    shortLabel: "注意 10%+",
    entryBadge: "注意",
    accentColor: "#FACC15",
    borderColor: "rgba(250, 204, 21, 0.74)",
    surfaceBg: "rgba(250, 204, 21, 0.12)",
    glowColor: null,
    showDangerBanner: false,
    redGlow: false,
  },
  high: {
    level: "high",
    minPercent: 20,
    shortLabel: "高め 20%+",
    entryBadge: "高め",
    accentColor: "#FB923C",
    borderColor: "rgba(251, 146, 60, 0.80)",
    surfaceBg: "rgba(251, 146, 60, 0.16)",
    glowColor: null,
    showDangerBanner: false,
    redGlow: false,
  },
  extreme: {
    level: "extreme",
    minPercent: 30,
    shortLabel: "超高確率 30%+",
    entryBadge: "超高確率",
    accentColor: "#FF4D5E",
    borderColor: "rgba(255, 77, 94, 0.92)",
    surfaceBg: "rgba(255, 42, 60, 0.18)",
    glowColor: "#FF2A3C",
    showDangerBanner: false,
    redGlow: true,
  },
  danger: {
    level: "danger",
    minPercent: 50,
    shortLabel: "DANGER 50%+",
    entryBadge: "DANGER",
    accentColor: "#FF2A3C",
    borderColor: "#FF2A3C",
    surfaceBg: "#1F0509",
    glowColor: "#FF172B",
    showDangerBanner: true,
    redGlow: true,
  },
};

export interface ChinchiroRollGroups {
  readonly arashi: readonly DiceRoll[];
  readonly pinzoro: readonly DiceRoll[];
  readonly hifumi: readonly DiceRoll[];
  readonly shigoro: readonly DiceRoll[];
  readonly point: readonly DiceRoll[];
  readonly menashi: readonly DiceRoll[];
}

function buildChinchiroRollGroups(): ChinchiroRollGroups {
  const arashi: DiceRoll[] = [];
  const pinzoro: DiceRoll[] = [];
  const hifumi: DiceRoll[] = [];
  const shigoro: DiceRoll[] = [];
  const point: DiceRoll[] = [];
  const menashi: DiceRoll[] = [];
  const faces: readonly DieValue[] = [1, 2, 3, 4, 5, 6];

  for (const a of faces) {
    for (const b of faces) {
      for (const c of faces) {
        const roll: DiceRoll = [a, b, c];
        switch (evaluateHand(roll).kind) {
          case "ARASHI":
            arashi.push(roll);
            break;
          case "PINZORO":
            pinzoro.push(roll);
            break;
          case "HIFUMI":
            hifumi.push(roll);
            break;
          case "SHIGORO":
            shigoro.push(roll);
            break;
          case "POINT":
            point.push(roll);
            break;
          case "MENASHI":
            menashi.push(roll);
            break;
        }
      }
    }
  }

  return { arashi, pinzoro, hifumi, shigoro, point, menashi };
}

export const CHINCHIRO_ROLL_GROUPS: ChinchiroRollGroups = buildChinchiroRollGroups();
