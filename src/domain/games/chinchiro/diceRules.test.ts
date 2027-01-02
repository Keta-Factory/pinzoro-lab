import { describe, expect, it } from "vitest";
import {
  applyOfflineRollToRound,
  drawOfflineDiceRoll,
  evaluateOfflineHand,
  isShonbenHand,
  type OfflineChinchiroHand,
  type OfflineChinchiroRollOutcome,
  type OfflineChinchiroRoundState,
  resolveOfflineMatchup,
  SHONBEN_HAND,
} from "@/domain/games/chinchiro/diceRules";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  rollThreeDiceWithSettings,
} from "@/domain/games/chinchiro/gameSettings";
import { type Rng, rollThreeDice } from "@/domain/games/chinchiro/probability";
import {
  type ChinchiroRoundState,
  createChinchiroRound,
} from "@/domain/games/chinchiro/roundState";
import {
  type ChinchiroHand,
  type DiceRoll,
  type DieValue,
  evaluateHand,
  resolveMatchup,
} from "@/domain/games/chinchiro/rules";
import {
  createInitialSlotSpinState,
  type SlotSpinConfig,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";

function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const PINZORO_100: ChinchiroHandRateSetting = {
  mode: "custom",
  rates: { arashi: 0, pinzoro: 100, hifumi: 0, shigoro: 0 },
};

describe("diceRules: ションベン抽選と境界値", () => {
  it("ションベン0%ではrngが0でも絶対にションベンにならず既存役確率と一致する", () => {
    const zeroRng: Rng = () => 0;
    const single = drawOfflineDiceRoll({ shonbenRatePercent: 0 }, zeroRng);
    expect(single.isShonben).toBe(false);
    expect(single.spilledDieIndex).toBeNull();
    expect(single.outcome.kind).toBe("dice");
    expect(isShonbenHand(single.hand)).toBe(false);

    const rngDice = createSeededRng(2027);
    const rngSlot = createSeededRng(2027);
    for (let i = 0; i < 400; i += 1) {
      const drawn = drawOfflineDiceRoll(
        { handRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING, shonbenRatePercent: 0 },
        rngDice,
      );
      const expected = rollThreeDiceWithSettings(DEFAULT_CHINCHIRO_HAND_RATE_SETTING, rngSlot);
      expect(drawn.isShonben).toBe(false);
      expect(drawn.dice).toEqual(expected);
      expect(drawn.hand).toEqual(evaluateHand(expected));
    }
  });

  it("ションベン100%ではピンゾロ100%設定やrng最大値でも必ずションベンが先に確定する", () => {
    const maxRng: Rng = () => 0.999999999;
    const result = drawOfflineDiceRoll({ handRates: PINZORO_100, shonbenRatePercent: 100 }, maxRng);
    expect(result.isShonben).toBe(true);
    expect(result.hand).toEqual(SHONBEN_HAND);
    expect(result.outcome.kind).toBe("shonben");
    expect(result.spilledDieIndex).toBe(2);

    const rng = createSeededRng(777);
    for (let i = 0; i < 200; i += 1) {
      const drawn = drawOfflineDiceRoll({ handRates: PINZORO_100, shonbenRatePercent: 100 }, rng);
      expect(drawn.isShonben).toBe(true);
      expect(drawn.hand).toEqual(SHONBEN_HAND);
      expect(drawn.spilledDieIndex).toBeGreaterThanOrEqual(0);
      expect(drawn.spilledDieIndex).toBeLessThanOrEqual(2);
    }
  });

  it("ションベン判定後に収まった場合だけ既存の役確率設定が適用される", () => {
    const rng = createSeededRng(12345);
    let shonbenCount = 0;
    let pinzoroCount = 0;
    const trials = 1000;

    for (let i = 0; i < trials; i += 1) {
      const drawn = drawOfflineDiceRoll({ handRates: PINZORO_100, shonbenRatePercent: 50 }, rng);
      if (drawn.isShonben) {
        shonbenCount += 1;
        expect(drawn.hand.kind).toBe("SHONBEN");
      } else {
        pinzoroCount += 1;
        expect(drawn.hand.kind).toBe("PINZORO");
        expect(drawn.dice).toEqual([1, 1, 1]);
      }
    }

    expect(shonbenCount + pinzoroCount).toBe(trials);
    expect(shonbenCount).toBeGreaterThan(420);
    expect(shonbenCount).toBeLessThan(580);
  });

  it("不正なションベン確率や不正な役確率設定は例外を送出する", () => {
    expect(() => drawOfflineDiceRoll({ shonbenRatePercent: -1 })).toThrow();
    expect(() => drawOfflineDiceRoll({ shonbenRatePercent: 101 })).toThrow();
    expect(() => drawOfflineDiceRoll({ shonbenRatePercent: Number.NaN })).toThrow();
    expect(() =>
      drawOfflineDiceRoll({
        shonbenRatePercent: 100,
        handRates: {
          mode: "custom",
          rates: { arashi: 60, pinzoro: 50, hifumi: 0, shigoro: 0 },
        },
      }),
    ).toThrow();
  });

  it("既存スロットの確率抽選はションベン機能追加後も一切変わらない", () => {
    const slotConfig: SlotSpinConfig = {
      allowVita: false,
      vitaTriggerRate: 0,
      presentationFrequency: "none",
      chinchiroRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    };

    for (let i = 0; i < 200; i += 1) {
      const seed = 4242 + i;
      const expectedDice = rollThreeDice(createSeededRng(seed));
      let state = transitionSlotSpin(
        createInitialSlotSpinState(),
        { type: "SPIN_START" },
        slotConfig,
        createSeededRng(seed),
      ).state;
      expect(state.internalDice).toEqual(expectedDice);
      state = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex: 0 }, slotConfig).state;
      state = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex: 1 }, slotConfig).state;
      state = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex: 2 }, slotConfig).state;
      expect(state.finalHand).toEqual(evaluateHand(expectedDice));
    }
  });
});

