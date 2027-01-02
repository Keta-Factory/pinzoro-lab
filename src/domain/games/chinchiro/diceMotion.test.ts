import { describe, expect, it } from "vitest";
import {
  createIdleDicePoses,
  type DicePose,
  type DiceThrowAnimationPlan,
  evaluateDiceThrowFrame,
} from "@/domain/games/chinchiro/diceMotion";
import {
  DICE_DIAGONAL_HALF_PX,
  DICE_HALF_SIZE_PX,
  DICE_ROLL_DURATION_MS,
  DICE_ROLL_REDUCED_DURATION_MS,
  DICE_SHONBEN_ROLL_DURATION_MS,
  DICE_SHONBEN_ROLL_REDUCED_DURATION_MS,
  DICE_STAGE_LAYOUT,
  THROW_CUTIN_DURATION_MS,
  THROW_CUTIN_REDUCED_DURATION_MS,
} from "@/domain/games/chinchiro/diceMotion.data";
import { createDiceThrowAnimationPlan } from "@/domain/games/chinchiro/diceMotionPlan";
import { drawOfflineDiceRoll, type SpilledDieIndex } from "@/domain/games/chinchiro/diceRules";

const SHONBEN_HALO_FOOTPRINT_PX = (DICE_HALF_SIZE_PX + 7.25) * Math.SQRT2;

function distanceFromBowlCenter(pose: DicePose): number {
  const { centerX, centerY } = DICE_STAGE_LAYOUT.bowl;
  return Math.hypot(pose.x - centerX, pose.y - centerY);
}

function assertInsideBowl(pose: DicePose): void {
  const maxCenterDist = DICE_STAGE_LAYOUT.bowl.rimInnerRadius - DICE_DIAGONAL_HALF_PX * pose.scale;
  expect(distanceFromBowlCenter(pose)).toBeLessThan(maxCenterDist);
}

function assertOutsideBowlInsideArena(pose: DicePose): void {
  const { arena, bowl } = DICE_STAGE_LAYOUT;
  expect(distanceFromBowlCenter(pose)).toBeGreaterThan(
    bowl.outerRadius + SHONBEN_HALO_FOOTPRINT_PX,
  );
  expect(pose.x - SHONBEN_HALO_FOOTPRINT_PX).toBeGreaterThanOrEqual(arena.x);
  expect(pose.x + SHONBEN_HALO_FOOTPRINT_PX).toBeLessThanOrEqual(arena.x + arena.w);
  expect(pose.y - SHONBEN_HALO_FOOTPRINT_PX).toBeGreaterThanOrEqual(arena.y);
  expect(pose.y + SHONBEN_HALO_FOOTPRINT_PX).toBeLessThanOrEqual(arena.y + arena.h);
}

function assertPoseWithinArena(pose: DicePose): void {
  const { arena } = DICE_STAGE_LAYOUT;
  const bodyHalf = DICE_HALF_SIZE_PX * pose.scale;
  const shadowHalf = DICE_HALF_SIZE_PX * pose.shadowScale + 5;
  expect(pose.x - bodyHalf).toBeGreaterThanOrEqual(arena.x);
  expect(pose.x + bodyHalf).toBeLessThanOrEqual(arena.x + arena.w);
  expect(pose.y - bodyHalf).toBeGreaterThanOrEqual(arena.y);
  expect(pose.y + bodyHalf).toBeLessThanOrEqual(arena.y + arena.h);
  expect(pose.shadowX - shadowHalf).toBeGreaterThanOrEqual(arena.x);
  expect(pose.shadowX + shadowHalf).toBeLessThanOrEqual(arena.x + arena.w);
  expect(pose.shadowY - shadowHalf).toBeGreaterThanOrEqual(arena.y);
  expect(pose.shadowY + shadowHalf).toBeLessThanOrEqual(arena.y + arena.h);
}

function assertNonOverlapping(poses: readonly DicePose[]): void {
  const minDistance = DICE_DIAGONAL_HALF_PX * 2;
  for (let i = 0; i < poses.length; i += 1) {
    for (let j = i + 1; j < poses.length; j += 1) {
      const a = poses[i] as DicePose;
      const b = poses[j] as DicePose;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(minDistance);
    }
  }
}

function assertCutinBoundaryContinuity(plan: DiceThrowAnimationPlan): void {
  const before = evaluateDiceThrowFrame(plan, plan.cutinDurationMs - 1);
  const atStart = evaluateDiceThrowFrame(plan, plan.cutinDurationMs);
  for (const i of [0, 1, 2] as const) {
    expect(
      Math.hypot(atStart.dice[i].x - before.dice[i].x, atStart.dice[i].y - before.dice[i].y),
    ).toBeLessThan(0.01);
    expect(Math.abs(atStart.dice[i].z - before.dice[i].z)).toBeLessThan(0.01);
    expect(Math.abs(atStart.dice[i].rotationDeg - before.dice[i].rotationDeg)).toBeLessThan(0.01);
    expect(Math.abs(atStart.dice[i].alpha - before.dice[i].alpha)).toBeLessThan(0.01);
  }
}

