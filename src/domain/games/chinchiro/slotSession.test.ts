import { describe, expect, it } from "vitest";
import { CUTIN_DEFINITIONS, type CutinTiming } from "@/domain/games/chinchiro/cutin.data";
import { EMPTY_CUTIN_PLAN } from "@/domain/games/chinchiro/cutinRoute";
import type { Rng } from "@/domain/games/chinchiro/probability";
import { applyRollToRound, createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import { type DiceRoll, type DieValue, evaluateHand } from "@/domain/games/chinchiro/rules";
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

function runSpin(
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

function verifySingleSpinNoReroll(
  config: SlotSpinConfig,
  seed: number,
  seenTimings: Set<CutinTiming>,
): void {
  const rng = createSeededRng(seed);
  const started = transitionSlotSpin(
    createInitialSlotSpinState(),
    { type: "SPIN_START" },
    config,
    rng,
  );
  const initialInternal = started.state.internalDice;
  expect(initialInternal).not.toBeNull();
  expect(transitionSlotSpin(started.state, { type: "SPIN_START" }, config, rng).state).toBe(
    started.state,
  );
  if (started.state.freeze.triggered) return;

  const first = transitionSlotSpin(started.state, { type: "REEL_STOP", reelIndex: 0 }, config, rng);
  expect(first.state.internalDice).toEqual(initialInternal);
  if (first.state.freeze.triggered) return;
  expect(
    transitionSlotSpin(first.state, { type: "REEL_STOP", reelIndex: 0 }, config, rng).state,
  ).toBe(first.state);

  const second = transitionSlotSpin(first.state, { type: "REEL_STOP", reelIndex: 1 }, config, rng);
  expect(second.state.internalDice).toEqual(initialInternal);
  if (second.state.freeze.triggered) return;

  const third = transitionSlotSpin(second.state, { type: "REEL_STOP", reelIndex: 2 }, config, rng);
  expect(third.state.phase).toBe("completed");
  expect(third.state.internalDice).toEqual(initialInternal);
  expect(third.state.finalDice).toEqual(initialInternal);
  expect(
    transitionSlotSpin(third.state, { type: "REEL_STOP", reelIndex: 2 }, config, rng).state,
  ).toBe(third.state);

  for (const cue of third.state.cues) {
    if (cue.type === "CUT_IN") seenTimings.add(cue.timing);
  }
}

describe("slotSession fair draw, no-reroll invariants, and layer separation", () => {
  it("レバーONで内部出目・演出計画を固定し、第1/第2停止・予告・連打・二重レバーONでも一切再抽選しない", () => {
    const config: SlotSpinConfig = { allowVita: false };
    const seenTimings = new Set<CutinTiming>();

    for (let seed = 1; seed <= 400; seed += 1) {
      verifySingleSpinNoReroll(config, seed, seenTimings);
    }

    expect(seenTimings.has("spin_start")).toBe(true);
    expect(seenTimings.has("after_first_stop")).toBe(true);
    expect(seenTimings.has("after_second_stop")).toBe(true);
  });

  it("REEL_RESPINは再抽選せず内部出目を固定し、完了後・idle・別出目指定を拒否する", () => {
    const config: SlotSpinConfig = { allowVita: false };
    const initial = createInitialSlotSpinState();
    expect(
      transitionSlotSpin(
        initial,
        { type: "REEL_RESPIN", reelIndices: [0], reason: "upgrade", mode: "override_stopped" },
        config,
      ).state,
    ).toBe(initial);

    const rng = createSeededRng(42);
    const started = transitionSlotSpin(initial, { type: "SPIN_START" }, config, rng);
    const afterFirst = transitionSlotSpin(
      started.state,
      { type: "REEL_STOP", reelIndex: 0 },
      config,
      rng,
    );
    const originalInternal = afterFirst.state.internalDice;
    const cutinCountBefore = afterFirst.state.cues.filter((c) => c.type === "CUT_IN").length;

    const mismatchedTargetDice: DiceRoll = [
      originalInternal?.[0] === 1 ? 2 : 1,
      originalInternal?.[1] ?? 1,
      originalInternal?.[2] ?? 1,
    ];
    const rejectedMismatch = transitionSlotSpin(
      afterFirst.state,
      {
        type: "REEL_RESPIN",
        reelIndices: [0, 1],
        reason: "upgrade",
        mode: "preserve_stopped",
        targetDice: mismatchedTargetDice,
      },
      config,
      rng,
    );
    expect(rejectedMismatch.state).toBe(afterFirst.state);
    expect(rejectedMismatch.emittedCues).toEqual([]);

    const preserveRespin = transitionSlotSpin(
      afterFirst.state,
      { type: "REEL_RESPIN", reelIndices: [0, 1], reason: "upgrade", mode: "preserve_stopped" },
      config,
      rng,
    );
    expect(preserveRespin.state.internalDice).toEqual(originalInternal);
    expect(preserveRespin.emittedCues[0]).toMatchObject({
      type: "REEL_RESPIN",
      reelIndices: [1],
      nextPlannedDice: originalInternal,
    });

    const overrideRespin = transitionSlotSpin(
      afterFirst.state,
      { type: "REEL_RESPIN", reelIndices: [0], reason: "reversal", mode: "override_stopped" },
      config,
      rng,
    );
    expect(overrideRespin.state.internalDice).toEqual(originalInternal);
    expect(overrideRespin.state.stoppedReels).toEqual([null, null, null]);

    const restopFirst = transitionSlotSpin(
      overrideRespin.state,
      { type: "REEL_STOP", reelIndex: 0 },
      config,
      rng,
    );
    expect(restopFirst.state.stoppedReels[0]).toBe(originalInternal?.[0]);
    expect(restopFirst.state.cues.filter((c) => c.type === "CUT_IN")).toHaveLength(
      cutinCountBefore,
    );

    const completed = runSpin(config, createSeededRng(100));
    const completedRespin = transitionSlotSpin(
      completed,
      { type: "REEL_RESPIN", reelIndices: [0], reason: "reversal", mode: "override_stopped" },
      config,
    );
    expect(completedRespin.state).toBe(completed);
    expect(completedRespin.emittedCues).toEqual([]);
  });
});

describe("slotSession vita integration, settings consistency, and round settlement", () => {
  it("ビタ有効時はvitaTriggerRate=0.2や0を渡しても二重抽選・40%上限を適用せず111で50%発動する", () => {
    const diceToRng = (d: DiceRoll) => [(d[0] - 0.5) / 6, (d[1] - 0.5) / 6, (d[2] - 0.5) / 6];
    for (const rate of [0, 0.2] as const) {
      const triggerSeq = [...diceToRng([1, 1, 1]), 0.99, 0.499];
      let idx = 0;
      const triggered = runSpin(
        { allowVita: true, vitaTriggerRate: rate },
        () => triggerSeq[idx++] ?? 0.99,
        [0, 1, 2],
        1,
      );
      expect(triggered.internalDice).toEqual([1, 1, 1]);
      expect(triggered.vita.active).toBe(true);
      expect(triggered.vita.msPerFace).toBe(165);
      expect(triggered.finalDice).toEqual([1, 1, 1]);
    }

    const blockedSeq = [...diceToRng([1, 1, 1]), 0.99, 0.5];
    let idx2 = 0;
    const blocked = runSpin(
      { allowVita: true, vitaTriggerRate: 1 },
      () => blockedSeq[idx2++] ?? 0.99,
      [0, 1, 2],
      4,
    );
    expect(blocked.vita.active).toBe(false);
    expect(blocked.finalDice).toEqual([1, 1, 1]);
  });

  it("after_second_stop開始の赤→虹→VIPとビタ有効時に全CUT_IN・REACH_ALERT・VITA_CHANCEが順に発行される", () => {
    const config: SlotSpinConfig = { allowVita: true };
    const gameSeq = [0.05, 0.05, 0.05, 0.99, 0.1];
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
    expect(started.emittedCues).toEqual([]);
    const first = transitionSlotSpin(started.state, { type: "REEL_STOP", reelIndex: 0 }, config);
    expect(first.emittedCues.map((c) => c.type)).toEqual(["REEL_STOP"]);

    const second = transitionSlotSpin(first.state, { type: "REEL_STOP", reelIndex: 1 }, config);
    expect(second.emittedCues.map((c) => c.type)).toEqual([
      "REEL_STOP",
      "CUT_IN",
      "CUT_IN",
      "REACH_ALERT",
      "VITA_CHANCE",
    ]);
    const cutins = second.emittedCues.filter((c) => c.type === "CUT_IN");
    expect(cutins[0]).toMatchObject({
      kind: "rainbow",
      timing: "after_second_stop",
      progressionMode: "auto_burst",
    });
    expect(cutins[0]?.steps.map((s) => s.kind)).toEqual(["red", "rainbow"]);
    expect(cutins[1]).toMatchObject({
      kind: "vip_hip",
      timing: "after_second_stop",
      progressionMode: "single",
    });
    expect(second.emittedCues.find((c) => c.type === "VITA_CHANCE")).toMatchObject({
      reach: "PINZORO",
      msPerFace: 165,
      cutinKind: "vip_hip",
    });
  });

  it("2本停止ビタ有効中のpreserve_stopped再回転でもvita状態が解除されず最終ビタ判定が維持される", () => {
    const config: SlotSpinConfig = { allowVita: true };
    const seq = [0.05, 0.05, 0.05, 0.99, 0.1];
    let idx = 0;
    let state = transitionSlotSpin(
      createInitialSlotSpinState(),
      { type: "SPIN_START" },
      config,
      () => seq[idx++] ?? 0.99,
      () => 0.01,
    ).state;
    state = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex: 0 }, config).state;
    state = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex: 1 }, config).state;
    expect(state.vita.active).toBe(true);

    const respin = transitionSlotSpin(
      state,
      { type: "REEL_RESPIN", reelIndices: [2], reason: "upgrade", mode: "preserve_stopped" },
      config,
    );
    expect(respin.state.vita.active).toBe(true);
    expect(respin.state.stopOrder).toEqual([0, 1]);

    const miss = transitionSlotSpin(
      respin.state,
      { type: "REEL_STOP", reelIndex: 2, observedFace: 4 },
      config,
    );
    expect(miss.state.vita.missed).toBe(true);
    expect(miss.state.finalDice).toEqual([1, 1, 6]);
  });

  it("内部出目とビタ後の最終出目が分離され、REEL_STOPキューの表示面が最終出目と完全一致する", () => {
    const config: SlotSpinConfig = { allowVita: true };
    const makeReadyForThird = (dice: DiceRoll): SlotSpinState => {
      const hand = evaluateHand(dice);
      return {
        ...createInitialSlotSpinState(),
        phase: "spinning",
        internalDice: dice,
        internalHand: hand,
        presentationPlan: {
          frequency: "normal",
          freezeExempt: false,
          freeze: null,
          cutin: EMPTY_CUTIN_PLAN,
          vitaPlanned: true,
        },
        plannedSequence: dice,
        stoppedReels: [dice[0], null, null],
        stopOrder: [0],
      };
    };

    const pinSecond = transitionSlotSpin(
      makeReadyForThird([1, 1, 1]),
      { type: "REEL_STOP", reelIndex: 1 },
      config,
    );
    expect(pinSecond.state.vita.active).toBe(true);
    const pinMiss = transitionSlotSpin(
      pinSecond.state,
      { type: "REEL_STOP", reelIndex: 2, observedFace: 4 },
      config,
    );
    expect(pinMiss.state.internalDice).toEqual([1, 1, 1]);
    expect(pinMiss.state.internalHand?.kind).toBe("PINZORO");
    expect(pinMiss.state.finalDice).toEqual([1, 1, 6]);
    expect(pinMiss.state.finalHand).toEqual(evaluateHand([1, 1, 6]));
    expect(pinMiss.state.vita.missed).toBe(true);
    expect(pinMiss.emittedCues.find((c) => c.type === "REEL_STOP")).toMatchObject({
      reelIndex: 2,
      value: 6,
      stopOrderIndex: 2,
    });

    const shigoroSecond = transitionSlotSpin(
      makeReadyForThird([4, 5, 6]),
      { type: "REEL_STOP", reelIndex: 1 },
      config,
    );
    const shigoroHit = transitionSlotSpin(
      shigoroSecond.state,
      { type: "REEL_STOP", reelIndex: 2, observedFace: 1 },
      config,
    );
    expect(shigoroHit.state.finalDice).toEqual([4, 5, 6]);
    expect(shigoroHit.state.vita.missed).toBe(false);
    expect(shigoroHit.emittedCues.find((c) => c.type === "REEL_STOP")).toMatchObject({ value: 6 });

    const shigoroMiss = transitionSlotSpin(
      shigoroSecond.state,
      { type: "REEL_STOP", reelIndex: 2, observedFace: 4 },
      config,
    );
    expect(shigoroMiss.state.finalDice).toEqual([4, 5, 3]);
    expect(shigoroMiss.state.finalHand?.kind).toBe("MENASHI");
    expect(shigoroMiss.state.vita.missed).toBe(true);
    expect(shigoroMiss.emittedCues.find((c) => c.type === "REEL_STOP")).toMatchObject({ value: 3 });

    const hifumiSecond = transitionSlotSpin(
      makeReadyForThird([1, 2, 3]),
      { type: "REEL_STOP", reelIndex: 1 },
      config,
    );
    const hifumiAvoid = transitionSlotSpin(
      hifumiSecond.state,
      { type: "REEL_STOP", reelIndex: 2, observedFace: 1 },
      config,
    );
    expect(hifumiAvoid.state.internalHand?.kind).toBe("HIFUMI");
    expect(hifumiAvoid.state.finalDice).toEqual([1, 2, 1]);
    expect(hifumiAvoid.state.finalHand).toEqual(evaluateHand([1, 2, 1]));
    expect(hifumiAvoid.state.vita.missed).toBe(false);

    const hifumiSlip = transitionSlotSpin(
      hifumiSecond.state,
      { type: "REEL_STOP", reelIndex: 2, observedFace: 2 },
      config,
    );
    expect(hifumiSlip.state.finalDice).toEqual([1, 2, 3]);
    expect(hifumiSlip.state.finalHand?.kind).toBe("HIFUMI");
    expect(hifumiSlip.state.vita.missed).toBe(true);
    expect(hifumiSlip.emittedCues.find((c) => c.type === "REEL_STOP")).toMatchObject({ value: 3 });
  });

  it("オンラインモード(allowVita=false)は全対象役でビタ押し無効、精算は最終出目のみで既存ルールを維持する", () => {
    const config: SlotSpinConfig = { allowVita: false, vitaTriggerRate: 1 };
    for (const dice of [
      [1, 1, 1],
      [5, 5, 5],
      [4, 5, 6],
      [1, 2, 3],
    ] as const) {
      const seq = [(dice[0] - 0.5) / 6, (dice[1] - 0.5) / 6, (dice[2] - 0.5) / 6, 0.99, 0.01];
      let i = 0;
      const done = runSpin(config, () => seq[i++] ?? 0.99);
      expect(done.vita.active).toBe(false);
      expect(done.finalDice).toEqual(dice);
    }

    let round = createChinchiroRound({
      parentId: "p1",
      childIds: ["c1"],
      baseBet: 100,
      maxRolls: 3,
    });
    round = applyRollToRound(round, [4, 5, 3]);
    expect(round.phase).toBe("CHILD_TURNS");
    expect(round.rollsUsed).toBe(1);
    round = applyRollToRound(round, [1, 2, 1]);
    expect(round.phase).toBe("PARENT_TURN");
    expect(round.childHands.c1).toEqual(evaluateHand([1, 2, 1]));
    round = applyRollToRound(round, [1, 1, 6]);
    expect(round.phase).toBe("SETTLED");
    expect(round.parentHand).toEqual(evaluateHand([1, 1, 6]));
    expect(round.chipDeltas).toEqual({ p1: 100, c1: -100 });

    let parentPinzoro = createChinchiroRound({
      parentId: "p1",
      childIds: ["c1", "c2"],
      baseBet: 100,
    });
    parentPinzoro = applyRollToRound(parentPinzoro, [2, 2, 4]);
    parentPinzoro = applyRollToRound(parentPinzoro, [3, 3, 5]);
    parentPinzoro = applyRollToRound(parentPinzoro, [1, 1, 1]);
    expect(parentPinzoro.phase).toBe("SETTLED");
    expect(parentPinzoro.chipDeltas).toEqual({ p1: 1000, c1: -500, c2: -500 });

    let parentHifumi = createChinchiroRound({
      parentId: "p1",
      childIds: ["c1"],
      baseBet: 100,
    });
    parentHifumi = applyRollToRound(parentHifumi, [2, 2, 4]);
    parentHifumi = applyRollToRound(parentHifumi, [1, 2, 3]);
    expect(parentHifumi.phase).toBe("SETTLED");
    expect(parentHifumi.chipDeltas).toEqual({ p1: -200, c1: 200 });

    expect(CUTIN_DEFINITIONS.red.repertoire).toHaveLength(4);
  });

  it("predeterminedDice指定時は全停止順で出目・役・フリーズ演出が一致しビタ押しは無効固定になる", () => {
    const orders: readonly (readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2])[] = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];

    for (const order of orders) {
      const start = transitionSlotSpin(
        createInitialSlotSpinState(),
        { type: "SPIN_START", predeterminedDice: [4, 5, 6] },
        { allowVita: true, vitaTriggerRate: 1 },
        () => 0.01,
      );
      let state = start.state;
      expect(state.internalDice).toEqual([4, 5, 6]);
      expect(state.presentationPlan?.vitaPlanned).toBe(false);
      for (const reelIndex of order) {
        state = transitionSlotSpin(
          state,
          { type: "REEL_STOP", reelIndex, observedFace: 1 },
          { allowVita: true, vitaTriggerRate: 1 },
        ).state;
      }
      expect(state.phase).toBe("completed");
      expect(state.vita.active).toBe(false);
      expect(state.finalDice).toEqual([4, 5, 6]);
      expect(state.finalHand).toEqual(evaluateHand([4, 5, 6]));
    }

    const presSeq = [0.1, 0.1, 0.5];
    let presIdx = 0;
    const freezeStart = transitionSlotSpin(
      createInitialSlotSpinState(),
      { type: "SPIN_START", predeterminedDice: [1, 1, 1] },
      { allowVita: false, vitaTriggerRate: 0 },
      () => 0.01,
      () => presSeq[presIdx++] ?? 0.99,
    );
    expect(freezeStart.state.freeze.triggered).toBe(true);
    expect(freezeStart.state.internalDice).toEqual([1, 1, 1]);
    let frozenState = freezeStart.state;
    for (const reelIndex of [0, 1, 2] as const) {
      frozenState = transitionSlotSpin(
        frozenState,
        { type: "REEL_STOP", reelIndex },
        { allowVita: false, vitaTriggerRate: 0 },
      ).state;
    }
    expect(frozenState.phase).toBe("completed");
    expect(frozenState.finalDice).toEqual([1, 1, 1]);
    expect(frozenState.finalHand).toEqual(evaluateHand([1, 1, 1]));
  });
});
