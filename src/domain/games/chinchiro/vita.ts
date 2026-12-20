import { DEFAULT_VITA_MS_PER_FACE } from "@/domain/games/chinchiro/cutin.data";
import {
  VITA_FREQUENCY_META,
  type VitaFrequencyPreset,
} from "@/domain/games/chinchiro/gameSettings.data";
import type { ReachType, Rng } from "@/domain/games/chinchiro/probability";
import type { ChinchiroHand, DieValue } from "@/domain/games/chinchiro/rules";
import {
  VITA_MS_PER_FACE_BY_HAND,
  type VitaEligibleHandKind,
  type VitaRuleMode,
} from "@/domain/games/chinchiro/vita.data";

export interface VitaTargetSpec {
  readonly mode: VitaRuleMode;
  readonly faces: readonly DieValue[];
  readonly reach: ReachType;
}

export interface VitaOutcome {
  readonly finalFace: DieValue;
  readonly missed: boolean;
}

function isVitaEligibleKind(kind: ChinchiroHand["kind"]): kind is VitaEligibleHandKind {
  return kind === "PINZORO" || kind === "ARASHI" || kind === "SHIGORO" || kind === "HIFUMI";
}

export function prevDieFace(face: DieValue): DieValue {
  return face === 1 ? 6 : ((face - 1) as DieValue);
}

export function nextDieFace(face: DieValue): DieValue {
  return face === 6 ? 1 : ((face + 1) as DieValue);
}

export function oppositeDieFace(face: DieValue): DieValue {
  return (((face - 1 + 3) % 6) + 1) as DieValue;
}

export function getVitaTriggerRate(
  hand: ChinchiroHand,
  vitaFrequency: VitaFrequencyPreset = "normal",
): number {
  return isVitaEligibleKind(hand.kind) ? VITA_FREQUENCY_META[vitaFrequency].rates[hand.kind] : 0;
}

export function resolveVitaMsPerFace(hand: ChinchiroHand): number {
  return isVitaEligibleKind(hand.kind)
    ? VITA_MS_PER_FACE_BY_HAND[hand.kind]
    : DEFAULT_VITA_MS_PER_FACE;
}

export function rollPlannedVita(
  internalHand: ChinchiroHand,
  allowVita: boolean,
  freezePlanned: boolean,
  rng: Rng = Math.random,
  vitaFrequency: VitaFrequencyPreset = "normal",
): boolean {
  if (!allowVita || freezePlanned) return false;
  const rate = getVitaTriggerRate(internalHand, vitaFrequency);
  if (rate <= 0) return false;
  if (rate >= 1) return true;
  return rng() < rate;
}

export function buildVitaTargetForInternalRoll(
  internalHand: ChinchiroHand,
  targetFace: DieValue,
): VitaTargetSpec | null {
  switch (internalHand.kind) {
    case "PINZORO":
      return { mode: "hit", faces: [1], reach: "PINZORO" };
    case "ARASHI":
      return { mode: "hit", faces: [targetFace], reach: "ARASHI" };
    case "SHIGORO":
      return {
        mode: "hit",
        faces: [prevDieFace(targetFace), targetFace, nextDieFace(targetFace)],
        reach: "SHIGORO",
      };
    case "HIFUMI":
      return {
        mode: "avoid",
        faces: [prevDieFace(targetFace), targetFace, nextDieFace(targetFace)],
        reach: "HIFUMI",
      };
    default:
      return null;
  }
}

export function evaluateVitaMissed(target: VitaTargetSpec, actualFace: DieValue): boolean {
  return target.mode === "avoid"
    ? target.faces.includes(actualFace)
    : !target.faces.includes(actualFace);
}

export function resolveVitaOutcome(
  internalHand: ChinchiroHand,
  targetFace: DieValue,
  observedFace: DieValue | undefined,
): VitaOutcome {
  const pressed = observedFace ?? targetFace;
  switch (internalHand.kind) {
    case "PINZORO":
    case "ARASHI": {
      if (pressed === targetFace) {
        return { finalFace: targetFace, missed: false };
      }
      return { finalFace: prevDieFace(targetFace), missed: true };
    }
    case "SHIGORO": {
      const hitWindow = [prevDieFace(targetFace), targetFace, nextDieFace(targetFace)];
      if (hitWindow.includes(pressed)) {
        return { finalFace: targetFace, missed: false };
      }
      return { finalFace: oppositeDieFace(targetFace), missed: true };
    }
    case "HIFUMI": {
      const dangerWindow = [prevDieFace(targetFace), targetFace, nextDieFace(targetFace)];
      if (dangerWindow.includes(pressed)) {
        return { finalFace: targetFace, missed: true };
      }
      return { finalFace: pressed, missed: false };
    }
    default:
      return { finalFace: targetFace, missed: false };
  }
}
