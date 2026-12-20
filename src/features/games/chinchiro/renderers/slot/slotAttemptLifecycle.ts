import type { StoppedReels } from "@/domain/games/chinchiro/cutin";
import { FREEZE_RESPIN_MS_PER_FACE } from "@/domain/games/chinchiro/freeze.data";
import type { ReelIndex } from "@/domain/games/chinchiro/presentation";
import type { SlotSpinState } from "@/domain/games/chinchiro/slotSession";

export type SlotAttemptLifecycleAction = "keep" | "suspend_freeze" | "resume_freeze" | "reset";

export interface SlotAttemptLifecycleInput {
  readonly disabled: boolean;
  readonly rollAttemptKey: string | undefined;
  readonly inFlightAttemptKey: string | null;
  readonly spinState: SlotSpinState;
  readonly isResultCommitted: boolean;
  readonly isFreezeLocked: boolean;
  readonly isCommittingRoll?: boolean;
}

export interface FreezeResumePlan {
  readonly remainingReels: readonly ReelIndex[];
  readonly respinMsPerFace: number;
}

const ALL_REEL_INDICES: readonly ReelIndex[] = [0, 1, 2];
const RESUME_STOP_DELAYS_NORMAL_MS: readonly [number, number, number] = [280, 620, 960];
const RESUME_STOP_DELAYS_REDUCED_MS: readonly [number, number, number] = [160, 340, 520];

export function hasUncommittedSlotSpin(
  spinState: SlotSpinState,
  isResultCommitted: boolean,
): boolean {
  return spinState.phase === "spinning" || (spinState.phase === "completed" && !isResultCommitted);
}

function resolveDisabledSlotAction(input: SlotAttemptLifecycleInput): SlotAttemptLifecycleAction {
  const { rollAttemptKey, inFlightAttemptKey, spinState, isResultCommitted, isFreezeLocked } =
    input;
  if (!hasUncommittedSlotSpin(spinState, isResultCommitted)) {
    return "keep";
  }
  if (inFlightAttemptKey !== null && rollAttemptKey === inFlightAttemptKey) {
    return spinState.freeze.triggered || isFreezeLocked ? "suspend_freeze" : "keep";
  }
  return "reset";
}

export function resolveSlotAttemptLifecycleAction(
  input: SlotAttemptLifecycleInput,
): SlotAttemptLifecycleAction {
  const {
    disabled,
    rollAttemptKey,
    inFlightAttemptKey,
    spinState,
    isFreezeLocked,
    isCommittingRoll = false,
  } = input;

  if (isCommittingRoll && spinState.phase === "completed") {
    return "keep";
  }

  if (inFlightAttemptKey !== null && rollAttemptKey !== inFlightAttemptKey) {
    return "reset";
  }

  if (disabled) {
    return resolveDisabledSlotAction(input);
  }

  if (spinState.phase === "spinning" && spinState.freeze.triggered && !isFreezeLocked) {
    return "resume_freeze";
  }

  return "keep";
}

export function resolveRemainingFreezeReels(stoppedReels: StoppedReels): readonly ReelIndex[] {
  return ALL_REEL_INDICES.filter((index) => stoppedReels[index] === null);
}

export function resolveFreezeResumePlan(spinState: SlotSpinState): FreezeResumePlan {
  return {
    remainingReels: resolveRemainingFreezeReels(spinState.stoppedReels),
    respinMsPerFace: spinState.freeze.trigger?.respinMsPerFace ?? FREEZE_RESPIN_MS_PER_FACE,
  };
}

export function resolveFreezeResumeStopDelaysMs(
  remainingCount: number,
  reducedMotion: boolean,
): readonly number[] {
  const base = reducedMotion ? RESUME_STOP_DELAYS_REDUCED_MS : RESUME_STOP_DELAYS_NORMAL_MS;
  return base.slice(0, Math.max(0, Math.min(remainingCount, base.length)));
}

export function shouldUnlockAbortedVitaReel(
  spinState: SlotSpinState,
  reelIndex: ReelIndex,
  disabled: boolean,
  isFreezeLocked: boolean,
): boolean {
  if (!disabled && !isFreezeLocked && !spinState.freeze.triggered) return false;
  return spinState.phase === "spinning" && spinState.stoppedReels[reelIndex] === null;
}

export interface AuthoritativeRollGuardInput {
  readonly isMounted: boolean;
  readonly isLatestRequest: boolean;
  readonly disabled: boolean;
  readonly isFreezeLocked: boolean;
  readonly isTurnBannerLocked: boolean;
  readonly spinPhase: SlotSpinState["phase"];
  readonly expectedAttemptKey: string;
  readonly currentAttemptKey: string | undefined;
  readonly responseAttemptKey: string | null;
}

export function shouldAcceptAuthoritativeRollResult(input: AuthoritativeRollGuardInput): boolean {
  return (
    input.isMounted &&
    input.isLatestRequest &&
    !input.disabled &&
    !input.isFreezeLocked &&
    !input.isTurnBannerLocked &&
    input.spinPhase !== "spinning" &&
    input.currentAttemptKey === input.expectedAttemptKey &&
    input.responseAttemptKey === input.expectedAttemptKey
  );
}

export function shouldPlayCommittedWinSound(
  spinState: SlotSpinState,
  isResultCommitted: boolean,
): boolean {
  if (!isResultCommitted || spinState.phase !== "completed" || spinState.finalHand === null) {
    return false;
  }
  return spinState.freeze.triggered || spinState.finalHand.rank >= 11;
}
