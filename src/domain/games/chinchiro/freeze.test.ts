import { describe, expect, it } from "vitest";
import { enumeratePossibleRolls } from "@/domain/games/chinchiro/cutin";
import { CUTIN_DEFINITIONS } from "@/domain/games/chinchiro/cutin.data";
import {
  getFreezeConditionalRate,
  getFreezeTotalRate,
  isFreezeTargetRoll,
  resolveEffectiveSilentDelayMs,
  resolveFreezeAutoStopSchedule,
  resolveFreezeDurationMs,
  resolveFreezeRespinStartDelayMs,
  resolveFreezeTargetDieValue,
  rollFreezePattern,
  rollFreezeSilentDelayMs,
  rollFreezeTiming,
  rollPlannedFreeze,
} from "@/domain/games/chinchiro/freeze";
import {
  FREEZE_PATTERNS,
  FREEZE_RESPIN_MS_PER_FACE,
  FREEZE_SILENT_DELAY_MAX_MS,
  FREEZE_SILENT_DELAY_MIN_MS,
  FREEZE_TARGET_DIE_VALUES,
  FREEZE_TIMING_WEIGHTS,
  FREEZE_TIMINGS,
  FREEZE_TOTAL_PROBABILITY_BY_DIE,
  type FreezePattern,
  type FreezeTiming,
} from "@/domain/games/chinchiro/freeze.data";
import type { Rng } from "@/domain/games/chinchiro/probability";
import { type DiceRoll, evaluateHand } from "@/domain/games/chinchiro/rules";
import {
  createInitialSlotSpinState,
  type SlotSpinConfig,
  type SlotSpinState,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";

function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const ALL_STOP_ORDERS: readonly (readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2])[] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

function runStopPass(
  initialState: SlotSpinState,
  config: SlotSpinConfig,
  rng: Rng,
  stopOnFreezeReset: boolean,
  stopOrder: readonly (0 | 1 | 2)[],
): { readonly state: SlotSpinState; readonly thirdStopEmittedFreeze: boolean } {
  let state = initialState;
  let thirdStopEmittedFreeze = false;
  for (const reelIndex of stopOrder) {
    const wasThird = state.stopOrder.length === 2;
    const res = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex }, config, rng);
    state = res.state;
    if (wasThird && res.emittedCues.some((cue) => cue.type === "FREEZE")) {
      thirdStopEmittedFreeze = true;
    }
    if (stopOnFreezeReset && state.freeze.triggered && state.stopOrder.length === 0) break;
  }
  return { state, thirdStopEmittedFreeze };
}

function runCompleteSpin(
  config: SlotSpinConfig,
  rng: Rng,
  manualOrder: readonly (0 | 1 | 2)[],
  presentationRng?: Rng,
): { readonly state: SlotSpinState; readonly thirdStopEmittedFreeze: boolean } {
  const started = transitionSlotSpin(
    createInitialSlotSpinState(),
    { type: "SPIN_START" },
    config,
    rng,
    presentationRng,
  );
  if (started.state.freeze.triggered) {
    return runStopPass(started.state, config, rng, false, [0, 1, 2]);
  }
  const firstPass = runStopPass(started.state, config, rng, true, manualOrder);
  if (firstPass.state.phase === "completed") return firstPass;
  const secondPass = runStopPass(firstPass.state, config, rng, false, [0, 1, 2]);
  return {
    state: secondPass.state,
    thirdStopEmittedFreeze: firstPass.thirdStopEmittedFreeze || secondPass.thirdStopEmittedFreeze,
  };
}

