import { describe, expect, it } from "vitest";
import {
  areChinchiroHandRateSettingsEqual,
  areChinchiroMatchSettingsEqual,
  createRateDraftFromSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  formatChinchiroApplyTimingText,
  getEffectiveHandRatePercents,
  getHandRateWarningLevel,
  getMaxDraftWarningLevel,
  getMaxHandRateWarningLevel,
  isValidChinchiroHandRateSetting,
  parseRatePercentInput,
  resolveVitaFrequency,
  rollThreeDiceWithSettings,
  stepRateDraftField,
  updateRateDraftField,
  validateChinchiroCustomHandRates,
  validateRateDraft,
} from "@/domain/games/chinchiro/gameSettings";
import {
  CHINCHIRO_RATE_KEYS,
  CHINCHIRO_RATE_WARNING_META,
  CHINCHIRO_ROLL_GROUPS,
  VITA_FREQUENCY_META,
  VITA_FREQUENCY_PRESETS,
} from "@/domain/games/chinchiro/gameSettings.data";
import { type Rng, rollThreeDice } from "@/domain/games/chinchiro/probability";
import { type DiceRoll, evaluateHand } from "@/domain/games/chinchiro/rules";
import {
  createInitialSlotSpinState,
  type SlotSpinConfig,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";
import { getVitaTriggerRate, rollPlannedVita } from "@/domain/games/chinchiro/vita";

function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

describe("chinchiro roll groups and default distribution", () => {
  it("全216通りの出目が5/1/6/6/90/108へ過不足なく重複なく分割される", () => {
    expect(CHINCHIRO_ROLL_GROUPS.arashi).toHaveLength(5);
    expect(CHINCHIRO_ROLL_GROUPS.pinzoro).toHaveLength(1);
    expect(CHINCHIRO_ROLL_GROUPS.hifumi).toHaveLength(6);
    expect(CHINCHIRO_ROLL_GROUPS.shigoro).toHaveLength(6);
    expect(CHINCHIRO_ROLL_GROUPS.point).toHaveLength(90);
    expect(CHINCHIRO_ROLL_GROUPS.menashi).toHaveLength(108);

    const uniqueKeys = new Set<string>();
    for (const group of Object.values(CHINCHIRO_ROLL_GROUPS)) {
      for (const roll of group as readonly DiceRoll[]) {
        uniqueKeys.add(roll.join(","));
      }
    }
    expect(uniqueKeys.size).toBe(216);
  });

  it("既定・未指定時は丸めず従来のrollThreeDiceと完全同一の結果を返す", () => {
    const rngDefault = createSeededRng(2026);
    const rngLegacy = createSeededRng(2026);
    const rngUndefined = createSeededRng(2026);

    for (let i = 0; i < 500; i += 1) {
      const legacy = rollThreeDice(rngLegacy);
      expect(rollThreeDiceWithSettings(DEFAULT_CHINCHIRO_HAND_RATE_SETTING, rngDefault)).toEqual(
        legacy,
      );
      expect(rollThreeDiceWithSettings(undefined, rngUndefined)).toEqual(legacy);
    }

    const effective = getEffectiveHandRatePercents(DEFAULT_CHINCHIRO_HAND_RATE_SETTING);
    expect(effective.arashi).toBeCloseTo((5 / 216) * 100, 12);
    expect(effective.pinzoro).toBeCloseTo((1 / 216) * 100, 12);
    expect(effective.hifumi).toBeCloseTo((6 / 216) * 100, 12);
    expect(effective.shigoro).toBeCloseTo((6 / 216) * 100, 12);
    expect(effective.point).toBeCloseTo((90 / 216) * 100, 12);
    expect(effective.menashi).toBeCloseTo((108 / 216) * 100, 12);
  });
});

describe("chinchiro custom hand rate validation and distribution", () => {
  it("境界値・異常値・合計100%超・浮動小数点合計100%を正しく判定する", () => {
    expect(
      validateChinchiroCustomHandRates({ arashi: 0, pinzoro: 0, hifumi: 0, shigoro: 0 }),
    ).toMatchObject({ valid: true, totalPercent: 0, remainingPercent: 100 });

    expect(
      validateChinchiroCustomHandRates({ arashi: 50, pinzoro: 50, hifumi: 0, shigoro: 0 }),
    ).toMatchObject({
      valid: true,
      totalPercent: 100,
      remainingPercent: 0,
      pointPercent: 0,
      menashiPercent: 0,
    });

    expect(
      validateChinchiroCustomHandRates({ arashi: 100, pinzoro: 0, hifumi: 0, shigoro: 0 }),
    ).toMatchObject({ valid: true, totalPercent: 100, remainingPercent: 0 });

    expect(
      validateChinchiroCustomHandRates({
        arashi: 20.1,
        pinzoro: 20.2,
        hifumi: 20.3,
        shigoro: 39.4,
      }),
    ).toMatchObject({ valid: true, totalPercent: 100, remainingPercent: 0 });

    expect(
      validateChinchiroCustomHandRates({ arashi: 50, pinzoro: 50.01, hifumi: 0, shigoro: 0 }),
    ).toMatchObject({ valid: false, reason: "TOTAL_EXCEEDS_100" });

    expect(
      validateChinchiroCustomHandRates({ arashi: -0.01, pinzoro: 0, hifumi: 0, shigoro: 0 }),
    ).toMatchObject({ valid: false, reason: "INVALID_VALUE", invalidKeys: ["arashi"] });

    expect(
      validateChinchiroCustomHandRates({ arashi: 100.01, pinzoro: 0, hifumi: 0, shigoro: 0 }),
    ).toMatchObject({ valid: false, reason: "INVALID_VALUE", invalidKeys: ["arashi"] });

    expect(
      validateChinchiroCustomHandRates({
        arashi: Number.NaN,
        pinzoro: Number.POSITIVE_INFINITY,
        hifumi: 0,
        shigoro: 0,
      }),
    ).toMatchObject({ valid: false, reason: "INVALID_VALUE", invalidKeys: ["arashi", "pinzoro"] });

    expect(
      isValidChinchiroHandRateSetting({
        mode: "custom",
        rates: { arashi: 60, pinzoro: 50, hifumi: 0, shigoro: 0 },
      }),
    ).toBe(false);
    expect(() =>
      rollThreeDiceWithSettings({
        mode: "custom",
        rates: { arashi: 60, pinzoro: 50, hifumi: 0, shigoro: 0 },
      }),
    ).toThrow();
  });

  it("単独100%で指定役のみが群内等確率で出る", () => {
    const rng100 = createSeededRng(101);
    const arashiCounts = new Map<string, number>();
    for (let i = 0; i < 5000; i += 1) {
      const dice = rollThreeDiceWithSettings(
        { mode: "custom", rates: { arashi: 100, pinzoro: 0, hifumi: 0, shigoro: 0 } },
        rng100,
      );
      expect(evaluateHand(dice).kind).toBe("ARASHI");
      const key = dice.join("-");
      arashiCounts.set(key, (arashiCounts.get(key) ?? 0) + 1);
    }
    expect(arashiCounts.size).toBe(5);
    for (const count of arashiCounts.values()) {
      expect(count / 5000).toBeGreaterThan(0.17);
      expect(count / 5000).toBeLessThan(0.23);
    }
  });

  it("50/50で他役を一切出さず2役が等確率で出る", () => {
    const rng5050 = createSeededRng(202);
    let pinzoroCount = 0;
    let hifumiCount = 0;
    for (let i = 0; i < 6000; i += 1) {
      const dice = rollThreeDiceWithSettings(
        { mode: "custom", rates: { arashi: 0, pinzoro: 50, hifumi: 50, shigoro: 0 } },
        rng5050,
      );
      const kind = evaluateHand(dice).kind;
      expect(kind === "PINZORO" || kind === "HIFUMI").toBe(true);
      if (kind === "PINZORO") pinzoroCount += 1;
      if (kind === "HIFUMI") hifumiCount += 1;
    }
    expect(pinzoroCount / 6000).toBeGreaterThan(0.47);
    expect(pinzoroCount / 6000).toBeLessThan(0.53);
    expect(hifumiCount / 6000).toBeGreaterThan(0.47);
    expect(hifumiCount / 6000).toBeLessThan(0.53);
  });

  it("全0%で特別4役を絶対に出さず通常役:目なし=90:108で出る", () => {
    const rngZero = createSeededRng(303);
    let pointCount = 0;
    let menashiCount = 0;
    for (let i = 0; i < 10000; i += 1) {
      const dice = rollThreeDiceWithSettings(
        { mode: "custom", rates: { arashi: 0, pinzoro: 0, hifumi: 0, shigoro: 0 } },
        rngZero,
      );
      const kind = evaluateHand(dice).kind;
      expect(kind === "POINT" || kind === "MENASHI").toBe(true);
      if (kind === "POINT") pointCount += 1;
      if (kind === "MENASHI") menashiCount += 1;
    }
    expect(pointCount / 10000).toBeGreaterThan(90 / 198 - 0.02);
    expect(pointCount / 10000).toBeLessThan(90 / 198 + 0.02);
    expect(menashiCount / 10000).toBeGreaterThan(108 / 198 - 0.02);
    expect(menashiCount / 10000).toBeLessThan(108 / 198 + 0.02);
  });

  it("任意カスタム設定で残り確率が通常役:目なし=90:108へ配分される", () => {
    const rng = createSeededRng(404);
    const counts = { ARASHI: 0, PINZORO: 0, HIFUMI: 0, SHIGORO: 0, POINT: 0, MENASHI: 0 };
    const total = 20000;
    for (let i = 0; i < total; i += 1) {
      const dice = rollThreeDiceWithSettings(
        { mode: "custom", rates: { arashi: 10, pinzoro: 15, hifumi: 5, shigoro: 10 } },
        rng,
      );
      counts[evaluateHand(dice).kind] += 1;
    }
    expect(counts.ARASHI / total).toBeCloseTo(0.1, 1);
    expect(counts.PINZORO / total).toBeCloseTo(0.15, 1);
    expect(counts.HIFUMI / total).toBeCloseTo(0.05, 1);
    expect(counts.SHIGORO / total).toBeCloseTo(0.1, 1);
    expect(counts.POINT / total).toBeCloseTo(0.6 * (90 / 198), 1);
    expect(counts.MENASHI / total).toBeCloseTo(0.6 * (108 / 198), 1);
  });
});

describe("warning levels and DANGER boundaries", () => {
  it("10%黄・20%橙・30%赤・49.99%赤・50%ちょうどDANGER・50超DANGERの境界を正確に判定する", () => {
    expect(getHandRateWarningLevel(0)).toBe("normal");
    expect(getHandRateWarningLevel(9.99)).toBe("normal");
    expect(getHandRateWarningLevel(10)).toBe("caution");
    expect(getHandRateWarningLevel(19.99)).toBe("caution");
    expect(getHandRateWarningLevel(20)).toBe("high");
    expect(getHandRateWarningLevel(29.99)).toBe("high");
    expect(getHandRateWarningLevel(30)).toBe("extreme");
    expect(getHandRateWarningLevel(49.99)).toBe("extreme");
    expect(getHandRateWarningLevel(50)).toBe("danger");
    expect(getHandRateWarningLevel(50.01)).toBe("danger");
    expect(getHandRateWarningLevel(100)).toBe("danger");

    expect(CHINCHIRO_RATE_WARNING_META.extreme.showDangerBanner).toBe(false);
    expect(CHINCHIRO_RATE_WARNING_META.extreme.redGlow).toBe(true);
    expect(CHINCHIRO_RATE_WARNING_META.danger.showDangerBanner).toBe(true);
    expect(CHINCHIRO_RATE_WARNING_META.danger.redGlow).toBe(true);
  });

  it("合計50%以上やビタ頻度最大でも個別最大が50%未満ならDANGERにならず、50+50はDANGERかつ保存可能", () => {
    expect(getMaxHandRateWarningLevel(DEFAULT_CHINCHIRO_HAND_RATE_SETTING)).toBe("normal");

    expect(
      getMaxHandRateWarningLevel({
        mode: "custom",
        rates: { arashi: 25, pinzoro: 25, hifumi: 25, shigoro: 25 },
      }),
    ).toBe("high");

    expect(
      getMaxHandRateWarningLevel({
        mode: "custom",
        rates: { arashi: 49.99, pinzoro: 49.99, hifumi: 0, shigoro: 0 },
      }),
    ).toBe("extreme");

    const fiftyFifty = {
      mode: "custom" as const,
      rates: { arashi: 50, pinzoro: 50, hifumi: 0, shigoro: 0 },
    };
    expect(isValidChinchiroHandRateSetting(fiftyFifty)).toBe(true);
    expect(getMaxHandRateWarningLevel(fiftyFifty)).toBe("danger");
  });

  it("ドラフト入力・ステップ増減・合計超拒否時に他の指定値を勝手に変えず、下げ・リセットで警告段階が戻る", () => {
    let draft = createRateDraftFromSetting(DEFAULT_CHINCHIRO_HAND_RATE_SETTING);
    expect(validateRateDraft(draft)).toMatchObject({
      valid: true,
      setting: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    });

    draft = updateRateDraftField(draft, "pinzoro", "50");
    let validated = validateRateDraft(draft);
    expect(validated.valid).toBe(true);
    expect(getMaxDraftWarningLevel(validated.numericValues)).toBe("danger");

    draft = updateRateDraftField(draft, "arashi", "60");
    validated = validateRateDraft(draft);
    expect(validated.valid).toBe(false);
    expect(draft.texts.pinzoro).toBe("50");
    expect(draft.texts.arashi).toBe("60");

    draft = updateRateDraftField(draft, "arashi", "50");
    draft = updateRateDraftField(draft, "hifumi", "0");
    draft = updateRateDraftField(draft, "shigoro", "0");
    validated = validateRateDraft(draft);
    expect(validated.valid).toBe(true);
    expect(getMaxDraftWarningLevel(validated.numericValues)).toBe("danger");

    draft = updateRateDraftField(draft, "arashi", "49.99");
    draft = updateRateDraftField(draft, "pinzoro", "49.99");
    validated = validateRateDraft(draft);
    expect(validated.valid).toBe(true);
    expect(getMaxDraftWarningLevel(validated.numericValues)).toBe("extreme");

    draft = stepRateDraftField(draft, "pinzoro", -20);
    expect(draft.texts.pinzoro).toBe("29.99");

    const resetDraft = createRateDraftFromSetting(DEFAULT_CHINCHIRO_HAND_RATE_SETTING);
    const resetValidated = validateRateDraft(resetDraft);
    expect(resetValidated.valid).toBe(true);
    expect(getMaxDraftWarningLevel(resetValidated.numericValues)).toBe("normal");
    if (resetValidated.valid) {
      expect(
        areChinchiroHandRateSettingsEqual(
          resetValidated.setting,
          DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
        ),
      ).toBe(true);
    }

    expect(parseRatePercentInput("５０．５")).toEqual({ ok: true, value: 50.5 });
    expect(parseRatePercentInput("-1")).toEqual({ ok: false });
    expect(parseRatePercentInput("100.01")).toEqual({ ok: false });
    expect(parseRatePercentInput("12.345")).toEqual({ ok: false });
  });
});

describe("5-level vita frequency and freeze exemption", () => {
  it("5段階すべてのビタ押し発動率が仕様通りで、通常役・目なしは常に0%", () => {
    const expected: Readonly<
      Record<(typeof VITA_FREQUENCY_PRESETS)[number], readonly [number, number, number, number]>
    > = {
      none: [0, 0, 0, 0],
      low: [0.2, 0.25, 0.25, 0.15],
      normal: [0.4, 0.5, 0.5, 0.3],
      high: [0.6, 0.75, 0.75, 0.45],
      always: [1, 1, 1, 1],
    };
    const sampleHands = [
      evaluateHand([2, 2, 2]),
      evaluateHand([1, 1, 1]),
      evaluateHand([1, 2, 3]),
      evaluateHand([4, 5, 6]),
    ] as const;

    for (const preset of VITA_FREQUENCY_PRESETS) {
      expect(sampleHands.map((hand) => getVitaTriggerRate(hand, preset))).toEqual(expected[preset]);
      expect(getVitaTriggerRate(evaluateHand([2, 2, 5]), preset)).toBe(0);
      expect(getVitaTriggerRate(evaluateHand([1, 3, 5]), preset)).toBe(0);
      expect(VITA_FREQUENCY_META[preset].label.length).toBeGreaterThan(0);
    }
    expect(CHINCHIRO_RATE_KEYS).toEqual(["arashi", "pinzoro", "hifumi", "shigoro"]);
  });

  it("必ず発生でもフリーズ免除・オンライン無効・通常役除外を維持する", () => {
    const pinzoro = evaluateHand([1, 1, 1]);
    const point = evaluateHand([3, 3, 6]);
    const menashi = evaluateHand([1, 3, 5]);

    expect(rollPlannedVita(pinzoro, true, false, () => 0.999999, "always")).toBe(true);
    expect(rollPlannedVita(pinzoro, true, true, () => 0, "always")).toBe(false);
    expect(rollPlannedVita(pinzoro, false, false, () => 0, "always")).toBe(false);
    expect(rollPlannedVita(point, true, false, () => 0, "always")).toBe(false);
    expect(rollPlannedVita(menashi, true, false, () => 0, "always")).toBe(false);
    expect(rollPlannedVita(pinzoro, true, false, () => 0, "none")).toBe(false);

    expect(resolveVitaFrequency(false, "always")).toBe("none");
    expect(resolveVitaFrequency(true, undefined)).toBe("normal");
    expect(resolveVitaFrequency(true, "high")).toBe("high");
  });

  it("slotSessionでカスタム確率・ビタ押し頻度・演出頻度が独立共存する", () => {
    const config: SlotSpinConfig = {
      allowVita: true,
      chinchiroRates: { mode: "custom", rates: { arashi: 0, pinzoro: 100, hifumi: 0, shigoro: 0 } },
      vitaFrequency: "always",
      presentationFrequency: "none",
    };

    let freezeExemptCount = 0;
    let vitaTriggeredCount = 0;
    const rng = createSeededRng(777);
    for (let i = 0; i < 300; i += 1) {
      const started = transitionSlotSpin(
        createInitialSlotSpinState(),
        { type: "SPIN_START" },
        config,
        rng,
      );
      expect(started.state.internalDice).toEqual([1, 1, 1]);
      expect(started.state.presentationPlan?.freeze).toBeNull();
      if (started.state.presentationPlan?.freezeExempt) {
        freezeExemptCount += 1;
        expect(started.state.presentationPlan.vitaPlanned).toBe(false);
      } else {
        vitaTriggeredCount += 1;
        expect(started.state.presentationPlan?.vitaPlanned).toBe(true);
      }
    }
    expect(freezeExemptCount).toBeGreaterThan(0);
    expect(vitaTriggeredCount).toBeGreaterThan(0);
  });

  it("rng境界値(0/0.999999999999/1/-0.5/NaN)・99.99%・FP合計100クランプ・他ゲーム中文言を正しく扱う", () => {
    const rates9999 = {
      mode: "custom" as const,
      rates: { arashi: 99.99, pinzoro: 0, hifumi: 0, shigoro: 0 },
    };
    expect(evaluateHand(rollThreeDiceWithSettings(rates9999, () => 0)).kind).toBe("ARASHI");
    expect(evaluateHand(rollThreeDiceWithSettings(rates9999, () => -0.5)).kind).toBe("ARASHI");
    expect(evaluateHand(rollThreeDiceWithSettings(rates9999, () => Number.NaN)).kind).toBe(
      "ARASHI",
    );
    const highDraw = evaluateHand(rollThreeDiceWithSettings(rates9999, () => 0.999999999999)).kind;
    expect(highDraw === "POINT" || highDraw === "MENASHI").toBe(true);
    const oneDraw = evaluateHand(rollThreeDiceWithSettings(rates9999, () => 1)).kind;
    expect(oneDraw === "POINT" || oneDraw === "MENASHI").toBe(true);

    const fpEffective = getEffectiveHandRatePercents({
      mode: "custom",
      rates: { arashi: 20.1, pinzoro: 20.2, hifumi: 20.3, shigoro: 39.4 },
    });
    expect(fpEffective.totalSpecial).toBe(100);
    expect(fpEffective.remaining).toBe(0);

    expect(
      formatChinchiroApplyTimingText({
        phase: "other_game",
        applyFromRoundNo: 1,
        currentRoundNo: null,
      }),
    ).toBe("変更は次にチンチロを開始する局から全員に適用されます");
    expect(
      formatChinchiroApplyTimingText({
        phase: "casual_before_start",
        applyFromRoundNo: 1,
        currentRoundNo: null,
      }),
    ).toBe("開始前設定：最初の1投から全員に適用されます");
    expect(
      formatChinchiroApplyTimingText({
        phase: "casual_next_roll",
        applyFromRoundNo: 3,
        currentRoundNo: null,
      }),
    ).toBe("変更は次の1投から全員に適用されます");
  });

  it("areChinchiroMatchSettingsEqualは同一設定・ビタ頻度のみ変更・役確率のみ変更を正確に区別する", () => {
    const baseDefault = {
      handRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
      vitaFrequency: "normal" as const,
    };
    const customA = {
      handRates: {
        mode: "custom" as const,
        rates: { arashi: 10, pinzoro: 20, hifumi: 0, shigoro: 5 },
      },
      vitaFrequency: "high" as const,
    };
    const customSame = {
      handRates: {
        mode: "custom" as const,
        rates: { arashi: 10, pinzoro: 20, hifumi: 0, shigoro: 5 },
      },
      vitaFrequency: "high" as const,
    };

    expect(areChinchiroMatchSettingsEqual(baseDefault, { ...baseDefault })).toBe(true);
    expect(areChinchiroMatchSettingsEqual(customA, customSame)).toBe(true);
    expect(
      areChinchiroMatchSettingsEqual(baseDefault, { ...baseDefault, vitaFrequency: "always" }),
    ).toBe(false);
    expect(areChinchiroMatchSettingsEqual(customA, { ...customA, vitaFrequency: "low" })).toBe(
      false,
    );
    expect(
      areChinchiroMatchSettingsEqual(baseDefault, { ...customA, vitaFrequency: "normal" }),
    ).toBe(false);
    expect(
      areChinchiroMatchSettingsEqual(customA, {
        handRates: {
          mode: "custom",
          rates: { arashi: 10, pinzoro: 21, hifumi: 0, shigoro: 5 },
        },
        vitaFrequency: "high",
      }),
    ).toBe(false);
  });
});
