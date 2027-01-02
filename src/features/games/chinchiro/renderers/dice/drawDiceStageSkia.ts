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
  DICE_DIE_SIZE_PX,
  DICE_STAGE_LAYOUT,
  SHONBEN_SPILL_LAND_LEFT_X,
  SHONBEN_SPILL_LAND_RIGHT_X,
} from "@/domain/games/chinchiro/diceMotion.data";
import type { DieValue } from "@/domain/games/chinchiro/rules";
import {
  DICE_STAGE_PALETTE,
  type DiceStageDynamicDrawState,
} from "@/features/games/chinchiro/renderers/dice/diceVisuals.data";
import { DIE_PIP_COORDS } from "@/features/games/chinchiro/renderers/slot/slotVisuals.data";

let cachedStaticPicture: SkPicture | null = null;

function drawRubyAcePipSkia(canvas: SkCanvas, size: number, alpha: number): void {
  "worklet";
  const outerR = size * 0.205;
  const innerR = size * 0.165;
  const goldRing = createLinearShader(-outerR, -outerR, outerR, outerR, [
    "#fff4c8",
    "#e6b65c",
    "#8f5e16",
    "#f7d78e",
  ]);
  canvas.drawCircle(0, 0, outerR, makeFillPaint(goldRing, alpha));
  const rubyGrad = createRadialShader(-innerR * 0.28, -innerR * 0.32, innerR * 1.15, [
    "#ff7a98",
    "#d40f36",
    "#7a041a",
    "#47010d",
  ]);
  canvas.drawCircle(0, 0, innerR, makeFillPaint(rubyGrad, alpha));
  canvas.drawCircle(
    -innerR * 0.28,
    -innerR * 0.3,
    innerR * 0.32,
    makeFillPaint("#ffd8e2", alpha * 0.78),
  );
}

function drawSingleDieSkia(canvas: SkCanvas, pose: DicePose): void {
  "worklet";
  if (pose.alpha <= 0.01) return;
  const size = DICE_DIE_SIZE_PX * pose.scale;
  const half = size * 0.5;
  const radius = size * 0.2;

  canvas.save();
  canvas.translate(pose.x, pose.y);
  canvas.rotate(pose.rotationDeg, 0, 0);

  if (pose.spilled && pose.isOutsideBowl) {
    const halo = Skia.RRectXY(
      Skia.XYWHRect(-half - 5, -half - 5, size + 10, size + 10),
      radius + 4,
      radius + 4,
    );
    canvas.drawRRect(
      halo,
      makeStrokePaint(DICE_STAGE_PALETTE.shonbenAccent, 4.5, pose.alpha * 0.9),
    );
  }

  const rect = Skia.XYWHRect(-half, -half, size, size);
  const rrect = Skia.RRectXY(rect, radius, radius);
  const bodyShader = createLinearShader(-half, -half, half, half, [
    "#fffefb",
    "#f8efe0",
    "#e8dac2",
    "#d6c4a6",
  ]);
  canvas.drawRRect(rrect, makeFillPaint(bodyShader, pose.alpha));
  canvas.drawRRect(rrect, makeStrokePaint("#ffffff", 1.8, pose.alpha * 0.82));

  const innerRect = Skia.XYWHRect(-half + 3, -half + 3, size - 6, size - 6);
  canvas.drawRRect(
    Skia.RRectXY(innerRect, radius * 0.82, radius * 0.82),
    makeStrokePaint("#b39b76", 1.1, pose.alpha * 0.4),
  );

  const face: DieValue = pose.face;
  if (face === 1) {
    drawRubyAcePipSkia(canvas, size, pose.alpha);
  } else {
    const pipRadius = size * 0.092;
    const pipColor = face === 4 ? "#9e1233" : "#140d11";
    const coords = DIE_PIP_COORDS[face];
    const fillPaint = makeFillPaint(pipColor, pose.alpha);
    for (let i = 0; i < coords.length; i += 1) {
      const point = coords[i];
      if (!point) continue;
      canvas.drawCircle(point[0] * size, point[1] * size, pipRadius, fillPaint);
    }
  }

  canvas.restore();
}

