import { describe, expect, it } from "vitest";
import {
  buildCutinPlanForSpin,
  EMPTY_CUTIN_PLAN,
  getCutinRouteProbabilities,
  rollCutinRoute,
} from "@/domain/games/chinchiro/cutinRoute";
import {
  CUTIN_ROUTE_IDS,
  type CutinInternalCategory,
  NON_FREEZE_HIGH_ROLL_COUNT,
} from "@/domain/games/chinchiro/cutinRoute.data";
import {
  derivePresentationRng,
  getPresentationFrequencyOption,
  resolvePresentationFrequency,
} from "@/domain/games/chinchiro/presentationFrequency";
import {
  BANNER_STACK_DOUBLE_RATE_BY_FREQUENCY,
  DEFAULT_PRESENTATION_FREQUENCY,
  HIGH_FREQUENCY_NONE_RETENTION,
  PRESENTATION_FREQUENCY_OPTIONS,
  PRESENTATION_FREQUENCY_VALUES,
  type PresentationFrequency,
} from "@/domain/games/chinchiro/presentationFrequency.data";
import type { Rng } from "@/domain/games/chinchiro/probability";
import { applyRollToRound, createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import { type DieValue, evaluateHand } from "@/domain/games/chinchiro/rules";
import {
  createInitialSlotSpinState,
  type SlotSpinConfig,
  type SlotSpinState,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";

const CATEGORIES: readonly CutinInternalCategory[] = ["high", "point", "menashi", "hifumi"];

function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function runSpinComplete(
  config: SlotSpinConfig,
  rng: Rng,
  stopOrder: readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] = [0, 1, 2],
  observedFace?: DieValue,
): SlotSpinState {
  let { state } = transitionSlotSpin(
    createInitialSlotSpinState(),
    { type: "SPIN_START" },
    config,
    rng,
  );
  if (state.freeze.triggered) {
    for (const reelIndex of [0, 1, 2] as const) {
      ({ state } = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex }, config, rng));
    }
    return state;
  }
  for (const reelIndex of stopOrder) {
    const face = state.stopOrder.length === 2 ? observedFace : undefined;
    ({ state } = transitionSlotSpin(
      state,
      { type: "REEL_STOP", reelIndex, observedFace: face },
      config,
      rng,
    ));
    if (state.freeze.triggered && state.stopOrder.length === 0) {
      for (const autoIdx of [0, 1, 2] as const) {
        ({ state } = transitionSlotSpin(
          state,
          { type: "REEL_STOP", reelIndex: autoIdx },
          config,
          rng,
        ));
      }
      break;
    }
  }
  return state;
}

