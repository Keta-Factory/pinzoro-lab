import { describe, expect, it } from "vitest";
import {
  createInitialSlotSpinState,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";
import { createCasualChinchiroTurnBannerDescriptor } from "@/domain/games/chinchiro/turnBanner";
import {
  formatFinalHandAnnouncement,
  resolveSlotMarqueePresentation,
  resolveSlotTopPillMeta,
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

  it("hideMultipliers=true のときはマーキー見出し・HIFUMI表記・確定読み上げから倍率を除外する", () => {
    const runPredetermined = (
      dice: readonly [1 | 2 | 3 | 4 | 5 | 6, 1 | 2 | 3 | 4 | 5 | 6, 1 | 2 | 3 | 4 | 5 | 6],
    ) => {
      const noFreezeRng = () => 0.99;
      let state = transitionSlotSpin(
        createInitialSlotSpinState(),
        { type: "SPIN_START", predeterminedDice: dice },
        { allowVita: false, presentationFrequency: "normal" },
        noFreezeRng,
        noFreezeRng,
      ).state;
      for (const reelIndex of [0, 1, 2] as const) {
        state = transitionSlotSpin(
          state,
          { type: "REEL_STOP", reelIndex },
          { allowVita: false, presentationFrequency: "normal" },
          noFreezeRng,
          noFreezeRng,
        ).state;
      }
      return state;
    };

    const shigoro = runPredetermined([4, 5, 6]);
    const hifumi = runPredetermined([1, 2, 3]);
    const pinzoro = runPredetermined([1, 1, 1]);

    expect(resolveSlotMarqueePresentation(shigoro, false, true, false, true).headline).toBe(
      "SHIGORO",
    );
    expect(resolveSlotMarqueePresentation(hifumi, false, true, false, true)).toMatchObject({
      mode: "result",
      eyebrow: "✦ HIFUMI ✦",
      headline: "HIFUMI",
    });
    expect(resolveSlotMarqueePresentation(pinzoro, false, true, false, true)).toMatchObject({
      mode: "result",
      eyebrow: "✦ ROYAL PINZORO ✦",
      headline: "PINZORO",
    });
    expect(resolveSlotMarqueePresentation(pinzoro, false, true, false, false)).toMatchObject({
      mode: "pinzoro",
      headline: "×5",
    });
    expect(formatFinalHandAnnouncement(shigoro, true, true)).toBe("確定結果：シゴロ");
    expect(formatFinalHandAnnouncement(hifumi, true, true)).toBe("確定結果：ヒフミ");
    expect(formatFinalHandAnnouncement(pinzoro, true, true)).toBe("確定結果：ピンゾロ");
    expect(formatFinalHandAnnouncement(shigoro, true, false)).toBe("確定結果：シゴロ（2倍）");

    const seqTenpai = [0.05, 0.05, 0.2, 0.99];
    let tIdx = 0;
    let tenpaiState = transitionSlotSpin(
      createInitialSlotSpinState(),
      { type: "SPIN_START" },
      { allowVita: false, presentationFrequency: "normal" },
      () => seqTenpai[tIdx++] ?? 0.99,
      () => 0.99,
    ).state;
    tenpaiState = transitionSlotSpin(
      tenpaiState,
      { type: "REEL_STOP", reelIndex: 0 },
      { allowVita: false, presentationFrequency: "normal" },
    ).state;
    tenpaiState = transitionSlotSpin(
      tenpaiState,
      { type: "REEL_STOP", reelIndex: 1 },
      { allowVita: false, presentationFrequency: "normal" },
    ).state;
    expect(resolveSlotMarqueePresentation(tenpaiState, false, false, false, true)).toMatchObject({
      mode: "tenpai",
      headline: "PINZORO",
    });
  });

  it("resolveSlotTopPillMeta はお気軽モードの role: null と roleLabel を親扱いせず返す", () => {
    const banner = createCasualChinchiroTurnBannerDescriptor({
      matchNumber: 1,
      turnSequence: 0,
      activePlayer: { id: "local-1", displayName: "PLAYER 1", seatOrder: 0 },
      roleLabel: "先手",
      immediate: true,
    });
    const meta = resolveSlotTopPillMeta(banner, "PLAYER 1", undefined, undefined);
    expect(meta.isParent).toBe(false);
    expect(meta.role).toBeNull();
    expect(meta.roleLabel).toBe("先手");
    expect(meta.text).toBe("PLAYER 1");
    expect(meta.hasTopPill).toBe(true);
  });
});