function drawDieShadowSkia(canvas: SkCanvas, pose: DicePose): void {
  "worklet";
  if (pose.shadowAlpha <= 0.01) return;
  const rx = DICE_DIE_SIZE_PX * 0.48 * pose.shadowScale;
  const ry = 8 * pose.shadowScale;
  const oval = Skia.XYWHRect(pose.shadowX - rx, pose.shadowY - ry, rx * 2, ry * 2);
  canvas.drawOval(oval, makeFillPaint("#060204", pose.shadowAlpha));
}

function buildBowlOuterPath(shakeX: number) {
  "worklet";
  const b = DICE_STAGE_LAYOUT.bowl;
  const path = Skia.PathBuilder.Make();
  path.moveTo(b.rimLeftX + shakeX, b.rimY);
  path.cubicTo(
    b.rimLeftX + 10 + shakeX,
    b.rimY + 102,
    b.footLeftX - 44 + shakeX,
    b.footTopY - 8,
    b.footLeftX + shakeX,
    b.footTopY,
  );
  path.lineTo(b.footRightX + shakeX, b.footTopY);
  path.cubicTo(
    b.footRightX + 44 + shakeX,
    b.footTopY - 8,
    b.rimRightX - 10 + shakeX,
    b.rimY + 102,
    b.rimRightX + shakeX,
    b.rimY,
  );
  path.close();
  return path.detach();
}

function buildBowlInnerCavityPath(shakeX: number) {
  "worklet";
  const b = DICE_STAGE_LAYOUT.bowl;
  const wall = 14;
  const path = Skia.PathBuilder.Make();
  path.moveTo(b.rimLeftX + wall + shakeX, b.rimY + 4);
  path.cubicTo(
    b.rimLeftX + wall + 12 + shakeX,
    b.rimY + 86,
    b.innerLeftX - 16 + shakeX,
    b.innerFloorY,
    b.innerLeftX + 14 + shakeX,
    b.innerFloorY,
  );
  path.lineTo(b.innerRightX - 14 + shakeX, b.innerFloorY);
  path.cubicTo(
    b.innerRightX + 16 + shakeX,
    b.innerFloorY,
    b.rimRightX - wall - 12 + shakeX,
    b.rimY + 86,
    b.rimRightX - wall + shakeX,
    b.rimY + 4,
  );
  path.close();
  return path.detach();
}

function drawBowlBackInteriorSkia(canvas: SkCanvas, shakeX: number): void {
  "worklet";
  const b = DICE_STAGE_LAYOUT.bowl;
  const outerPath = buildBowlOuterPath(shakeX);
  const innerPath = buildBowlInnerCavityPath(shakeX);

  const outerShader = createLinearShader(
    b.rimLeftX + shakeX,
    b.rimY,
    b.rimRightX + shakeX,
    b.footTopY,
    DICE_STAGE_PALETTE.bowlOuterStops,
  );
  canvas.drawPath(outerPath, makeFillPaint(outerShader, 1));

  const innerShader = createLinearShader(
    b.centerX + shakeX,
    b.rimY,
    b.centerX + shakeX,
    b.innerFloorY,
    DICE_STAGE_PALETTE.bowlInnerStops,
  );
  canvas.drawPath(innerPath, makeFillPaint(innerShader, 1));

  const floorOval = Skia.XYWHRect(
    b.innerLeftX + 6 + shakeX,
    b.innerFloorY - 10,
    b.innerRightX - b.innerLeftX - 12,
    18,
  );
  canvas.drawOval(floorOval, makeFillPaint("#b8a58a", 0.42));

  const footRect = Skia.RRectXY(
    Skia.XYWHRect(
      b.footLeftX + shakeX,
      b.footTopY - 2,
      b.footRightX - b.footLeftX,
      b.tableY - b.footTopY + 2,
    ),
    6,
    6,
  );
  const footShader = createLinearShader(
    b.footLeftX + shakeX,
    b.footTopY,
    b.footRightX + shakeX,
    b.footTopY,
    ["#a89272", "#eee2cb", "#fffaf0", "#d4c0a0", "#957f61"],
  );
  canvas.drawRRect(footRect, makeFillPaint(footShader, 1));
  canvas.drawRRect(footRect, makeStrokePaint("#7a654a", 1.5, 0.7));
}

