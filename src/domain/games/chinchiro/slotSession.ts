import type { CutinTrigger, StoppedReels } from "@/domain/games/chinchiro/cutin";
import {
  type CutinKind,
  type CutinTiming,
  DEFAULT_VITA_MS_PER_FACE,
} from "@/domain/games/chinchiro/cutin.data";
import {
  buildCutinPlanForSpin,
  EMPTY_CUTIN_PLAN,
  type ScheduledCutinPlan,
} from "@/domain/games/chinchiro/cutinRoute";
import {
  buildPlannedFreezeTrigger,
  createFreezeTriggerCues,
  type FreezeTrigger,
  resolveRespinPlan,
  rollFreezeExemption,
} from "@/domain/games/chinchiro/freeze";
import {
  type ChinchiroHandRateSetting,
  resolveVitaFrequency,
  rollThreeDiceWithSettings,
} from "@/domain/games/chinchiro/gameSettings";
import type { VitaFrequencyPreset } from "@/domain/games/chinchiro/gameSettings.data";
import type {
  PresentationCue,
  ReelIndex,
  ReelRespinReason,
} from "@/domain/games/chinchiro/presentation";
import {
  derivePresentationRng,
  resolvePresentationFrequency,
} from "@/domain/games/chinchiro/presentationFrequency";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import { detectReach, type ReachType, type Rng } from "@/domain/games/chinchiro/probability";
import {
  type ChinchiroHand,
  type DiceRoll,
  type DieValue,
  evaluateHand,
} from "@/domain/games/chinchiro/rules";
import { resolveRemainingReelIndex } from "@/domain/games/chinchiro/slotMotion";
import {
  buildVitaTargetForInternalRoll,
  resolveVitaMsPerFace,
  resolveVitaOutcome,
  rollPlannedVita,
  type VitaTargetSpec,
} from "@/domain/games/chinchiro/vita";

type RerollConstraintMode = "preserve_stopped" | "override_stopped";

interface SlotPresentationPlan {
  readonly frequency: PresentationFrequency;
  readonly freezeExempt: boolean;
  readonly freeze: FreezeTrigger | null;
  readonly cutin: ScheduledCutinPlan;
  readonly vitaPlanned: boolean;
}

interface SlotVitaState {
  readonly active: boolean;
  readonly msPerFace: number;
  readonly target: VitaTargetSpec | null;
  readonly missed: boolean;
}

interface SlotFreezeState {
  readonly triggered: boolean;
  readonly trigger: FreezeTrigger | null;
}

export interface SlotSpinConfig {
  readonly allowVita: boolean;
  readonly vitaTriggerRate?: number;
  readonly presentationFrequency?: PresentationFrequency;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly vitaFrequency?: VitaFrequencyPreset;
}

export interface SlotSpinState {
  readonly phase: "idle" | "spinning" | "completed";
  readonly internalDice: DiceRoll | null;
  readonly internalHand: ChinchiroHand | null;
  readonly presentationPlan: SlotPresentationPlan | null;
  readonly plannedSequence: DiceRoll;
  readonly stoppedReels: StoppedReels;
  readonly stopOrder: readonly ReelIndex[];
  readonly activeCutins: readonly CutinKind[];
  readonly usedCutinMessages: readonly string[];
  readonly emittedCutinTimings: readonly CutinTiming[];
  readonly latestCutin: CutinTrigger | null;
  readonly reach: ReachType;
  readonly vita: SlotVitaState;
  readonly freeze: SlotFreezeState;
  readonly finalDice: DiceRoll | null;
  readonly finalHand: ChinchiroHand | null;
  readonly cues: readonly PresentationCue[];
}

export type SlotSpinEvent =
  | { readonly type: "SPIN_START"; readonly predeterminedDice?: DiceRoll }
  | { readonly type: "REEL_STOP"; readonly reelIndex: ReelIndex; readonly observedFace?: DieValue }
  | {
      readonly type: "REEL_RESPIN";
      readonly reelIndices: readonly ReelIndex[];
      readonly reason: ReelRespinReason;
      readonly mode: RerollConstraintMode;
      readonly targetDice?: DiceRoll;
    };

