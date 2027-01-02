import type {
  DiceThrowAnimationPlan,
  DieTrajectorySpec,
  SpillDirection,
} from "@/domain/games/chinchiro/diceMotion";
import {
  DICE_ROLL_DURATION_MS,
  DICE_ROLL_REDUCED_DURATION_MS,
  DICE_SHONBEN_ROLL_DURATION_MS,
  DICE_SHONBEN_ROLL_REDUCED_DURATION_MS,
  DICE_STAGE_LAYOUT,
  NORMAL_IN_BOWL_REST_XS,
  SHONBEN_IN_BOWL_REST_XS,
  SHONBEN_SPILL_LAND_LEFT_X,
  SHONBEN_SPILL_LAND_RIGHT_X,
  THROW_CUTIN_DURATION_MS,
  THROW_CUTIN_REDUCED_DURATION_MS,
} from "@/domain/games/chinchiro/diceMotion.data";
import type { OfflineDiceRollResult, SpilledDieIndex } from "@/domain/games/chinchiro/diceRules";
import type { Rng } from "@/domain/games/chinchiro/probability";
import type { DieValue } from "@/domain/games/chinchiro/rules";

function resolveRollDurationMs(isShonben: boolean, reducedMotion: boolean): number {
  if (reducedMotion) {
    return isShonben ? DICE_SHONBEN_ROLL_REDUCED_DURATION_MS : DICE_ROLL_REDUCED_DURATION_MS;
  }
  return isShonben ? DICE_SHONBEN_ROLL_DURATION_MS : DICE_ROLL_DURATION_MS;
}

function resolveNormalImpactOffset(index: SpilledDieIndex, jitter: number): number {
  if (index === 0) return -18;
  if (index === 2) return 18;
  return jitter * 0.7;
}

function createSpilledDieTrajectorySpec(input: {
  readonly index: SpilledDieIndex;
  readonly startX: number;
  readonly startY: number;
  readonly finalFace: DieValue;
  readonly initialFace: DieValue;
  readonly spillDirection: SpillDirection;
}): DieTrajectorySpec {
  const bowl = DICE_STAGE_LAYOUT.bowl;
  const isRight = input.spillDirection > 0;
  const rimCrossX = isRight ? bowl.rimRightX + 6 : bowl.rimLeftX - 6;
  const outerLandX = isRight ? SHONBEN_SPILL_LAND_RIGHT_X : SHONBEN_SPILL_LAND_LEFT_X;
  return {
    index: input.index,
    startX: input.startX,
    startY: input.startY,
    impact1X: bowl.centerX + input.spillDirection * 74,
    impact1Y: bowl.restInsideY,
    impact2X: isRight ? outerLandX - 24 : outerLandX + 24,
    impact2Y: bowl.restTableY,
    restX: outerLandX,
    restY: bowl.restTableY,
    bounce1Height: 0,
    bounce2Height: 34,
    delayRatio: 0.04,
    spinTurns: input.spillDirection * 2.5,
    finalTiltDeg: input.spillDirection * 15,
    finalFace: input.finalFace,
    initialFace: input.initialFace,
    spilled: true,
    spillDirection: input.spillDirection,
    rimCrossX,
    rimApexY: bowl.rimY - 102,
  };
}

