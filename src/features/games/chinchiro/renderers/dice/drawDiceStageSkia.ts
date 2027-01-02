import {
  BlendMode,
  ClipOp,
  type SkCanvas,
  Skia,
  type SkPicture,
  StrokeCap,
} from "@shopify/react-native-skia";
import {
  createLinearShader,
  createRadialShader,
  drawGlowSkia,
  makeFillPaint,
  makeStrokePaint,
} from "@/components/casino/skiaPrimitives";
import type { DicePose, SpillDirection } from "@/domain/games/chinchiro/diceMotion";
import {
  DICE_CANVAS_HEIGHT,
  DICE_CANVAS_WIDTH,
  DICE_STAGE_LAYOUT,
  SHONBEN_CLIMB_CTRL_OFFSET,
  SHONBEN_IMPACT1_OFFSET,
  SHONBEN_RIM_CROSS_LEFT,
  SHONBEN_RIM_CROSS_RIGHT,
  SHONBEN_SPILL_REST_LEFT,
  SHONBEN_SPILL_REST_RIGHT,
} from "@/domain/games/chinchiro/diceMotion.data";
import {
  DICE_STAGE_PALETTE,
  type DiceStageDynamicDrawState,
} from "@/features/games/chinchiro/renderers/dice/diceVisuals.data";
import {
  drawDieShadowSkia,
  drawSingleDieSkia,
} from "@/features/games/chinchiro/renderers/dice/drawDiceBodySkia";

let cachedStaticPicture: SkPicture | null = null;

function createArenaRRect() {
  "worklet";
  const arena = DICE_STAGE_LAYOUT.arena;
  return Skia.RRectXY(Skia.XYWHRect(arena.x, arena.y, arena.w, arena.h), 22, 22);
}