describe("presentationFrequency model, option table, and RNG derivation", () => {
  it("3段階の識別子・初期値・ラベル順と判定ヘルパーが仕様と一致する", () => {
    expect(PRESENTATION_FREQUENCY_VALUES).toEqual(["high", "normal", "none"]);
    expect(DEFAULT_PRESENTATION_FREQUENCY).toBe("normal");
    expect(PRESENTATION_FREQUENCY_OPTIONS.map((o) => [o.id, o.label])).toEqual([
      ["high", "出現大"],
      ["normal", "通常"],
      ["none", "演出なし"],
    ]);

    expect(resolvePresentationFrequency(undefined)).toBe("normal");
    expect(resolvePresentationFrequency("high")).toBe("high");
    expect(resolvePresentationFrequency("none")).toBe("none");

    expect(getPresentationFrequencyOption("high").label).toBe("出現大");
    expect(getPresentationFrequencyOption("normal").label).toBe("通常");
    expect(getPresentationFrequencyOption("none").label).toBe("演出なし");
  });

  it("derivePresentationRngは境界値や異常値でも[0,1)の決定論的乱数列を返す", () => {
    for (const seed of [0, 0.25, 0.9999999, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const a = derivePresentationRng(seed);
      const b = derivePresentationRng(seed);
      for (let i = 0; i < 16; i += 1) {
        const va = a();
        const vb = b();
        expect(va).toBe(vb);
        expect(va).toBeGreaterThanOrEqual(0);
        expect(va).toBeLessThan(1);
      }
    }
  });
});

describe("cutin route probability tables across high / normal / none", () => {
  it("出現大は全区分でnone確率を下げ全正の予告経路を厳密に引き上げ、期待度順と0経路不変を維持する", () => {
    for (const category of CATEGORIES) {
      const normal = getCutinRouteProbabilities(category, "normal");
      const high = getCutinRouteProbabilities(category, "high");
      const none = getCutinRouteProbabilities(category, "none");

      const sumHigh = CUTIN_ROUTE_IDS.reduce((sum, route) => sum + high[route], 0);
      const sumNone = CUTIN_ROUTE_IDS.reduce((sum, route) => sum + none[route], 0);
      expect(sumHigh).toBeCloseTo(1, 12);
      expect(sumNone).toBe(1);
      expect(none.none).toBe(1);

      expect(high.none).toBeCloseTo(normal.none * HIGH_FREQUENCY_NONE_RETENTION, 12);
      expect(high.none).toBeGreaterThan(0);
      expect(high.none).toBeLessThan(normal.none);

      for (const route of CUTIN_ROUTE_IDS) {
        if (route === "none") continue;
        expect(none[route]).toBe(0);
        if (normal[route] === 0) {
          expect(high[route]).toBe(0);
        } else {
          expect(high[route]).toBeGreaterThan(normal[route]);
        }
      }
    }

    const highMass = (route: (typeof CUTIN_ROUTE_IDS)[number]) =>
      (NON_FREEZE_HIGH_ROLL_COUNT / 216) * getCutinRouteProbabilities("high", "high")[route];
    const totalMass = (route: (typeof CUTIN_ROUTE_IDS)[number]) =>
      highMass(route) +
      (90 / 216) * getCutinRouteProbabilities("point", "high")[route] +
      (108 / 216) * getCutinRouteProbabilities("menashi", "high")[route] +
      (6 / 216) * getCutinRouteProbabilities("hifumi", "high")[route];

    const pRed =
      (highMass("red_stop") + highMass("red_rainbow_stop") + highMass("red_rainbow_vip")) /
      (totalMass("red_stop") + totalMass("red_rainbow_stop") + totalMass("red_rainbow_vip"));
    const pRainbow =
      (highMass("red_rainbow_stop") + highMass("red_rainbow_vip")) /
      (totalMass("red_rainbow_stop") + totalMass("red_rainbow_vip"));
    const pVip = highMass("red_rainbow_vip") / totalMass("red_rainbow_vip");
    const pMpose = highMass("vip_mpose") / totalMass("vip_mpose");

    expect(pRed).toBeLessThan(pRainbow);
    expect(pRainbow).toBeLessThan(pVip);
    expect(pVip).toBeLessThan(pMpose);
    expect(BANNER_STACK_DOUBLE_RATE_BY_FREQUENCY.high).toBeGreaterThan(
      BANNER_STACK_DOUBLE_RATE_BY_FREQUENCY.normal,
    );
  });

  it("演出なし時はrollCutinRoute・buildCutinPlanForSpinが乱数を消費せず無予告を返す", () => {
    let calls = 0;
    const countingRng: Rng = () => {
      calls += 1;
      return 0.5;
    };
    const pinzoro = evaluateHand([1, 1, 1]);
    expect(rollCutinRoute(pinzoro, countingRng, "none")).toBe("none");
    expect(buildCutinPlanForSpin(pinzoro, false, countingRng, "none")).toEqual(EMPTY_CUTIN_PLAN);
    expect(calls).toBe(0);
  });
});

describe("cross-mode gameplay invariance and RNG non-interference", () => {
  it("同一シードRNGでの連続500スピンが全3モードで出目・フリーズ免除・ビタ条件・最終結果・精算まで完全一致する", () => {
    const frequencies: readonly PresentationFrequency[] = ["high", "normal", "none"];
    const observedFaces: readonly DieValue[] = [1, 2, 3, 4, 5, 6];
    const stopOrders: readonly (readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2])[] = [
      [0, 1, 2],
      [2, 1, 0],
      [1, 0, 2],
      [0, 2, 1],
    ];

    for (const allowVita of [true, false]) {
      const collectForMode = (frequency: PresentationFrequency): readonly SlotSpinState[] => {
        const rng = createSeededRng(20261219 + (allowVita ? 1 : 0));
        const config: SlotSpinConfig = { allowVita, presentationFrequency: frequency };
        const spins: SlotSpinState[] = [];
        for (let i = 0; i < 500; i += 1) {
          const order = stopOrders[i % stopOrders.length] ?? [0, 1, 2];
          const face = observedFaces[i % observedFaces.length] ?? 1;
          spins.push(runSpinComplete(config, rng, order, face));
        }
        return spins;
      };
      const resultsByFreq: Readonly<Record<PresentationFrequency, readonly SlotSpinState[]>> = {
        high: collectForMode("high"),
        normal: collectForMode("normal"),
        none: collectForMode("none"),
      };

      const normalSpins = resultsByFreq.normal;
      for (const frequency of ["high", "none"] as const) {
        const targetSpins = resultsByFreq[frequency];
        for (let i = 0; i < normalSpins.length; i += 1) {
          const base = normalSpins[i];
          const curr = targetSpins[i];
          expect(curr?.internalDice).toEqual(base?.internalDice);
          expect(curr?.internalHand).toEqual(base?.internalHand);
          expect(curr?.presentationPlan?.freezeExempt).toBe(base?.presentationPlan?.freezeExempt);
          expect(curr?.presentationPlan?.vitaPlanned).toBe(base?.presentationPlan?.vitaPlanned);
          expect(curr?.vita.active).toBe(base?.vita.active);
          expect(curr?.vita.missed).toBe(base?.vita.missed);
          expect(curr?.finalDice).toEqual(base?.finalDice);
          expect(curr?.finalHand).toEqual(base?.finalHand);
        }
      }

      const roundResults = frequencies.map((frequency) => {
        const rng = createSeededRng(998877);
        const config: SlotSpinConfig = { allowVita, presentationFrequency: frequency };
        let round = createChinchiroRound({
          parentId: "p1",
          childIds: ["c1", "c2"],
          baseBet: 100,
          maxRolls: 3,
        });
        let guard = 0;
        while (round.phase !== "SETTLED" && guard < 20) {
          const spin = runSpinComplete(config, rng, [0, 1, 2], 4);
          if (!spin.finalDice) throw new Error("Missing finalDice");
          round = applyRollToRound(round, spin.finalDice);
          guard += 1;
        }
        return round;
      });
      expect(roundResults[0]?.chipDeltas).toEqual(roundResults[1]?.chipDeltas);
      expect(roundResults[2]?.chipDeltas).toEqual(roundResults[1]?.chipDeltas);
      expect(roundResults[0]?.parentHand).toEqual(roundResults[1]?.parentHand);
      expect(roundResults[2]?.parentHand).toEqual(roundResults[1]?.parentHand);
    }
  });

  it("演出なし時はフリーズ免除対象ゾロ目でもFREEZE/CUT_IN/REACH_ALERTを発行せずビタ押しを免除してゾロ目を確定する", () => {
    const diceToRng = (d: readonly [DieValue, DieValue, DieValue]) => [
      (d[0] - 0.5) / 6,
      (d[1] - 0.5) / 6,
      (d[2] - 0.5) / 6,
    ];
    const freezeExemptSeq = [...diceToRng([1, 1, 1]), 0.01];
    let idx = 0;
    const exemptSpin = runSpinComplete(
      { allowVita: true, presentationFrequency: "none" },
      () => freezeExemptSeq[idx++] ?? 0.5,
      [0, 1, 2],
      4,
    );

    expect(exemptSpin.internalDice).toEqual([1, 1, 1]);
    expect(exemptSpin.finalDice).toEqual([1, 1, 1]);
    expect(exemptSpin.presentationPlan?.freezeExempt).toBe(true);
    expect(exemptSpin.freeze.triggered).toBe(false);
    expect(exemptSpin.vita.active).toBe(false);
    expect(exemptSpin.cues.some((c) => c.type === "FREEZE")).toBe(false);
    expect(exemptSpin.cues.some((c) => c.type === "CUT_IN")).toBe(false);
    expect(exemptSpin.cues.some((c) => c.type === "REACH_ALERT")).toBe(false);
    expect(exemptSpin.cues.some((c) => c.type === "VITA_CHANCE")).toBe(false);
    expect(exemptSpin.cues.some((c) => c.type === "HAND_BANNER")).toBe(true);

    const vitaActiveSeq = [...diceToRng([1, 1, 1]), 0.99, 0.1];
    let idx2 = 0;
    const vitaSpin = runSpinComplete(
      { allowVita: true, presentationFrequency: "none" },
      () => vitaActiveSeq[idx2++] ?? 0.5,
      [0, 1, 2],
      4,
    );
    expect(vitaSpin.internalDice).toEqual([1, 1, 1]);
    expect(vitaSpin.presentationPlan?.freezeExempt).toBe(false);
    expect(vitaSpin.vita.active).toBe(true);
    expect(vitaSpin.vita.missed).toBe(true);
    expect(vitaSpin.finalDice).toEqual([1, 1, 6]);
    expect(vitaSpin.cues.some((c) => c.type === "CUT_IN")).toBe(false);
    expect(vitaSpin.cues.some((c) => c.type === "FREEZE")).toBe(false);
    expect(vitaSpin.cues.some((c) => c.type === "REACH_ALERT")).toBe(false);
    expect(vitaSpin.cues.some((c) => c.type === "VITA_CHANCE")).toBe(true);
    expect(vitaSpin.cues.some((c) => c.type === "VITA_MISS")).toBe(true);
    expect(vitaSpin.cues.some((c) => c.type === "HAND_BANNER")).toBe(true);
  });
});

