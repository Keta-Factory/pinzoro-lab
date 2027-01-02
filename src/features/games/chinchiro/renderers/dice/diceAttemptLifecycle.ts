import type { OfflineDiceRollResult } from "@/domain/games/chinchiro/diceRules";
import {
  formatCasualHandLabel,
  formatHandLabel,
  getHandAccentColor,
} from "@/features/games/chinchiro/handLabel";

export type DiceRendererUiPhase = "idle" | "throw_cutin" | "rolling" | "settled";

export interface DiceStageBannerViewModel {
  readonly eyebrow: string;
  readonly headline: string;
  readonly accentColor: string;
  readonly isAlert: boolean;
}

export function canStartDiceThrow(input: {
  readonly disabled: boolean;
  readonly isTurnBannerLocked: boolean;
  readonly phase: DiceRendererUiPhase;
  readonly rollAttemptKey: string | undefined;
  readonly lastCommittedAttemptKey: string | null;
}): boolean {
  if (input.disabled || input.isTurnBannerLocked) return false;
  if (input.phase === "throw_cutin" || input.phase === "rolling") return false;
  if (
    input.rollAttemptKey !== undefined &&
    input.rollAttemptKey === input.lastCommittedAttemptKey
  ) {
    return false;
  }
  return true;
}

export function canCommitDiceThrow(input: {
  readonly disabled: boolean;
  readonly capturedAttemptKey: string | null;
  readonly currentAttemptKey: string | undefined;
  readonly lastCommittedAttemptKey: string | null;
}): boolean {
  if (input.disabled) return false;
  if (input.capturedAttemptKey !== null) {
    if (input.currentAttemptKey !== input.capturedAttemptKey) return false;
    if (input.lastCommittedAttemptKey === input.capturedAttemptKey) return false;
  }
  return true;
}

export function shouldResetDiceRendererOnAttemptChange(input: {
  readonly disabled: boolean;
  readonly rollAttemptKey: string | undefined;
  readonly inFlightAttemptKey: string | null;
  readonly phase: DiceRendererUiPhase;
}): boolean {
  if (input.phase !== "throw_cutin" && input.phase !== "rolling") {
    return false;
  }
  if (input.disabled) return true;
  if (input.inFlightAttemptKey !== null && input.rollAttemptKey !== input.inFlightAttemptKey) {
    return true;
  }
  return false;
}

function resolveSettledHandEyebrow(input: {
  readonly handKind: OfflineDiceRollResult["hand"]["kind"];
  readonly disabled: boolean;
  readonly remainingRolls: number | undefined;
}): string {
  if (input.handKind === "PINZORO") return "ROYAL PINZORO";
  if (
    input.handKind === "MENASHI" &&
    !input.disabled &&
    input.remainingRolls !== undefined &&
    input.remainingRolls > 0
  ) {
    return `RE-ROLL · 残り${input.remainingRolls}回`;
  }
  return "CONFIRMED HAND";
}

export function formatDiceStageBanner(input: {
  readonly phase: DiceRendererUiPhase;
  readonly settledResult: OfflineDiceRollResult | null;
  readonly disabled: boolean;
  readonly isTurnBannerLocked?: boolean;
  readonly hideMultipliers: boolean;
  readonly remainingRolls: number | undefined;
}): DiceStageBannerViewModel {
  if (input.phase === "throw_cutin") {
    return {
      eyebrow: "DICE THROW",
      headline: "丼へ振り込む！",
      accentColor: "#F6D395",
      isAlert: false,
    };
  }
  if (input.phase === "rolling") {
    return {
      eyebrow: "ROLLING",
      headline: "サイコロ回転中...",
      accentColor: "#FFE6AE",
      isAlert: false,
    };
  }
  if (input.phase === "settled" && input.settledResult !== null) {
    const { hand, isShonben } = input.settledResult;
    const label = input.hideMultipliers ? formatCasualHandLabel(hand) : formatHandLabel(hand);
    if (isShonben) {
      return {
        eyebrow: "OUT OF BOWL · 即確定",
        headline: `${label}（丼からこぼれ）`,
        accentColor: "#FF4D6D",
        isAlert: true,
      };
    }
    return {
      eyebrow: resolveSettledHandEyebrow({
        handKind: hand.kind,
        disabled: input.disabled,
        remainingRolls: input.remainingRolls,
      }),
      headline: label,
      accentColor: getHandAccentColor(hand),
      isAlert: hand.kind === "HIFUMI",
    };
  }
  if (input.disabled) {
    return {
      eyebrow: "CHINCHIRO BOWL",
      headline: input.hideMultipliers ? "対局終了" : "精算完了",
      accentColor: "#C7B8B2",
      isAlert: false,
    };
  }
  if (input.isTurnBannerLocked) {
    return {
      eyebrow: "NEXT TURN",
      headline: "手番を確認してください",
      accentColor: "#F6D395",
      isAlert: false,
    };
  }
  const sub =
    input.remainingRolls !== undefined
      ? `残り${input.remainingRolls}回 ・ 3つ同時に振る`
      : "1投勝負 ・ 3つ同時に振る";
  return {
    eyebrow: sub,
    headline: "丼へサイコロを振ろう",
    accentColor: "#F6D395",
    isAlert: false,
  };
}

export function formatDiceFinalAnnouncement(
  result: OfflineDiceRollResult | null,
  hideMultipliers: boolean,
): string {
  if (result === null) return "";
  if (result.isShonben) {
    return "確定結果：ションベン（丼からこぼれました）";
  }
  const label = hideMultipliers ? formatCasualHandLabel(result.hand) : formatHandLabel(result.hand);
  return `確定結果：${label}`;
}