export interface SlotSpinTransitionResult {
  readonly state: SlotSpinState;
  readonly emittedCues: readonly PresentationCue[];
}

interface CutinSnapshot {
  readonly activeCutins: readonly CutinKind[];
  readonly usedCutinMessages: readonly string[];
  readonly emittedCutinTimings: readonly CutinTiming[];
  readonly latestCutin: CutinTrigger | null;
}

const ALL_REEL_INDICES: readonly ReelIndex[] = [0, 1, 2];

const INACTIVE_VITA_STATE: SlotVitaState = {
  active: false,
  msPerFace: DEFAULT_VITA_MS_PER_FACE,
  target: null,
  missed: false,
};

const INITIAL_FREEZE_STATE: SlotFreezeState = { triggered: false, trigger: null };

const INITIAL_SLOT_SPIN_STATE: SlotSpinState = {
  phase: "idle",
  internalDice: null,
  internalHand: null,
  presentationPlan: null,
  plannedSequence: [1, 1, 1],
  stoppedReels: [null, null, null],
  stopOrder: [],
  activeCutins: [],
  usedCutinMessages: [],
  emittedCutinTimings: [],
  latestCutin: null,
  reach: "NONE",
  vita: INACTIVE_VITA_STATE,
  freeze: INITIAL_FREEZE_STATE,
  finalDice: null,
  finalHand: null,
  cues: [],
};

export function createInitialSlotSpinState(): SlotSpinState {
  return INITIAL_SLOT_SPIN_STATE;
}

function noOp(state: SlotSpinState): SlotSpinTransitionResult {
  return { state, emittedCues: [] };
}

function setStoppedReel(
  stopped: StoppedReels,
  index: ReelIndex,
  value: DieValue | null,
): StoppedReels {
  if (index === 0) return [value, stopped[1], stopped[2]];
  if (index === 1) return [stopped[0], value, stopped[2]];
  return [stopped[0], stopped[1], value];
}

function resolveInternalDice(state: SlotSpinState): DiceRoll {
  return state.internalDice ?? state.plannedSequence;
}

function resolveInternalHand(state: SlotSpinState): ChinchiroHand {
  return state.internalHand ?? evaluateHand(resolveInternalDice(state));
}

function emitPlannedCutinsForTiming(
  timing: CutinTiming,
  plan: ScheduledCutinPlan,
  prev: CutinSnapshot,
  emittedCues: PresentationCue[],
): CutinSnapshot {
  const base: CutinSnapshot = {
    activeCutins: prev.activeCutins,
    usedCutinMessages: prev.usedCutinMessages,
    emittedCutinTimings: prev.emittedCutinTimings,
    latestCutin: prev.latestCutin,
  };
  if (prev.emittedCutinTimings.includes(timing)) return base;
  const triggers = plan.cuesByTiming[timing];
  const emittedCutinTimings = [...prev.emittedCutinTimings, timing];
  if (triggers.length === 0) {
    return {
      ...base,
      emittedCutinTimings,
    };
  }
  const activeCutins = [...prev.activeCutins];
  const usedCutinMessages = [...prev.usedCutinMessages];
  let latestCutin = prev.latestCutin;
  for (const trigger of triggers) {
    emittedCues.push({ type: "CUT_IN", ...trigger });
    for (const step of trigger.steps) {
      activeCutins.push(step.kind);
      usedCutinMessages.push(step.message);
    }
    latestCutin = trigger;
  }
  return {
    activeCutins,
    usedCutinMessages,
    emittedCutinTimings,
    latestCutin,
  };
}