interface FrequencyStats {
  cutinSpins: number;
  doubleStackSpins: number;
  freezeVisualSpins: number;
  freezeExemptSpins: number;
  reachAlertSpins: number;
  vitaActiveSpins: number;
  handBannerSpins: number;
}

function recordSpinStats(stats: FrequencyStats, state: SlotSpinState): void {
  if (state.activeCutins.length > 0) stats.cutinSpins += 1;
  if (state.cues.some((c) => c.type === "CUT_IN" && c.steps.length >= 2)) {
    stats.doubleStackSpins += 1;
  }
  if (state.cues.some((c) => c.type === "FREEZE")) stats.freezeVisualSpins += 1;
  if (state.presentationPlan?.freezeExempt) stats.freezeExemptSpins += 1;
  if (state.cues.some((c) => c.type === "REACH_ALERT")) stats.reachAlertSpins += 1;
  if (state.vita.active) stats.vitaActiveSpins += 1;
  if (state.cues.some((c) => c.type === "HAND_BANNER")) stats.handBannerSpins += 1;
}

function collectFrequencyMonteCarloStats(
  frequency: PresentationFrequency,
  spins: number,
): FrequencyStats {
  const rng = createSeededRng(20261220);
  const config: SlotSpinConfig = { allowVita: true, presentationFrequency: frequency };
  const stats: FrequencyStats = {
    cutinSpins: 0,
    doubleStackSpins: 0,
    freezeVisualSpins: 0,
    freezeExemptSpins: 0,
    reachAlertSpins: 0,
    vitaActiveSpins: 0,
    handBannerSpins: 0,
  };
  for (let i = 0; i < spins; i += 1) {
    recordSpinStats(stats, runSpinComplete(config, rng, [0, 1, 2], 1));
  }
  return stats;
}

