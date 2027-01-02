import { type SkCanvas, Skia } from "@shopify/react-native-skia";
import {
  createLinearShader,
  createRadialShader,
  makeFillPaint,
  makeStrokePaint,
} from "@/components/casino/skiaPrimitives";
import type { DicePose } from "@/domain/games/chinchiro/diceMotion";
import { DICE_DIE_SIZE_PX } from "@/domain/games/chinchiro/diceMotion.data";
import type { DieValue } from "@/domain/games/chinchiro/rules";
import { DICE_STAGE_PALETTE } from "@/features/games/chinchiro/renderers/dice/diceVisuals.data";
import { DIE_PIP_COORDS } from "@/features/games/chinchiro/renderers/slot/slotVisuals.data";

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

export function drawDieShadowSkia(canvas: SkCanvas, pose: DicePose): void {
  "worklet";
  if (pose.shadowAlpha <= 0.01) return;
  const size = DICE_DIE_SIZE_PX * pose.shadowScale;
  const half = size * 0.5;
  const radius = size * 0.24;

  canvas.save();
  canvas.translate(pose.shadowX, pose.shadowY);
  canvas.rotate(pose.rotationDeg, 0, 0);

  const outerHalf = half + 5;
  const outerRRect = Skia.RRectXY(
    Skia.XYWHRect(-outerHalf, -outerHalf, outerHalf * 2, outerHalf * 2),
    radius + 5,
    radius + 5,
  );
  canvas.drawRRect(outerRRect, makeFillPaint("#050103", pose.shadowAlpha * 0.42));

  const coreRRect = Skia.RRectXY(Skia.XYWHRect(-half, -half, size, size), radius, radius);
  canvas.drawRRect(coreRRect, makeFillPaint("#050103", pose.shadowAlpha * 0.78));

  canvas.restore();
}

export function drawSingleDieSkia(canvas: SkCanvas, pose: DicePose): void {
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
      makeStrokePaint(DICE_STAGE_PALETTE.shonbenAccent, 4.5, pose.alpha * 0.92),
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
  canvas.drawRRect(rrect, makeStrokePaint("#ffffff", 1.8, pose.alpha * 0.85));

  if (pose.z > 4) {
    const liftGlowAlpha = Math.min(0.24, (pose.z / 220) * 0.24) * pose.alpha;
    canvas.drawRRect(rrect, makeFillPaint("#ffffff", liftGlowAlpha));
  }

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