function drawBowlFrontRimAndWallsSkia(
  canvas: SkCanvas,
  shakeX: number,
  isShonbenResult: boolean,
  isPinzoroResult: boolean,
): void {
  "worklet";
  const b = DICE_STAGE_LAYOUT.bowl;
  const outerPath = buildBowlOuterPath(shakeX);

  canvas.save();
  canvas.clipPath(outerPath, ClipOp.Intersect, true);

  const glassSheen = createLinearShader(
    b.rimLeftX + shakeX,
    b.rimY,
    b.rimRightX + shakeX,
    b.footTopY,
    ["#ffffff42", "#ffffff10", "#ffffff04", "#ffffff12", "#ffffff36"],
  );
  canvas.drawRect(
    Skia.XYWHRect(b.rimLeftX + shakeX, b.rimY, b.rimRightX - b.rimLeftX, b.footTopY - b.rimY),
    makeFillPaint(glassSheen, 0.62),
  );

  canvas.drawRect(
    Skia.XYWHRect(b.rimLeftX + shakeX, b.rimY + 12, b.rimRightX - b.rimLeftX, 10),
    makeFillPaint(DICE_STAGE_PALETTE.bowlBandVermilion, 0.32),
  );
  canvas.drawRect(
    Skia.XYWHRect(b.rimLeftX + shakeX, b.footTopY - 22, b.rimRightX - b.rimLeftX, 12),
    makeFillPaint(DICE_STAGE_PALETTE.bowlBandIndigo, 0.36),
  );
  canvas.restore();

  canvas.drawPath(outerPath, makeStrokePaint("#fff6df", 2.6, 0.85));

  let rimColor: string = DICE_STAGE_PALETTE.bowlRimGold;
  if (isShonbenResult) {
    rimColor = DICE_STAGE_PALETTE.shonbenAccent;
  } else if (isPinzoroResult) {
    rimColor = "#facc15";
  }
  const rimPaint = makeStrokePaint(rimColor, 6, 0.95);
  rimPaint.setStrokeCap(StrokeCap.Round);
  canvas.drawLine(b.rimLeftX - 4 + shakeX, b.rimY, b.rimRightX + 4 + shakeX, b.rimY, rimPaint);
  canvas.drawLine(
    b.rimLeftX + shakeX,
    b.rimY - 1.5,
    b.rimRightX + shakeX,
    b.rimY - 1.5,
    makeStrokePaint(DICE_STAGE_PALETTE.bowlRimHighlight, 1.8, 0.85),
  );
}

function drawSpillArcAndRimSparkSkia(
  canvas: SkCanvas,
  shakeX: number,
  spillDirection: SpillDirection,
  spillArcVisible: boolean,
  rimImpactProgress: number,
): void {
  "worklet";
  const b = DICE_STAGE_LAYOUT.bowl;
  const isRight = spillDirection > 0;
  const rimX = (isRight ? b.rimRightX : b.rimLeftX) + shakeX;
  const landX = isRight ? SHONBEN_SPILL_LAND_RIGHT_X : SHONBEN_SPILL_LAND_LEFT_X;

  if (spillArcVisible) {
    const startX = b.centerX + spillDirection * 74 + shakeX;
    const startY = b.restInsideY;
    const ctrlX = rimX + spillDirection * 18;
    const ctrlY = b.rimY - 122;
    const arcPaint = makeFillPaint(DICE_STAGE_PALETTE.shonbenAccent, 0.85);
    for (let step = 1; step <= 11; step += 1) {
      const t = step / 12;
      const inv = 1 - t;
      const px = inv * inv * startX + 2 * inv * t * ctrlX + t * t * landX;
      const py = inv * inv * startY + 2 * inv * t * ctrlY + t * t * b.restTableY;
      canvas.drawCircle(px, py, step % 2 === 0 ? 4.5 : 3, arcPaint);
    }
  }

  if (rimImpactProgress > 0.01) {
    const radius = 14 + rimImpactProgress * 46;
    const alpha = (1 - rimImpactProgress * 0.7) * 0.92;
    drawGlowSkia(
      canvas,
      rimX,
      b.rimY,
      radius * 1.1,
      radius * 0.9,
      "#ff4d6d",
      alpha * 0.55,
      0,
      BlendMode.Plus,
    );
    canvas.drawCircle(rimX, b.rimY, radius, makeStrokePaint("#ff7a98", 3.2, alpha));
  }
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

  const arenaRRect = Skia.RRectXY(Skia.XYWHRect(arena.x, arena.y, arena.w, arena.h), 22, 22);
  const arenaShader = createLinearShader(
    arena.x,
    arena.y,
    arena.x,
    arena.y + arena.h,
    DICE_STAGE_PALETTE.arenaStops,
  );
  canvas.drawRRect(arenaRRect, makeFillPaint(arenaShader));

  drawGlowSkia(canvas, bowl.centerX, bowl.rimY - 24, 240, 150, "#f6d395", 0.14, 0, BlendMode.Plus);

  canvas.save();
  canvas.clipRRect(arenaRRect, ClipOp.Intersect, true);
  const tableRect = Skia.XYWHRect(arena.x, bowl.tableY, arena.w, arena.y + arena.h - bowl.tableY);
  const tableShader = createLinearShader(
    arena.x,
    bowl.tableY,
    arena.x,
    arena.y + arena.h,
    DICE_STAGE_PALETTE.tableTopStops,
  );
  canvas.drawRect(tableRect, makeFillPaint(tableShader));
  canvas.drawLine(
    arena.x,
    bowl.tableY,
    arena.x + arena.w,
    bowl.tableY,
    makeStrokePaint(DICE_STAGE_PALETTE.tableEdgeColor, 2.5, 0.9),
  );
  canvas.drawLine(
    arena.x + 12,
    bowl.rimY,
    bowl.rimLeftX - 18,
    bowl.rimY,
    makeStrokePaint("#f6d395", 1, 0.18),
  );
  canvas.drawLine(
    bowl.rimRightX + 18,
    bowl.rimY,
    arena.x + arena.w - 12,
    bowl.rimY,
    makeStrokePaint("#f6d395", 1, 0.18),
  );
  canvas.restore();

  canvas.drawRRect(arenaRRect, makeStrokePaint(DICE_STAGE_PALETTE.goldAccent, 2, 0.45));

  cachedStaticPicture = recorder.finishRecordingAsPicture();
  return cachedStaticPicture;
}

