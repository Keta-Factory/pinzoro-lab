import { describe, expect, it } from "vitest";
import { createIdleDicePoses, evaluateDiceThrowFrame } from "@/domain/games/chinchiro/diceMotion";
import {
  DICE_ROLL_DURATION_MS,
  DICE_ROLL_REDUCED_DURATION_MS,
  DICE_SHONBEN_ROLL_DURATION_MS,
  DICE_SHONBEN_ROLL_REDUCED_DURATION_MS,
  DICE_STAGE_LAYOUT,
  THROW_CUTIN_DURATION_MS,
  THROW_CUTIN_REDUCED_DURATION_MS,
} from "@/domain/games/chinchiro/diceMotion.data";
import { createDiceThrowAnimationPlan } from "@/domain/games/chinchiro/diceMotionPlan";
import { drawOfflineDiceRoll } from "@/domain/games/chinchiro/diceRules";

describe("diceMotion", () => {
  it("通常投擲はカットイン→投擲→確定の順に遷移し逆回転せず全3個が丼内へ収まる", () => {
    const roll = drawOfflineDiceRoll(
      {
        handRates: { mode: "custom", rates: { arashi: 0, pinzoro: 100, hifumi: 0, shigoro: 0 } },
        shonbenRatePercent: 0,
      },
      () => 0.25,
    );
    const plan = createDiceThrowAnimationPlan(roll, false, () => 0.25);

    expect(plan.cutinDurationMs).toBe(THROW_CUTIN_DURATION_MS);
    expect(plan.rollDurationMs).toBe(DICE_ROLL_DURATION_MS);
    expect(plan.milestones.rimSpillMs).toBeNull();

    const cutinFrame = evaluateDiceThrowFrame(plan, 100);
    expect(cutinFrame.phase).toBe("throw_cutin");
    expect(cutinFrame.cutinProgress).toBeGreaterThan(0);
    expect(cutinFrame.cutinProgress).toBeLessThan(1);

    let prevRotations: readonly number[] | null = null;
    for (let t = plan.cutinDurationMs + 10; t < plan.totalDurationMs - 200; t += 20) {
      const frame = evaluateDiceThrowFrame(plan, t);
      if (prevRotations !== null) {
        for (const i of [0, 1, 2] as const) {
          const spinSign = Math.sign(plan.dice[i].spinTurns);
          const delta = frame.dice[i].rotationDeg - (prevRotations[i] ?? 0);
          expect(delta * spinSign).toBeGreaterThanOrEqual(-0.001);
        }
      }
      prevRotations = frame.dice.map((die) => die.rotationDeg);
    }

    const settledFrame = evaluateDiceThrowFrame(plan, plan.totalDurationMs);
    expect(settledFrame.phase).toBe("settled");
    expect(settledFrame.rollProgress).toBe(1);
    expect(settledFrame.bowlShakeX).toBe(0);
    for (const die of settledFrame.dice) {
      expect(die.isOutsideBowl).toBe(false);
      expect(die.spilled).toBe(false);
      expect(die.face).toBe(1);
      expect(die.x).toBeGreaterThan(DICE_STAGE_LAYOUT.bowl.rimLeftX);
      expect(die.x).toBeLessThan(DICE_STAGE_LAYOUT.bowl.rimRightX);
      expect(die.y).toBe(DICE_STAGE_LAYOUT.bowl.restInsideY);
    }
  });
});

function assertShonbenSpillDirection(directionSeed: number): void {
  const roll = drawOfflineDiceRoll({ shonbenRatePercent: 100 }, () => 0.1);
  const plan = createDiceThrowAnimationPlan(roll, false, () => directionSeed);
  const expectedDirection = directionSeed < 0.5 ? 1 : -1;

  expect(plan.isShonben).toBe(true);
  expect(plan.spillDirection).toBe(expectedDirection);
  expect(plan.rollDurationMs).toBe(DICE_SHONBEN_ROLL_DURATION_MS);
  expect(plan.milestones.rimSpillMs).not.toBeNull();

  let sawAboveRim = false;
  let sawRimSpark = false;
  let prevSpilledRot: number | null = null;
  const spilledIdx = plan.spilledDieIndex ?? 0;
  const spilledSign = Math.sign(plan.dice[spilledIdx].spinTurns);

  for (let t = plan.cutinDurationMs; t < plan.totalDurationMs - 100; t += 25) {
    const frame = evaluateDiceThrowFrame(plan, t);
    const spilledDie = frame.dice[spilledIdx];
    sawAboveRim = sawAboveRim || spilledDie.y < DICE_STAGE_LAYOUT.bowl.rimY;
    sawRimSpark = sawRimSpark || frame.rimImpactProgress > 0;
    if (prevSpilledRot !== null) {
      expect((spilledDie.rotationDeg - prevSpilledRot) * spilledSign).toBeGreaterThanOrEqual(
        -0.001,
      );
    }
    prevSpilledRot = spilledDie.rotationDeg;
  }
  expect(sawAboveRim).toBe(true);
  expect(sawRimSpark).toBe(true);

  const settled = evaluateDiceThrowFrame(plan, plan.totalDurationMs + 100);
  expect(settled.phase).toBe("settled");
  expect(settled.rimImpactProgress).toBe(0);
  expect(settled.spillArcVisible).toBe(true);

  const spilledDie = settled.dice[spilledIdx];
  expect(spilledDie.spilled).toBe(true);
  expect(spilledDie.isOutsideBowl).toBe(true);
  expect(spilledDie.y).toBe(DICE_STAGE_LAYOUT.bowl.restTableY);
  if (expectedDirection > 0) {
    expect(spilledDie.x).toBeGreaterThan(DICE_STAGE_LAYOUT.bowl.rimRightX);
  } else {
    expect(spilledDie.x).toBeLessThan(DICE_STAGE_LAYOUT.bowl.rimLeftX);
  }
}

