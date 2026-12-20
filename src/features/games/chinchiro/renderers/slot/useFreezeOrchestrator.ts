import { makeImageFromView, type SkImage } from "@shopify/react-native-skia";
import {
  type ComponentRef,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { findNodeHandle, type View } from "react-native";
import {
  type FreezeAutoStopSchedule,
  resolveEffectiveSilentDelayMs,
  resolveFreezeAutoStopSchedule,
} from "@/domain/games/chinchiro/freeze";
import {
  FREEZE_COMPLETION_HOLD_MS,
  FREEZE_COMPLETION_HOLD_REDUCED_MS,
  FREEZE_PATTERN_TIMELINES,
  type FreezePattern,
} from "@/domain/games/chinchiro/freeze.data";
import type { PresentationCue, ReelIndex } from "@/domain/games/chinchiro/presentation";
import type { FreezeDrawRect } from "@/features/games/chinchiro/renderers/slot/drawFreezeSignatureSkia";
import type { ActiveFreezePresentation } from "@/features/games/chinchiro/renderers/slot/FreezePresentationLayer";
import { resolveFreezeResumeStopDelaysMs } from "@/features/games/chinchiro/renderers/slot/slotAttemptLifecycle";
import {
  createSnapshotImageLifecycle,
  disposeSnapshotImageOnce,
} from "@/features/games/chinchiro/renderers/slot/snapshotImageLifecycle";
import { playFreezeAutoStopHaptic } from "@/infrastructure/device/haptics";
import type { SlotSoundEffect } from "@/infrastructure/device/slotAudio";

type FreezeCue = Extract<PresentationCue, { readonly type: "FREEZE" }>;
type FreezeStageViewRef = RefObject<ComponentRef<typeof View> | null>;

interface StageCaptureResult {
  readonly image: SkImage | null;
  readonly bounds: FreezeDrawRect | null;
}

const SNAPSHOT_TIMEOUT_MS = 250;
const INITIAL_PULSES: readonly [number, number, number] = [0, 0, 0];
const AUTO_STOP_ORDERS: readonly (0 | 1 | 2)[] = [0, 1, 2];

export interface UseFreezeOrchestratorParams {
  readonly stageViewRef: FreezeStageViewRef;
  readonly disabled: boolean;
  readonly reducedMotion: boolean;
  readonly playSlotSound: (effect: SlotSoundEffect) => void;
  readonly onStartSlowRespin: (msPerFace: number, reelIndices?: readonly ReelIndex[]) => void;
  readonly onAutoStopReel: (reelIndex: ReelIndex, stopOrderIndex: 0 | 1 | 2) => void;
}

export interface FreezeOrchestratorHandle {
  readonly isInputLocked: boolean;
  readonly activeFreeze: ActiveFreezePresentation | null;
  readonly snapshotImage: SkImage | null;
  readonly stageBounds: FreezeDrawRect | null;
  readonly isAuraActive: boolean;
  readonly stopPulses: readonly [number, number, number];
  readonly startFreezeSequence: (cue: FreezeCue) => boolean;
  readonly resumeFreezeAutoStops: (
    remainingReels: readonly ReelIndex[],
    respinMsPerFace: number,
  ) => boolean;
  readonly dismissActiveFreeze: (freezeId?: number) => void;
  readonly scheduleCompletionCooldown: () => void;
  readonly cancelFreeze: () => void;
}

function resolveFreezeSoundDelayMs(pattern: FreezePattern, reducedMotion: boolean): number {
  if (pattern === "shatter") return 0;
  if (reducedMotion) return pattern === "hip_signature" ? 220 : 160;
  return FREEZE_PATTERN_TIMELINES[pattern].blackoutMs;
}

function measureStageBoundsSafe(stageViewRef: FreezeStageViewRef): Promise<FreezeDrawRect | null> {
  const node = stageViewRef.current;
  if (!node || typeof node.measureInWindow !== "function") {
    return Promise.resolve(null);
  }
  return new Promise<FreezeDrawRect | null>((resolve) => {
    let settled = false;
    const timerId = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, SNAPSHOT_TIMEOUT_MS);
    try {
      node.measureInWindow((x, y, width, height) => {
        if (settled) return;
        settled = true;
        clearTimeout(timerId);
        const valid =
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          Number.isFinite(width) &&
          Number.isFinite(height) &&
          width > 1 &&
          height > 1;
        resolve(valid ? { x, y, width, height } : null);
      });
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timerId);
        resolve(null);
      }
    }
  });
}

