import { Canvas, Group, Picture } from "@shopify/react-native-skia";
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type LayoutChangeEvent, Pressable, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { CUTIN_DEFINITIONS } from "@/domain/games/chinchiro/cutin.data";
import type { PresentationCue, ReelIndex } from "@/domain/games/chinchiro/presentation";
import { DEFAULT_PRESENTATION_FREQUENCY } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { DieValue } from "@/domain/games/chinchiro/rules";
import { detectTenpaiPair, resolveRemainingReelIndex } from "@/domain/games/chinchiro/slotMotion";
import {
  SLOT_CANVAS_HEIGHT,
  SLOT_CANVAS_WIDTH,
  SLOT_LAYOUT,
} from "@/domain/games/chinchiro/slotMotion.data";
import {
  createInitialSlotSpinState,
  type SlotSpinState,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";
import {
  type ActiveCutinPresentation,
  CutinPresentationLayer,
} from "@/features/games/chinchiro/renderers/slot/CutinPresentationLayer";
import { FreezePresentationLayer } from "@/features/games/chinchiro/renderers/slot/FreezePresentationLayer";
import { FreezeRespinAuraOverlay } from "@/features/games/chinchiro/renderers/slot/FreezeRespinAuraOverlay";
import { SlotTopPillOverlay } from "@/features/games/chinchiro/renderers/slot/SlotTopPillOverlay";
import {
  resolveFreezeResumePlan,
  resolveSlotAttemptLifecycleAction,
  shouldPlayCommittedWinSound,
  shouldUnlockAbortedVitaReel,
} from "@/features/games/chinchiro/renderers/slot/slotAttemptLifecycle";
import {
  formatFinalHandAnnouncement,
  resolveSlotMarqueePresentation,
  resolveSlotTopPillMeta,
  shouldPlayTenpaiFeedback,
  shouldSuppressSlotDecorative,
} from "@/features/games/chinchiro/renderers/slot/slotMarqueeViewModel";
import { dismissCutinById } from "@/features/games/chinchiro/renderers/slot/slotPresentationQueue";
import {
  announceFinalHandForIos,
  toScaledRectStyle,
  useSlotSpinConfig,
} from "@/features/games/chinchiro/renderers/slot/slotRendererHelpers";
import { TurnChangeBannerOverlay } from "@/features/games/chinchiro/renderers/slot/TurnChangeBannerOverlay";
import { useFreezeOrchestrator } from "@/features/games/chinchiro/renderers/slot/useFreezeOrchestrator";
import { useSlotFeedback } from "@/features/games/chinchiro/renderers/slot/useSlotFeedback";
import { useSlotRollAttempt } from "@/features/games/chinchiro/renderers/slot/useSlotRollAttempt";
import { useSlotStageMotion } from "@/features/games/chinchiro/renderers/slot/useSlotStageMotion";
import {
  resolveEffectiveTurnBannerOverlay,
  useTurnChangeBanner,
} from "@/features/games/chinchiro/renderers/slot/useTurnChangeBanner";
import { VitaMissStamp } from "@/features/games/chinchiro/renderers/slot/VitaMissStamp";
import type { ChinchiroRendererProps } from "@/features/games/chinchiro/renderers/types";
import {
  playLeverPullHaptic,
  playReelStopHaptic,
  playTenpaiHaptic,
  playVitaMissHaptic,
  playVitaTriggerHaptic,
} from "@/infrastructure/device/haptics";

const REEL_INDICES: readonly ReelIndex[] = [0, 1, 2];
const SLOT_ASPECT_RATIO = SLOT_CANVAS_WIDTH / SLOT_CANVAS_HEIGHT;

export function SlotMachineRenderer(props: ChinchiroRendererProps) {
  const {
    disabled,
    presentationFrequency = DEFAULT_PRESENTATION_FREQUENCY,
    rollAttemptKey,
    playerName,
    remainingRolls,
    tableLabel,
    turnBanner,
    turnBannerGuideText,
    turnBannerWaitingForOthers,
    turnBannerWaitingGuideText,
    hideMultipliers = false,
    onTurnBannerDismiss,
  } = props;
  const reducedMotion = useReducedMotion();
  const [stageWidth, setStageWidth] = useState(344);
  const [spinState, setSpinState] = useState<SlotSpinState>(() => createInitialSlotSpinState());
  const [cutinQueue, setCutinQueue] = useState<readonly ActiveCutinPresentation[]>([]);

  const stageViewRef = useRef<ComponentRef<typeof View> | null>(null);
  const spinStateRef = useRef<SlotSpinState>(spinState);
  const cutinQueueCountRef = useRef<number>(0);
  const cutinSeqRef = useRef<number>(0);
  const startSlowRespinRef = useRef<
    (msPerFace: number, reelIndices?: readonly ReelIndex[]) => void
  >(() => undefined);
  const autoStopReelRef = useRef<(reelIndex: ReelIndex) => void>(() => undefined);
  const beginSpinWithDiceRef = useRef<
    (predeterminedDice?: readonly [DieValue, DieValue, DieValue], rollId?: string | null) => void
  >(() => undefined);
  const resetUncommittedSpinRef = useRef<() => void>(() => undefined);
  const announcedSpinRef = useRef<SlotSpinState | null>(null);
  const { isMounted, clearPendingHaptics, runManagedHaptic, playSlotSound } = useSlotFeedback();

  const freezeOrchestrator = useFreezeOrchestrator({
    stageViewRef,
    disabled,
    reducedMotion,
    playSlotSound,
    onStartSlowRespin: (msPerFace, reelIndices) =>
      startSlowRespinRef.current(msPerFace, reelIndices),
    onAutoStopReel: (reelIndex) => autoStopReelRef.current(reelIndex),
  });
  const {
    startFreezeSequence,
    resumeFreezeAutoStops,
    dismissActiveFreeze,
    scheduleCompletionCooldown,
    cancelFreeze,
    isInputLocked: isFreezeLocked,
  } = freezeOrchestrator;

  const isFreezeLockedRef = useRef<boolean>(isFreezeLocked);
  const isTurnBannerLockedRef = useRef<boolean>(false);
  const {
    isResultCommitted,
    isResultDisplayed,
    isRollBusy,
    resultCommittedRef,
    isCommittingRollRef,
    inFlightAttemptKeyRef,
    disabledRef,
    clearAttemptState,
    clearCompletedCommittedFlag,
    markSpinStarted,
    requestStartSpin,
    verifyAndCommitCompletedRoll,
  } = useSlotRollAttempt({
    rendererProps: props,
    spinStateRef,
    isFreezeLockedRef,
    isTurnBannerLockedRef,
    cutinQueueCountRef,
    isMounted,
    onStartSpinWithDice: (dice, rollId) => beginSpinWithDiceRef.current(dice, rollId),
    onResetUncommittedSpin: () => resetUncommittedSpinRef.current(),
  });

  const resetCompletedMarquee = useCallback(() => {
    if (spinStateRef.current.phase !== "completed" && !resultCommittedRef.current) return;
    clearCompletedCommittedFlag();
    if (spinStateRef.current.phase === "completed") {
      const idle = createInitialSlotSpinState();
      spinStateRef.current = idle;
      setSpinState(idle);
    }
  }, [clearCompletedCommittedFlag, resultCommittedRef]);

  const activeCutin = cutinQueue[0] ?? null;
  const isCutinOpen = activeCutin !== null;
  const isSpinning = spinState.phase === "spinning";
  const isFreezePendingOrLocked = isFreezeLocked || (isSpinning && spinState.freeze.triggered);
  const isPresentationBusy = isCutinOpen || isFreezePendingOrLocked;
  const turnBannerCtrl = useTurnChangeBanner({
    descriptor: turnBanner,
    isPresentationBusy,
    onBannerShown: resetCompletedMarquee,
    onBannerDismiss: onTurnBannerDismiss,
  });
  const turnBannerOverlay = resolveEffectiveTurnBannerOverlay({
    turnBanner,
    turnBannerGuideText,
    turnBannerWaitingForOthers,
    turnBannerWaitingGuideText,
    isPresentationBusy,
    ctrl: turnBannerCtrl,
  });

  useLayoutEffect(() => {
    isFreezeLockedRef.current = isFreezeLocked;
    isTurnBannerLockedRef.current = turnBannerOverlay.isInputLocked;
  }, [isFreezeLocked, turnBannerOverlay.isInputLocked]);

  const spinConfig = useSlotSpinConfig(props, presentationFrequency);
  const suppressDecorative = shouldSuppressSlotDecorative(spinState, presentationFrequency);
  const canStopReels =
    isSpinning && !disabled && !isPresentationBusy && !turnBannerOverlay.isInputLocked;
  const leverDisabled =
    disabled || isSpinning || isRollBusy || isPresentationBusy || turnBannerOverlay.isInputLocked;
  const tenpai = useMemo(
    () => (suppressDecorative ? null : detectTenpaiPair(spinState.stoppedReels)),
    [spinState.stoppedReels, suppressDecorative],
  );
  const remainingReel = useMemo(
    () => resolveRemainingReelIndex(spinState.stoppedReels),
    [spinState.stoppedReels],
  );
  const marquee = useMemo(
    () =>
      resolveSlotMarqueePresentation(
        spinState,
        disabled || turnBannerOverlay.isInputLocked,
        isResultDisplayed,
        suppressDecorative,
        hideMultipliers,
      ),
    [
      disabled,
      hideMultipliers,
      isResultDisplayed,
      spinState,
      suppressDecorative,
      turnBannerOverlay.isInputLocked,
    ],
  );
  const topPill = useMemo(
    () => resolveSlotTopPillMeta(turnBanner, playerName, remainingRolls, tableLabel),
    [playerName, remainingRolls, tableLabel, turnBanner],
  );
  const isVitaPresentationActive = isSpinning && spinState.vita.active;
  const finalHandAnnouncement = formatFinalHandAnnouncement(
    spinState,
    isResultCommitted,
    hideMultipliers,
  );

  useEffect(() => {
    if (!isMounted()) return;
    if (finalHandAnnouncement.length === 0) {
      announcedSpinRef.current = null;
      return;
    }
    if (announcedSpinRef.current === spinState) return;
    announcedSpinRef.current = spinState;
    if (shouldPlayCommittedWinSound(spinState, isResultCommitted)) {
      playSlotSound("win");
    }
    announceFinalHandForIos(finalHandAnnouncement);
  }, [finalHandAnnouncement, isMounted, isResultCommitted, playSlotSound, spinState]);

  const stageMotion = useSlotStageMotion({
    disabled,
    isSpinning,
    canStopReels,
    leverDisabled,
    isVitaActive: isVitaPresentationActive,
    remainingReel,
    tenpai,
    marquee,
    hasTopPill: topPill.hasTopPill,
    reducedMotion,
  });
  const { lockReelOnUI, restartReelsOnUI } = stageMotion;

  useLayoutEffect(() => {
    startSlowRespinRef.current = (msPerFace: number, reelIndices?: readonly ReelIndex[]) => {
      restartReelsOnUI(reelIndices ?? REEL_INDICES, reelIndices === undefined, msPerFace);
    };
  }, [restartReelsOnUI]);

  const resetUncommittedSpin = useCallback(() => {
    cancelFreeze();
    isFreezeLockedRef.current = false;
    clearAttemptState();
    const reset = createInitialSlotSpinState();
    spinStateRef.current = reset;
    setSpinState(reset);
    cutinQueueCountRef.current = 0;
    setCutinQueue([]);
    clearPendingHaptics();
    lockReelOnUI(0, 1);
    lockReelOnUI(1, 3);
    lockReelOnUI(2, 5);
  }, [cancelFreeze, clearAttemptState, clearPendingHaptics, lockReelOnUI]);

  useLayoutEffect(() => {
    resetUncommittedSpinRef.current = resetUncommittedSpin;
  }, [resetUncommittedSpin]);

  useEffect(() => {
    const current = spinStateRef.current;
    const action = resolveSlotAttemptLifecycleAction({
      disabled,
      rollAttemptKey,
      inFlightAttemptKey: inFlightAttemptKeyRef.current,
      spinState: current,
      isResultCommitted: resultCommittedRef.current,
      isFreezeLocked: isFreezeLockedRef.current,
      isCommittingRoll: isCommittingRollRef.current,
    });
    if (action === "reset") {
      resetUncommittedSpin();
    } else if (action === "suspend_freeze") {
      cancelFreeze();
      isFreezeLockedRef.current = false;
    } else if (action === "resume_freeze") {
      const plan = resolveFreezeResumePlan(current);
      isFreezeLockedRef.current = resumeFreezeAutoStops(plan.remainingReels, plan.respinMsPerFace);
    }
  }, [
    cancelFreeze,
    disabled,
    inFlightAttemptKeyRef,
    isCommittingRollRef,
    resetUncommittedSpin,
    resultCommittedRef,
    resumeFreezeAutoStops,
    rollAttemptKey,
  ]);

  useLayoutEffect(() => {
    cutinQueueCountRef.current = cutinQueue.length;
  }, [cutinQueue]);

  const dismissActiveCutin = useCallback((cutinId: number) => {
    setCutinQueue((prev) => dismissCutinById(prev, cutinId));
  }, []);

  const handleReelStopCue = useCallback(
    (
      cue: Extract<PresentationCue, { readonly type: "REEL_STOP" }>,
      wasVitaStop: boolean,
      wasFreezeAutoStop: boolean,
      vitaObservedFace?: DieValue,
    ) => {
      const isFinalVita = wasVitaStop && cue.stopOrderIndex === 2;
      if (!isFinalVita || cue.value !== vitaObservedFace) {
        stageMotion.lockReelOnUI(cue.reelIndex, cue.value);
      }
      if (wasFreezeAutoStop) return;
      playReelStopHaptic(isFinalVita);
      playSlotSound("stop");
    },
    [playSlotSound, stageMotion],
  );

  const applySingleCue = useCallback(
    (
      cue: PresentationCue,
      nextState: SlotSpinState,
      wasVitaStop: boolean,
      wasFreezeAutoStop: boolean,
      pendingCutins: ActiveCutinPresentation[],
      vitaObservedFace?: DieValue,
    ) => {
      switch (cue.type) {
        case "REEL_STOP":
          handleReelStopCue(cue, wasVitaStop, wasFreezeAutoStop, vitaObservedFace);
          return;
        case "CUT_IN":
          cutinSeqRef.current += 1;
          pendingCutins.push({
            id: cutinSeqRef.current,
            kind: cue.kind,
            message: cue.message,
            steps: cue.steps,
            progressionMode: cue.progressionMode,
            durationMs: CUTIN_DEFINITIONS[cue.kind].durationMs,
          });
          return;
        case "VITA_CHANCE": {
          const targetIdx = resolveRemainingReelIndex(nextState.stoppedReels);
          if (targetIdx !== null) stageMotion.rebaseReelOnUI(targetIdx, cue.msPerFace);
          runManagedHaptic(playVitaTriggerHaptic);
          playSlotSound("vita_trigger");
          return;
        }
        case "VITA_MISS":
          playVitaMissHaptic();
          playSlotSound("vita_miss");
          return;
        case "FREEZE":
          clearPendingHaptics();
          if (startFreezeSequence(cue)) {
            isFreezeLockedRef.current = true;
          }
          return;
        case "REEL_RESPIN":
          if (cue.reason !== "freeze_override") {
            stageMotion.restartReelsOnUI(cue.reelIndices, false, cue.msPerFace);
          }
          return;
        default:
          return;
      }
    },
    [
      clearPendingHaptics,
      handleReelStopCue,
      playSlotSound,
      runManagedHaptic,
      stageMotion,
      startFreezeSequence,
    ],
  );

  const commitTransition = useCallback(
    (
      emittedCues: readonly PresentationCue[],
      nextState: SlotSpinState,
      wasVitaStop: boolean,
      wasFreezeAutoStop = false,
      vitaObservedFace?: DieValue,
    ) => {
      if (!verifyAndCommitCompletedRoll(nextState)) return;

      const playTenpai = shouldPlayTenpaiFeedback(
        spinStateRef.current,
        nextState,
        wasFreezeAutoStop,
      );
      spinStateRef.current = nextState;
      setSpinState(nextState);

      const pendingCutins: ActiveCutinPresentation[] = [];
      for (const cue of emittedCues) {
        applySingleCue(
          cue,
          nextState,
          wasVitaStop,
          wasFreezeAutoStop,
          pendingCutins,
          vitaObservedFace,
        );
      }
      if (playTenpai) {
        runManagedHaptic(playTenpaiHaptic);
        playSlotSound("tenpai");
      }
      if (pendingCutins.length > 0) {
        cutinQueueCountRef.current += pendingCutins.length;
        setCutinQueue((prev) => [...prev, ...pendingCutins]);
      }
      if (nextState.phase === "completed" && nextState.freeze.triggered) {
        scheduleCompletionCooldown();
      }
    },
    [
      applySingleCue,
      playSlotSound,
      runManagedHaptic,
      scheduleCompletionCooldown,
      verifyAndCommitCompletedRoll,
    ],
  );

  useLayoutEffect(() => {
    autoStopReelRef.current = (reelIndex: ReelIndex) => {
      if (!isMounted() || disabledRef.current) return;
      const current = spinStateRef.current;
      if (current.phase !== "spinning" || current.stoppedReels[reelIndex] !== null) return;
      const result = transitionSlotSpin(current, { type: "REEL_STOP", reelIndex }, spinConfig);
      commitTransition(result.emittedCues, result.state, false, true);
    };
  }, [commitTransition, disabledRef, isMounted, spinConfig]);

  const e2eSpinRng = props.rollMode === "authoritative" ? undefined : props.e2eSpinRng;
  const beginSpinWithDice = useCallback(
    (predeterminedDice?: readonly [DieValue, DieValue, DieValue], rollId?: string | null) => {
      const result = transitionSlotSpin(
        spinStateRef.current,
        predeterminedDice ? { type: "SPIN_START", predeterminedDice } : { type: "SPIN_START" },
        spinConfig,
        e2eSpinRng,
      );
      if (result.state.phase !== "spinning") return;
      markSpinStarted(rollId);
      clearPendingHaptics();
      const hasFreezeCue = result.emittedCues.some((cue) => cue.type === "FREEZE");
      if (!hasFreezeCue) {
        stageMotion.markLeverPulledOnUI();
        runManagedHaptic(playLeverPullHaptic);
        playSlotSound("lever");
        stageMotion.restartReelsOnUI(REEL_INDICES, true);
      }
      commitTransition(result.emittedCues, result.state, false);
    },
    [
      clearPendingHaptics,
      commitTransition,
      e2eSpinRng,
      markSpinStarted,
      playSlotSound,
      runManagedHaptic,
      spinConfig,
      stageMotion,
    ],
  );

  useLayoutEffect(() => {
    beginSpinWithDiceRef.current = beginSpinWithDice;
  }, [beginSpinWithDice]);

  const commitVitaStop = useCallback(
    (reelIndex: ReelIndex, observedFace: DieValue) => {
      if (!isMounted()) return;
      const current = spinStateRef.current;
      if (
        shouldUnlockAbortedVitaReel(
          current,
          reelIndex,
          disabledRef.current || isTurnBannerLockedRef.current,
          isFreezeLockedRef.current,
        )
      ) {
        restartReelsOnUI([reelIndex], false, current.vita.msPerFace);
        return;
      }
      if (
        disabledRef.current ||
        isFreezeLockedRef.current ||
        isTurnBannerLockedRef.current ||
        current.freeze.triggered
      ) {
        return;
      }
      if (current.phase !== "spinning" || current.stoppedReels[reelIndex] !== null) return;
      const result = transitionSlotSpin(
        current,
        { type: "REEL_STOP", reelIndex, observedFace },
        spinConfig,
      );
      commitTransition(result.emittedCues, result.state, true, false, observedFace);
    },
    [commitTransition, disabledRef, isMounted, restartReelsOnUI, spinConfig],
  );

  const handleVitaStopPressIn = useCallback(
    (reelIndex: ReelIndex) => {
      const current = spinStateRef.current;
      if (
        disabled ||
        isFreezeLockedRef.current ||
        current.freeze.triggered ||
        isTurnBannerLockedRef.current ||
        cutinQueueCountRef.current > 0 ||
        current.phase !== "spinning" ||
        current.stopOrder.length < 2 ||
        !current.vita.active ||
        current.stoppedReels[reelIndex] !== null
      ) {
        return;
      }
      stageMotion.sampleAndLockVitaReelOnUI(reelIndex, commitVitaStop);
    },
    [commitVitaStop, disabled, stageMotion],
  );

  const stopReelStandard = useCallback(
    (reelIndex: ReelIndex) => {
      const current = spinStateRef.current;
      if (
        disabled ||
        isFreezeLockedRef.current ||
        current.freeze.triggered ||
        isTurnBannerLockedRef.current ||
        cutinQueueCountRef.current > 0 ||
        current.phase !== "spinning"
      ) {
        return;
      }
      if (current.stoppedReels[reelIndex] !== null) return;
      if (current.vita.active && current.stopOrder.length >= 2) {
        handleVitaStopPressIn(reelIndex);
        return;
      }
      const result = transitionSlotSpin(current, { type: "REEL_STOP", reelIndex }, spinConfig);
      commitTransition(result.emittedCues, result.state, false);
    },
    [commitTransition, disabled, handleVitaStopPressIn, spinConfig],
  );

  const handleStageLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured > 0) setStageWidth(measured);
  }, []);

  const stageHeight = Math.max(1, Math.round(stageWidth / SLOT_ASPECT_RATIO));
  const canvasScale = stageWidth / SLOT_CANVAS_WIDTH;
  const missOverlayStyle = toScaledRectStyle(SLOT_LAYOUT.reelWindow, canvasScale);

  return (
    <View
      collapsable={false}
      onLayout={handleStageLayout}
      ref={stageViewRef}
      style={[styles.stageRoot, { height: stageHeight }]}
    >
      <Canvas pointerEvents="none" style={{ width: stageWidth, height: stageHeight }}>
        <Group transform={[{ scale: canvasScale }]}>
          <Picture picture={stageMotion.staticPicture} />
          <Picture picture={stageMotion.dynamicFramePicture} />
        </Group>
      </Canvas>

      <FreezeRespinAuraOverlay
        active={freezeOrchestrator.isAuraActive}
        canvasScale={canvasScale}
        reducedMotion={reducedMotion}
        stageHeight={stageHeight}
        stageWidth={stageWidth}
        stopPulses={freezeOrchestrator.stopPulses}
      />

      <SlotTopPillOverlay
        canvasScale={canvasScale}
        isParent={topPill.isParent}
        isVitaPresentationActive={isVitaPresentationActive}
        playerColor={topPill.playerColor}
        rect={SLOT_LAYOUT.topPill}
        role={topPill.role}
        roleLabel={topPill.roleLabel}
        text={topPill.text}
      />

      <View
        accessibilityLiveRegion="polite"
        accessible={finalHandAnnouncement.length > 0}
        pointerEvents="none"
        style={styles.srOnly}
      >
        <Text>{finalHandAnnouncement}</Text>
      </View>

      {spinState.vita.missed ? (
        <View pointerEvents="none" style={[styles.missOverlay, missOverlayStyle]}>
          <VitaMissStamp visible={spinState.vita.missed} />
        </View>
      ) : null}

      <Pressable
        accessibilityLabel="スタートレバーを引く"
        accessibilityRole="button"
        disabled={leverDisabled}
        onPress={requestStartSpin}
        style={[styles.hitZone, toScaledRectStyle(SLOT_LAYOUT.leverHitBox, canvasScale)]}
      />

      {REEL_INDICES.map((index) => {
        const isLocked = spinState.stoppedReels[index] !== null;
        const buttonDisabled = !canStopReels || isLocked;
        const isVitaTarget = !buttonDisabled && spinState.vita.active && remainingReel === index;

        return (
          <Pressable
            accessibilityLabel={
              isVitaTarget ? `リール${index + 1}をビタ押し停止` : `リール${index + 1}を停止`
            }
            accessibilityRole="button"
            disabled={buttonDisabled}
            key={index}
            onPress={
              isVitaTarget ? () => handleVitaStopPressIn(index) : () => stopReelStandard(index)
            }
            onPressIn={isVitaTarget ? () => handleVitaStopPressIn(index) : undefined}
            style={[
              styles.hitZone,
              toScaledRectStyle(SLOT_LAYOUT.stopButtonHitBoxes[index], canvasScale),
            ]}
          />
        );
      })}

      <TurnChangeBannerOverlay
        banner={turnBannerOverlay.banner}
        guideText={turnBannerOverlay.guideText}
        isDismissable={turnBannerOverlay.isDismissable}
        onTap={turnBannerCtrl.handleTap}
        reducedMotion={reducedMotion}
      />
      <CutinPresentationLayer cutin={activeCutin} onDismiss={dismissActiveCutin} />
      <FreezePresentationLayer
        freeze={freezeOrchestrator.activeFreeze}
        onDismiss={dismissActiveFreeze}
        snapshotImage={freezeOrchestrator.snapshotImage}
        stageBounds={freezeOrchestrator.stageBounds}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stageRoot: {
    width: "100%",
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: "#0a0205",
    position: "relative",
  },
  srOnly: { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" },
  hitZone: { position: "absolute" },
  missOverlay: { position: "absolute", alignItems: "center", justifyContent: "center" },
});
