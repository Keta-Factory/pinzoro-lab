import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { ChinchiroHand } from "@/domain/games/chinchiro/rules";
import { detectTenpaiPair } from "@/domain/games/chinchiro/slotMotion";
import type { SlotSpinState } from "@/domain/games/chinchiro/slotSession";
import type { TurnBannerDescriptor } from "@/domain/games/chinchiro/turnBanner";
import { resolvePlayerColorBySeatIndex } from "@/domain/session/playerColors";
import { formatHandLabel } from "@/features/games/chinchiro/handLabel";
import type { MarqueeDisplayMode } from "@/features/games/chinchiro/renderers/slot/drawSlotCabinetSkia";

export interface SlotMarqueePresentation {
  readonly mode: MarqueeDisplayMode;
  readonly eyebrow: string;
  readonly headline: string;
  readonly microLabel: string;
}

function formatHandMultiplierHeadline(hand: ChinchiroHand): string {
  switch (hand.kind) {
    case "PINZORO":
      return "×5";
    case "ARASHI":
      return "×3";
    case "SHIGORO":
      return "×2";
    case "POINT":
      return "×1";
    case "HIFUMI":
      return "−2";
    case "MENASHI":
      return "—";
  }
}

function formatHandEyebrow(hand: ChinchiroHand): string {
  switch (hand.kind) {
    case "PINZORO":
      return "✦ ROYAL PINZORO ✦";
    case "ARASHI":
      return `✦ ARASHI · TRIPLE ${hand.value} ✦`;
    case "SHIGORO":
      return "✦ SHIGORO · 4-5-6 ✦";
    case "POINT":
      return `✦ POINT ${hand.value} ✦`;
    case "HIFUMI":
      return "✦ HIFUMI · DOUBLE LOSS ✦";
    case "MENASHI":
      return "✦ NO HAND ✦";
  }
}

function resolveCompletedMarquee(hand: ChinchiroHand, disabled: boolean): SlotMarqueePresentation {
  const microLabel = disabled ? "ROYAL SALON" : "◀ LEVER ON";
  const headline = formatHandMultiplierHeadline(hand);
  if (hand.kind === "PINZORO") {
    return { mode: "pinzoro", eyebrow: "✦ ROYAL PINZORO ✦", headline, microLabel };
  }
  return { mode: "result", eyebrow: formatHandEyebrow(hand), headline, microLabel };
}

function resolveVitaHeadline(isAvoid: boolean, expectedMultiplier: 5 | 3 | null): string {
  if (expectedMultiplier !== null) return `×${expectedMultiplier}`;
  return isAvoid ? "AVOID −2" : "JEWEL TIMING";
}

function resolveSpinningMarquee(
  state: SlotSpinState,
  suppressDecorative: boolean,
): SlotMarqueePresentation {
  const tenpai = detectTenpaiPair(state.stoppedReels);
  if (state.vita.active) {
    const isAvoid = state.vita.target?.mode === "avoid";
    return {
      mode: "vita",
      eyebrow: isAvoid ? "✦ AVOID HIFUMI ✦" : "✦ VITA CHANCE ✦",
      headline: resolveVitaHeadline(isAvoid, tenpai?.expectedMultiplier ?? null),
      microLabel: "◈ VITA ZONE ACTIVE",
    };
  }
  if (!suppressDecorative && tenpai !== null) {
    return {
      mode: "tenpai",
      eyebrow: tenpai.reach === "PINZORO" ? "✦ ROYAL LOCK ✦" : "✦ HAND LOCKED ✦",
      headline: `×${tenpai.expectedMultiplier}`,
      microLabel: "✦ PAIR LOCKED",
    };
  }
  return {
    mode: "signature",
    eyebrow: "✦ ROYAL SALON ✦",
    headline: "",
    microLabel: "ROYAL SLOT · FREE STOP",
  };
}

export function resolveSlotMarqueePresentation(
  state: SlotSpinState,
  disabled: boolean,
  isResultCommitted = true,
  suppressDecorative = false,
): SlotMarqueePresentation {
  if (isResultCommitted && state.phase === "completed" && state.finalHand !== null) {
    return resolveCompletedMarquee(state.finalHand, disabled);
  }
  if (state.phase === "spinning") {
    return resolveSpinningMarquee(state, suppressDecorative);
  }
  return {
    mode: "signature",
    eyebrow: disabled ? "✦ ROYAL SALON ✦" : "✦ PULL THE LEVER ✦",
    headline: "",
    microLabel: disabled ? "ROYAL SALON" : "◀ LEVER ON",
  };
}

export function shouldSuppressSlotDecorative(
  spinState: SlotSpinState,
  configuredFrequency: PresentationFrequency,
): boolean {
  const activeFrequency =
    spinState.phase === "spinning"
      ? (spinState.presentationPlan?.frequency ?? configuredFrequency)
      : configuredFrequency;
  return activeFrequency === "none";
}

export function shouldPlayTenpaiFeedback(
  prevState: SlotSpinState,
  nextState: SlotSpinState,
  wasFreezeAutoStop: boolean,
): boolean {
  if (wasFreezeAutoStop || nextState.vita.active) return false;
  if (nextState.presentationPlan?.frequency === "none") return false;
  const hadTenpai = detectTenpaiPair(prevState.stoppedReels) !== null;
  const hasTenpaiNow = detectTenpaiPair(nextState.stoppedReels) !== null;
  return !hadTenpai && hasTenpaiNow;
}

function formatSlotTopPillText(
  playerName: string | undefined,
  remainingRolls: number | undefined,
  tableLabel: string | undefined,
): string {
  const parts: string[] = [];
  if (tableLabel) parts.push(tableLabel);
  if (playerName) parts.push(playerName);
  if (remainingRolls !== undefined) parts.push(`残り${remainingRolls}回`);
  return parts.join("  ·  ");
}

export function resolveSlotTopPillMeta(
  turnBanner: TurnBannerDescriptor | null | undefined,
  playerName: string | undefined,
  remainingRolls: number | undefined,
  tableLabel: string | undefined,
) {
  const playerColor = turnBanner ? resolvePlayerColorBySeatIndex(turnBanner.seatOrder) : null;
  const text = formatSlotTopPillText(
    playerName,
    remainingRolls,
    playerColor ? undefined : tableLabel,
  );
  return {
    playerColor,
    isParent: turnBanner?.role === "parent",
    text,
    hasTopPill: text.length > 0 || playerColor !== null,
  };
}

export function formatFinalHandAnnouncement(
  spinState: SlotSpinState,
  isResultCommitted: boolean,
): string {
  return isResultCommitted && spinState.phase === "completed" && spinState.finalHand !== null
    ? `確定結果：${formatHandLabel(spinState.finalHand)}`
    : "";
}