describe("freeze domain rules and exact probabilities", () => {
  it("111〜666全6ゾロ目の総発生率18/4/6/8/10/12%・全体0.58/216・発動時111=18/58を厳密に満たす", () => {
    const expectedRates: readonly [number, number][] = [
      [1, 0.18],
      [2, 0.04],
      [3, 0.06],
      [4, 0.08],
      [5, 0.1],
      [6, 0.12],
    ];
    let totalRateSum = 0;
    for (const [die, rate] of expectedRates) {
      const roll: DiceRoll = [
        die as 1 | 2 | 3 | 4 | 5 | 6,
        die as 1 | 2 | 3 | 4 | 5 | 6,
        die as 1 | 2 | 3 | 4 | 5 | 6,
      ];
      expect(resolveFreezeTargetDieValue(roll)).toBe(die);
      expect(isFreezeTargetRoll(roll)).toBe(true);
      expect(getFreezeTotalRate(roll)).toBe(rate);
      totalRateSum += rate;
    }
    expect(totalRateSum).toBeCloseTo(0.58, 12);
    expect(totalRateSum / 216).toBeCloseTo(0.58 / 216, 12);
    expect(FREEZE_TOTAL_PROBABILITY_BY_DIE[1] / totalRateSum).toBeCloseTo(18 / 58, 12);

    const all216 = enumeratePossibleRolls([null, null, null]);
    const nonTriples = all216.filter((r) => !(r[0] === r[1] && r[1] === r[2]));
    expect(nonTriples).toHaveLength(210);
    for (const roll of nonTriples) {
      expect(resolveFreezeTargetDieValue(roll)).toBeNull();
      expect(isFreezeTargetRoll(roll)).toBe(false);
      expect(getFreezeTotalRate(roll)).toBe(0);
      for (const timing of FREEZE_TIMINGS) {
        expect(getFreezeConditionalRate(roll, timing)).toBe(0);
      }
    }
  });

  it("3段階の条件付き確率とレバーONタイミング境界44/30/26%が理論値と一致する", () => {
    for (const die of FREEZE_TARGET_DIE_VALUES) {
      const dice: DiceRoll = [die, die, die];
      const total = getFreezeTotalRate(dice);
      const q0 = getFreezeConditionalRate(dice, "spin_start");
      const q1 = getFreezeConditionalRate(dice, "first_stop");
      const q2 = getFreezeConditionalRate(dice, "second_stop");
      const p0 = q0;
      const p1 = (1 - q0) * q1;
      const p2 = (1 - q0) * (1 - q1) * q2;

      expect(p0).toBeCloseTo(total * FREEZE_TIMING_WEIGHTS.spin_start, 12);
      expect(p1).toBeCloseTo(total * FREEZE_TIMING_WEIGHTS.first_stop, 12);
      expect(p2).toBeCloseTo(total * FREEZE_TIMING_WEIGHTS.second_stop, 12);
      expect(p0 + p1 + p2).toBeCloseTo(total, 12);
    }

    expect(rollFreezeTiming(() => 0)).toBe("spin_start");
    expect(rollFreezeTiming(() => 0.439999)).toBe("spin_start");
    expect(rollFreezeTiming(() => 0.44)).toBe("first_stop");
    expect(rollFreezeTiming(() => 0.739999)).toBe("first_stop");
    expect(rollFreezeTiming(() => 0.74)).toBe("second_stop");
    expect(rollFreezeTiming(() => 0.999999)).toBe("second_stop");
  });

  it("確率境界と非ゾロ目での乱数非消費、速度・無反応ディレイ・自動停止スケジュールを満たす", () => {
    let calls = 0;
    expect(
      rollPlannedFreeze([4, 5, 6], () => {
        calls += 1;
        return 0;
      }),
    ).toBeNull();
    expect(calls).toBe(0);

    expect(rollPlannedFreeze([1, 1, 1], () => 0.18)).toBeNull();
    expect(rollPlannedFreeze([2, 2, 2], () => 0.04)).toBeNull();
    expect(rollPlannedFreeze([2, 2, 2], () => 0.039999)?.targetDieValue).toBe(2);

    const vipSpeed = CUTIN_DEFINITIONS.vip_mpose.speed;
    expect(vipSpeed.kind).toBe("fixed");
    if (vipSpeed.kind === "fixed") {
      expect(FREEZE_RESPIN_MS_PER_FACE).toBeGreaterThan(vipSpeed.msPerFace);
    }
    expect(FREEZE_RESPIN_MS_PER_FACE).toBeGreaterThanOrEqual(185);
    expect(FREEZE_RESPIN_MS_PER_FACE).toBeLessThanOrEqual(195);

    expect(rollFreezeSilentDelayMs(() => 0.99)).toBe(0);
    const seqMin = [0.0, 0.0];
    let idxMin = 0;
    expect(rollFreezeSilentDelayMs(() => seqMin[idxMin++] ?? 0)).toBe(FREEZE_SILENT_DELAY_MIN_MS);
    const seqMax = [0.0, 0.999999];
    let idxMax = 0;
    expect(rollFreezeSilentDelayMs(() => seqMax[idxMax++] ?? 0)).toBe(FREEZE_SILENT_DELAY_MAX_MS);

    expect(resolveEffectiveSilentDelayMs(1400, false)).toBe(1400);
    expect(resolveEffectiveSilentDelayMs(1400, true)).toBe(0);
    expect(resolveEffectiveSilentDelayMs(0, false)).toBe(0);

    for (const pattern of FREEZE_PATTERNS) {
      for (const reducedMotion of [false, true]) {
        const schedule = resolveFreezeAutoStopSchedule(pattern, reducedMotion);
        expect(schedule.overlayDurationMs).toBe(resolveFreezeDurationMs(pattern, reducedMotion));
        expect(schedule.respinStartDelayMs).toBe(
          resolveFreezeRespinStartDelayMs(pattern, reducedMotion),
        );
        expect(schedule.stopDelaysMs[0]).toBeGreaterThan(schedule.respinStartDelayMs);
        expect(schedule.stopDelaysMs[1]).toBeGreaterThan(schedule.stopDelaysMs[0]);
        expect(schedule.stopDelaysMs[2]).toBeGreaterThan(schedule.stopDelaysMs[1]);
      }
    }
  });

  it("パターン抽選と無反応ディレイ単体サンプリングが仕様分布に一致する", () => {
    const rng = createSeededRng(20261214);
    const patternCounts: Record<FreezePattern, number> = {
      signature_kiss: 0,
      shatter: 0,
      hip_signature: 0,
    };
    let silentCount = 0;
    const samples = 12000;

    for (let i = 0; i < samples; i += 1) {
      patternCounts[rollFreezePattern(rng)] += 1;
      const delay = rollFreezeSilentDelayMs(rng);
      if (delay > 0) {
        expect(delay).toBeGreaterThanOrEqual(FREEZE_SILENT_DELAY_MIN_MS);
        expect(delay).toBeLessThanOrEqual(FREEZE_SILENT_DELAY_MAX_MS);
        silentCount += 1;
      }
    }

    for (const pattern of FREEZE_PATTERNS) {
      const share = patternCounts[pattern] / samples;
      expect(share).toBeGreaterThan(0.3);
      expect(share).toBeLessThan(0.37);
    }
    const silentRate = silentCount / samples;
    expect(silentRate).toBeGreaterThan(0.21);
    expect(silentRate).toBeLessThan(0.27);
  });
});

