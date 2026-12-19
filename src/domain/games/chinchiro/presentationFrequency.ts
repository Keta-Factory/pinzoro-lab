import {
  DEFAULT_PRESENTATION_FREQUENCY,
  PRESENTATION_FREQUENCY_OPTIONS,
  type PresentationFrequency,
  type PresentationFrequencyOption,
} from "@/domain/games/chinchiro/presentationFrequency.data";
import type { Rng } from "@/domain/games/chinchiro/probability";

const PRESENTATION_SEED_MIX = 0x9e3779b9;
const UINT32_RANGE = 4294967296;

export function resolvePresentationFrequency(
  frequency: PresentationFrequency | undefined,
): PresentationFrequency {
  return frequency ?? DEFAULT_PRESENTATION_FREQUENCY;
}

export function getPresentationFrequencyOption(
  frequency: PresentationFrequency,
): PresentationFrequencyOption {
  const found = PRESENTATION_FREQUENCY_OPTIONS.find((option) => option.id === frequency);
  if (found) return found;
  const fallback = PRESENTATION_FREQUENCY_OPTIONS[1];
  if (!fallback) {
    throw new Error("演出頻度オプション定義が見つかりません");
  }
  return fallback;
}

export function derivePresentationRng(seedDraw: number): Rng {
  const clamped = Number.isFinite(seedDraw)
    ? Math.min(1 - Number.EPSILON, Math.max(0, seedDraw))
    : 0;
  let state = ((Math.floor(clamped * UINT32_RANGE) >>> 0) ^ PRESENTATION_SEED_MIX) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
  };
}
