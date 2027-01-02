import type {
  DiceThrowAnimationPlan,
  DieTrajectorySpec,
  NormalDieTrajectorySpec,
  SpillDirection,
  SpilledDieTrajectorySpec,
} from "@/domain/games/chinchiro/diceMotion";
import {
  DICE_LAUNCH_BASE_Y,
  DICE_ROLL_DURATION_MS,
  DICE_ROLL_REDUCED_DURATION_MS,
  DICE_SHONBEN_ROLL_DURATION_MS,
  DICE_SHONBEN_ROLL_REDUCED_DURATION_MS,
  DICE_STAGE_LAYOUT,
  type DicePoint,
  NORMAL_IN_BOWL_REST_POINTS,
  NORMAL_LAND_LOCAL_T,
  SHONBEN_CLIMB_CTRL_OFFSET,
  SHONBEN_DELAY_RATIO,
  SHONBEN_IMPACT1_OFFSET,
  SHONBEN_IN_BOWL_REST_POINTS,
  SHONBEN_LAND_PROGRESS,
  SHONBEN_OUTER_IMPACT_LEFT,
  SHONBEN_OUTER_IMPACT_RIGHT,
  SHONBEN_RIM_CROSS_LEFT,
  SHONBEN_RIM_CROSS_PROGRESS,
  SHONBEN_RIM_CROSS_RIGHT,
  SHONBEN_SPILL_REST_LEFT,
  SHONBEN_SPILL_REST_RIGHT,
  THROW_CUTIN_DURATION_MS,
  THROW_CUTIN_REDUCED_DURATION_MS,
} from "@/domain/games/chinchiro/diceMotion.data";
import type { OfflineDiceRollResult, SpilledDieIndex } from "@/domain/games/chinchiro/diceRules";
import type { Rng } from "@/domain/games/chinchiro/probability";
import type { DieValue } from "@/domain/games/chinchiro/rules";

const NORMAL_IMPACT_ANGLES = [1.82, -1.96, 1.24] as const;
const NORMAL_ROLL_DELTA_ANGLES = [0.88, 0.92, -0.9] as const;
const NORMAL_IMPACT_RADII = [84, 72, 84] as const;
const NORMAL_ROLL_END_RADII = [94, 86, 94] as const;

function resolveRollDurationMs(isShonben: boolean, reducedMotion: boolean): number {
  if (reducedMotion) {
    return isShonben ? DICE_SHONBEN_ROLL_REDUCED_DURATION_MS : DICE_ROLL_REDUCED_DURATION_MS;
  }
  return isShonben ? DICE_SHONBEN_ROLL_DURATION_MS : DICE_ROLL_DURATION_MS;
}

function clampRadius(radius: number): number {
  return Math.max(46, Math.min(108, radius));
}

function resolveTotalRotationDeg(spinTurns: number, finalTiltDeg: number): number {
  const fullTurns = Math.max(1, Math.round(Math.abs(spinTurns)));
  const sign = spinTurns >= 0 ? 1 : -1;
  return sign * fullTurns * 360 + finalTiltDeg;
}

function createSpilledDieTrajectorySpec(input: {
  readonly index: SpilledDieIndex;
  readonly startX: number;
  readonly startY: number;
  readonly finalFace: DieValue;
  readonly initialFace: DieValue;
  readonly spillDirection: SpillDirection;
}): SpilledDieTrajectorySpec {
  const bowl = DICE_STAGE_LAYOUT.bowl;
  const isRight = input.spillDirection > 0;
  const rimCross = isRight ? SHONBEN_RIM_CROSS_RIGHT : SHONBEN_RIM_CROSS_LEFT;
  const outerImpact = isRight ? SHONBEN_OUTER_IMPACT_RIGHT : SHONBEN_OUTER_IMPACT_LEFT;
  const rest = isRight ? SHONBEN_SPILL_REST_RIGHT : SHONBEN_SPILL_REST_LEFT;
  const spinTurns = input.spillDirection * 2.5;
  const finalTiltDeg = input.spillDirection * 18;

  return {
    index: input.index,
    startX: input.startX,
    startY: input.startY,
    launchStartZ: 24,
    launchApexZ: 208,
    impact1X: bowl.centerX + input.spillDirection * SHONBEN_IMPACT1_OFFSET.x,
    impact1Y: bowl.centerY + SHONBEN_IMPACT1_OFFSET.y,
    climbCtrlX: bowl.centerX + input.spillDirection * SHONBEN_CLIMB_CTRL_OFFSET.x,
    climbCtrlY: bowl.centerY + SHONBEN_CLIMB_CTRL_OFFSET.y,
    rimCrossX: rimCross.x,
    rimCrossY: rimCross.y,
    rimCrossZ: 96,
    rimLiftZ: 24,
    outerImpactX: outerImpact.x,
    outerImpactY: outerImpact.y,
    restX: rest.x,
    restY: rest.y,
    bounce2Height: 28,
    delayRatio: SHONBEN_DELAY_RATIO,
    spinTurns,
    totalRotDeg: resolveTotalRotationDeg(spinTurns, finalTiltDeg),
    finalTiltDeg,
    finalFace: input.finalFace,
    initialFace: input.initialFace,
    spilled: true,
    spillDirection: input.spillDirection,
  };
}