async function captureStageSnapshotSafe(
  stageViewRef: FreezeStageViewRef,
): Promise<StageCaptureResult> {
  const boundsPromise = measureStageBoundsSafe(stageViewRef);
  if (!stageViewRef.current) {
    return { image: null, bounds: await boundsPromise };
  }
  const viewTag = findNodeHandle(stageViewRef.current);
  if (viewTag === null || viewTag === undefined || viewTag === 0) {
    return { image: null, bounds: await boundsPromise };
  }

  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let image: SkImage | null = null;
  try {
    const capturePromise = makeImageFromView({ current: viewTag })
      .then((img) => {
        if (timedOut) {
          disposeSnapshotImageOnce(img);
          return null;
        }
        return img;
      })
      .catch(() => null);
    const timeoutPromise = new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        resolve(null);
      }, SNAPSHOT_TIMEOUT_MS);
    });
    image = await Promise.race([capturePromise, timeoutPromise]);
  } catch {
    image = null;
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
  return { image, bounds: await boundsPromise };
}

export function useFreezeOrchestrator({
  stageViewRef,
  disabled,
  reducedMotion,
  playSlotSound,
  onStartSlowRespin,
  onAutoStopReel,
}: UseFreezeOrchestratorParams): FreezeOrchestratorHandle {
  const [isInputLocked, setIsInputLocked] = useState(false);
  const [activeFreeze, setActiveFreeze] = useState<ActiveFreezePresentation | null>(null);
  const [snapshotImage, setSnapshotImage] = useState<SkImage | null>(null);
  const [stageBounds, setStageBounds] = useState<FreezeDrawRect | null>(null);
  const [isAuraActive, setIsAuraActive] = useState(false);
  const [stopPulses, setStopPulses] = useState<readonly [number, number, number]>(INITIAL_PULSES);

  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const freezeSeqRef = useRef(0);
  const activeFreezeIdRef = useRef<number | null>(null);
  const cooldownScheduledRef = useRef(false);
  const isCompletionCooldownRef = useRef(false);
  const scheduleRef = useRef<FreezeAutoStopSchedule | null>(null);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const hapticCleanupsRef = useRef<Set<() => void>>(new Set());
  const snapshotLifecycleRef = useRef(createSnapshotImageLifecycle<SkImage>());

  const latestRef = useRef({
    disabled,
    reducedMotion,
    playSlotSound,
    onStartSlowRespin,
    onAutoStopReel,
  });

  useLayoutEffect(() => {
    latestRef.current = {
      disabled,
      reducedMotion,
      playSlotSound,
      onStartSlowRespin,
      onAutoStopReel,
    };
  }, [disabled, onAutoStopReel, onStartSlowRespin, playSlotSound, reducedMotion]);

  const replaceSnapshotImage = useCallback((nextImage: SkImage | null) => {
    const active = snapshotLifecycleRef.current.replace(nextImage);
    setSnapshotImage(active);
  }, []);

  const clearManagedResources = useCallback(() => {
    for (const timerId of timersRef.current) clearTimeout(timerId);
    timersRef.current.clear();
    for (const cleanup of hapticCleanupsRef.current) cleanup();
    hapticCleanupsRef.current.clear();
  }, []);

  const cancelFreeze = useCallback(() => {
    runIdRef.current += 1;
    clearManagedResources();
    scheduleRef.current = null;
    activeFreezeIdRef.current = null;
    cooldownScheduledRef.current = true;
    isCompletionCooldownRef.current = false;
    setIsInputLocked(false);
    setIsAuraActive(false);
    setActiveFreeze(null);
    replaceSnapshotImage(null);
    setStageBounds(null);
    setStopPulses(INITIAL_PULSES);
  }, [clearManagedResources, replaceSnapshotImage]);

  const scheduleTimer = useCallback((delayMs: number, task: () => void) => {
    const timerId = setTimeout(
      () => {
        timersRef.current.delete(timerId);
        task();
      },
      Math.max(0, delayMs),
    );
    timersRef.current.add(timerId);
  }, []);

  const runManagedHaptic = useCallback((starter: (onComplete: () => void) => () => void) => {
    let done = false;
    let ref: (() => void) | null = null;
    const cleanup = starter(() => {
      done = true;
      if (ref !== null) hapticCleanupsRef.current.delete(ref);
    });
    if (!done) {
      ref = cleanup;
      hapticCleanupsRef.current.add(cleanup);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      isCompletionCooldownRef.current = false;
      clearManagedResources();
      snapshotLifecycleRef.current.clear();
    };
  }, [clearManagedResources]);

  useEffect(() => {
    if (!disabled || isCompletionCooldownRef.current) return;
    cancelFreeze();
  }, [cancelFreeze, disabled]);

  const bumpStopPulse = useCallback((reelIndex: ReelIndex) => {
    setStopPulses((prev) => {
      if (reelIndex === 0) return [prev[0] + 1, prev[1], prev[2]];
      if (reelIndex === 1) return [prev[0], prev[1] + 1, prev[2]];
      return [prev[0], prev[1], prev[2] + 1];
    });
  }, []);

  const beginFreezeOverlay = useCallback(
    (
      cue: FreezeCue,
      schedule: FreezeAutoStopSchedule,
      runId: number,
      captured: StageCaptureResult,
    ) => {
      if (!mountedRef.current || runIdRef.current !== runId || latestRef.current.disabled) {
        snapshotLifecycleRef.current.disposeImmediately(captured.image);
        return;
      }

      const isReduced = latestRef.current.reducedMotion;
      const startedAtMs = Date.now();
      freezeSeqRef.current += 1;
      activeFreezeIdRef.current = freezeSeqRef.current;
      replaceSnapshotImage(captured.image);
      setStageBounds(captured.bounds);
      setActiveFreeze({
        id: freezeSeqRef.current,
        pattern: cue.pattern,
        durationMs: schedule.overlayDurationMs,
        startedAtMs,
        targetDice: cue.targetDice,
      });

      const soundDelayMs = resolveFreezeSoundDelayMs(cue.pattern, isReduced);
      if (soundDelayMs <= 0) {
        latestRef.current.playSlotSound("pinzoro_freeze");
      } else {
        scheduleTimer(soundDelayMs, () => {
          if (mountedRef.current && runIdRef.current === runId && !latestRef.current.disabled) {
            latestRef.current.playSlotSound("pinzoro_freeze");
          }
        });
      }

      scheduleTimer(schedule.respinStartDelayMs, () => {
        if (!mountedRef.current || runIdRef.current !== runId || latestRef.current.disabled) return;
        setIsAuraActive(true);
        latestRef.current.onStartSlowRespin(cue.respinMsPerFace);
      });

      for (const orderIdx of AUTO_STOP_ORDERS) {
        scheduleTimer(schedule.stopDelaysMs[orderIdx], () => {
          if (!mountedRef.current || runIdRef.current !== runId || latestRef.current.disabled) {
            return;
          }
          latestRef.current.onAutoStopReel(orderIdx, orderIdx);
          if (!mountedRef.current || runIdRef.current !== runId || latestRef.current.disabled) {
            return;
          }
          bumpStopPulse(orderIdx);
          runManagedHaptic((onDone) => playFreezeAutoStopHaptic(orderIdx, isReduced, onDone));
          latestRef.current.playSlotSound("stop");
        });
      }
    },
    [bumpStopPulse, replaceSnapshotImage, runManagedHaptic, scheduleTimer],
  );

  const startFreezeSequence = useCallback(
    (cue: FreezeCue): boolean => {
      if (latestRef.current.disabled) return false;
      clearManagedResources();
      runIdRef.current += 1;
      const runId = runIdRef.current;
      const isReduced = latestRef.current.reducedMotion;
      const schedule = resolveFreezeAutoStopSchedule(cue.pattern, isReduced);
      const silentDelayMs = resolveEffectiveSilentDelayMs(cue.silentDelayMs, isReduced);

      scheduleRef.current = schedule;
      activeFreezeIdRef.current = null;
      cooldownScheduledRef.current = false;
      isCompletionCooldownRef.current = false;
      setIsInputLocked(true);
      setIsAuraActive(false);
      setActiveFreeze(null);
      replaceSnapshotImage(null);
      setStageBounds(null);
      setStopPulses(INITIAL_PULSES);

      const launch = () => {
        if (!mountedRef.current || runIdRef.current !== runId || latestRef.current.disabled) return;
        if (cue.pattern !== "shatter") {
          beginFreezeOverlay(cue, schedule, runId, { image: null, bounds: null });
          return;
        }
        void captureStageSnapshotSafe(stageViewRef).then((captured) => {
          beginFreezeOverlay(cue, schedule, runId, captured);
        });
      };

      if (silentDelayMs <= 0) launch();
      else scheduleTimer(silentDelayMs, launch);
      return true;
    },
    [beginFreezeOverlay, clearManagedResources, replaceSnapshotImage, scheduleTimer, stageViewRef],
  );

  const resumeFreezeAutoStops = useCallback(
    (remainingReels: readonly ReelIndex[], respinMsPerFace: number): boolean => {
      if (latestRef.current.disabled || remainingReels.length === 0) return false;
      clearManagedResources();
      runIdRef.current += 1;
      const runId = runIdRef.current;
      const isReduced = latestRef.current.reducedMotion;
      const delays = resolveFreezeResumeStopDelaysMs(remainingReels.length, isReduced);

      scheduleRef.current = null;
      activeFreezeIdRef.current = null;
      cooldownScheduledRef.current = false;
      isCompletionCooldownRef.current = false;
      setIsInputLocked(true);
      setIsAuraActive(true);
      setActiveFreeze(null);
      replaceSnapshotImage(null);
      setStageBounds(null);

      latestRef.current.onStartSlowRespin(respinMsPerFace, remainingReels);

      const startOrder = 3 - remainingReels.length;
      for (let i = 0; i < remainingReels.length; i += 1) {
        const reelIndex = remainingReels[i];
        const delayMs = delays[i];
        if (reelIndex === undefined || delayMs === undefined) continue;
        const stopOrder = (startOrder + i) as 0 | 1 | 2;
        scheduleTimer(delayMs, () => {
          if (!mountedRef.current || runIdRef.current !== runId || latestRef.current.disabled) {
            return;
          }
          latestRef.current.onAutoStopReel(reelIndex, stopOrder);
          if (!mountedRef.current || runIdRef.current !== runId || latestRef.current.disabled) {
            return;
          }
          bumpStopPulse(reelIndex);
          runManagedHaptic((onDone) => playFreezeAutoStopHaptic(stopOrder, isReduced, onDone));
          latestRef.current.playSlotSound("stop");
        });
      }
      return true;
    },
    [bumpStopPulse, clearManagedResources, replaceSnapshotImage, runManagedHaptic, scheduleTimer],
  );

  const dismissActiveFreeze = useCallback(
    (freezeId?: number) => {
      if (freezeId !== undefined && activeFreezeIdRef.current !== freezeId) {
        return;
      }
      activeFreezeIdRef.current = null;
      setActiveFreeze(null);
      replaceSnapshotImage(null);
      setStageBounds(null);
    },
    [replaceSnapshotImage],
  );

  const scheduleCompletionCooldown = useCallback(() => {
    if (cooldownScheduledRef.current || latestRef.current.disabled) return;
    cooldownScheduledRef.current = true;
    isCompletionCooldownRef.current = true;
    const runId = runIdRef.current;
    const fallbackHoldMs = latestRef.current.reducedMotion
      ? FREEZE_COMPLETION_HOLD_REDUCED_MS
      : FREEZE_COMPLETION_HOLD_MS;
    const holdMs = scheduleRef.current?.completionHoldMs ?? fallbackHoldMs;
    scheduleTimer(holdMs, () => {
      if (!mountedRef.current || runIdRef.current !== runId) {
        return;
      }
      isCompletionCooldownRef.current = false;
      scheduleRef.current = null;
      activeFreezeIdRef.current = null;
      setIsInputLocked(false);
      setIsAuraActive(false);
      setActiveFreeze(null);
      replaceSnapshotImage(null);
      setStageBounds(null);
    });
  }, [replaceSnapshotImage, scheduleTimer]);

  return {
    isInputLocked,
    activeFreeze,
    snapshotImage,
    stageBounds,
    isAuraActive,
    stopPulses,
    startFreezeSequence,
    resumeFreezeAutoStops,
    dismissActiveFreeze,
    scheduleCompletionCooldown,
    cancelFreeze,
  };
}
