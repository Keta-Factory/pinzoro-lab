export const DICE_CANVAS_WIDTH = 688;
export const DICE_CANVAS_HEIGHT = 860;

export const THROW_CUTIN_DURATION_MS = 560;
export const THROW_CUTIN_REDUCED_DURATION_MS = 220;

export const DICE_ROLL_DURATION_MS = 1520;
export const DICE_SHONBEN_ROLL_DURATION_MS = 1820;
export const DICE_ROLL_REDUCED_DURATION_MS = 260;
export const DICE_SHONBEN_ROLL_REDUCED_DURATION_MS = 340;

export const DICE_DIE_SIZE_PX = 68;
export const DICE_HALF_SIZE_PX = DICE_DIE_SIZE_PX * 0.5;
export const DICE_DIAGONAL_HALF_PX = DICE_HALF_SIZE_PX * Math.SQRT2;

export const DICE_HEIGHT_SCALE_FACTOR = 0.0026;
export const DICE_SHADOW_BASE_OFFSET_X = 3;
export const DICE_SHADOW_BASE_OFFSET_Y = 5;
export const DICE_SHADOW_OFFSET_X_PER_Z = 0.24;
export const DICE_SHADOW_OFFSET_Y_PER_Z = 0.34;
export const DICE_SHADOW_MAX_Z_PX = 260;

export const NORMAL_LAND_LOCAL_T = 0.42;
export const NORMAL_RIM_ROLL_LOCAL_T = 0.74;
export const NORMAL_SETTLE_LOCAL_T = 0.92;

export const SHONBEN_DELAY_RATIO = 0.02;
export const SHONBEN_LAND_LOCAL_T = 0.34;
export const SHONBEN_RIM_LOCAL_T = 0.6;
export const SHONBEN_OUTER_LAND_LOCAL_T = 0.8;
export const SHONBEN_SETTLE_LOCAL_T = 0.94;
export const SHONBEN_LAND_PROGRESS =
  SHONBEN_DELAY_RATIO + SHONBEN_LAND_LOCAL_T * (1 - SHONBEN_DELAY_RATIO);
export const SHONBEN_RIM_CROSS_PROGRESS =
  SHONBEN_DELAY_RATIO + SHONBEN_RIM_LOCAL_T * (1 - SHONBEN_DELAY_RATIO);
export const SHONBEN_RIM_IMPACT_START_PROGRESS = 0.595;
export const SHONBEN_RIM_IMPACT_END_PROGRESS = 0.86;

export interface DicePoint {
  readonly x: number;
  readonly y: number;
}

interface DiceStageRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface DiceBowlGeometry {
  readonly centerX: number;
  readonly centerY: number;
  readonly outerRadius: number;
  readonly rimWidth: number;
  readonly rimInnerRadius: number;
  readonly innerRadius: number;
}

export interface DiceStageLayout {
  readonly width: number;
  readonly height: number;
  readonly topPill: DiceStageRect;
  readonly banner: DiceStageRect;
  readonly arena: DiceStageRect;
  readonly bowl: DiceBowlGeometry;
  readonly actionButton: DiceStageRect;
}

export const DICE_STAGE_LAYOUT: DiceStageLayout = {
  width: DICE_CANVAS_WIDTH,
  height: DICE_CANVAS_HEIGHT,
  topPill: { x: 114, y: 18, w: 460, h: 42 },
  banner: { x: 42, y: 74, w: 604, h: 86 },
  arena: { x: 34, y: 174, w: 620, h: 506 },
  bowl: {
    centerX: 344,
    centerY: 424,
    outerRadius: 196,
    rimWidth: 14,
    rimInnerRadius: 182,
    innerRadius: 158,
  },
  actionButton: { x: 76, y: 704, w: 536, h: 118 },
};

export const DICE_LAUNCH_BASE_Y = 594;

export const NORMAL_IN_BOWL_REST_POINTS: readonly [DicePoint, DicePoint, DicePoint] = [
  { x: 284, y: 458 },
  { x: 346, y: 366 },
  { x: 404, y: 456 },
];

export const SHONBEN_IN_BOWL_REST_POINTS: readonly [DicePoint, DicePoint] = [
  { x: 290, y: 438 },
  { x: 398, y: 412 },
];

export const SHONBEN_IMPACT1_OFFSET: DicePoint = { x: 56, y: 34 };
export const SHONBEN_CLIMB_CTRL_OFFSET: DicePoint = { x: 158, y: 12 };

export const SHONBEN_RIM_CROSS_RIGHT: DicePoint = { x: 520, y: 338 };
export const SHONBEN_RIM_CROSS_LEFT: DicePoint = { x: 168, y: 338 };

export const SHONBEN_OUTER_IMPACT_RIGHT: DicePoint = { x: 566, y: 314 };
export const SHONBEN_OUTER_IMPACT_LEFT: DicePoint = { x: 122, y: 314 };

export const SHONBEN_SPILL_REST_RIGHT: DicePoint = { x: 590, y: 300 };
export const SHONBEN_SPILL_REST_LEFT: DicePoint = { x: 98, y: 300 };