function assertStepContinuity(
  plan: DiceThrowAnimationPlan,
  prevPoses: readonly [DicePose, DicePose, DicePose],
  nextPoses: readonly [DicePose, DicePose, DicePose],
): void {
  for (const i of [0, 1, 2] as const) {
    const die = nextPoses[i];
    const prev = prevPoses[i];
    expect(Math.hypot(die.x - prev.x, die.y - prev.y)).toBeLessThan(28);
    expect(Math.abs(die.z - prev.z)).toBeLessThan(36);
    const spinSign = Math.sign(plan.dice[i].spinTurns);
    expect((die.rotationDeg - prev.rotationDeg) * spinSign).toBeGreaterThanOrEqual(-0.001);
  }
}

function recordNormalDieSample(
  die: DicePose,
  index: 0 | 1 | 2,
  checkInsideBowl: boolean,
  maxScales: number[],
  maxShadowOffsets: number[],
  minShadowAlphasAtHeight: number[],
): void {
  if (die.alpha > 0.5) {
    assertPoseWithinArena(die);
  }
  if (checkInsideBowl) {
    assertInsideBowl(die);
  }
  maxScales[index] = Math.max(maxScales[index] ?? 0, die.scale);
  const shadowDist = Math.hypot(die.shadowX - die.x, die.shadowY - die.y);
  maxShadowOffsets[index] = Math.max(maxShadowOffsets[index] ?? 0, shadowDist);
  if (die.z > 100 && die.alpha >= 0.99) {
    minShadowAlphasAtHeight[index] = Math.min(minShadowAlphasAtHeight[index] ?? 1, die.shadowAlpha);
  }
}

function sampleNormalFlightMetrics(plan: DiceThrowAnimationPlan) {
  const maxScales = [0, 0, 0];
  const maxShadowOffsets = [0, 0, 0];
  const minShadowAlphasAtHeight = [1, 1, 1];
  let prevPoses: readonly [DicePose, DicePose, DicePose] | null = null;

  for (let t = plan.cutinDurationMs; t <= plan.totalDurationMs; t += 16) {
    const frame = evaluateDiceThrowFrame(plan, t);
    if (prevPoses !== null) {
      assertStepContinuity(plan, prevPoses, frame.dice);
    }
    const checkInsideBowl = t >= plan.milestones.firstImpactMs + 80;
    for (const i of [0, 1, 2] as const) {
      recordNormalDieSample(
        frame.dice[i],
        i,
        checkInsideBowl,
        maxScales,
        maxShadowOffsets,
        minShadowAlphasAtHeight,
      );
    }
    prevPoses = frame.dice;
  }

  return { maxScales, maxShadowOffsets, minShadowAlphasAtHeight };
}

describe("diceMotion", () => {
  it("通常投擲は手元から打ち上がって拡大し着地で等倍へ戻り、極値rngでも枠内・丼内・非重複で連続に止まる", () => {
    for (const seed of [0, 0.25, 0.9999]) {
      const roll = drawOfflineDiceRoll(
        {
          handRates: { mode: "custom", rates: { arashi: 0, pinzoro: 100, hifumi: 0, shigoro: 0 } },
          shonbenRatePercent: 0,
        },
        () => seed,
      );
      const plan = createDiceThrowAnimationPlan(roll, false, () => seed);

      expect(plan.cutinDurationMs).toBe(THROW_CUTIN_DURATION_MS);
      expect(plan.rollDurationMs).toBe(DICE_ROLL_DURATION_MS);
      expect(plan.rollDurationMs).toBeLessThanOrEqual(1600);
      expect(plan.milestones.rimSpillMs).toBeNull();
      assertCutinBoundaryContinuity(plan);

      const launchStart = evaluateDiceThrowFrame(plan, plan.cutinDurationMs);
      for (const die of launchStart.dice) {
        expect(die.y).toBeGreaterThan(DICE_STAGE_LAYOUT.bowl.centerY + 140);
      }

      const { maxScales, maxShadowOffsets, minShadowAlphasAtHeight } =
        sampleNormalFlightMetrics(plan);

      const landFrame = evaluateDiceThrowFrame(plan, plan.milestones.firstImpactMs);
      expect(landFrame.dice[0].scale).toBeCloseTo(1, 2);

      const settledFrame = evaluateDiceThrowFrame(plan, plan.totalDurationMs);
      expect(settledFrame.phase).toBe("settled");
      expect(settledFrame.rollProgress).toBe(1);
      expect(settledFrame.bowlShakeX).toBe(0);

      for (const i of [0, 1, 2] as const) {
        const die = settledFrame.dice[i];
        const settledShadowDist = Math.hypot(die.shadowX - die.x, die.shadowY - die.y);
        expect(maxScales[i]).toBeGreaterThan(1.4);
        expect(maxShadowOffsets[i]).toBeGreaterThan(settledShadowDist + 30);
        expect(minShadowAlphasAtHeight[i]).toBeLessThan(die.shadowAlpha);
        expect(die.z).toBe(0);
        expect(die.scale).toBe(1);
        expect(die.isOutsideBowl).toBe(false);
        expect(die.spilled).toBe(false);
        expect(die.face).toBe(1);
        assertInsideBowl(die);
      }
      assertNonOverlapping(settledFrame.dice);
    }
  });
});