function createNormalDieTrajectorySpec(input: {
  readonly index: SpilledDieIndex;
  readonly profileIndex: SpilledDieIndex;
  readonly startX: number;
  readonly startY: number;
  readonly rest: DicePoint;
  readonly jitter: number;
  readonly finalFace: DieValue;
  readonly initialFace: DieValue;
}): NormalDieTrajectorySpec {
  const bowl = DICE_STAGE_LAYOUT.bowl;
  const profile = input.profileIndex;
  const impact1Radius = clampRadius(NORMAL_IMPACT_RADII[profile] + input.jitter * 0.45);
  const impact1Angle = NORMAL_IMPACT_ANGLES[profile] + input.jitter * 0.012;
  const rollEndRadius = clampRadius(NORMAL_ROLL_END_RADII[profile] + input.jitter * 0.35);
  const rollEndAngle = impact1Angle + NORMAL_ROLL_DELTA_ANGLES[profile];
  const spinTurns = (input.index % 2 === 0 ? 1 : -1) * (1.75 + input.index * 0.25);
  const finalTiltDeg = (input.index - 1) * 7;

  return {
    index: input.index,
    startX: input.startX,
    startY: input.startY,
    launchStartZ: 22,
    launchApexZ: 190 + input.index * 9,
    impact1X: bowl.centerX + Math.cos(impact1Angle) * impact1Radius,
    impact1Y: bowl.centerY + Math.sin(impact1Angle) * impact1Radius,
    impact1Radius,
    impact1Angle,
    rollEndX: bowl.centerX + Math.cos(rollEndAngle) * rollEndRadius,
    rollEndY: bowl.centerY + Math.sin(rollEndAngle) * rollEndRadius,
    rollEndRadius,
    rollEndAngle,
    wallSweepBump: 22 + (profile === 1 ? 6 : 0),
    restX: input.rest.x,
    restY: input.rest.y,
    bounce1Height: 46 + input.index * 6,
    bounce2Height: 16 + (2 - input.index) * 3,
    delayRatio: input.index * 0.025,
    spinTurns,
    totalRotDeg: resolveTotalRotationDeg(spinTurns, finalTiltDeg),
    finalTiltDeg,
    finalFace: input.finalFace,
    initialFace: input.initialFace,
    spilled: false,
  };
}

function resolveNormalProfileIndex(
  isShonben: boolean,
  insideSlot: number,
  dieIndex: SpilledDieIndex,
): SpilledDieIndex {
  if (!isShonben) return dieIndex;
  return insideSlot === 0 ? 0 : 2;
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
    const jitter = (rng() - 0.5) * 16;
    const startX = bowl.centerX + (i - 1) * 58 + jitter * 0.4;
    const startY = DICE_LAUNCH_BASE_Y + (i === 1 ? 6 : 0);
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

    const rest = result.isShonben
      ? (SHONBEN_IN_BOWL_REST_POINTS[insideSlot] ?? SHONBEN_IN_BOWL_REST_POINTS[0])
      : NORMAL_IN_BOWL_REST_POINTS[i];
    const profileIndex = resolveNormalProfileIndex(result.isShonben, insideSlot, i);
    insideSlot += 1;
    specs.push(
      createNormalDieTrajectorySpec({
        index: i,
        profileIndex,
        startX,
        startY,
        rest,
        jitter,
        finalFace: result.dice[i],
        initialFace,
      }),
    );
  }

  return [
    specs[0] as DieTrajectorySpec,
    specs[1] as DieTrajectorySpec,
    specs[2] as DieTrajectorySpec,
  ];
}

function resolveFirstImpactRatio(isShonben: boolean, reducedMotion: boolean): number {
  if (reducedMotion) return 0.5;
  return isShonben ? SHONBEN_LAND_PROGRESS : NORMAL_LAND_LOCAL_T;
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
  const firstImpactRatio = resolveFirstImpactRatio(result.isShonben, reducedMotion);
  const firstImpactMs = cutinEndMs + Math.round(rollDurationMs * firstImpactRatio);
  const rimSpillRatio = reducedMotion ? 0.5 : SHONBEN_RIM_CROSS_PROGRESS;
  const rimSpillMs = result.isShonben
    ? cutinEndMs + Math.round(rollDurationMs * rimSpillRatio)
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
