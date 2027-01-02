import { Canvas, Group, Picture } from "@shopify/react-native-skia";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  type LayoutChangeEvent,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import {
  DICE_CANVAS_HEIGHT,
  DICE_CANVAS_WIDTH,
  DICE_STAGE_LAYOUT,
} from "@/domain/games/chinchiro/diceMotion.data";
import { createDiceThrowAnimationPlan } from "@/domain/games/chinchiro/diceMotionPlan";
import {
  drawOfflineDiceRoll,
  type OfflineChinchiroRollOutcome,
  type OfflineDiceRollResult,
} from "@/domain/games/chinchiro/diceRules";
import type { ChinchiroHandRateSetting } from "@/domain/games/chinchiro/gameSettings";
import type { Rng } from "@/domain/games/chinchiro/probability";
import type { TurnBannerDescriptor } from "@/domain/games/chinchiro/turnBanner";
import { DiceBowlStageOverlay } from "@/features/games/chinchiro/renderers/dice/DiceBowlStageOverlay";
import { DiceThrowCutinOverlay } from "@/features/games/chinchiro/renderers/dice/DiceThrowCutinOverlay";
import {
  canCommitDiceThrow,
  canStartDiceThrow,
  type DiceRendererUiPhase,
  formatDiceFinalAnnouncement,
  formatDiceStageBanner,
  shouldResetDiceRendererOnAttemptChange,
} from "@/features/games/chinchiro/renderers/dice/diceAttemptLifecycle";
import { useDiceStageMotion } from "@/features/games/chinchiro/renderers/dice/useDiceStageMotion";
import { SlotTopPillOverlay } from "@/features/games/chinchiro/renderers/slot/SlotTopPillOverlay";
import { resolveSlotTopPillMeta } from "@/features/games/chinchiro/renderers/slot/slotMarqueeViewModel";
import { TurnChangeBannerOverlay } from "@/features/games/chinchiro/renderers/slot/TurnChangeBannerOverlay";
import { useSlotFeedback } from "@/features/games/chinchiro/renderers/slot/useSlotFeedback";
import {
  resolveEffectiveTurnBannerOverlay,
  useTurnChangeBanner,
} from "@/features/games/chinchiro/renderers/slot/useTurnChangeBanner";
import {
  playLeverPullHaptic,
  playReelStopHaptic,
  playTenpaiHaptic,
  playVitaMissHaptic,
} from "@/infrastructure/device/haptics";

const RESULT_HOLD_MS = 1100;
const DICE_ASPECT_RATIO = DICE_CANVAS_WIDTH / DICE_CANVAS_HEIGHT;

type OfflineChinchiroRollCompleteHandler =
  | ((outcome: OfflineChinchiroRollOutcome, attemptKey?: string) => boolean)
  | ((outcome: OfflineChinchiroRollOutcome, attemptKey?: string) => void);

export interface DiceBowlRendererProps {
  readonly disabled: boolean;
  readonly rollAttemptKey?: string;
  readonly playerName?: string;
  readonly remainingRolls?: number;
  readonly tableLabel?: string;
  readonly turnBanner?: TurnBannerDescriptor | null;
  readonly hideMultipliers?: boolean;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly shonbenRatePercent?: number;
  readonly e2eSpinRng?: Rng;
  readonly onRollComplete: OfflineChinchiroRollCompleteHandler;
}

function announceDiceResultForIos(announcement: string): void {
  if (Platform.OS !== "ios" || announcement.length === 0) return;
  try {
    AccessibilityInfo.announceForAccessibility(announcement);
  } catch {
    return;
  }
}

