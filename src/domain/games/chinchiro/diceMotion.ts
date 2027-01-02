import {
  DICE_HEIGHT_SCALE_FACTOR,
  DICE_SHADOW_BASE_OFFSET_X,
  DICE_SHADOW_BASE_OFFSET_Y,
  DICE_SHADOW_MAX_Z_PX,
  DICE_SHADOW_OFFSET_X_PER_Z,
  DICE_SHADOW_OFFSET_Y_PER_Z,
  DICE_STAGE_LAYOUT,
  type DicePoint,
  NORMAL_IN_BOWL_REST_POINTS,
  NORMAL_LAND_LOCAL_T,
  NORMAL_RIM_ROLL_LOCAL_T,
  NORMAL_SETTLE_LOCAL_T,
  SHONBEN_IN_BOWL_REST_POINTS,
  SHONBEN_LAND_LOCAL_T,
  SHONBEN_LAND_PROGRESS,
  SHONBEN_OUTER_LAND_LOCAL_T,
  SHONBEN_RIM_IMPACT_END_PROGRESS,
  SHONBEN_RIM_IMPACT_START_PROGRESS,
  SHONBEN_RIM_LOCAL_T,
  SHONBEN_SETTLE_LOCAL_T,
  SHONBEN_SPILL_REST_LEFT,
  SHONBEN_SPILL_REST_RIGHT,
} from "@/domain/games/chinchiro/diceMotion.data";
import type { SpilledDieIndex } from "@/domain/games/chinchiro/diceRules";
import type { DiceRoll, DieValue } from "@/domain/games/chinchiro/rules";

type DiceThrowPhase = "throw_cutin" | "rolling" | "settled";
export type SpillDirection = -1 | 1;

interface DieTrajectoryBase {
  readonly index: SpilledDieIndex;
  readonly startX: number;
  readonly startY: number;
  readonly launchStartZ: number;
  readonly launchApexZ: number;
  readonly impact1X: number;
  readonly impact1Y: number;
  readonly restX: number;
  readonly restY: number;
  readonly bounce2Height: number;
  readonly delayRatio: number;
  readonly spinTurns: number;
  readonly totalRotDeg: number;
  readonly finalTiltDeg: number;
  readonly finalFace: DieValue;
  readonly initialFace: DieValue;
}

export interface NormalDieTrajectorySpec extends DieTrajectoryBase {
  readonly spilled: false;
  readonly impact1Radius: number;
  readonly impact1Angle: number;
  readonly rollEndX: number;
  readonly rollEndY: number;
  readonly rollEndRadius: number;
  readonly rollEndAngle: number;
  readonly wallSweepBump: number;
  readonly bounce1Height: number;
}

export interface SpilledDieTrajectorySpec extends DieTrajectoryBase {
  readonly spilled: true;
  readonly spillDirection: SpillDirection;
  readonly climbCtrlX: number;
  readonly climbCtrlY: number;
  readonly rimCrossX: number;
  readonly rimCrossY: number;
  readonly rimCrossZ: number;
  readonly rimLiftZ: number;
  readonly outerImpactX: number;
  readonly outerImpactY: number;
}

export type DieTrajectorySpec = NormalDieTrajectorySpec | SpilledDieTrajectorySpec;

export interface DiceThrowAnimationPlan {
  readonly cutinDurationMs: number;
  readonly rollDurationMs: number;
  readonly totalDurationMs: number;
  readonly reducedMotion: boolean;
  readonly isShonben: boolean;
  readonly spilledDieIndex: SpilledDieIndex | null;
  readonly spillDirection: SpillDirection;
  readonly dice: readonly [DieTrajectorySpec, DieTrajectorySpec, DieTrajectorySpec];
  readonly milestones: {
    readonly cutinEndMs: number;
    readonly firstImpactMs: number;
    readonly rimSpillMs: number | null;
    readonly settleMs: number;
  };
}

