import { describe, expect, it } from "vitest";
import {
  createInitialSlotSpinState,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";
import {
  resolveSlotMarqueePresentation,
  shouldPlayTenpaiFeedback,
  shouldSuppressSlotDecorative,
} from "@/features/games/chinchiro/renderers/slot/slotMarqueeViewModel";

describe("slot marquee and decorative suppression for presentationFrequency", () => {
  it("演出なしモードの回転中はテンパイ装飾を抑止しつつビタ押し案内と確定結果表示は維持する", () => {
    const seqNoVita = [0.05, 0.05, 0.2, 0.99];
    let idx = 0;
    const started = transitionSlotSpin(
      createInitialSlotSpinState(),
      { type: "SPIN_START" },
      { allowVita: false, presentationFrequency: "none" },
      () => seqNoVita[idx++] ?? 0.99,
    ).state;
    const afterFirst = transitionSlotSpin(
      started,
      { type: "REEL_STOP", reelIndex: 0 },
      { allowVita: false, presentationFrequency: "none" },
    ).state;
    const afterSecond = transitionSlotSpin(
      afterFirst,
      { type: "REEL_STOP", reelIndex: 1 },
      { allowVita: false, presentationFrequency: "none" },
    ).state;

    expect(shouldSuppressSlotDecorative(afterSecond, "none")).toBe(true);
    expect(shouldSuppressSlotDecorative(afterSecond, "high")).toBe(true);
    expect(shouldPlayTenpaiFeedback(afterFirst, afterSecond, false)).toBe(false);
    expect(resolveSlotMarqueePresentation(afterSecond, false, false, true).mode).toBe("signature");
    expect(resolveSlotMarqueePresentation(afterSecond, false, false, false).mode).toBe("tenpai");

    const completed = transitionSlotSpin(
      afterSecond,
      { type: "REEL_STOP", reelIndex: 2 },
      { allowVita: false, presentationFrequency: "none" },
    ).state;
    expect(resolveSlotMarqueePresentation(completed, false, true, true).mode).toBe("result");

    const seqVita = [0.05, 0.05, 0.05, 0.99, 0.1];
    let vIdx = 0;
    const vitaStart = transitionSlotSpin(
      createInitialSlotSpinState(),
      { type: "SPIN_START" },
      { allowVita: true, presentationFrequency: "none" },
      () => seqVita[vIdx++] ?? 0.99,
    ).state;
    const vitaFirst = transitionSlotSpin(
      vitaStart,
      { type: "REEL_STOP", reelIndex: 0 },
      { allowVita: true, presentationFrequency: "none" },
    ).state;
    const vitaSecond = transitionSlotSpin(
      vitaFirst,
      { type: "REEL_STOP", reelIndex: 1 },
      { allowVita: true, presentationFrequency: "none" },
    ).state;
    expect(vitaSecond.vita.active).toBe(true);
    expect(resolveSlotMarqueePresentation(vitaSecond, false, false, true).mode).toBe("vita");
  });

  it("通常モードで開始したスピンは途中で演出なしへ切り替えても当該スピン中は装飾抑制せず次スピンから適用する", () => {
    const seq = [0.05, 0.05, 0.2, 0.99];
    let idx = 0;
    const started = transitionSlotSpin(
      createInitialSlotSpinState(),
      { type: "SPIN_START" },
      { allowVita: false, presentationFrequency: "normal" },
      () => seq[idx++] ?? 0.99,
      () => 0.01,
    ).state;
    const afterFirst = transitionSlotSpin(
      started,
      { type: "REEL_STOP", reelIndex: 0 },
      { allowVita: false, presentationFrequency: "none" },
    ).state;
    const afterSecond = transitionSlotSpin(
      afterFirst,
      { type: "REEL_STOP", reelIndex: 1 },
      { allowVita: false, presentationFrequency: "none" },
    ).state;

    expect(shouldSuppressSlotDecorative(afterSecond, "none")).toBe(false);
    expect(shouldPlayTenpaiFeedback(afterFirst, afterSecond, false)).toBe(true);
    expect(shouldSuppressSlotDecorative(createInitialSlotSpinState(), "none")).toBe(true);
  });
});