function applyFreezeTrigger(
  state: SlotSpinState,
  trigger: FreezeTrigger,
): SlotSpinTransitionResult {
  const emittedCues = createFreezeTriggerCues(trigger, ALL_REEL_INDICES);
  return {
    state: {
      ...state,
      phase: "spinning",
      plannedSequence: trigger.targetDice,
      stoppedReels: [null, null, null],
      stopOrder: [],
      reach: "NONE",
      vita: INACTIVE_VITA_STATE,
      finalDice: null,
      finalHand: null,
      freeze: { triggered: true, trigger },
      cues: [...state.cues, ...emittedCues],
    },
    emittedCues,
  };
}

function advanceFrozenStop(
  state: SlotSpinState,
  reelIndex: ReelIndex,
  stopOrderIndex: 0 | 1,
): SlotSpinTransitionResult {
  const internalDice = resolveInternalDice(state);
  const value = internalDice[reelIndex];
  const stoppedReels = setStoppedReel(state.stoppedReels, reelIndex, value);
  const stopOrder: readonly ReelIndex[] = [...state.stopOrder, reelIndex];
  const emittedCues: PresentationCue[] = [{ type: "REEL_STOP", reelIndex, value, stopOrderIndex }];
  const firstIdx = state.stopOrder[0];
  const firstValue = firstIdx !== undefined ? state.stoppedReels[firstIdx] : null;
  const reach =
    stopOrderIndex === 1 && firstValue !== null ? detectReach(firstValue, value) : state.reach;
  if (stopOrderIndex === 1 && reach !== "NONE") emittedCues.push({ type: "REACH_ALERT", reach });
  return {
    state: { ...state, stoppedReels, stopOrder, reach, cues: [...state.cues, ...emittedCues] },
    emittedCues,
  };
}

function handleSpinStart(
  config: SlotSpinConfig,
  rng: Rng,
  predeterminedDice?: DiceRoll,
  presentationRng?: Rng,
): SlotSpinTransitionResult {
  const frequency = resolvePresentationFrequency(config.presentationFrequency);
  const internalDice: DiceRoll = predeterminedDice
    ? [predeterminedDice[0], predeterminedDice[1], predeterminedDice[2]]
    : rollThreeDiceWithSettings(config.chinchiroRates, rng);
  const internalHand = evaluateHand(internalDice);
  const freezeTargetDie = rollFreezeExemption(internalDice, rng);
  const freezeExempt = freezeTargetDie !== null;
  const vitaFrequency = resolveVitaFrequency(config.allowVita, config.vitaFrequency);
  const vitaPlanned =
    predeterminedDice !== undefined
      ? false
      : rollPlannedVita(internalHand, config.allowVita, freezeExempt, rng, vitaFrequency);
  const resolvedPresentationRng = presentationRng ?? derivePresentationRng(rng());
  const plannedFreeze =
    freezeTargetDie !== null && frequency !== "none"
      ? buildPlannedFreezeTrigger(freezeTargetDie, resolvedPresentationRng)
      : null;
  const cutinPlan =
    freezeExempt || frequency === "none"
      ? EMPTY_CUTIN_PLAN
      : buildCutinPlanForSpin(internalHand, false, resolvedPresentationRng, frequency);
  const presentationPlan: SlotPresentationPlan = {
    frequency,
    freezeExempt,
    freeze: plannedFreeze,
    cutin: cutinPlan,
    vitaPlanned,
  };

  const baseState: SlotSpinState = {
    ...INITIAL_SLOT_SPIN_STATE,
    phase: "spinning",
    internalDice,
    internalHand,
    presentationPlan,
    plannedSequence: internalDice,
  };

  if (plannedFreeze !== null && plannedFreeze.timing === "spin_start") {
    return applyFreezeTrigger(baseState, plannedFreeze);
  }

  const emittedCues: PresentationCue[] = [];
  const cutin = emitPlannedCutinsForTiming("spin_start", cutinPlan, baseState, emittedCues);
  return {
    state: {
      ...baseState,
      ...cutin,
      cues: emittedCues,
    },
    emittedCues,
  };
}