export interface DicePose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotationDeg: number;
  readonly scale: number;
  readonly face: DieValue;
  readonly alpha: number;
  readonly spilled: boolean;
  readonly isOutsideBowl: boolean;
  readonly shadowX: number;
  readonly shadowY: number;
  readonly shadowAlpha: number;
  readonly shadowScale: number;
}

export interface DiceThrowFrame {
  readonly phase: DiceThrowPhase;
  readonly cutinProgress: number;
  readonly rollProgress: number;
  readonly dice: readonly [DicePose, DicePose, DicePose];
  readonly rimImpactProgress: number;
  readonly bowlShakeX: number;
  readonly spillArcVisible: boolean;
  readonly spillDirection: SpillDirection;
  readonly spilledDieIndex: SpilledDieIndex | null;
}

function clamp01(value: number): number {
  "worklet";
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function lerp(a: number, b: number, t: number): number {
  "worklet";
  return a + (b - a) * t;
}

function easeOutQuad(t: number): number {
  "worklet";
  const inv = 1 - clamp01(t);
  return 1 - inv * inv;
}

function easeOutCubic(t: number): number {
  "worklet";
  const inv = 1 - clamp01(t);
  return 1 - inv * inv * inv;
}

function parabolaArc(t: number): number {
  "worklet";
  const u = clamp01(t);
  return 4 * u * (1 - u);
}

function cycleFace(startFace: DieValue, steps: number): DieValue {
  "worklet";
  const normalized = (((startFace - 1 + Math.floor(steps)) % 6) + 6) % 6;
  return (normalized + 1) as DieValue;
}

function createProjectedPose(
  x: number,
  y: number,
  z: number,
  rotationDeg: number,
  face: DieValue,
  alpha: number,
  spilled: boolean,
  isOutsideBowl: boolean,
): DicePose {
  "worklet";
  const safeZ = Number.isFinite(z) && z > 0 ? z : 0;
  const proximity = clamp01(1 - safeZ / DICE_SHADOW_MAX_Z_PX);
  return {
    x,
    y,
    z: safeZ,
    rotationDeg,
    scale: 1 + safeZ * DICE_HEIGHT_SCALE_FACTOR,
    face,
    alpha,
    spilled,
    isOutsideBowl,
    shadowX: x + DICE_SHADOW_BASE_OFFSET_X + safeZ * DICE_SHADOW_OFFSET_X_PER_Z,
    shadowY: y + DICE_SHADOW_BASE_OFFSET_Y + safeZ * DICE_SHADOW_OFFSET_Y_PER_Z,
    shadowAlpha: alpha * (0.09 + 0.35 * proximity),
    shadowScale: 0.72 + 0.28 * proximity,
  };
}

function evaluateNormalDiePose(
  spec: NormalDieTrajectorySpec,
  rollProgress: number,
  reducedMotion: boolean,
): DicePose {
  "worklet";
  if (reducedMotion) {
    const t = easeOutCubic(rollProgress);
    return createProjectedPose(
      spec.restX,
      lerp(spec.restY + 18, spec.restY, t),
      18 * (1 - t),
      spec.finalTiltDeg,
      spec.finalFace,
      t,
      false,
      false,
    );
  }

  const bowl = DICE_STAGE_LAYOUT.bowl;
  const localT = clamp01((rollProgress - spec.delayRatio) / (1 - spec.delayRatio));

  let x = spec.restX;
  let y = spec.restY;
  let z = 0;
  let rot = spec.totalRotDeg;
  let face = spec.finalFace;

  if (localT < NORMAL_LAND_LOCAL_T) {
    const u = localT / NORMAL_LAND_LOCAL_T;
    x = lerp(spec.startX, spec.impact1X, u);
    y = lerp(spec.startY, spec.impact1Y, u);
    z = spec.launchStartZ * (1 - u) * (1 - u) + spec.launchApexZ * parabolaArc(u);
    rot = spec.totalRotDeg * (u * 0.56);
    face = cycleFace(spec.initialFace, u * 5);
  } else if (localT < NORMAL_RIM_ROLL_LOCAL_T) {
    const u = (localT - NORMAL_LAND_LOCAL_T) / (NORMAL_RIM_ROLL_LOCAL_T - NORMAL_LAND_LOCAL_T);
    const angle = lerp(spec.impact1Angle, spec.rollEndAngle, easeOutQuad(u));
    const radius =
      lerp(spec.impact1Radius, spec.rollEndRadius, u) + spec.wallSweepBump * parabolaArc(u);
    x = bowl.centerX + Math.cos(angle) * radius;
    y = bowl.centerY + Math.sin(angle) * radius;
    z = u < 0.55 ? spec.bounce1Height * parabolaArc(u / 0.55) : 0;
    rot = spec.totalRotDeg * (0.56 + u * 0.34);
    face = cycleFace(spec.initialFace, 5 + u * 4);
  } else if (localT < NORMAL_SETTLE_LOCAL_T) {
    const u =
      (localT - NORMAL_RIM_ROLL_LOCAL_T) / (NORMAL_SETTLE_LOCAL_T - NORMAL_RIM_ROLL_LOCAL_T);
    x = lerp(spec.rollEndX, spec.restX, easeOutCubic(u));
    y = lerp(spec.rollEndY, spec.restY, easeOutCubic(u));
    z = spec.bounce2Height * parabolaArc(u);
    rot = spec.totalRotDeg * (0.9 + 0.1 * easeOutQuad(u));
    face = u < 0.5 ? cycleFace(spec.initialFace, 9 + u * 2) : spec.finalFace;
  }

  const alpha = localT < 0.05 ? lerp(0, 1, localT / 0.05) : 1;
  return createProjectedPose(x, y, z, rot, face, alpha, false, false);
}

function evaluateSpilledDiePose(
  spec: SpilledDieTrajectorySpec,
  rollProgress: number,
  reducedMotion: boolean,
): DicePose {
  "worklet";
  if (reducedMotion) {
    const t = easeOutCubic(rollProgress);
    const startX = lerp(spec.rimCrossX, spec.restX, 0.45);
    const startY = lerp(spec.rimCrossY, spec.restY, 0.45);
    return createProjectedPose(
      lerp(startX, spec.restX, t),
      lerp(startY, spec.restY, t),
      20 * (1 - t),
      spec.finalTiltDeg,
      spec.finalFace,
      t,
      true,
      true,
    );
  }

  const bowl = DICE_STAGE_LAYOUT.bowl;
  const localT = clamp01((rollProgress - spec.delayRatio) / (1 - spec.delayRatio));

  let x = spec.restX;
  let y = spec.restY;
  let z = 0;
  let rot = spec.totalRotDeg;
  let face = spec.finalFace;
  let isOutsideBowl = true;

  if (localT < SHONBEN_LAND_LOCAL_T) {
    const u = localT / SHONBEN_LAND_LOCAL_T;
    x = lerp(spec.startX, spec.impact1X, u);
    y = lerp(spec.startY, spec.impact1Y, u);
    z = spec.launchStartZ * (1 - u) * (1 - u) + spec.launchApexZ * parabolaArc(u);
    rot = spec.totalRotDeg * (u * 0.4);
    face = cycleFace(spec.initialFace, u * 4);
    isOutsideBowl = false;
  } else if (localT < SHONBEN_RIM_LOCAL_T) {
    const u = (localT - SHONBEN_LAND_LOCAL_T) / (SHONBEN_RIM_LOCAL_T - SHONBEN_LAND_LOCAL_T);
    const inv = 1 - u;
    x = inv * inv * spec.impact1X + 2 * inv * u * spec.climbCtrlX + u * u * spec.rimCrossX;
    y = inv * inv * spec.impact1Y + 2 * inv * u * spec.climbCtrlY + u * u * spec.rimCrossY;
    z = spec.rimCrossZ * easeOutQuad(u) + 18 * parabolaArc(u);
    rot = spec.totalRotDeg * (0.4 + u * 0.29);
    face = cycleFace(spec.initialFace, 4 + u * 4);
    isOutsideBowl = Math.hypot(x - bowl.centerX, y - bowl.centerY) >= bowl.outerRadius - 4;
  } else if (localT < SHONBEN_OUTER_LAND_LOCAL_T) {
    const u = (localT - SHONBEN_RIM_LOCAL_T) / (SHONBEN_OUTER_LAND_LOCAL_T - SHONBEN_RIM_LOCAL_T);
    x = lerp(spec.rimCrossX, spec.outerImpactX, u);
    y = lerp(spec.rimCrossY, spec.outerImpactY, u);
    z = spec.rimCrossZ * (1 - u * u) + spec.rimLiftZ * parabolaArc(u);
    rot = spec.totalRotDeg * (0.69 + u * 0.23);
    face = cycleFace(spec.initialFace, 8 + u * 3);
  } else if (localT < SHONBEN_SETTLE_LOCAL_T) {
    const u =
      (localT - SHONBEN_OUTER_LAND_LOCAL_T) / (SHONBEN_SETTLE_LOCAL_T - SHONBEN_OUTER_LAND_LOCAL_T);
    x = lerp(spec.outerImpactX, spec.restX, easeOutCubic(u));
    y = lerp(spec.outerImpactY, spec.restY, easeOutCubic(u));
    z = spec.bounce2Height * parabolaArc(u);
    rot = spec.totalRotDeg * (0.92 + 0.08 * easeOutQuad(u));
    face = u < 0.45 ? cycleFace(spec.initialFace, 11) : spec.finalFace;
  }

  const alpha = localT < 0.05 ? lerp(0, 1, localT / 0.05) : 1;
  return createProjectedPose(x, y, z, rot, face, alpha, true, isOutsideBowl);
}

function resolveIdleDiePoint(
  index: number,
  insideSlot: number,
  isShonben: boolean,
  spilled: boolean,
  spillDirection: SpillDirection,
): DicePoint {
  "worklet";
  if (spilled) {
    return spillDirection > 0 ? SHONBEN_SPILL_REST_RIGHT : SHONBEN_SPILL_REST_LEFT;
  }
  if (isShonben) {
    return SHONBEN_IN_BOWL_REST_POINTS[insideSlot] ?? SHONBEN_IN_BOWL_REST_POINTS[0];
  }
  return NORMAL_IN_BOWL_REST_POINTS[index] ?? NORMAL_IN_BOWL_REST_POINTS[0];
}

export function createIdleDicePoses(
  dice: DiceRoll,
  isShonben = false,
  spilledDieIndex: SpilledDieIndex | null = null,
  spillDirection: SpillDirection = 1,
): readonly [DicePose, DicePose, DicePose] {
  "worklet";
  const poses: DicePose[] = [];
  let insideSlot = 0;

  for (let i = 0; i < 3; i += 1) {
    const face = dice[i as SpilledDieIndex];
    const spilled = isShonben && spilledDieIndex === i;
    const point = resolveIdleDiePoint(i, insideSlot, isShonben, spilled, spillDirection);
    if (!spilled) insideSlot += 1;
    poses.push(
      createProjectedPose(
        point.x,
        point.y,
        0,
        spilled ? spillDirection * 18 : (i - 1) * 7,
        face,
        1,
        spilled,
        spilled,
      ),
    );
  }

  return [poses[0] as DicePose, poses[1] as DicePose, poses[2] as DicePose];
}

function buildCutinFrame(plan: DiceThrowAnimationPlan, cutinProgress: number): DiceThrowFrame {
  "worklet";
  const hiddenDice: DicePose[] = [];
  for (let i = 0; i < 3; i += 1) {
    const spec = plan.dice[i as SpilledDieIndex];
    if (plan.reducedMotion) {
      const startX = spec.spilled ? lerp(spec.rimCrossX, spec.restX, 0.45) : spec.restX;
      const startY = spec.spilled ? lerp(spec.rimCrossY, spec.restY, 0.45) : spec.restY + 18;
      const startZ = spec.spilled ? 20 : 18;
      hiddenDice.push(
        createProjectedPose(
          startX,
          startY,
          startZ,
          spec.finalTiltDeg,
          spec.finalFace,
          0,
          spec.spilled,
          spec.spilled,
        ),
      );
      continue;
    }
    hiddenDice.push(
      createProjectedPose(
        spec.startX,
        spec.startY,
        spec.launchStartZ,
        0,
        spec.initialFace,
        0,
        spec.spilled,
        false,
      ),
    );
  }
  return {
    phase: "throw_cutin",
    cutinProgress,
    rollProgress: 0,
    dice: [hiddenDice[0] as DicePose, hiddenDice[1] as DicePose, hiddenDice[2] as DicePose],
    rimImpactProgress: 0,
    bowlShakeX: 0,
    spillArcVisible: false,
    spillDirection: plan.spillDirection,
    spilledDieIndex: plan.spilledDieIndex,
  };
}

function evaluateRimImpactProgress(
  isShonben: boolean,
  reducedMotion: boolean,
  rollProgress: number,
): number {
  "worklet";
  if (!isShonben) return 0;
  if (reducedMotion) {
    if (rollProgress <= 0.2 || rollProgress >= 1) return 0;
    return clamp01((rollProgress - 0.2) / 0.8);
  }
  if (
    rollProgress < SHONBEN_RIM_IMPACT_START_PROGRESS ||
    rollProgress >= SHONBEN_RIM_IMPACT_END_PROGRESS
  ) {
    return 0;
  }
  return clamp01(
    (rollProgress - SHONBEN_RIM_IMPACT_START_PROGRESS) /
      (SHONBEN_RIM_IMPACT_END_PROGRESS - SHONBEN_RIM_IMPACT_START_PROGRESS),
  );
}

function evaluateBowlShakeX(
  reducedMotion: boolean,
  isShonben: boolean,
  rollProgress: number,
): number {
  "worklet";
  const start = isShonben ? SHONBEN_LAND_PROGRESS : NORMAL_LAND_LOCAL_T;
  const end = start + 0.22;
  if (reducedMotion || rollProgress < start || rollProgress > end) return 0;
  const shakeWindow = clamp01((rollProgress - start) / (end - start));
  return Math.sin(shakeWindow * Math.PI * 5) * 4.5 * (1 - shakeWindow);
}

export function evaluateDiceThrowFrame(
  plan: DiceThrowAnimationPlan,
  elapsedMs: number,
): DiceThrowFrame {
  "worklet";
  const safeElapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  if (safeElapsed < plan.cutinDurationMs) {
    const cutinProgress = clamp01(
      plan.cutinDurationMs > 0 ? safeElapsed / plan.cutinDurationMs : 1,
    );
    return buildCutinFrame(plan, cutinProgress);
  }

  const rollElapsed = safeElapsed - plan.cutinDurationMs;
  const rollProgress = clamp01(plan.rollDurationMs > 0 ? rollElapsed / plan.rollDurationMs : 1);
  const phase: DiceThrowPhase = rollProgress >= 1 ? "settled" : "rolling";

  const poses: DicePose[] = [];
  for (let i = 0; i < 3; i += 1) {
    const spec = plan.dice[i as SpilledDieIndex];
    poses.push(
      spec.spilled
        ? evaluateSpilledDiePose(spec, rollProgress, plan.reducedMotion)
        : evaluateNormalDiePose(spec, rollProgress, plan.reducedMotion),
    );
  }

  const spillThreshold = plan.reducedMotion ? 0.2 : SHONBEN_RIM_IMPACT_START_PROGRESS;
  return {
    phase,
    cutinProgress: 1,
    rollProgress,
    dice: [poses[0] as DicePose, poses[1] as DicePose, poses[2] as DicePose],
    rimImpactProgress: evaluateRimImpactProgress(plan.isShonben, plan.reducedMotion, rollProgress),
    bowlShakeX: evaluateBowlShakeX(plan.reducedMotion, plan.isShonben, rollProgress),
    spillArcVisible: plan.isShonben && rollProgress >= spillThreshold,
    spillDirection: plan.spillDirection,
    spilledDieIndex: plan.spilledDieIndex,
  };
}