describe("cross-mode Monte Carlo frequency distribution", () => {
  it("30,000スピン比較で出現大はカットイン頻度のみ上昇し、演出なしはカットイン・フリーズ・リーチ警告0件でビタ率は3モード一致する", () => {
    const spins = 30_000;
    const high = collectFrequencyMonteCarloStats("high", spins);
    const normal = collectFrequencyMonteCarloStats("normal", spins);
    const none = collectFrequencyMonteCarloStats("none", spins);

    expect(high.cutinSpins / spins).toBeGreaterThan(0.91);
    expect(normal.cutinSpins / spins).toBeGreaterThan(0.64);
    expect(normal.cutinSpins / spins).toBeLessThan(0.69);
    expect(high.cutinSpins).toBeGreaterThan(normal.cutinSpins);
    expect(high.doubleStackSpins).toBeGreaterThan(normal.doubleStackSpins);

    expect(high.freezeVisualSpins).toBe(normal.freezeVisualSpins);
    expect(high.freezeExemptSpins).toBe(normal.freezeExemptSpins);
    expect(none.freezeExemptSpins).toBe(normal.freezeExemptSpins);
    expect(high.vitaActiveSpins).toBe(normal.vitaActiveSpins);
    expect(none.vitaActiveSpins).toBe(normal.vitaActiveSpins);

    expect(none.cutinSpins).toBe(0);
    expect(none.doubleStackSpins).toBe(0);
    expect(none.freezeVisualSpins).toBe(0);
    expect(none.reachAlertSpins).toBe(0);
    expect(none.handBannerSpins).toBe(spins);
  }, 30000);

  it("predeterminedDice指定のオンライン権威ロールでも3モード全てで出目・役・ビタ無効が一致し演出なしでは装飾キューを抑止する", () => {
    const cases: readonly (readonly [
      1 | 2 | 3 | 4 | 5 | 6,
      1 | 2 | 3 | 4 | 5 | 6,
      1 | 2 | 3 | 4 | 5 | 6,
    ])[] = [
      [1, 1, 1],
      [4, 5, 6],
      [2, 2, 5],
    ];
    for (const dice of cases) {
      for (const freq of PRESENTATION_FREQUENCY_VALUES) {
        const config: SlotSpinConfig = {
          allowVita: false,
          vitaTriggerRate: 0,
          presentationFrequency: freq,
        };
        const start = transitionSlotSpin(
          createInitialSlotSpinState(),
          { type: "SPIN_START", predeterminedDice: dice },
          config,
          () => 0.01,
          () => 0.1,
        );
        let state = start.state;
        const cues = [...start.emittedCues];
        for (const reelIndex of [0, 1, 2] as const) {
          const step = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex }, config);
          state = step.state;
          cues.push(...step.emittedCues);
        }
        expect(state.phase).toBe("completed");
        expect(state.finalDice).toEqual(dice);
        expect(state.finalHand).toEqual(evaluateHand(dice));
        expect(state.presentationPlan?.vitaPlanned).toBe(false);
        expect(cues.filter((c) => c.type === "HAND_BANNER")).toHaveLength(1);
        if (freq === "none") {
          expect(cues.some((c) => c.type === "CUT_IN")).toBe(false);
          expect(cues.some((c) => c.type === "FREEZE")).toBe(false);
          expect(cues.some((c) => c.type === "REACH_ALERT")).toBe(false);
        }
      }
    }
  });
});