describe("freeze integration, cutin suppression, vita exemption, and Monte Carlo", () => {
  it("フリーズ予定投(first_stop/second_stop含む)は通常予告を抑制し、ビタ押しを免除して内部出目を維持する", () => {
    const config: SlotSpinConfig = { allowVita: true };
    const timings: readonly { readonly u: number; readonly expected: FreezeTiming }[] = [
      { u: 0.1, expected: "spin_start" },
      { u: 0.55, expected: "first_stop" },
      { u: 0.9, expected: "second_stop" },
    ];

    for (const { u, expected } of timings) {
      const gameSeq = [0.2, 0.2, 0.2, 0.01];
      const presSeq = [0.1, u, 0.99];
      let gIdx = 0;
      let pIdx = 0;
      const rng: Rng = () => gameSeq[gIdx++] ?? 0.99;
      const presRng: Rng = () => presSeq[pIdx++] ?? 0.99;
      const { state } = runCompleteSpin(config, rng, [2, 0, 1], presRng);

      expect(state.phase).toBe("completed");
      expect(state.internalDice).toEqual([2, 2, 2]);
      expect(state.finalDice).toEqual([2, 2, 2]);
      expect(state.finalHand).toEqual(evaluateHand([2, 2, 2]));
      expect(state.freeze.triggered).toBe(true);
      expect(state.freeze.trigger?.timing).toBe(expected);
      expect(state.activeCutins).toEqual([]);
      expect(state.cues.filter((c) => c.type === "CUT_IN")).toHaveLength(0);
      expect(state.vita.active).toBe(false);
      expect(state.cues.filter((c) => c.type === "VITA_CHANCE")).toHaveLength(0);
      const freezeCues = state.cues.filter((c) => c.type === "FREEZE");
      expect(freezeCues).toHaveLength(1);
      expect(freezeCues[0]?.targetDice).toEqual(state.finalDice);
    }
  });

  it("REEL_RESPINのfreeze_overrideは未発動時と別出目指定を拒否し、発動済みの一致ゾロ目のみ再回転できる", () => {
    const config: SlotSpinConfig = { allowVita: true };
    const gameSeq = [0.2, 0.2, 0.2, 0.99, 0.1];
    const presSeq = [0.8, 0.8, 0.2];
    let gIdx = 0;
    let pIdx = 0;
    const started = transitionSlotSpin(
      createInitialSlotSpinState(),
      { type: "SPIN_START" },
      config,
      () => gameSeq[gIdx++] ?? 0.1,
      () => presSeq[pIdx++] ?? 0.1,
    );
    const untriggeredTripleState = transitionSlotSpin(
      started.state,
      { type: "REEL_STOP", reelIndex: 0 },
      config,
    ).state;
    expect(untriggeredTripleState.internalDice).toEqual([2, 2, 2]);
    expect(untriggeredTripleState.freeze.triggered).toBe(false);

    const rejectedUntriggered = transitionSlotSpin(
      untriggeredTripleState,
      {
        type: "REEL_RESPIN",
        reelIndices: [0, 1, 2],
        reason: "freeze_override",
        mode: "override_stopped",
        targetDice: [2, 2, 2],
      },
      config,
    );
    expect(rejectedUntriggered.state).toBe(untriggeredTripleState);
    expect(rejectedUntriggered.state.freeze.triggered).toBe(false);
    expect(rejectedUntriggered.emittedCues).toEqual([]);

    const afterSecond = transitionSlotSpin(
      rejectedUntriggered.state,
      { type: "REEL_STOP", reelIndex: 1 },
      config,
    );
    expect(afterSecond.state.freeze.triggered).toBe(false);
    expect(afterSecond.emittedCues.some((c) => c.type === "FREEZE")).toBe(false);
    expect(afterSecond.emittedCues.some((c) => c.type === "CUT_IN")).toBe(true);
    expect(afterSecond.emittedCues.some((c) => c.type === "VITA_CHANCE")).toBe(true);
    expect(afterSecond.state.vita.active).toBe(true);

    const afterThirdMiss = transitionSlotSpin(
      afterSecond.state,
      { type: "REEL_STOP", reelIndex: 2, observedFace: 4 },
      config,
    );
    expect(afterThirdMiss.state.phase).toBe("completed");
    expect(afterThirdMiss.state.freeze.triggered).toBe(false);
    expect(afterThirdMiss.state.vita.missed).toBe(true);
    expect(afterThirdMiss.emittedCues.some((c) => c.type === "VITA_MISS")).toBe(true);
    expect(afterThirdMiss.state.finalDice).toEqual([2, 2, 1]);

    const triggeredTripleState: SlotSpinState = {
      ...untriggeredTripleState,
      freeze: {
        triggered: true,
        trigger: {
          pattern: "signature_kiss",
          timing: "first_stop",
          targetDieValue: 2,
          targetDice: [2, 2, 2],
          silentDelayMs: 0,
          respinMsPerFace: FREEZE_RESPIN_MS_PER_FACE,
        },
      },
    };

    const rejectedChange = transitionSlotSpin(
      triggeredTripleState,
      {
        type: "REEL_RESPIN",
        reelIndices: [0, 1, 2],
        reason: "freeze_override",
        mode: "override_stopped",
        targetDice: [6, 6, 6],
      },
      config,
    );
    expect(rejectedChange.state).toBe(triggeredTripleState);
    expect(rejectedChange.emittedCues).toEqual([]);

    const respin = transitionSlotSpin(
      triggeredTripleState,
      {
        type: "REEL_RESPIN",
        reelIndices: [0, 1, 2],
        reason: "freeze_override",
        mode: "override_stopped",
        targetDice: [2, 2, 2],
      },
      config,
    );
    expect(respin.state.internalDice).toEqual([2, 2, 2]);
    expect(respin.state.stoppedReels).toEqual([null, null, null]);
    expect(respin.state.freeze.triggered).toBe(true);
  });

  it("120,000スピン固定seed検証で216通り等確率・全6ゾロ目フリーズ率・0.58/216・18/58・予告抑制を満たす", () => {
    const spinCount = 120_000;
    const stats = collectFreezeMonteCarloStats(spinCount, 7772026);
    assertFreezeMonteCarloStats(stats, spinCount);
  }, 20000);
});

