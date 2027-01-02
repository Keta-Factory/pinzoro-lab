import { describe, expect, it } from "vitest";
import {
  drawOfflineDiceRoll,
  type OfflineDiceRollResult,
} from "@/domain/games/chinchiro/diceRules";
import {
  canCommitDiceThrow,
  canStartDiceThrow,
  formatDiceFinalAnnouncement,
  formatDiceStageBanner,
  shouldResetDiceRendererOnAttemptChange,
} from "@/features/games/chinchiro/renderers/dice/diceAttemptLifecycle";

function createShonbenResult(): OfflineDiceRollResult {
  return drawOfflineDiceRoll({ shonbenRatePercent: 100 }, () => 0);
}

function createPinzoroResult(): OfflineDiceRollResult {
  return drawOfflineDiceRoll(
    {
      handRates: {
        mode: "custom",
        rates: { arashi: 0, pinzoro: 100, hifumi: 0, shigoro: 0 },
      },
      shonbenRatePercent: 0,
    },
    () => 0,
  );
}

describe("diceAttemptLifecycle", () => {
  it("手番バナーロック中・アニメ中・同一rollAttemptKey確定済みでは開始できない", () => {
    expect(
      canStartDiceThrow({
        disabled: false,
        isTurnBannerLocked: false,
        phase: "idle",
        rollAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: null,
      }),
    ).toBe(true);

    expect(
      canStartDiceThrow({
        disabled: true,
        isTurnBannerLocked: false,
        phase: "idle",
        rollAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: null,
      }),
    ).toBe(false);

    expect(
      canStartDiceThrow({
        disabled: false,
        isTurnBannerLocked: true,
        phase: "idle",
        rollAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: null,
      }),
    ).toBe(false);

    expect(
      canStartDiceThrow({
        disabled: false,
        isTurnBannerLocked: false,
        phase: "throw_cutin",
        rollAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: null,
      }),
    ).toBe(false);

    expect(
      canStartDiceThrow({
        disabled: false,
        isTurnBannerLocked: false,
        phase: "rolling",
        rollAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: null,
      }),
    ).toBe(false);

    expect(
      canStartDiceThrow({
        disabled: false,
        isTurnBannerLocked: false,
        phase: "settled",
        rollAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: "r1:p1:0",
      }),
    ).toBe(false);

    expect(
      canStartDiceThrow({
        disabled: false,
        isTurnBannerLocked: false,
        phase: "settled",
        rollAttemptKey: "r1:p1:1",
        lastCommittedAttemptKey: "r1:p1:0",
      }),
    ).toBe(true);
  });

  it("確定時にdisabled・手番キー変化・二重確定を防ぎ、一致時のみ通す", () => {
    expect(
      canCommitDiceThrow({
        disabled: false,
        capturedAttemptKey: "r1:p1:0",
        currentAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: null,
      }),
    ).toBe(true);

    expect(
      canCommitDiceThrow({
        disabled: true,
        capturedAttemptKey: "r1:p1:0",
        currentAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: null,
      }),
    ).toBe(false);

    expect(
      canCommitDiceThrow({
        disabled: false,
        capturedAttemptKey: "r1:p1:0",
        currentAttemptKey: "r1:p2:0",
        lastCommittedAttemptKey: null,
      }),
    ).toBe(false);

    expect(
      canCommitDiceThrow({
        disabled: false,
        capturedAttemptKey: "r1:p1:0",
        currentAttemptKey: "r1:p1:0",
        lastCommittedAttemptKey: "r1:p1:0",
      }),
    ).toBe(false);
  });

  it("投球中にdisabled化またはrollAttemptKey変化が起きた時だけリセットを要求する", () => {
    expect(
      shouldResetDiceRendererOnAttemptChange({
        disabled: true,
        rollAttemptKey: "r1:p1:0",
        inFlightAttemptKey: "r1:p1:0",
        phase: "rolling",
      }),
    ).toBe(true);

    expect(
      shouldResetDiceRendererOnAttemptChange({
        disabled: false,
        rollAttemptKey: "r1:p2:0",
        inFlightAttemptKey: "r1:p1:0",
        phase: "throw_cutin",
      }),
    ).toBe(true);

    expect(
      shouldResetDiceRendererOnAttemptChange({
        disabled: false,
        rollAttemptKey: "r1:p1:0",
        inFlightAttemptKey: "r1:p1:0",
        phase: "rolling",
      }),
    ).toBe(false);

    expect(
      shouldResetDiceRendererOnAttemptChange({
        disabled: false,
        rollAttemptKey: "r1:p2:0",
        inFlightAttemptKey: null,
        phase: "settled",
      }),
    ).toBe(false);
  });

  it("ションベン・ピンゾロ・待機時のステージバナーと読み上げ文を正しく返す", () => {
    const shonben = createShonbenResult();
    const shonbenBanner = formatDiceStageBanner({
      phase: "settled",
      settledResult: shonben,
      disabled: false,
      hideMultipliers: false,
      remainingRolls: 3,
    });
    expect(shonbenBanner.isAlert).toBe(true);
    expect(shonbenBanner.headline).toContain("ションベン");
    expect(formatDiceFinalAnnouncement(shonben, false)).toContain("ションベン");

    const pinzoro = createPinzoroResult();
    const standardBanner = formatDiceStageBanner({
      phase: "settled",
      settledResult: pinzoro,
      disabled: false,
      hideMultipliers: false,
      remainingRolls: 2,
    });
    const casualBanner = formatDiceStageBanner({
      phase: "settled",
      settledResult: pinzoro,
      disabled: false,
      hideMultipliers: true,
      remainingRolls: undefined,
    });
    expect(standardBanner.headline).toContain("5倍");
    expect(casualBanner.headline).not.toContain("5倍");
    expect(formatDiceFinalAnnouncement(pinzoro, true)).not.toContain("5倍");
    expect(formatDiceFinalAnnouncement(null, false)).toBe("");

    const idleBanner = formatDiceStageBanner({
      phase: "idle",
      settledResult: null,
      disabled: false,
      isTurnBannerLocked: false,
      hideMultipliers: false,
      remainingRolls: 3,
    });
    expect(idleBanner.eyebrow).toContain("残り3回");

    const lockedBanner = formatDiceStageBanner({
      phase: "idle",
      settledResult: null,
      disabled: false,
      isTurnBannerLocked: true,
      hideMultipliers: false,
      remainingRolls: 3,
    });
    expect(lockedBanner.headline).not.toBe("精算完了");
    expect(lockedBanner.eyebrow).toBe("NEXT TURN");

    const casualEndedBanner = formatDiceStageBanner({
      phase: "idle",
      settledResult: null,
      disabled: true,
      hideMultipliers: true,
      remainingRolls: undefined,
    });
    expect(casualEndedBanner.headline).toBe("対局終了");

    const menashiResult: OfflineDiceRollResult = {
      outcome: { kind: "dice", dice: [1, 2, 4] },
      hand: { kind: "MENASHI", rank: 0, multiplier: 1 },
      dice: [1, 2, 4],
      isShonben: false,
      spilledDieIndex: null,
    };
    const rerollBanner = formatDiceStageBanner({
      phase: "settled",
      settledResult: menashiResult,
      disabled: false,
      hideMultipliers: false,
      remainingRolls: 2,
    });
    expect(rerollBanner.eyebrow).toContain("残り2回");
  });
});