function scanShonbenTrajectory(plan: DiceThrowAnimationPlan, spilledIdx: SpilledDieIndex) {
  let sawLaunchScale = false;
  let sawRimSpark = false;
  let sawTransitionOutside = false;
  let wasInside = false;
  let prevPoses: readonly [DicePose, DicePose, DicePose] | null = null;

  for (let t = plan.cutinDurationMs; t <= plan.totalDurationMs; t += 16) {
    const frame = evaluateDiceThrowFrame(plan, t);
    const spilledDie = frame.dice[spilledIdx];
    sawLaunchScale = sawLaunchScale || spilledDie.scale > 1.4;
    sawRimSpark = sawRimSpark || frame.rimImpactProgress > 0;
    if (!spilledDie.isOutsideBowl) wasInside = true;
    if (wasInside && spilledDie.isOutsideBowl) sawTransitionOutside = true;
    if (prevPoses !== null) {
      assertStepContinuity(plan, prevPoses, frame.dice);
    }
    prevPoses = frame.dice;
  }

  return { sawLaunchScale, sawRimSpark, sawTransitionOutside };
}

function assertShonbenCase(spilledIdx: SpilledDieIndex, directionSeed: number): void {
  const baseRoll = drawOfflineDiceRoll({ shonbenRatePercent: 100 }, () => 0.1);
  const roll = { ...baseRoll, spilledDieIndex: spilledIdx };
  const plan = createDiceThrowAnimationPlan(roll, false, () => directionSeed);
  const expectedDirection = directionSeed < 0.5 ? 1 : -1;

  expect(plan.isShonben).toBe(true);
  expect(plan.spillDirection).toBe(expectedDirection);
  expect(plan.rollDurationMs).toBe(DICE_SHONBEN_ROLL_DURATION_MS);
  expect(plan.rollDurationMs).toBeLessThanOrEqual(1900);
  expect(plan.milestones.rimSpillMs).not.toBeNull();
  assertCutinBoundaryContinuity(plan);

  const rimFrame = evaluateDiceThrowFrame(plan, plan.milestones.rimSpillMs ?? 0);
  expect(rimFrame.dice[spilledIdx].isOutsideBowl).toBe(true);
  expect(rimFrame.rimImpactProgress).toBeGreaterThan(0);
  expect(rimFrame.spillArcVisible).toBe(true);
  expect(rimFrame.bowlShakeX).toBe(0);

  const scan = scanShonbenTrajectory(plan, spilledIdx);
  expect(scan.sawLaunchScale).toBe(true);
  expect(scan.sawRimSpark).toBe(true);
  expect(scan.sawTransitionOutside).toBe(true);

  const settled = evaluateDiceThrowFrame(plan, plan.totalDurationMs + 100);
  expect(settled.phase).toBe("settled");
  expect(settled.rimImpactProgress).toBe(0);
  expect(settled.spillArcVisible).toBe(true);

  const spilledDie = settled.dice[spilledIdx];
  expect(spilledDie.spilled).toBe(true);
  expect(spilledDie.isOutsideBowl).toBe(true);
  expect(spilledDie.z).toBe(0);
  expect(spilledDie.scale).toBe(1);
  assertOutsideBowlInsideArena(spilledDie);

  if (expectedDirection > 0) {
    expect(spilledDie.x).toBeGreaterThan(
      DICE_STAGE_LAYOUT.bowl.centerX + DICE_STAGE_LAYOUT.bowl.outerRadius,
    );
  } else {
    expect(spilledDie.x).toBeLessThan(
      DICE_STAGE_LAYOUT.bowl.centerX - DICE_STAGE_LAYOUT.bowl.outerRadius,
    );
  }

  const insideDice = settled.dice.filter((_, index) => index !== spilledIdx);
  expect(insideDice).toHaveLength(2);
  for (const die of insideDice) {
    expect(die.isOutsideBowl).toBe(false);
    expect(die.z).toBe(0);
    expect(die.scale).toBe(1);
    assertInsideBowl(die);
  }
  assertNonOverlapping(insideDice);
}