function createNormalDieTrajectorySpec(input: {
  readonly index: SpilledDieIndex;
  readonly startX: number;
  readonly startY: number;
  readonly restX: number;
  readonly jitter: number;
  readonly finalFace: DieValue;
  readonly initialFace: DieValue;
  readonly spillDirection: SpillDirection;
}): DieTrajectorySpec {
  const bowl = DICE_STAGE_LAYOUT.bowl;
  const rawImpact1X = input.restX + resolveNormalImpactOffset(input.index, input.jitter);
  const impact1X = Math.max(bowl.innerLeftX, Math.min(bowl.innerRightX, rawImpact1X));
  return {
    index: input.index,
    startX: input.startX,
    startY: input.startY,
    impact1X,
    impact1Y: bowl.restInsideY,
    impact2X: (impact1X + input.restX) * 0.5,
    impact2Y: bowl.restInsideY,
    restX: input.restX,
    restY: bowl.restInsideY,
    bounce1Height: 54 + input.index * 8,
    bounce2Height: 18 + (2 - input.index) * 4,
    delayRatio: input.index * 0.045,
    spinTurns: (input.index % 2 === 0 ? 1 : -1) * (1.75 + input.index * 0.25),
    finalTiltDeg: (input.index - 1) * 4,
    finalFace: input.finalFace,
    initialFace: input.initialFace,
    spilled: false,
    spillDirection: input.spillDirection,
    rimCrossX: bowl.rimRightX,
    rimApexY: bowl.rimY - 40,
  };
}

function buildDieTrajectorySpecs(
  result: OfflineDiceRollResult,
  spillDirection: SpillDirection,
  rng: Rng,
): readonly [DieTrajectorySpec, DieTrajectorySpec, DieTrajectorySpec] {
  const bowl = DICE_STAGE_LAYOUT.bowl;
  const specs: DieTrajectorySpec[] = [];
  let insideSlot = 0;

  for (let idx = 0; idx < 3; idx += 1) {
    const i = idx as SpilledDieIndex;
    const spilled = result.isShonben && result.spilledDieIndex === i;
    const jitter = (rng() - 0.5) * 18;
    const startX = bowl.centerX - 66 + i * 52 + jitter * 0.5;
    const startY = 212 + i * 16;
    const initialFace = (((result.dice[i] + i + 1) % 6) + 1) as DieValue;

    if (spilled) {
      specs.push(
        createSpilledDieTrajectorySpec({
          index: i,
          startX,
          startY,
          finalFace: result.dice[i],
          initialFace,
          spillDirection,
        }),
      );
      continue;
    }

    const restX = result.isShonben
      ? (SHONBEN_IN_BOWL_REST_XS[insideSlot] ?? bowl.centerX)
      : (NORMAL_IN_BOWL_REST_XS[i] ?? bowl.centerX);
    insideSlot += 1;
    specs.push(
      createNormalDieTrajectorySpec({
        index: i,
        startX,
        startY,
        restX,
        jitter,
        finalFace: result.dice[i],
        initialFace,
        spillDirection,
      }),
    );
  }

  return [
    specs[0] as DieTrajectorySpec,
    specs[1] as DieTrajectorySpec,
    specs[2] as DieTrajectorySpec,
  ];
}

export function createDiceThrowAnimationPlan(
  result: OfflineDiceRollResult,
  reducedMotion: boolean,
  rng: Rng = Math.random,
): DiceThrowAnimationPlan {
  const cutinDurationMs = reducedMotion ? THROW_CUTIN_REDUCED_DURATION_MS : THROW_CUTIN_DURATION_MS;
  const rollDurationMs = resolveRollDurationMs(result.isShonben, reducedMotion);
  const spillDirection: SpillDirection = rng() < 0.5 ? 1 : -1;
  const dice = buildDieTrajectorySpecs(result, spillDirection, rng);

  const cutinEndMs = cutinDurationMs;
  const firstImpactMs = cutinEndMs + Math.round(rollDurationMs * (reducedMotion ? 0.5 : 0.34));
  const rimSpillMs = result.isShonben
    ? cutinEndMs + Math.round(rollDurationMs * (reducedMotion ? 0.5 : 0.56))
    : null;
  const settleMs = cutinEndMs + rollDurationMs;

  return {
    cutinDurationMs,
    rollDurationMs,
    totalDurationMs: settleMs,
    reducedMotion,
    isShonben: result.isShonben,
    spilledDieIndex: result.spilledDieIndex,
    spillDirection,
    dice,
    milestones: {
      cutinEndMs,
      firstImpactMs,
      rimSpillMs,
      settleMs,
    },
  };
}