interface FreezeMonteCarloStats {
  readonly rollCounts: Map<string, number>;
  readonly freezeByDie: Map<number, number>;
  readonly timingCounts: Record<FreezeTiming, number>;
  readonly patternCounts: Record<FreezePattern, number>;
  totalFreezes: number;
  cutinOnFreeze: number;
  duplicateFreezes: number;
  thirdStopFreezes: number;
}

function recordFreezeSpin(stats: FreezeMonteCarloStats, state: SlotSpinState): void {
  if (state.finalDice === null) return;
  const key = state.finalDice.join(",");
  stats.rollCounts.set(key, (stats.rollCounts.get(key) ?? 0) + 1);

  const freezeCues = state.cues.filter((c) => c.type === "FREEZE");
  if (freezeCues.length > 1) stats.duplicateFreezes += 1;
  for (const freezeCue of freezeCues) {
    expect(freezeCue.targetDice).toEqual(state.finalDice);
  }
  const cue = freezeCues[0];
  if (cue?.type !== "FREEZE") return;

  stats.totalFreezes += 1;
  stats.timingCounts[cue.timing] += 1;
  stats.patternCounts[cue.pattern] += 1;
  stats.freezeByDie.set(state.finalDice[0], (stats.freezeByDie.get(state.finalDice[0]) ?? 0) + 1);
  if (state.activeCutins.length > 0) stats.cutinOnFreeze += 1;
}