describe("diceRules: 勝敗・倍率の全組み合わせ", () => {
  const pinzoro = evaluateHand([1, 1, 1]);
  const arashi6 = evaluateHand([6, 6, 6]);
  const shigoro = evaluateHand([4, 5, 6]);
  const point5 = evaluateHand([2, 2, 5]);
  const menashi = evaluateHand([1, 4, 6]);
  const hifumi = evaluateHand([1, 2, 3]);
  const shonben = SHONBEN_HAND;

  it("ションベンはヒフミより下の最下位で、ションベン同士は引き分けになる", () => {
    expect(shonben.rank).toBeLessThan(hifumi.rank);
    expect(resolveOfflineMatchup(shonben, shonben, 100)).toEqual({
      winner: "draw",
      childChipDelta: 0,
      parentChipDelta: 0,
    });
  });

  it("親が各役・子がションベンの勝敗と倍率が仕様どおり（ヒフミ勝ちは1倍）", () => {
    expect(resolveOfflineMatchup(pinzoro, shonben, 100)).toEqual({
      winner: "parent",
      childChipDelta: -500,
      parentChipDelta: 500,
    });
    expect(resolveOfflineMatchup(arashi6, shonben, 100)).toEqual({
      winner: "parent",
      childChipDelta: -300,
      parentChipDelta: 300,
    });
    expect(resolveOfflineMatchup(shigoro, shonben, 100)).toEqual({
      winner: "parent",
      childChipDelta: -200,
      parentChipDelta: 200,
    });
    expect(resolveOfflineMatchup(point5, shonben, 100)).toEqual({
      winner: "parent",
      childChipDelta: -100,
      parentChipDelta: 100,
    });
    expect(resolveOfflineMatchup(menashi, shonben, 100)).toEqual({
      winner: "parent",
      childChipDelta: -100,
      parentChipDelta: 100,
    });
    expect(resolveOfflineMatchup(hifumi, shonben, 100)).toEqual({
      winner: "parent",
      childChipDelta: -100,
      parentChipDelta: 100,
    });
  });

  it("親がションベン・子が各役の勝敗と倍率が仕様どおり（子ヒフミ勝ちも1倍）", () => {
    expect(resolveOfflineMatchup(shonben, pinzoro, 100)).toEqual({
      winner: "child",
      childChipDelta: 500,
      parentChipDelta: -500,
    });
    expect(resolveOfflineMatchup(shonben, arashi6, 100)).toEqual({
      winner: "child",
      childChipDelta: 300,
      parentChipDelta: -300,
    });
    expect(resolveOfflineMatchup(shonben, shigoro, 100)).toEqual({
      winner: "child",
      childChipDelta: 200,
      parentChipDelta: -200,
    });
    expect(resolveOfflineMatchup(shonben, point5, 100)).toEqual({
      winner: "child",
      childChipDelta: 100,
      parentChipDelta: -100,
    });
    expect(resolveOfflineMatchup(shonben, menashi, 100)).toEqual({
      winner: "child",
      childChipDelta: 100,
      parentChipDelta: -100,
    });
    expect(resolveOfflineMatchup(shonben, hifumi, 100)).toEqual({
      winner: "child",
      childChipDelta: 100,
      parentChipDelta: -100,
    });
  });

  it("ションベンを含まない全ペアは既存のresolveMatchupと完全一致する", () => {
    const standardHands: readonly ChinchiroHand[] = [
      pinzoro,
      arashi6,
      shigoro,
      point5,
      menashi,
      hifumi,
    ];
    for (const parent of standardHands) {
      for (const child of standardHands) {
        expect(resolveOfflineMatchup(parent, child, 100)).toEqual(
          resolveMatchup(parent, child, 100),
        );
      }
    }
  });
});

