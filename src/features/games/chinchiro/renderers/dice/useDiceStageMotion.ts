import { useCallback, useEffect, useMemo } from "react";
import {
  type FrameInfo,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import {
  createIdleDicePoses,
  type DiceThrowAnimationPlan,
  evaluateDiceThrowFrame,
} from "@/domain/games/chinchiro/diceMotion";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import {
  createDiceDynamicFramePicture,
  getCachedDiceStaticPicture,
} from "@/features/games/chinchiro/renderers/dice/drawDiceStageSkia";

const INITIAL_IDLE_DICE: DiceRoll = [1, 3, 5];

export function useDiceStageMotion(isAnimating: boolean) {
  const staticPicture = useMemo(() => getCachedDiceStaticPicture(), []);
  const planShared = useSharedValue<DiceThrowAnimationPlan | null>(null);
  const elapsedMsShared = useSharedValue(0);
  const startTimestampShared = useSharedValue<number | null>(null);
  const idleDiceShared = useSharedValue<DiceRoll>(INITIAL_IDLE_DICE);
  const isPinzoroSettledShared = useSharedValue(false);

  const handleFrame = useCallback(
    (frameInfo: FrameInfo) => {
      "worklet";
      const plan = planShared.value;
      if (plan === null || elapsedMsShared.value >= plan.totalDurationMs) return;
      if (startTimestampShared.value === null) {
        startTimestampShared.value = frameInfo.timestamp;
      }
      elapsedMsShared.value = Math.min(
        frameInfo.timestamp - startTimestampShared.value,
        plan.totalDurationMs,
      );
    },
    [elapsedMsShared, planShared, startTimestampShared],
  );

  const frameCallback = useFrameCallback(handleFrame, false);
  useEffect(() => {
    frameCallback.setActive(isAnimating);
    return () => {
      frameCallback.setActive(false);
    };
  }, [frameCallback, isAnimating]);

  const startAnimationOnUI = useCallback(
    (plan: DiceThrowAnimationPlan, isPinzoro: boolean) => {
      scheduleOnUI(() => {
        planShared.value = plan;
        elapsedMsShared.value = 0;
        startTimestampShared.value = null;
        isPinzoroSettledShared.value = isPinzoro;
      });
    },
    [elapsedMsShared, isPinzoroSettledShared, planShared, startTimestampShared],
  );

  const finishAnimationOnUI = useCallback(
    (totalDurationMs: number) => {
      scheduleOnUI(() => {
        elapsedMsShared.value = totalDurationMs;
      });
    },
    [elapsedMsShared],
  );

  const resetToIdleOnUI = useCallback(
    (dice: DiceRoll = INITIAL_IDLE_DICE) => {
      scheduleOnUI(() => {
        planShared.value = null;
        elapsedMsShared.value = 0;
        idleDiceShared.value = dice;
        isPinzoroSettledShared.value = false;
      });
    },
    [elapsedMsShared, idleDiceShared, isPinzoroSettledShared, planShared],
  );

  const dynamicFramePicture = useDerivedValue(() => {
    const plan = planShared.value;
    if (plan === null) {
      return createDiceDynamicFramePicture({
        dice: createIdleDicePoses(idleDiceShared.value, false, null, 1),
        bowlShakeX: 0,
        rimImpactProgress: 0,
        spillArcVisible: false,
        spillDirection: 1,
        isShonbenResult: false,
        isPinzoroResult: false,
        isRolling: false,
      });
    }

    const frame = evaluateDiceThrowFrame(plan, elapsedMsShared.value);
    const isSettled = frame.phase === "settled";
    return createDiceDynamicFramePicture({
      dice: frame.dice,
      bowlShakeX: frame.bowlShakeX,
      rimImpactProgress: frame.rimImpactProgress,
      spillArcVisible: frame.spillArcVisible,
      spillDirection: frame.spillDirection,
      isShonbenResult: plan.isShonben && frame.spillArcVisible,
      isPinzoroResult: isSettled && !plan.isShonben && isPinzoroSettledShared.value,
      isRolling: frame.phase === "rolling",
    });
  }, []);

  return useMemo(
    () => ({
      staticPicture,
      dynamicFramePicture,
      startAnimationOnUI,
      finishAnimationOnUI,
      resetToIdleOnUI,
    }),
    [dynamicFramePicture, finishAnimationOnUI, resetToIdleOnUI, startAnimationOnUI, staticPicture],
  );
}
