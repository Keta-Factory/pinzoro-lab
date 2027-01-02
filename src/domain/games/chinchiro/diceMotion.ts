import {
  DICE_HALF_SIZE_PX,
  DICE_STAGE_LAYOUT,
  NORMAL_IN_BOWL_REST_XS,
  SHONBEN_IN_BOWL_REST_XS,
  SHONBEN_SPILL_LAND_LEFT_X,
  SHONBEN_SPILL_LAND_RIGHT_X,
} from "@/domain/games/chinchiro/diceMotion.data";
import type { SpilledDieIndex } from "@/domain/games/chinchiro/diceRules";
import type { DiceRoll, DieValue } from "@/domain/games/chinchiro/rules";

export type DiceThrowPhase = "throw_cutin" | "rolling" | "settled";
export type SpillDirection = -1 | 1;

export interface DieTrajectorySpec {
  readonly index: SpilledDieIndex;
  readonly startX: number;
  readonly startY: number;
  readonly impact1X: number;
  readonly impact1Y: number;
  readonly impact2X: number;
  readonly impact2Y: number;
  readonly restX: number;
  readonly restY: number;
  readonly bounce1Height: number;
  readonly bounce2Height: number;
  readonly delayRatio: number;
  readonly spinTurns: number;
  readonly finalTiltDeg: number;
  readonly finalFace: DieValue;
  readonly initialFace: DieValue;
  readonly spilled: boolean;
  readonly spillDirection: SpillDirection;
  readonly rimCrossX: number;
  readonly rimApexY: number;
}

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

function resolveCoDirectionalFinalAngle(
  startRotDeg: number,
  finalTiltDeg: number,
  spinTurns: number,
): number {
  "worklet";
  if (spinTurns >= 0) {
    const base = Math.ceil((startRotDeg - finalTiltDeg) / 360) * 360 + finalTiltDeg;
    return base < startRotDeg ? base + 360 : base;
  }
  const base = Math.floor((startRotDeg - finalTiltDeg) / 360) * 360 + finalTiltDeg;
  return base > startRotDeg ? base - 360 : base;
}

function computeShadowMetrics(
  x: number,
  y: number,
  isOutsideBowl: boolean,
  alpha: number,
): {
  readonly shadowX: number;
  readonly shadowY: number;
  readonly shadowAlpha: number;
  readonly shadowScale: number;
} {
  "worklet";
  const bowl = DICE_STAGE_LAYOUT.bowl;
  const floorY = isOutsideBowl ? bowl.tableY : bowl.innerFloorY;
  const heightAboveFloor = Math.max(0, floorY - y - DICE_HALF_SIZE_PX);
  const proximity = clamp01(1 - heightAboveFloor / 260);
  return {
    shadowX: x,
    shadowY: floorY - 3,
    shadowAlpha: alpha * (0.14 + 0.34 * proximity),
    shadowScale: 0.45 + 0.55 * proximity,
  };
}

function evaluateNormalDiePose(
  spec: DieTrajectorySpec,
  rollProgress: number,
  reducedMotion: boolean,
): DicePose {
  "worklet";
  if (reducedMotion) {
    const t = easeOutCubic(rollProgress);
    const y = lerp(spec.restY - 22, spec.restY, t);
    const alpha = lerp(0.25, 1, t);
    const shadow = computeShadowMetrics(spec.restX, y, false, alpha);
    return {
      x: spec.restX,
      y,
      rotationDeg: spec.finalTiltDeg,
      scale: 1,
      face: spec.finalFace,
      alpha,
      spilled: false,
      isOutsideBowl: false,
      ...shadow,
    };
  }

  const localT = clamp01((rollProgress - spec.delayRatio) / (1 - spec.delayRatio));
  const t1 = 0.34;
  const t2 = 0.66;
  const t3 = 0.9;

  let x = spec.restX;
  let y = spec.restY;
  let rot = spec.finalTiltDeg;
  let face = spec.finalFace;

  if (localT < t1) {
    const u = localT / t1;
    x = lerp(spec.startX, spec.impact1X, u);
    y = lerp(spec.startY, spec.impact1Y, u * u);
    rot = spec.spinTurns * 360 * u * 0.55;
    face = cycleFace(spec.initialFace, u * 5);
  } else if (localT < t2) {
    const u = (localT - t1) / (t2 - t1);
    x = lerp(spec.impact1X, spec.impact2X, u);
    y = lerp(spec.impact1Y, spec.impact2Y, u) - spec.bounce1Height * parabolaArc(u);
    rot = spec.spinTurns * 360 * (0.55 + u * 0.35);
    face = cycleFace(spec.initialFace, 5 + u * 4);
  } else if (localT < t3) {
    const u = (localT - t2) / (t3 - t2);
    const startRot = spec.spinTurns * 360 * 0.9;
    const targetRot = resolveCoDirectionalFinalAngle(startRot, spec.finalTiltDeg, spec.spinTurns);
    x = lerp(spec.impact2X, spec.restX, easeOutCubic(u));
    y = spec.restY - spec.bounce2Height * parabolaArc(u);
    rot = lerp(startRot, targetRot, easeOutCubic(u));
    face = u < 0.55 ? cycleFace(spec.initialFace, 9 + u * 2) : spec.finalFace;
  } else {
    x = spec.restX;
    y = spec.restY;
    rot = spec.finalTiltDeg;
    face = spec.finalFace;
  }

  const alpha = localT < 0.06 ? lerp(0, 1, localT / 0.06) : 1;
  const shadow = computeShadowMetrics(x, y, false, alpha);
  return {
    x,
    y,
    rotationDeg: rot,
    scale: 1,
    face,
    alpha,
    spilled: false,
    isOutsideBowl: false,
    ...shadow,
  };
}