describe("diceMotion: ションベン左右こぼれ", () => {
  it("全spilledDieIndex(0/1/2)かつ右・左こぼれで1個がふちを越えて丼外かつ枠内に止まり残り2個は丼内で重ならない", () => {
    for (const spilledIdx of [0, 1, 2] as const) {
      assertShonbenCase(spilledIdx, 0);
      assertShonbenCase(spilledIdx, 0.9999);
    }
  });
});

function assertReducedMotionPlan(plan: DiceThrowAnimationPlan): void {
  assertCutinBoundaryContinuity(plan);
  let prevPoses: readonly [DicePose, DicePose, DicePose] | null = null;
  for (let t = plan.cutinDurationMs; t <= plan.totalDurationMs; t += 16) {
    const frame = evaluateDiceThrowFrame(plan, t);
    expect(frame.bowlShakeX).toBe(0);
    if (prevPoses !== null) {
      for (const i of [0, 1, 2] as const) {
        expect(
          Math.hypot(frame.dice[i].x - prevPoses[i].x, frame.dice[i].y - prevPoses[i].y),
        ).toBeLessThan(20);
      }
    }
    prevPoses = frame.dice;
  }
}

describe("diceMotion: 視差低減・境界入力・待機配置", () => {
  it("視差効果を減らす設定では通常・ションベンとも短い連続移動・揺れなしで結果とこぼれが明確になる", () => {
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

    assertReducedMotionPlan(normalPlan);
    assertReducedMotionPlan(shonbenPlan);

    const settledNormal = evaluateDiceThrowFrame(normalPlan, normalPlan.totalDurationMs);
    expect(settledNormal.phase).toBe("settled");
    for (const die of settledNormal.dice) {
      expect(die.z).toBe(0);
      expect(die.scale).toBe(1);
      assertInsideBowl(die);
    }
    assertNonOverlapping(settledNormal.dice);

    const midShonben = evaluateDiceThrowFrame(shonbenPlan, shonbenPlan.cutinDurationMs + 120);
    expect(midShonben.spillArcVisible).toBe(true);
    const spilledIdx = shonbenPlan.spilledDieIndex ?? 0;
    const spilled = midShonben.dice[spilledIdx];
    expect(spilled.isOutsideBowl).toBe(true);
    expect(spilled.face).toBe(shonbenRoll.dice[spilledIdx]);

    const settledShonben = evaluateDiceThrowFrame(shonbenPlan, shonbenPlan.totalDurationMs);
    expect(settledShonben.phase).toBe("settled");
    expect(settledShonben.rimImpactProgress).toBe(0);
    expect(settledShonben.spillArcVisible).toBe(true);
    expect(settledShonben.dice[spilledIdx].scale).toBe(1);
    assertOutsideBowlInsideArena(settledShonben.dice[spilledIdx]);
    assertNonOverlapping(settledShonben.dice.filter((_, index) => index !== spilledIdx));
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
        expect(Number.isFinite(die.z)).toBe(true);
        expect(Number.isFinite(die.scale)).toBe(true);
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

  it("待機状態ポーズは通常・右ションベン・左ションベンで3個を重ならず正しい位置へ配置する", () => {
    const normalPoses = createIdleDicePoses([1, 2, 3]);
    expect(normalPoses.every((die) => !die.isOutsideBowl && die.z === 0 && die.scale === 1)).toBe(
      true,
    );
    for (const die of normalPoses) {
      assertInsideBowl(die);
    }
    assertNonOverlapping(normalPoses);

    const rightShonben = createIdleDicePoses([4, 5, 6], true, 2, 1);
    expect(rightShonben[2].isOutsideBowl).toBe(true);
    assertOutsideBowlInsideArena(rightShonben[2]);
    expect(rightShonben[2].x).toBeGreaterThan(DICE_STAGE_LAYOUT.bowl.centerX);
    assertInsideBowl(rightShonben[0]);
    assertInsideBowl(rightShonben[1]);
    assertNonOverlapping([rightShonben[0], rightShonben[1]]);

    const leftShonben = createIdleDicePoses([4, 5, 6], true, 0, -1);
    expect(leftShonben[0].isOutsideBowl).toBe(true);
    assertOutsideBowlInsideArena(leftShonben[0]);
    expect(leftShonben[0].x).toBeLessThan(DICE_STAGE_LAYOUT.bowl.centerX);
    assertInsideBowl(leftShonben[1]);
    assertInsideBowl(leftShonben[2]);
    assertNonOverlapping([leftShonben[1], leftShonben[2]]);
  });
});
