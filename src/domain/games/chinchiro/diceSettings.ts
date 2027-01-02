import { formatRatePercent, parseRatePercentInput } from "@/domain/games/chinchiro/gameSettings";

export const CHINCHIRO_RENDERER_MODES = ["slot", "dice"] as const;
export type ChinchiroRendererMode = (typeof CHINCHIRO_RENDERER_MODES)[number];

export const DEFAULT_CHINCHIRO_RENDERER_MODE: ChinchiroRendererMode = "slot";
export const DEFAULT_SHONBEN_RATE_PERCENT = 0;

export interface OfflineChinchiroDiceSettings {
  readonly rendererMode: ChinchiroRendererMode;
  readonly shonbenRatePercent: number;
}

export const DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS: OfflineChinchiroDiceSettings = {
  rendererMode: DEFAULT_CHINCHIRO_RENDERER_MODE,
  shonbenRatePercent: DEFAULT_SHONBEN_RATE_PERCENT,
};

export type ShonbenRateTextValidation =
  | { readonly valid: true; readonly value: number }
  | { readonly valid: false; readonly value: null };

export function isValidChinchiroRendererMode(value: unknown): value is ChinchiroRendererMode {
  return value === "slot" || value === "dice";
}

export function normalizeChinchiroRendererMode(value: unknown): ChinchiroRendererMode {
  return isValidChinchiroRendererMode(value) ? value : DEFAULT_CHINCHIRO_RENDERER_MODE;
}

export function isValidShonbenRatePercent(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

export function normalizeShonbenRatePercent(value: unknown): number {
  if (typeof value === "number" && isValidShonbenRatePercent(value)) {
    return value;
  }
  return DEFAULT_SHONBEN_RATE_PERCENT;
}

export function normalizeOfflineChinchiroDiceSettings(
  input?: {
    readonly rendererMode?: unknown;
    readonly shonbenRatePercent?: unknown;
  } | null,
): OfflineChinchiroDiceSettings {
  if (!input) {
    return DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS;
  }
  return {
    rendererMode: normalizeChinchiroRendererMode(input.rendererMode),
    shonbenRatePercent: normalizeShonbenRatePercent(input.shonbenRatePercent),
  };
}

export function areOfflineChinchiroDiceSettingsEqual(
  left: OfflineChinchiroDiceSettings | null | undefined,
  right: OfflineChinchiroDiceSettings | null | undefined,
): boolean {
  const a = normalizeOfflineChinchiroDiceSettings(left);
  const b = normalizeOfflineChinchiroDiceSettings(right);
  return a.rendererMode === b.rendererMode && a.shonbenRatePercent === b.shonbenRatePercent;
}

export function createShonbenRateText(ratePercent: number): string {
  return formatRatePercent(normalizeShonbenRatePercent(ratePercent));
}

export function validateShonbenRateText(raw: string): ShonbenRateTextValidation {
  const parsed = parseRatePercentInput(raw);
  if (!parsed.ok) {
    return { valid: false, value: null };
  }
  return { valid: true, value: parsed.value };
}

export function stepShonbenRateText(raw: string, delta: number): string {
  const parsed = parseRatePercentInput(raw);
  const base = parsed.ok ? parsed.value : DEFAULT_SHONBEN_RATE_PERCENT;
  const next = Math.min(100, Math.max(0, Math.round((base + delta) * 100) / 100));
  return formatRatePercent(next);
}
