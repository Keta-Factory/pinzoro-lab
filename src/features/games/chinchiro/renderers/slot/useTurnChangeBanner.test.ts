import { describe, expect, it } from "vitest";
import type { TurnBannerDescriptor } from "@/domain/games/chinchiro/turnBanner";
import { resolveEffectiveTurnBannerOverlay } from "@/features/games/chinchiro/renderers/slot/useTurnChangeBanner";

const SAMPLE_BANNER: TurnBannerDescriptor = {
  turnKey: "1:PARENT_TURN:parent-1",
  playerId: "parent-1",
  displayName: "PLAYER 1",
  role: "parent",
  seatOrder: 0,
  confirmedHands: [
    {
      playerId: "child-1",
      displayName: "PLAYER 2",
      handLabel: "目なし",
      accentColor: "#9CA3AF",
    },
  ],
  immediate: false,
};

function makeCtrl(overrides: {
  visibleDescriptor?: TurnBannerDescriptor | null;
  isDismissable?: boolean;
  isDismissedForCurrentTurn?: boolean;
  isInputLocked?: boolean;
}) {
  return {
    visibleDescriptor: overrides.visibleDescriptor ?? null,
    isDismissable: overrides.isDismissable ?? false,
    isDismissedForCurrentTurn: overrides.isDismissedForCurrentTurn ?? false,
    isInputLocked: overrides.isInputLocked ?? false,
    handleTap: () => undefined,
  };
}

describe("resolveEffectiveTurnBannerOverlay", () => {
  it("演出ビジー中はオンライン全員タップ待機でもバナー早出しを抑止し入力ロックを維持する", () => {
    const result = resolveEffectiveTurnBannerOverlay({
      turnBanner: SAMPLE_BANNER,
      turnBannerGuideText: "TAP TO START",
      turnBannerWaitingForOthers: true,
      turnBannerWaitingGuideText: "他の参加者の確認待ち (1/3)",
      isPresentationBusy: true,
      ctrl: makeCtrl({
        visibleDescriptor: null,
        isDismissedForCurrentTurn: true,
        isInputLocked: false,
      }),
    });

    expect(result.banner).toBeNull();
    expect(result.isInputLocked).toBe(true);
    expect(result.isDismissable).toBe(false);
  });

  it("本人確認表示中は通常ガイドとタップ可否を優先し、確認済みかつ他者待機中は待機ガイドでタップ不可表示を保つ", () => {
    const visibleResult = resolveEffectiveTurnBannerOverlay({
      turnBanner: SAMPLE_BANNER,
      turnBannerGuideText: "TAP TO START",
      turnBannerWaitingForOthers: true,
      turnBannerWaitingGuideText: "他の参加者の確認待ち (1/3)",
      isPresentationBusy: false,
      ctrl: makeCtrl({
        visibleDescriptor: SAMPLE_BANNER,
        isDismissable: true,
        isDismissedForCurrentTurn: false,
        isInputLocked: true,
      }),
    });

    expect(visibleResult).toEqual({
      isInputLocked: true,
      banner: SAMPLE_BANNER,
      isDismissable: true,
      guideText: "TAP TO START",
    });

    const waitingResult = resolveEffectiveTurnBannerOverlay({
      turnBanner: SAMPLE_BANNER,
      turnBannerGuideText: "TAP TO START",
      turnBannerWaitingForOthers: true,
      turnBannerWaitingGuideText: "他の参加者の確認待ち (1/3)",
      isPresentationBusy: false,
      ctrl: makeCtrl({
        visibleDescriptor: null,
        isDismissable: false,
        isDismissedForCurrentTurn: true,
        isInputLocked: false,
      }),
    });

    expect(waitingResult).toEqual({
      isInputLocked: true,
      banner: SAMPLE_BANNER,
      isDismissable: false,
      guideText: "他の参加者の確認待ち (1/3)",
    });

    const fallbackGuideResult = resolveEffectiveTurnBannerOverlay({
      turnBanner: SAMPLE_BANNER,
      turnBannerGuideText: "TAP TO CONFIRM",
      turnBannerWaitingForOthers: true,
      turnBannerWaitingGuideText: undefined,
      isPresentationBusy: false,
      ctrl: makeCtrl({
        visibleDescriptor: null,
        isDismissable: false,
        isDismissedForCurrentTurn: true,
        isInputLocked: false,
      }),
    });

    expect(fallbackGuideResult.guideText).toBe("TAP TO CONFIRM");
  });

  it("turnBannerがnullまたはundefinedのときは待機フラグがtrueでも入力ロックやバナー表示を行わない", () => {
    for (const turnBanner of [null, undefined] as const) {
      const result = resolveEffectiveTurnBannerOverlay({
        turnBanner,
        turnBannerGuideText: "TAP TO START",
        turnBannerWaitingForOthers: true,
        turnBannerWaitingGuideText: "他の参加者の確認待ち (1/3)",
        isPresentationBusy: false,
        ctrl: makeCtrl({
          visibleDescriptor: null,
          isDismissedForCurrentTurn: true,
          isInputLocked: false,
        }),
      });

      expect(result.isInputLocked).toBe(false);
      expect(result.banner).toBeNull();
      expect(result.isDismissable).toBe(false);
    }
  });
});