function activatePlannedVita(
  internalDice: DiceRoll,
  internalHand: ChinchiroHand,
  stoppedReels: StoppedReels,
  cutin: CutinSnapshot,
  emittedCues: PresentationCue[],
): SlotVitaState {
  const remainingReel = resolveRemainingReelIndex(stoppedReels);
  if (remainingReel === null) return INACTIVE_VITA_STATE;
  const targetFace = internalDice[remainingReel];
  const target = buildVitaTargetForInternalRoll(internalHand, targetFace);
  if (target === null) return INACTIVE_VITA_STATE;
  const msPerFace = resolveVitaMsPerFace(internalHand);
  const cutinKind = cutin.latestCutin?.kind ?? null;
  emittedCues.push({
    type: "VITA_CHANCE",
    reach: target.reach,
    msPerFace,
    mode: target.mode,
    targetFaces: target.faces,
    cutinKind,
  });
  return { active: true, msPerFace, target, missed: false };
}

function resolveSecondStopPhase(
  state: SlotSpinState,
  secondValue: DieValue,
  internalDice: DiceRoll,
  internalHand: ChinchiroHand,
  stoppedReels: StoppedReels,
  cutin: CutinSnapshot,
  emittedCues: PresentationCue[],
): { readonly reach: ReachType; readonly vita: SlotVitaState } {
  const firstIdx = state.stopOrder[0];
  const firstValue = firstIdx !== undefined ? state.stoppedReels[firstIdx] : null;
  const reach = firstValue !== null ? detectReach(firstValue, secondValue) : state.reach;
  if (firstValue !== null && reach !== "NONE" && state.presentationPlan?.frequency !== "none") {
    emittedCues.push({ type: "REACH_ALERT", reach });
  }
  const vita =
    state.presentationPlan?.vitaPlanned === true
      ? activatePlannedVita(internalDice, internalHand, stoppedReels, cutin, emittedCues)
      : state.vita;
  return { reach, vita };
}

function handleEarlyStop(
  state: SlotSpinState,
  reelIndex: ReelIndex,
  stopOrderIndex: 0 | 1,
): SlotSpinTransitionResult {
  if (state.stoppedReels[reelIndex] !== null) return noOp(state);
  if (state.freeze.triggered) return advanceFrozenStop(state, reelIndex, stopOrderIndex);

  const plannedFreeze = state.presentationPlan?.freeze ?? null;
  const freezeTiming = stopOrderIndex === 0 ? "first_stop" : "second_stop";
  if (plannedFreeze !== null && plannedFreeze.timing === freezeTiming) {
    return applyFreezeTrigger(state, plannedFreeze);
  }

  const internalDice = resolveInternalDice(state);
  const internalHand = resolveInternalHand(state);
  const value = internalDice[reelIndex];
  const stoppedReels = setStoppedReel(state.stoppedReels, reelIndex, value);
  const stopOrder: readonly ReelIndex[] = [...state.stopOrder, reelIndex];
  const emittedCues: PresentationCue[] = [{ type: "REEL_STOP", reelIndex, value, stopOrderIndex }];
  const cutinTiming: CutinTiming = stopOrderIndex === 0 ? "after_first_stop" : "after_second_stop";
  const cutin = emitPlannedCutinsForTiming(
    cutinTiming,
    state.presentationPlan?.cutin ?? EMPTY_CUTIN_PLAN,
    state,
    emittedCues,
  );
  const postStop =
    stopOrderIndex === 1
      ? resolveSecondStopPhase(
          state,
          value,
          internalDice,
          internalHand,
          stoppedReels,
          cutin,
          emittedCues,
        )
      : { reach: state.reach, vita: state.vita };

  return {
    state: {
      ...state,
      stoppedReels,
      stopOrder,
      ...cutin,
      reach: postStop.reach,
      vita: postStop.vita,
      cues: [...state.cues, ...emittedCues],
    },
    emittedCues,
  };
}

