export const DICE_CANVAS_WIDTH = 688;
export const DICE_CANVAS_HEIGHT = 860;

export const THROW_CUTIN_DURATION_MS = 560;
export const THROW_CUTIN_REDUCED_DURATION_MS = 220;

export const DICE_ROLL_DURATION_MS = 1280;
export const DICE_SHONBEN_ROLL_DURATION_MS = 1520;
export const DICE_ROLL_REDUCED_DURATION_MS = 240;
export const DICE_SHONBEN_ROLL_REDUCED_DURATION_MS = 320;

export const DICE_DIE_SIZE_PX = 68;
export const DICE_HALF_SIZE_PX = DICE_DIE_SIZE_PX * 0.5;

export interface DiceStageRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface DiceBowlGeometry {
  readonly centerX: number;
  readonly rimY: number;
  readonly rimLeftX: number;
  readonly rimRightX: number;
  readonly innerLeftX: number;
  readonly innerRightX: number;
  readonly innerFloorY: number;
  readonly footLeftX: number;
  readonly footRightX: number;
  readonly footTopY: number;
  readonly tableY: number;
  readonly restInsideY: number;
  readonly restTableY: number;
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
    rimY: 446,
    rimLeftX: 148,
    rimRightX: 540,
    innerLeftX: 224,
    innerRightX: 464,
    innerFloorY: 562,
    footLeftX: 248,
    footRightX: 440,
    footTopY: 594,
    tableY: 620,
    restInsideY: 562 - DICE_HALF_SIZE_PX,
    restTableY: 620 - DICE_HALF_SIZE_PX,
  },
  actionButton: { x: 76, y: 704, w: 536, h: 118 },
};

export const NORMAL_IN_BOWL_REST_XS = [258, 344, 430] as const;
export const SHONBEN_IN_BOWL_REST_XS = [294, 394] as const;
export const SHONBEN_SPILL_LAND_RIGHT_X = 594;
export const SHONBEN_SPILL_LAND_LEFT_X = 94;
