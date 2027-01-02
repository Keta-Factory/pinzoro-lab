import { describe, expect, it } from "vitest";
import {
  areOfflineChinchiroDiceSettingsEqual,
  createShonbenRateText,
  DEFAULT_CHINCHIRO_RENDERER_MODE,
  DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS,
  DEFAULT_SHONBEN_RATE_PERCENT,
  isValidChinchiroRendererMode,
  isValidShonbenRatePercent,
  normalizeChinchiroRendererMode,
  normalizeOfflineChinchiroDiceSettings,
  normalizeShonbenRatePercent,
  stepShonbenRateText,
  validateShonbenRateText,
} from "@/domain/games/chinchiro/diceSettings";
import { validateChinchiroCustomHandRates } from "@/domain/games/chinchiro/gameSettings";

describe("diceSettings", () => {
  it("既定値はスロット・ションベン0%である", () => {
    expect(DEFAULT_CHINCHIRO_RENDERER_MODE).toBe("slot");
    expect(DEFAULT_SHONBEN_RATE_PERCENT).toBe(0);
    expect(DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS).toEqual({
      rendererMode: "slot",
      shonbenRatePercent: 0,
    });
  });

  it("ションベン確率の境界値0・100・小数・範囲外・非有限数を正しく検証する", () => {
    expect(isValidShonbenRatePercent(0)).toBe(true);
    expect(isValidShonbenRatePercent(100)).toBe(true);
    expect(isValidShonbenRatePercent(12.34)).toBe(true);
    expect(isValidShonbenRatePercent(-0.01)).toBe(false);
    expect(isValidShonbenRatePercent(100.01)).toBe(false);
    expect(isValidShonbenRatePercent(Number.NaN)).toBe(false);
    expect(isValidShonbenRatePercent(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it("古い保存データや欠損・不正値を安全な既定値へ正規化する", () => {
    expect(isValidChinchiroRendererMode("slot")).toBe(true);
    expect(isValidChinchiroRendererMode("dice")).toBe(true);
    expect(isValidChinchiroRendererMode("other")).toBe(false);

    expect(normalizeChinchiroRendererMode(undefined)).toBe("slot");
    expect(normalizeChinchiroRendererMode("unknown")).toBe("slot");
    expect(normalizeChinchiroRendererMode("dice")).toBe("dice");

    expect(normalizeShonbenRatePercent(undefined)).toBe(0);
    expect(normalizeShonbenRatePercent(-5)).toBe(0);
    expect(normalizeShonbenRatePercent(120)).toBe(0);
    expect(normalizeShonbenRatePercent("50")).toBe(0);
    expect(normalizeShonbenRatePercent(35.5)).toBe(35.5);

    expect(normalizeOfflineChinchiroDiceSettings(undefined)).toEqual(
      DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS,
    );
    expect(normalizeOfflineChinchiroDiceSettings({})).toEqual(
      DEFAULT_OFFLINE_CHINCHIRO_DICE_SETTINGS,
    );
    expect(
      normalizeOfflineChinchiroDiceSettings({ rendererMode: "dice", shonbenRatePercent: 40 }),
    ).toEqual({
      rendererMode: "dice",
      shonbenRatePercent: 40,
    });
  });

  it("設定の等価判定とテキスト入力・ステップ操作が正しく動作する", () => {
    expect(
      areOfflineChinchiroDiceSettingsEqual(undefined, {
        rendererMode: "slot",
        shonbenRatePercent: 0,
      }),
    ).toBe(true);
    expect(
      areOfflineChinchiroDiceSettingsEqual(
        { rendererMode: "dice", shonbenRatePercent: 25 },
        { rendererMode: "dice", shonbenRatePercent: 25 },
      ),
    ).toBe(true);
    expect(
      areOfflineChinchiroDiceSettingsEqual(
        { rendererMode: "dice", shonbenRatePercent: 25 },
        { rendererMode: "dice", shonbenRatePercent: 26 },
      ),
    ).toBe(false);
    expect(
      areOfflineChinchiroDiceSettingsEqual(
        { rendererMode: "slot", shonbenRatePercent: 0 },
        { rendererMode: "dice", shonbenRatePercent: 0 },
      ),
    ).toBe(false);

    expect(createShonbenRateText(0)).toBe("0");
    expect(createShonbenRateText(100)).toBe("100");
    expect(createShonbenRateText(12.5)).toBe("12.5");

    expect(validateShonbenRateText("0")).toEqual({ valid: true, value: 0 });
    expect(validateShonbenRateText("100")).toEqual({ valid: true, value: 100 });
    expect(validateShonbenRateText("１２．５")).toEqual({ valid: true, value: 12.5 });
    expect(validateShonbenRateText("100.01")).toEqual({ valid: false, value: null });
    expect(validateShonbenRateText("-1")).toEqual({ valid: false, value: null });
    expect(validateShonbenRateText("abc")).toEqual({ valid: false, value: null });

    expect(stepShonbenRateText("0", -1)).toBe("0");
    expect(stepShonbenRateText("0", 1)).toBe("1");
    expect(stepShonbenRateText("99.5", 1)).toBe("100");
    expect(stepShonbenRateText("invalid", 5)).toBe("5");
  });

  it("ションベン確率は役確率の合計100%検証から独立している", () => {
    const custom100 = validateChinchiroCustomHandRates({
      arashi: 0,
      pinzoro: 100,
      hifumi: 0,
      shigoro: 0,
    });
    expect(custom100.valid).toBe(true);
    expect(isValidShonbenRatePercent(100)).toBe(true);
  });
});