function handleThirdStop(
  state: SlotSpinState,
  reelIndex: ReelIndex,
  observedFace: DieValue | undefined,
): SlotSpinTransitionResult {
  if (state.stoppedReels[reelIndex] !== null) return noOp(state);
  const internalDice = resolveInternalDice(state);
  const internalHand = resolveInternalHand(state);
  const internalFace = internalDice[reelIndex];
  const outcome = state.vita.active
    ? resolveVitaOutcome(internalHand, internalFace, observedFace)
    : { finalFace: internalFace, missed: false };

  const nextStoppedReels = setStoppedReel(state.stoppedReels, reelIndex, outcome.finalFace);
  const finalDice: DiceRoll = [
    nextStoppedReels[0] ?? outcome.finalFace,
    nextStoppedReels[1] ?? outcome.finalFace,
    nextStoppedReels[2] ?? outcome.finalFace,
  ];
  const finalHand = evaluateHand(finalDice);
  const emittedCues: PresentationCue[] = [
    { type: "REEL_STOP", reelIndex, value: outcome.finalFace, stopOrderIndex: 2 },
  ];
  const { target } = state.vita;
  if (outcome.missed && target !== null) {
    emittedCues.push({
      type: "VITA_MISS",
      actualFace: outcome.finalFace,
      targetFaces: target.faces,
      mode: target.mode,
    });
  }
  emittedCues.push({ type: "HAND_BANNER", hand: finalHand });
  return {
    state: {
      ...state,
      phase: "completed",
      stoppedReels: nextStoppedReels,
      stopOrder: [...state.stopOrder, reelIndex],
      vita: { ...state.vita, missed: outcome.missed },
      finalDice,
      finalHand,
      cues: [...state.cues, ...emittedCues],
    },
    emittedCues,
  };
}

function handleReelRespin(
  state: SlotSpinState,
  event: Extract<SlotSpinEvent, { readonly type: "REEL_RESPIN" }>,
): SlotSpinTransitionResult {
  if (state.phase !== "spinning") return noOp(state);
  const freezeActive = state.freeze.triggered && state.freeze.trigger !== null;
  if (event.reason === "freeze_override" && !freezeActive) return noOp(state);
  const internalDice = resolveInternalDice(state);
  const plan = resolveRespinPlan({
    plannedSequence: internalDice,
    stoppedReels: state.stoppedReels,
    stopOrder: state.stopOrder,
    reelIndices: event.reelIndices,
    reason: event.reason,
    mode: event.mode,
    targetDice: event.targetDice,
  });
  if (plan === null) return noOp(state);

  const emittedCues: PresentationCue[] = [plan.cue];
  return {
    state: {
      ...state,
      phase: "spinning",
      plannedSequence: internalDice,
      stoppedReels: plan.nextStoppedReels,
      stopOrder: plan.nextStopOrder,
      reach: plan.reach,
      vita:
        !plan.isFreezeOverride && plan.nextStopOrder.length === 2
          ? state.vita
          : INACTIVE_VITA_STATE,
      freeze: plan.isFreezeOverride
        ? { triggered: true, trigger: state.freeze.trigger }
        : state.freeze,
      finalDice: null,
      finalHand: null,
      cues: [...state.cues, ...emittedCues],
    },
    emittedCues,
  };
}

export function transitionSlotSpin(
  state: SlotSpinState,
  event: SlotSpinEvent,
  config: SlotSpinConfig,
  rng: Rng = Math.random,
  presentationRng?: Rng,
): SlotSpinTransitionResult {
  if (event.type === "SPIN_START") {
    return state.phase === "spinning"
      ? noOp(state)
      : handleSpinStart(config, rng, event.predeterminedDice, presentationRng);
  }
  if (event.type === "REEL_RESPIN") return handleReelRespin(state, event);
  if (state.phase !== "spinning") return noOp(state);
  if (state.stopOrder.length === 0 || state.stopOrder.length === 1) {
    return handleEarlyStop(state, event.reelIndex, state.stopOrder.length);
  }
  if (state.stopOrder.length === 2) {
    return handleThirdStop(state, event.reelIndex, event.observedFace);
  }
  return noOp(state);
}