export function createDiceDynamicFramePicture(state: DiceStageDynamicDrawState): SkPicture {
  "worklet";
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(
    Skia.XYWHRect(0, 0, DICE_CANVAS_WIDTH, DICE_CANVAS_HEIGHT),
  );

  if (state.isPinzoroResult) {
    drawGlowSkia(
      canvas,
      DICE_STAGE_LAYOUT.bowl.centerX,
      DICE_STAGE_LAYOUT.bowl.rimY + 20,
      250,
      180,
      "#facc15",
      0.22,
      0,
      BlendMode.Plus,
    );
  } else if (state.isShonbenResult) {
    drawGlowSkia(
      canvas,
      DICE_STAGE_LAYOUT.bowl.centerX,
      DICE_STAGE_LAYOUT.bowl.rimY + 20,
      250,
      180,
      DICE_STAGE_PALETTE.shonbenGlow,
      0.16,
      0,
      BlendMode.Plus,
    );
  }

  drawBowlBackInteriorSkia(canvas, state.bowlShakeX);

  canvas.save();
  canvas.clipPath(buildBowlInnerCavityPath(state.bowlShakeX), ClipOp.Intersect, true);
  for (let i = 0; i < 3; i += 1) {
    const pose = state.dice[i as 0 | 1 | 2];
    if (!pose.isOutsideBowl) {
      drawDieShadowSkia(canvas, pose);
    }
  }
  canvas.restore();

  for (let i = 0; i < 3; i += 1) {
    const pose = state.dice[i as 0 | 1 | 2];
    if (!pose.isOutsideBowl) {
      drawSingleDieSkia(canvas, pose);
    }
  }

  drawBowlFrontRimAndWallsSkia(
    canvas,
    state.bowlShakeX,
    state.isShonbenResult,
    state.isPinzoroResult,
  );

  drawSpillArcAndRimSparkSkia(
    canvas,
    state.bowlShakeX,
    state.spillDirection,
    state.spillArcVisible,
    state.rimImpactProgress,
  );

  for (let i = 0; i < 3; i += 1) {
    const pose = state.dice[i as 0 | 1 | 2];
    if (pose.isOutsideBowl) {
      drawDieShadowSkia(canvas, pose);
      drawSingleDieSkia(canvas, pose);
    }
  }

  return recorder.finishRecordingAsPicture();
}