describe("diceRules: ラウンド進行（即確定・目なし振り直し・精算）", () => {
  const shonbenOutcome: OfflineChinchiroRollOutcome = {
    kind: "shonben",
    spilledDieIndex: 1,
    dice: [1, 1, 1],
  };

  it("ションベンは1投目でも振り直しなしで即確定し、目なしはmaxRollsまで振り直せる", () => {
    let state: OfflineChinchiroRoundState = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
      maxRolls: 3,
    });

    state = applyOfflineRollToRound(state, shonbenOutcome);
    expect(state.phase).toBe("CHILD_TURNS");
    expect(state.activeChildIndex).toBe(1);
    expect(state.rollsUsed).toBe(0);
    expect(state.childHands.p2).toEqual(SHONBEN_HAND);

    state = applyOfflineRollToRound(state, { kind: "dice", dice: [1, 4, 6] });
    expect(state.phase).toBe("CHILD_TURNS");
    expect(state.activeChildIndex).toBe(1);
    expect(state.rollsUsed).toBe(1);

    state = applyOfflineRollToRound(state, { kind: "dice", dice: [1, 2, 3] });
    expect(state.phase).toBe("PARENT_TURN");
    expect(state.childHands.p3).toMatchObject({ kind: "HIFUMI" });

    state = applyOfflineRollToRound(state, shonbenOutcome);
    expect(state.phase).toBe("SETTLED");
    expect(state.parentHand).toEqual(SHONBEN_HAND);
    expect(state.chipDeltas).toEqual({ p1: -100, p2: 0, p3: 100 });
  });

  it("親の1投目目なし後に2投目でションベンすると即精算される", () => {
    let state: OfflineChinchiroRoundState = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2"],
      baseBet: 200,
      maxRolls: 3,
    });
    state = applyOfflineRollToRound(state, { kind: "dice", dice: [4, 5, 6] });
    expect(state.phase).toBe("PARENT_TURN");

    state = applyOfflineRollToRound(state, { kind: "dice", dice: [1, 3, 5] });
    expect(state.phase).toBe("PARENT_TURN");
    expect(state.rollsUsed).toBe(1);

    state = applyOfflineRollToRound(state, shonbenOutcome);
    expect(state.phase).toBe("SETTLED");
    expect(state.chipDeltas).toEqual({ p1: -400, p2: 400 });
  });

  it("ションベンの出目表示がピンゾロでもevaluateOfflineHandはSHONBENを返す", () => {
    const hand: OfflineChinchiroHand = evaluateOfflineHand(shonbenOutcome);
    expect(hand).toEqual(SHONBEN_HAND);
  });
});

describe("オンライン契約のションベン拒否保証", () => {
  it("ChinchiroHand・ChinchiroRoundStateはSHONBENを受け付けず、evaluateHandは216通りすべてでSHONBENを返さない", () => {
    const verifyOnlineRejectsShonben = (): ChinchiroHand => {
      // @ts-expect-error オンライン用の ChinchiroHand は SHONBEN を許容しない
      const invalid: ChinchiroHand = SHONBEN_HAND;
      return invalid;
    };
    const verifyOnlineRoundRejectsOffline = (
      offline: OfflineChinchiroRoundState,
    ): ChinchiroRoundState => {
      // @ts-expect-error オンライン用の ChinchiroRoundState は OfflineChinchiroRoundState を許容しない
      const invalid: ChinchiroRoundState = offline;
      return invalid;
    };
    expect(typeof verifyOnlineRejectsShonben).toBe("function");
    expect(typeof verifyOnlineRoundRejectsOffline).toBe("function");

    const faces: readonly DieValue[] = [1, 2, 3, 4, 5, 6];
    for (const a of faces) {
      for (const b of faces) {
        for (const c of faces) {
          const dice: DiceRoll = [a, b, c];
          const hand = evaluateHand(dice);
          expect((hand as OfflineChinchiroHand).kind).not.toBe("SHONBEN");
        }
      }
    }
  });
});