describe("diceMotion: ションベン左右こぼれ", () => {
  it("右こぼれ・左こぼれの両方で1個がふちを越えて卓面へ着地し逆回転しない", () => {
    assertShonbenSpillDirection(0.2);
    assertShonbenSpillDirection(0.8);
  });
});

describe("diceMotion: 視差低減・境界入力・待機配置", () => {
  it("視差効果を減らす設定では短縮時間・揺れなし・確定時rimImpactProgress=0で結果とションベンが明確になる", () => {
    const normalRoll = drawOfflineDiceRoll({ shonbenRatePercent: 0 }, () => 0.4);
    const shonbenRoll = drawOfflineDiceRoll({ shonbenRatePercent: 100 }, () => 0.8);

    const normalPlan = createDiceThrowAnimationPlan(normalRoll, true, () => 0.4);
    const shonbenPlan = createDiceThrowAnimationPlan(shonbenRoll, true, () => 0.8);

    expect(normalPlan.cutinDurationMs).toBe(THROW_CUTIN_REDUCED_DURATION_MS);
    expect(normalPlan.rollDurationMs).toBe(DICE_ROLL_REDUCED_DURATION_MS);
    expect(shonbenPlan.rollDurationMs).toBe(DICE_SHONBEN_ROLL_REDUCED_DURATION_MS);
    expect(shonbenPlan.totalDurationMs).toBeLessThan(
      THROW_CUTIN_DURATION_MS + DICE_SHONBEN_ROLL_DURATION_MS,
    );

    for (let t = 0; t <= shonbenPlan.totalDurationMs + 40; t += 40) {
      const frame = evaluateDiceThrowFrame(shonbenPlan, t);
      expect(frame.bowlShakeX).toBe(0);
    }

    const midShonben = evaluateDiceThrowFrame(shonbenPlan, shonbenPlan.cutinDurationMs + 120);
    expect(midShonben.spillArcVisible).toBe(true);
    const spilled = midShonben.dice[shonbenPlan.spilledDieIndex ?? 0];
    expect(spilled.isOutsideBowl).toBe(true);
    expect(spilled.face).toBe(shonbenRoll.dice[shonbenPlan.spilledDieIndex ?? 0]);

    const settledShonben = evaluateDiceThrowFrame(shonbenPlan, shonbenPlan.totalDurationMs);
    expect(settledShonben.phase).toBe("settled");
    expect(settledShonben.rimImpactProgress).toBe(0);
    expect(settledShonben.spillArcVisible).toBe(true);
  });

  it("NaN・負値・0・巨大値・Infinityの経過時間でも全数値が有限で安全に評価される", () => {
    const roll = drawOfflineDiceRoll({ shonbenRatePercent: 100 }, () => 0.5);
    const plan = createDiceThrowAnimationPlan(roll, false, () => 0.5);

    const boundaryTimes = [Number.NaN, -100, 0, 1e9, Number.POSITIVE_INFINITY];
    for (const elapsedMs of boundaryTimes) {
      const frame = evaluateDiceThrowFrame(plan, elapsedMs);
      expect(Number.isFinite(frame.cutinProgress)).toBe(true);
      expect(Number.isFinite(frame.rollProgress)).toBe(true);
      expect(Number.isFinite(frame.rimImpactProgress)).toBe(true);
      expect(Number.isFinite(frame.bowlShakeX)).toBe(true);
      for (const die of frame.dice) {
        expect(Number.isFinite(die.x)).toBe(true);
        expect(Number.isFinite(die.y)).toBe(true);
        expect(Number.isFinite(die.rotationDeg)).toBe(true);
        expect(Number.isFinite(die.alpha)).toBe(true);
        expect(Number.isFinite(die.shadowAlpha)).toBe(true);
      }
    }

    expect(evaluateDiceThrowFrame(plan, Number.NaN).phase).toBe("throw_cutin");
    expect(evaluateDiceThrowFrame(plan, -100).phase).toBe("throw_cutin");
    expect(evaluateDiceThrowFrame(plan, 1e9).phase).toBe("settled");
    expect(evaluateDiceThrowFrame(plan, Number.POSITIVE_INFINITY).phase).toBe("throw_cutin");
  });

  it("待機状態ポーズは通常・右ションベン・左ションベンで3個を正しい位置へ配置する", () => {
    const normalPoses = createIdleDicePoses([1, 2, 3]);
    expect(normalPoses.every((die) => !die.isOutsideBowl)).toBe(true);

    const rightShonben = createIdleDicePoses([4, 5, 6], true, 2, 1);
    expect(rightShonben[2].isOutsideBowl).toBe(true);
    expect(rightShonben[2].x).toBeGreaterThan(DICE_STAGE_LAYOUT.bowl.rimRightX);
    expect(rightShonben[0].isOutsideBowl).toBe(false);
    expect(rightShonben[1].isOutsideBowl).toBe(false);

    const leftShonben = createIdleDicePoses([4, 5, 6], true, 0, -1);
    expect(leftShonben[0].isOutsideBowl).toBe(true);
    expect(leftShonben[0].x).toBeLessThan(DICE_STAGE_LAYOUT.bowl.rimLeftX);
    expect(leftShonben[1].isOutsideBowl).toBe(false);
    expect(leftShonben[2].isOutsideBowl).toBe(false);
  });
});