function drawTopDownBowlSkia(
  canvas: SkCanvas,
  shakeX: number,
  isShonbenResult: boolean,
  isPinzoroResult: boolean,
): void {
  "worklet";
  const b = DICE_STAGE_LAYOUT.bowl;
  const cx = b.centerX + shakeX;
  const cy = b.centerY;

  const dropShadowShader = createRadialShader(cx + 8, cy + 14, b.outerRadius + 24, [
    "#040103d8",
    "#040103a8",
    "#04010342",
    "#04010300",
  ]);
  canvas.drawCircle(cx + 8, cy + 14, b.outerRadius + 24, makeFillPaint(dropShadowShader, 1));

  const outerShader = createLinearShader(
    cx - b.outerRadius,
    cy - b.outerRadius,
    cx + b.outerRadius,
    cy + b.outerRadius,
    DICE_STAGE_PALETTE.bowlRimOuterStops,
  );
  canvas.drawCircle(cx, cy, b.outerRadius, makeFillPaint(outerShader, 1));

  const cavityClip = Skia.RRectXY(
    Skia.XYWHRect(
      cx - b.rimInnerRadius,
      cy - b.rimInnerRadius,
      b.rimInnerRadius * 2,
      b.rimInnerRadius * 2,
    ),
    b.rimInnerRadius,
    b.rimInnerRadius,
  );

  canvas.save();
  canvas.clipRRect(cavityClip, ClipOp.Intersect, true);

  const cavityShader = createRadialShader(
    cx + 18,
    cy + 20,
    b.rimInnerRadius * 1.16,
    DICE_STAGE_PALETTE.bowlInnerStops,
  );
  canvas.drawCircle(cx, cy, b.rimInnerRadius, makeFillPaint(cavityShader, 1));

  canvas.drawCircle(cx + 22, cy + 24, b.rimInnerRadius + 12, makeStrokePaint("#685035", 46, 0.25));
  canvas.drawCircle(cx, cy, b.innerRadius + 10, makeStrokePaint("#8f7758", 22, 0.14));

  const floorTintShader = createRadialShader(cx, cy, b.innerRadius * 0.78, [
    "#fffdf8",
    "#f7efdf",
    "#eadcc5",
    "#d7c4a5",
  ]);
  canvas.drawCircle(cx, cy, b.innerRadius * 0.78, makeFillPaint(floorTintShader, 0.65));

  canvas.drawCircle(
    cx,
    cy,
    b.innerRadius * 0.7,
    makeStrokePaint(DICE_STAGE_PALETTE.bowlFloorRing, 2, 0.22),
  );
  canvas.drawCircle(
    cx,
    cy,
    b.innerRadius * 0.66,
    makeStrokePaint(DICE_STAGE_PALETTE.bowlRimGold, 1.2, 0.34),
  );

  canvas.drawCircle(
    cx,
    cy,
    b.rimInnerRadius - 9,
    makeStrokePaint(DICE_STAGE_PALETTE.bowlBandVermilion, 6, 0.86),
  );
  canvas.drawCircle(
    cx,
    cy,
    b.rimInnerRadius - 15,
    makeStrokePaint(DICE_STAGE_PALETTE.bowlRimGold, 1.6, 0.78),
  );
  canvas.drawCircle(
    cx,
    cy,
    b.rimInnerRadius - 21,
    makeStrokePaint(DICE_STAGE_PALETTE.bowlBandIndigo, 5, 0.86),
  );

  drawGlowSkia(
    canvas,
    cx + b.innerRadius * 0.42,
    cy + b.innerRadius * 0.38,
    b.innerRadius * 0.55,
    b.innerRadius * 0.42,
    "#ffffff",
    0.16,
    -0.5,
    BlendMode.Plus,
  );
  canvas.restore();

  let rimColor: string = DICE_STAGE_PALETTE.bowlRimGold;
  if (isShonbenResult) {
    rimColor = DICE_STAGE_PALETTE.shonbenAccent;
  } else if (isPinzoroResult) {
    rimColor = "#facc15";
  }
  const goldRimWidth = 8;
  const goldRimRadius = b.outerRadius - goldRimWidth * 0.5;
  canvas.drawCircle(cx, cy, goldRimRadius, makeStrokePaint(rimColor, goldRimWidth, 0.96));
  canvas.drawCircle(cx, cy, b.outerRadius - 0.8, makeStrokePaint("#7a5c28", 1.8, 0.82));
  canvas.drawCircle(
    cx,
    cy,
    b.rimInnerRadius + 1.4,
    makeStrokePaint(DICE_STAGE_PALETTE.bowlRimHighlight, 2.2, 0.86),
  );

  drawGlowSkia(
    canvas,
    cx - b.outerRadius * 0.66,
    cy - b.outerRadius * 0.66,
    46,
    22,
    DICE_STAGE_PALETTE.bowlRimHighlight,
    0.34,
    -0.78,
    BlendMode.Plus,
  );

  if (isPinzoroResult) {
    canvas.drawCircle(cx, cy, b.outerRadius + 5, makeStrokePaint("#fde047", 4, 0.68));
  }
}

function drawSpillArcDotsSkia(
  canvas: SkCanvas,
  shakeX: number,
  spillDirection: SpillDirection,
  rimX: number,
  rimY: number,
  restX: number,
  restY: number,
): void {
  "worklet";
  const b = DICE_STAGE_LAYOUT.bowl;
  const startX = b.centerX + spillDirection * SHONBEN_IMPACT1_OFFSET.x + shakeX;
  const startY = b.centerY + SHONBEN_IMPACT1_OFFSET.y;
  const climbCtrlX = b.centerX + spillDirection * SHONBEN_CLIMB_CTRL_OFFSET.x + shakeX;
  const climbCtrlY = b.centerY + SHONBEN_CLIMB_CTRL_OFFSET.y;
  const arcPaint = makeFillPaint(DICE_STAGE_PALETTE.shonbenAccent, 0.84);

  for (let step = 1; step <= 6; step += 1) {
    const t = step / 7;
    const inv = 1 - t;
    const px = inv * inv * startX + 2 * inv * t * climbCtrlX + t * t * rimX;
    const py = inv * inv * startY + 2 * inv * t * climbCtrlY + t * t * rimY;
    canvas.drawCircle(px, py, step % 2 === 0 ? 4.2 : 2.8, arcPaint);
  }

  for (let step = 1; step <= 4; step += 1) {
    const t = step / 5;
    const px = rimX + (restX - rimX) * t;
    const py = rimY + (restY - rimY) * t;
    canvas.drawCircle(px, py, step % 2 === 0 ? 4.4 : 3.1, arcPaint);
  }
}