function evaluateSpilledDiePose(
  spec: DieTrajectorySpec,
  rollProgress: number,
  reducedMotion: boolean,
): DicePose {
  "worklet";
  if (reducedMotion) {
    const t = easeOutCubic(rollProgress);
    const y = lerp(spec.restY - 26, spec.restY, t);
    const alpha = lerp(0.25, 1, t);
    const shadow = computeShadowMetrics(spec.restX, y, true, alpha);
    return {
      x: spec.restX,
      y,
      rotationDeg: spec.finalTiltDeg,
      scale: 1,
      face: spec.finalFace,
      alpha,
      spilled: true,
      isOutsideBowl: true,
      ...shadow,
    };
  }

  const localT = clamp01((rollProgress - spec.delayRatio) / (1 - spec.delayRatio));
  const t1 = 0.28;
  const tRim = 0.56;
  const tOuter = 0.8;
  const tSettle = 0.95;

  let x = spec.restX;
  let y = spec.restY;
  let rot = spec.finalTiltDeg;
  let face = spec.finalFace;
  let isOutsideBowl = true;

  if (localT < t1) {
    const u = localT / t1;
    x = lerp(spec.startX, spec.impact1X, u);
    y = lerp(spec.startY, spec.impact1Y, u * u);
    rot = spec.spinTurns * 360 * u * 0.4;
    face = cycleFace(spec.initialFace, u * 4);
    isOutsideBowl = false;
  } else if (localT < tRim) {
    const u = (localT - t1) / (tRim - t1);
    x = lerp(spec.impact1X, spec.rimCrossX, u);
    const baseLineY = lerp(spec.impact1Y, DICE_STAGE_LAYOUT.bowl.rimY - 22, u);
    const lift = Math.max(0, baseLineY - spec.rimApexY);
    y = baseLineY - lift * parabolaArc(u);
    rot = spec.spinTurns * 360 * (0.4 + u * 0.35);
    face = cycleFace(spec.initialFace, 4 + u * 4);
    isOutsideBowl = u > 0.9;
  } else if (localT < tOuter) {
    const u = (localT - tRim) / (tOuter - tRim);
    x = lerp(spec.rimCrossX, spec.impact2X, u);
    y = lerp(DICE_STAGE_LAYOUT.bowl.rimY - 22, spec.impact2Y, u * u);
    rot = spec.spinTurns * 360 * (0.75 + u * 0.25);
    face = cycleFace(spec.initialFace, 8 + u * 3);
    isOutsideBowl = true;
  } else if (localT < tSettle) {
    const u = (localT - tOuter) / (tSettle - tOuter);
    const startRot = spec.spinTurns * 360;
    const targetRot = resolveCoDirectionalFinalAngle(startRot, spec.finalTiltDeg, spec.spinTurns);
    x = lerp(spec.impact2X, spec.restX, easeOutCubic(u));
    y = spec.restY - spec.bounce2Height * parabolaArc(u);
    rot = lerp(startRot, targetRot, easeOutCubic(u));
    face = u < 0.45 ? cycleFace(spec.initialFace, 11) : spec.finalFace;
    isOutsideBowl = true;
  } else {
    x = spec.restX;
    y = spec.restY;
    rot = spec.finalTiltDeg;
    face = spec.finalFace;
    isOutsideBowl = true;
  }

  const alpha = localT < 0.06 ? lerp(0, 1, localT / 0.06) : 1;
  const shadow = computeShadowMetrics(x, y, isOutsideBowl, alpha);
  return {
    x,
    y,
    rotationDeg: rot,
    scale: 1,
    face,
    alpha,
    spilled: true,
    isOutsideBowl,
    ...shadow,
  };
}