export function DiceBowlRenderer({
  disabled,
  rollAttemptKey,
  playerName,
  remainingRolls,
  tableLabel,
  turnBanner,
  hideMultipliers = false,
  chinchiroRates,
  shonbenRatePercent = 0,
  e2eSpinRng,
  onRollComplete,
}: DiceBowlRendererProps) {
  const reducedMotion = useReducedMotion();
  const [stageWidth, setStageWidth] = useState(344);
  const [phase, setPhase] = useState<DiceRendererUiPhase>("idle");
  const [settledResult, setSettledResult] = useState<OfflineDiceRollResult | null>(null);
  const [cutinKey, setCutinKey] = useState(0);
  const [isHoldingResult, setIsHoldingResult] = useState(false);
  const [thrownTurn, setThrownTurn] = useState<{
    readonly turnKey: string | undefined;
    readonly topPill: ReturnType<typeof resolveSlotTopPillMeta>;
  } | null>(null);

  const phaseRef = useRef<DiceRendererUiPhase>(phase);
  const disabledRef = useRef(disabled);
  const rollAttemptKeyRef = useRef<string | undefined>(rollAttemptKey);
  const inFlightAttemptKeyRef = useRef<string | null>(null);
  const lastCommittedAttemptKeyRef = useRef<string | null>(null);
  const throwSeqRef = useRef(0);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const onRollCompleteRef = useRef(onRollComplete);
  const isTurnBannerLockedRef = useRef(false);

  const { isMounted, clearPendingHaptics, runManagedHaptic, playSlotSound } = useSlotFeedback();
  const isAnimating = phase === "throw_cutin" || phase === "rolling";
  const stageMotion = useDiceStageMotion(isAnimating);

  const clearScheduledTimers = useCallback(() => {
    for (const timer of timersRef.current) {
      clearTimeout(timer);
    }
    timersRef.current = [];
  }, []);

  const resetStage = useCallback(() => {
    throwSeqRef.current += 1;
    clearScheduledTimers();
    clearPendingHaptics();
    inFlightAttemptKeyRef.current = null;
    phaseRef.current = "idle";
    setPhase("idle");
    setSettledResult(null);
    setIsHoldingResult(false);
    stageMotion.resetToIdleOnUI();
  }, [clearPendingHaptics, clearScheduledTimers, stageMotion]);

  useLayoutEffect(() => {
    onRollCompleteRef.current = onRollComplete;
    disabledRef.current = disabled;
    rollAttemptKeyRef.current = rollAttemptKey;
    if (rollAttemptKey !== lastCommittedAttemptKeyRef.current) {
      lastCommittedAttemptKeyRef.current = null;
    }
  }, [disabled, onRollComplete, rollAttemptKey]);

  const handleTurnBannerShown = useCallback(() => {
    if (phaseRef.current !== "settled") return;
    phaseRef.current = "idle";
    setPhase("idle");
    setSettledResult(null);
    stageMotion.resetToIdleOnUI();
  }, [stageMotion]);

  const turnBannerCtrl = useTurnChangeBanner({
    descriptor: turnBanner,
    isPresentationBusy: isAnimating || isHoldingResult,
    onBannerShown: handleTurnBannerShown,
  });
  const turnBannerOverlay = resolveEffectiveTurnBannerOverlay({
    turnBanner,
    turnBannerGuideText: undefined,
    turnBannerWaitingForOthers: undefined,
    turnBannerWaitingGuideText: undefined,
    isPresentationBusy: isAnimating || isHoldingResult,
    ctrl: turnBannerCtrl,
  });

  useLayoutEffect(() => {
    isTurnBannerLockedRef.current = turnBannerOverlay.isInputLocked;
  }, [turnBannerOverlay.isInputLocked]);

  useEffect(() => {
    if (
      shouldResetDiceRendererOnAttemptChange({
        disabled,
        rollAttemptKey,
        inFlightAttemptKey: inFlightAttemptKeyRef.current,
        phase: phaseRef.current,
      })
    ) {
      resetStage();
    }
  }, [disabled, resetStage, rollAttemptKey]);

  useEffect(() => {
    return () => {
      throwSeqRef.current += 1;
      clearScheduledTimers();
    };
  }, [clearScheduledTimers]);

  const topPill = useMemo(
    () => resolveSlotTopPillMeta(turnBanner, playerName, remainingRolls, tableLabel),
    [playerName, remainingRolls, tableLabel, turnBanner],
  );
  const turnKey = turnBanner?.turnKey;
  const displayedTopPill =
    phase !== "idle" && thrownTurn !== null && thrownTurn.turnKey !== turnKey
      ? thrownTurn.topPill
      : topPill;

  const scheduleTimer = useCallback((fn: () => void, delayMs: number) => {
    const timer = setTimeout(fn, Math.max(0, delayMs));
    timersRef.current.push(timer);
  }, []);

  const playSettledFeedback = useCallback(
    (result: OfflineDiceRollResult) => {
      if (result.isShonben || result.hand.kind === "HIFUMI") {
        playSlotSound("vita_miss");
        playVitaMissHaptic();
        return;
      }
      if (
        result.hand.kind === "PINZORO" ||
        result.hand.kind === "ARASHI" ||
        result.hand.kind === "SHIGORO"
      ) {
        playSlotSound("win");
        runManagedHaptic(playTenpaiHaptic);
        return;
      }
      playSlotSound("stop");
      playReelStopHaptic(false);
    },
    [playSlotSound, runManagedHaptic],
  );

  const handlePressThrow = useCallback(() => {
    if (
      !canStartDiceThrow({
        disabled: disabledRef.current,
        isTurnBannerLocked: isTurnBannerLockedRef.current,
        phase: phaseRef.current,
        rollAttemptKey: rollAttemptKeyRef.current,
        lastCommittedAttemptKey: lastCommittedAttemptKeyRef.current,
      })
    ) {
      return;
    }

    const rollResult = drawOfflineDiceRoll(
      { handRates: chinchiroRates, shonbenRatePercent },
      e2eSpinRng,
    );
    const plan = createDiceThrowAnimationPlan(rollResult, reducedMotion, e2eSpinRng);
    const capturedKey = rollAttemptKeyRef.current ?? null;

    clearScheduledTimers();
    clearPendingHaptics();
    throwSeqRef.current += 1;
    const seq = throwSeqRef.current;
    inFlightAttemptKeyRef.current = capturedKey;

    phaseRef.current = "throw_cutin";
    setPhase("throw_cutin");
    setSettledResult(null);
    setIsHoldingResult(false);
    setThrownTurn({ turnKey, topPill });
    setCutinKey((prev) => prev + 1);
    stageMotion.startAnimationOnUI(plan, rollResult.hand.kind === "PINZORO");

    playSlotSound("lever");
    runManagedHaptic(playLeverPullHaptic);

    scheduleTimer(() => {
      if (!isMounted() || throwSeqRef.current !== seq) return;
      phaseRef.current = "rolling";
      setPhase("rolling");
    }, plan.milestones.cutinEndMs);

    if (plan.milestones.rimSpillMs !== plan.milestones.firstImpactMs) {
      scheduleTimer(() => {
        if (!isMounted() || throwSeqRef.current !== seq) return;
        playSlotSound("stop");
        playReelStopHaptic(false);
      }, plan.milestones.firstImpactMs);
    }

    if (plan.milestones.rimSpillMs !== null) {
      scheduleTimer(() => {
        if (!isMounted() || throwSeqRef.current !== seq) return;
        playSlotSound("tenpai");
        playReelStopHaptic(true);
      }, plan.milestones.rimSpillMs);
    }

    scheduleTimer(() => {
      if (!isMounted() || throwSeqRef.current !== seq) return;
      const committable = canCommitDiceThrow({
        disabled: disabledRef.current,
        capturedAttemptKey: capturedKey,
        currentAttemptKey: rollAttemptKeyRef.current,
        lastCommittedAttemptKey: lastCommittedAttemptKeyRef.current,
      });
      if (!committable) {
        resetStage();
        return;
      }

      let accepted = false;
      try {
        accepted =
          onRollCompleteRef.current(rollResult.outcome, capturedKey ?? undefined) !== false;
      } catch {
        resetStage();
        return;
      }
      if (!accepted) {
        resetStage();
        return;
      }

      lastCommittedAttemptKeyRef.current = capturedKey;
      inFlightAttemptKeyRef.current = null;
      stageMotion.finishAnimationOnUI(plan.totalDurationMs);
      phaseRef.current = "settled";
      setPhase("settled");
      setSettledResult(rollResult);
      setIsHoldingResult(true);
      scheduleTimer(() => {
        if (!isMounted() || throwSeqRef.current !== seq) return;
        setIsHoldingResult(false);
      }, RESULT_HOLD_MS);
      playSettledFeedback(rollResult);
      announceDiceResultForIos(formatDiceFinalAnnouncement(rollResult, hideMultipliers));
    }, plan.milestones.settleMs);
  }, [
    chinchiroRates,
    clearPendingHaptics,
    clearScheduledTimers,
    e2eSpinRng,
    hideMultipliers,
    isMounted,
    playSettledFeedback,
    playSlotSound,
    reducedMotion,
    resetStage,
    runManagedHaptic,
    scheduleTimer,
    shonbenRatePercent,
    stageMotion,
    topPill,
    turnKey,
  ]);

  const handleStageLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured > 0) setStageWidth(measured);
  }, []);

  const bannerModel = useMemo(
    () =>
      formatDiceStageBanner({
        phase,
        settledResult,
        disabled,
        isTurnBannerLocked: turnBannerOverlay.isInputLocked,
        hideMultipliers,
        remainingRolls,
      }),
    [
      disabled,
      hideMultipliers,
      phase,
      remainingRolls,
      settledResult,
      turnBannerOverlay.isInputLocked,
    ],
  );
  const announcement = formatDiceFinalAnnouncement(
    phase === "settled" ? settledResult : null,
    hideMultipliers,
  );

  const stageHeight = Math.max(1, Math.round(stageWidth / DICE_ASPECT_RATIO));
  const canvasScale = stageWidth / DICE_CANVAS_WIDTH;
  const throwDisabled = disabled || isAnimating || turnBannerOverlay.isInputLocked;

  return (
    <View
      collapsable={false}
      onLayout={handleStageLayout}
      style={[styles.stageRoot, { height: stageHeight }]}
    >
      <Canvas pointerEvents="none" style={{ width: stageWidth, height: stageHeight }}>
        <Group transform={[{ scale: canvasScale }]}>
          <Picture picture={stageMotion.staticPicture} />
          <Picture picture={stageMotion.dynamicFramePicture} />
        </Group>
      </Canvas>

      <SlotTopPillOverlay
        canvasScale={canvasScale}
        isParent={displayedTopPill.isParent}
        isVitaPresentationActive={false}
        playerColor={displayedTopPill.playerColor}
        rect={DICE_STAGE_LAYOUT.topPill}
        role={displayedTopPill.role}
        roleLabel={displayedTopPill.roleLabel}
        text={displayedTopPill.text}
      />

      <DiceBowlStageOverlay
        announcement={announcement}
        bannerModel={bannerModel}
        canvasScale={canvasScale}
        isAnimating={isAnimating}
        onPressThrow={handlePressThrow}
        throwDisabled={throwDisabled}
      />

      <DiceThrowCutinOverlay
        cutinKey={cutinKey}
        playerName={playerName}
        reducedMotion={reducedMotion}
        roleLabel={topPill.roleLabel ?? (topPill.isParent ? "親" : tableLabel)}
        seatOrder={turnBanner?.seatOrder ?? 0}
        visible={phase === "throw_cutin"}
      />

      <TurnChangeBannerOverlay
        banner={turnBannerOverlay.banner}
        guideText={turnBannerOverlay.guideText}
        isDismissable={turnBannerOverlay.isDismissable}
        onTap={turnBannerCtrl.handleTap}
        reducedMotion={reducedMotion}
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
});