function drawRimSparkSkia(
  canvas: SkCanvas,
  shakeX: number,
  rimX: number,
  rimY: number,
  rimImpactProgress: number,
): void {
  "worklet";
  const b = DICE_STAGE_LAYOUT.bowl;
  const radius = 14 + rimImpactProgress * 44;
  const alpha = (1 - rimImpactProgress) * 0.94;
  if (alpha <= 0.01) return;
  drawGlowSkia(
    canvas,
    rimX,
    rimY,
    radius * 1.2,
    radius * 1.2,
    "#ff4d6d",
    alpha * 0.65,
    0,
    BlendMode.Plus,
  );
  canvas.drawCircle(rimX, rimY, radius, makeStrokePaint("#ff7a98", 3.6, alpha));
  canvas.drawCircle(rimX, rimY, radius * 0.62, makeStrokePaint("#fff0f5", 2.2, alpha * 0.9));

  const sparkPaint = makeStrokePaint("#ffd6e0", 3, alpha * 0.92);
  sparkPaint.setStrokeCap(StrokeCap.Round);
  const baseAngle = Math.atan2(rimY - b.centerY, rimX - (b.centerX + shakeX));
  const innerR = 10 + rimImpactProgress * 14;
  const outerR = 24 + rimImpactProgress * 38;
  const offsets = [-0.55, -0.18, 0.18, 0.55];
  for (let i = 0; i < offsets.length; i += 1) {
    const ang = baseAngle + (offsets[i] ?? 0);
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    canvas.drawLine(
      rimX + cos * innerR,
      rimY + sin * innerR,
      rimX + cos * outerR,
      rimY + sin * outerR,
      sparkPaint,
    );
  }
}

function drawSpillArcAndRimSparkSkia(
  canvas: SkCanvas,
  shakeX: number,
  spillDirection: SpillDirection,
  spillArcVisible: boolean,
  rimImpactProgress: number,
): void {
  "worklet";
  const isRight = spillDirection > 0;
  const rimPoint = isRight ? SHONBEN_RIM_CROSS_RIGHT : SHONBEN_RIM_CROSS_LEFT;
  const restPoint = isRight ? SHONBEN_SPILL_REST_RIGHT : SHONBEN_SPILL_REST_LEFT;
  const rimX = rimPoint.x + shakeX;
  const rimY = rimPoint.y;

  if (spillArcVisible) {
    drawSpillArcDotsSkia(canvas, shakeX, spillDirection, rimX, rimY, restPoint.x, restPoint.y);
  }

  if (rimImpactProgress > 0.01) {
    drawRimSparkSkia(canvas, shakeX, rimX, rimY, rimImpactProgress);
  }
}

function resolveZOrderedIndices(
  dice: readonly [DicePose, DicePose, DicePose],
): readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] {
  "worklet";
  let a: 0 | 1 | 2 = 0;
  let b: 0 | 1 | 2 = 1;
  let c: 0 | 1 | 2 = 2;
  if (dice[a].z > dice[b].z) {
    const tmp = a;
    a = b;
    b = tmp;
  }
  if (dice[b].z > dice[c].z) {
    const tmp = b;
    b = c;
    c = tmp;
  }
  if (dice[a].z > dice[b].z) {
    const tmp = a;
    a = b;
    b = tmp;
  }
  return [a, b, c];
}