function resolveIdleDieX(
  index: number,
  insideSlot: number,
  isShonben: boolean,
  spilled: boolean,
  spillDirection: SpillDirection,
): number {
  "worklet";
  if (spilled) {
    return spillDirection > 0 ? SHONBEN_SPILL_LAND_RIGHT_X : SHONBEN_SPILL_LAND_LEFT_X;
  }
  const bowl = DICE_STAGE_LAYOUT.bowl;
  if (isShonben) {
    return SHONBEN_IN_BOWL_REST_XS[insideSlot] ?? bowl.centerX;
  }
  return NORMAL_IN_BOWL_REST_XS[index] ?? bowl.centerX;
}

export function createIdleDicePoses(
  dice: DiceRoll,
  isShonben = false,
  spilledDieIndex: SpilledDieIndex | null = null,
  spillDirection: SpillDirection = 1,
): readonly [DicePose, DicePose, DicePose] {
  "worklet";
  const bowl = DICE_STAGE_LAYOUT.bowl;
  const poses: DicePose[] = [];
  let insideSlot = 0;

  for (let i = 0; i < 3; i += 1) {
    const face = dice[i as SpilledDieIndex];
    const spilled = isShonben && spilledDieIndex === i;
    const x = resolveIdleDieX(i, insideSlot, isShonben, spilled, spillDirection);
    if (!spilled) insideSlot += 1;
    const y = spilled ? bowl.restTableY : bowl.restInsideY;
    const shadow = computeShadowMetrics(x, y, spilled, 1);
    poses.push({
      x,
      y,
      rotationDeg: spilled ? spillDirection * 14 : (i - 1) * 3,
      scale: 1,
      face,
      alpha: 1,
      spilled,
      isOutsideBowl: spilled,
      ...shadow,
    });
  }

  return [poses[0] as DicePose, poses[1] as DicePose, poses[2] as DicePose];
}

function buildCutinFrame(plan: DiceThrowAnimationPlan, cutinProgress: number): DiceThrowFrame {
  "worklet";
  const hiddenDice: DicePose[] = [];
  for (let i = 0; i < 3; i += 1) {
    const spec = plan.dice[i as SpilledDieIndex];
    const shadow = computeShadowMetrics(spec.startX, spec.startY, false, 0);
    hiddenDice.push({
      x: spec.startX,
      y: spec.startY,
      rotationDeg: 0,
      scale: 0.9,
      face: spec.initialFace,
      alpha: 0,
      spilled: spec.spilled,
      isOutsideBowl: false,
      ...shadow,
    });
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
  if (reducedMotion) return rollProgress > 0.25 && rollProgress < 1 ? 0.5 : 0;
  if (rollProgress < 0.5 || rollProgress > 0.78) return 0;
  return clamp01((rollProgress - 0.5) / 0.28);
}

function evaluateBowlShakeX(reducedMotion: boolean, rollProgress: number): number {
  "worklet";
  if (reducedMotion || rollProgress < 0.3 || rollProgress > 0.6) return 0;
  const shakeWindow = clamp01((rollProgress - 0.3) / 0.3);
  return Math.sin(shakeWindow * Math.PI * 6) * 5.5 * (1 - shakeWindow);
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

  const spillThreshold = plan.reducedMotion ? 0.2 : 0.52;
  return {
    phase,
    cutinProgress: 1,
    rollProgress,
    dice: [poses[0] as DicePose, poses[1] as DicePose, poses[2] as DicePose],
    rimImpactProgress: evaluateRimImpactProgress(plan.isShonben, plan.reducedMotion, rollProgress),
    bowlShakeX: evaluateBowlShakeX(plan.reducedMotion, rollProgress),
    spillArcVisible: plan.isShonben && rollProgress >= spillThreshold,
    spillDirection: plan.spillDirection,
    spilledDieIndex: plan.spilledDieIndex,
  };
}