function collectFreezeMonteCarloStats(spinCount: number, seed: number): FreezeMonteCarloStats {
  const rng = createSeededRng(seed);
  const config: SlotSpinConfig = { allowVita: false };
  const stats: FreezeMonteCarloStats = {
    rollCounts: new Map<string, number>(),
    freezeByDie: new Map<number, number>(),
    timingCounts: { spin_start: 0, first_stop: 0, second_stop: 0 },
    patternCounts: { signature_kiss: 0, shatter: 0, hip_signature: 0 },
    totalFreezes: 0,
    cutinOnFreeze: 0,
    duplicateFreezes: 0,
    thirdStopFreezes: 0,
  };

  for (let i = 0; i < spinCount; i += 1) {
    const order = ALL_STOP_ORDERS[i % ALL_STOP_ORDERS.length] ?? [0, 1, 2];
    const { state, thirdStopEmittedFreeze } = runCompleteSpin(config, rng, order);
    if (thirdStopEmittedFreeze) stats.thirdStopFreezes += 1;
    expect(state.phase).toBe("completed");
    expect(state.finalDice).toEqual(state.internalDice);
    recordFreezeSpin(stats, state);
  }
  return stats;
}

function assertFreezeMonteCarloStats(stats: FreezeMonteCarloStats, spinCount: number): void {
  expect(stats.thirdStopFreezes).toBe(0);
  expect(stats.duplicateFreezes).toBe(0);
  expect(stats.cutinOnFreeze).toBe(0);
  expect(stats.rollCounts.size).toBe(216);

  const expectedPerRoll = spinCount / 216;
  let chiSquare = 0;
  for (const count of stats.rollCounts.values()) {
    chiSquare += (count - expectedPerRoll) ** 2 / expectedPerRoll;
  }
  expect(chiSquare).toBeLessThan(285);

  const expectedTotalFreeze = (spinCount * 0.58) / 216;
  expect(Math.abs(stats.totalFreezes - expectedTotalFreeze)).toBeLessThan(
    5 * Math.sqrt(expectedTotalFreeze),
  );
  const pinzoroShare = (stats.freezeByDie.get(1) ?? 0) / stats.totalFreezes;
  expect(Math.abs(pinzoroShare - 18 / 58)).toBeLessThan(0.08);

  for (const die of FREEZE_TARGET_DIE_VALUES) {
    const hits = stats.rollCounts.get(`${die},${die},${die}`) ?? 0;
    const freezes = stats.freezeByDie.get(die) ?? 0;
    const expectedRate = FREEZE_TOTAL_PROBABILITY_BY_DIE[die];
    const sd = Math.sqrt(hits * expectedRate * (1 - expectedRate));
    expect(Math.abs(freezes - hits * expectedRate)).toBeLessThan(5 * sd + 1);
  }

  for (const timing of FREEZE_TIMINGS) {
    const w = FREEZE_TIMING_WEIGHTS[timing];
    const sd = Math.sqrt(stats.totalFreezes * w * (1 - w));
    expect(Math.abs(stats.timingCounts[timing] - stats.totalFreezes * w)).toBeLessThan(5 * sd + 1);
  }

  for (const pattern of FREEZE_PATTERNS) {
    const share = stats.patternCounts[pattern] / stats.totalFreezes;
    expect(share).toBeGreaterThan(0.24);
    expect(share).toBeLessThan(0.43);
  }
}