export function getCachedDiceStaticPicture(): SkPicture {
  if (cachedStaticPicture !== null) {
    return cachedStaticPicture;
  }
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(
    Skia.XYWHRect(0, 0, DICE_CANVAS_WIDTH, DICE_CANVAS_HEIGHT),
  );
  const arena = DICE_STAGE_LAYOUT.arena;
  const bowl = DICE_STAGE_LAYOUT.bowl;

  const bgShader = createLinearShader(
    0,
    0,
    0,
    DICE_CANVAS_HEIGHT,
    DICE_STAGE_PALETTE.backdropStops,
  );
  canvas.drawRect(
    Skia.XYWHRect(0, 0, DICE_CANVAS_WIDTH, DICE_CANVAS_HEIGHT),
    makeFillPaint(bgShader),
  );

  const arenaRRect = createArenaRRect();
  const tableShader = createRadialShader(
    bowl.centerX,
    bowl.centerY,
    Math.max(arena.w, arena.h) * 0.68,
    DICE_STAGE_PALETTE.tableStops,
  );
  canvas.drawRRect(arenaRRect, makeFillPaint(tableShader));

  canvas.save();
  canvas.clipRRect(arenaRRect, ClipOp.Intersect, true);
  drawGlowSkia(
    canvas,
    bowl.centerX,
    bowl.centerY,
    bowl.outerRadius + 90,
    bowl.outerRadius + 80,
    "#f6d395",
    0.11,
    0,
    BlendMode.Plus,
  );

  const insetRRect = Skia.RRectXY(
    Skia.XYWHRect(arena.x + 12, arena.y + 12, arena.w - 24, arena.h - 24),
    14,
    14,
  );
  canvas.drawRRect(insetRRect, makeStrokePaint(DICE_STAGE_PALETTE.tableInnerBorder, 1.4, 0.45));
  canvas.restore();

  canvas.drawRRect(arenaRRect, makeStrokePaint(DICE_STAGE_PALETTE.goldAccent, 2, 0.48));

  cachedStaticPicture = recorder.finishRecordingAsPicture();
  return cachedStaticPicture;
}

export function createDiceDynamicFramePicture(state: DiceStageDynamicDrawState): SkPicture {
  "worklet";
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(
    Skia.XYWHRect(0, 0, DICE_CANVAS_WIDTH, DICE_CANVAS_HEIGHT),
  );
  const bowl = DICE_STAGE_LAYOUT.bowl;
  const arenaRRect = createArenaRRect();

  canvas.save();
  canvas.clipRRect(arenaRRect, ClipOp.Intersect, true);

  if (state.isPinzoroResult) {
    drawGlowSkia(
      canvas,
      bowl.centerX,
      bowl.centerY,
      bowl.outerRadius + 72,
      bowl.outerRadius + 72,
      "#facc15",
      0.26,
      0,
      BlendMode.Plus,
    );
  } else if (state.isShonbenResult) {
    drawGlowSkia(
      canvas,
      bowl.centerX,
      bowl.centerY,
      bowl.outerRadius + 64,
      bowl.outerRadius + 64,
      DICE_STAGE_PALETTE.shonbenGlow,
      0.16,
      0,
      BlendMode.Plus,
    );
  }

  drawTopDownBowlSkia(canvas, state.bowlShakeX, state.isShonbenResult, state.isPinzoroResult);

  drawSpillArcAndRimSparkSkia(
    canvas,
    state.bowlShakeX,
    state.spillDirection,
    state.spillArcVisible,
    state.rimImpactProgress,
  );

  const ordered = resolveZOrderedIndices(state.dice);
  for (let i = 0; i < 3; i += 1) {
    drawDieShadowSkia(canvas, state.dice[ordered[i] as 0 | 1 | 2]);
  }
  for (let i = 0; i < 3; i += 1) {
    drawSingleDieSkia(canvas, state.dice[ordered[i] as 0 | 1 | 2]);
  }

  canvas.restore();

  return recorder.finishRecordingAsPicture();
}
