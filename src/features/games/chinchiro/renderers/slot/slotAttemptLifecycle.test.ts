import { describe, expect, it } from "vitest";
import { FREEZE_RESPIN_MS_PER_FACE } from "@/domain/games/chinchiro/freeze.data";
import {
  createInitialSlotSpinState,
  type SlotSpinConfig,
  type SlotSpinState,
  transitionSlotSpin,
} from "@/domain/games/chinchiro/slotSession";
import {
  hasUncommittedSlotSpin,
  resolveFreezeResumePlan,
  resolveFreezeResumeStopDelaysMs,
  resolveRemainingFreezeReels,
  resolveSlotAttemptLifecycleAction,
  shouldAcceptAuthoritativeRollResult,
  shouldPlayCommittedWinSound,
  shouldUnlockAbortedVitaReel,
} from "@/features/games/chinchiro/renderers/slot/slotAttemptLifecycle";

function createSpinStateWithSeq(
  seq: readonly number[],
  config: SlotSpinConfig = { allowVita: false },
  presentationSeq?: readonly number[],
): SlotSpinState {
  let idx = 0;
  let presIdx = 0;
  return transitionSlotSpin(
    createInitialSlotSpinState(),
    { type: "SPIN_START" },
    config,
    () => seq[idx++] ?? 0.99,
    presentationSeq ? () => presentationSeq[presIdx++] ?? 0.99 : undefined,
  ).state;
}

describe("slotAttemptLifecycle", () => {
  it("同一attemptキーの一時disabledでは内部出目・停止状態・演出予定を保持し復帰後に再抽選できない", () => {
    const attemptKey = "round:1:actor:host:roll:0";
    const config: SlotSpinConfig = { allowVita: false };
    const started = createSpinStateWithSeq([0.1, 0.4, 0.7, 0.99, 0.01], config);
    const afterFirstStop = transitionSlotSpin(
      started,
      { type: "REEL_STOP", reelIndex: 0 },
      config,
    ).state;

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: attemptKey,
        inFlightAttemptKey: attemptKey,
        spinState: afterFirstStop,
        isResultCommitted: false,
        isFreezeLocked: false,
      }),
    ).toBe("keep");

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: false,
        rollAttemptKey: attemptKey,
        inFlightAttemptKey: attemptKey,
        spinState: afterFirstStop,
        isResultCommitted: false,
        isFreezeLocked: false,
      }),
    ).toBe("keep");

    const retryLever = transitionSlotSpin(
      afterFirstStop,
      { type: "SPIN_START" },
      config,
      () => 0.9,
    );
    expect(retryLever.state).toBe(afterFirstStop);
    expect(retryLever.emittedCues).toEqual([]);

    const afterSecondStop = transitionSlotSpin(
      afterFirstStop,
      { type: "REEL_STOP", reelIndex: 1 },
      config,
    ).state;
    const completed = transitionSlotSpin(
      afterSecondStop,
      { type: "REEL_STOP", reelIndex: 2 },
      config,
    ).state;
    expect(completed.phase).toBe("completed");
    expect(completed.finalDice).toEqual(started.internalDice);
  });

  it("試行キー変更またはキー消滅(ターン終了/SETTLED)時はdisabledに関わらず破棄(reset)を返す", () => {
    const spinning = createSpinStateWithSeq([0.1, 0.2, 0.3, 0.99, 0.01]);

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: "round:1:actor:child1:roll:0",
        inFlightAttemptKey: "round:1:actor:host:roll:0",
        spinState: spinning,
        isResultCommitted: false,
        isFreezeLocked: false,
      }),
    ).toBe("reset");

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: false,
        rollAttemptKey: "round:1:actor:host:roll:1",
        inFlightAttemptKey: "round:1:actor:host:roll:0",
        spinState: spinning,
        isResultCommitted: false,
        isFreezeLocked: false,
      }),
    ).toBe("reset");

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: undefined,
        inFlightAttemptKey: "round:1:actor:host:roll:0",
        spinState: spinning,
        isResultCommitted: false,
        isFreezeLocked: false,
      }),
    ).toBe("reset");

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: undefined,
        inFlightAttemptKey: null,
        spinState: spinning,
        isResultCommitted: false,
        isFreezeLocked: false,
      }),
    ).toBe("reset");
  });

  it("フリーズ発動中の一時disabledはsuspend_freezeし、同一キー復帰時にresume_freezeで残りリールを完走できる", () => {
    const attemptKey = "round:2:actor:host:roll:0";
    const config: SlotSpinConfig = { allowVita: false };
    const frozenAtStart = createSpinStateWithSeq([0.05, 0.05, 0.05, 0.01], config, [0.1, 0.1, 0.5]);
    expect(frozenAtStart.freeze.triggered).toBe(true);
    expect(frozenAtStart.internalDice).toEqual([1, 1, 1]);

    const afterReel0 = transitionSlotSpin(
      frozenAtStart,
      { type: "REEL_STOP", reelIndex: 0 },
      config,
    ).state;

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: attemptKey,
        inFlightAttemptKey: attemptKey,
        spinState: afterReel0,
        isResultCommitted: false,
        isFreezeLocked: true,
      }),
    ).toBe("suspend_freeze");

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: false,
        rollAttemptKey: attemptKey,
        inFlightAttemptKey: attemptKey,
        spinState: afterReel0,
        isResultCommitted: false,
        isFreezeLocked: false,
      }),
    ).toBe("resume_freeze");

    const remaining = resolveRemainingFreezeReels(afterReel0.stoppedReels);
    expect(remaining).toEqual([1, 2]);
    expect(resolveFreezeResumeStopDelaysMs(remaining.length, false)).toEqual([280, 620]);
    expect(resolveFreezeResumeStopDelaysMs(remaining.length, true)).toEqual([160, 340]);

    let state = afterReel0;
    for (const reelIndex of remaining) {
      state = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex }, config).state;
    }
    expect(state.phase).toBe("completed");
    expect(state.finalDice).toEqual([1, 1, 1]);

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: false,
        rollAttemptKey: attemptKey,
        inFlightAttemptKey: attemptKey,
        spinState: afterReel0,
        isResultCommitted: false,
        isFreezeLocked: true,
      }),
    ).toBe("keep");
  });

  it("確定済みスピンやidleはdisabledでもkeepを返す", () => {
    const idle = createInitialSlotSpinState();
    expect(hasUncommittedSlotSpin(idle, false)).toBe(false);
    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: undefined,
        inFlightAttemptKey: null,
        spinState: idle,
        isResultCommitted: false,
        isFreezeLocked: false,
      }),
    ).toBe("keep");

    const config: SlotSpinConfig = { allowVita: false };
    let state = createSpinStateWithSeq([0.2, 0.5, 0.8, 0.99, 0.01], config);
    for (const reelIndex of [0, 1, 2] as const) {
      state = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex }, config).state;
    }
    expect(hasUncommittedSlotSpin(state, true)).toBe(false);
    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: undefined,
        inFlightAttemptKey: null,
        spinState: state,
        isResultCommitted: true,
        isFreezeLocked: false,
      }),
    ).toBe("keep");
  });

  it("resolveFreezeResumePlanは未停止リールとtriggerの速度を伝搬し、trigger欠損時は既定速度へフォールバックする", () => {
    const config: SlotSpinConfig = { allowVita: false };
    const frozen = createSpinStateWithSeq([0.05, 0.05, 0.05, 0.01], config, [0.1, 0.1, 0.5]);
    const afterReel0 = transitionSlotSpin(
      frozen,
      { type: "REEL_STOP", reelIndex: 0 },
      config,
    ).state;

    expect(resolveFreezeResumePlan(afterReel0)).toEqual({
      remainingReels: [1, 2],
      respinMsPerFace: FREEZE_RESPIN_MS_PER_FACE,
    });

    const customTrigger = afterReel0.freeze.trigger
      ? { ...afterReel0.freeze.trigger, respinMsPerFace: 240 }
      : null;
    expect(
      resolveFreezeResumePlan({
        ...afterReel0,
        freeze: { triggered: true, trigger: customTrigger },
      }),
    ).toEqual({
      remainingReels: [1, 2],
      respinMsPerFace: 240,
    });

    expect(
      resolveFreezeResumePlan({
        ...afterReel0,
        freeze: { triggered: true, trigger: null },
      }),
    ).toEqual({
      remainingReels: [1, 2],
      respinMsPerFace: FREEZE_RESPIN_MS_PER_FACE,
    });
  });

  it("shouldUnlockAbortedVitaReelはdisabledやフリーズ競合で未停止ビタ確定が棄却された時のみtrueを返す", () => {
    const config: SlotSpinConfig = { allowVita: true };
    const started = createSpinStateWithSeq([0.05, 0.05, 0.05, 0.99, 0.01, 0.1], config);
    const after1 = transitionSlotSpin(started, { type: "REEL_STOP", reelIndex: 0 }, config).state;
    const after2 = transitionSlotSpin(after1, { type: "REEL_STOP", reelIndex: 1 }, config).state;
    expect(after2.vita.active).toBe(true);

    expect(shouldUnlockAbortedVitaReel(after2, 2, true, false)).toBe(true);
    expect(shouldUnlockAbortedVitaReel(after2, 2, false, true)).toBe(true);
    expect(shouldUnlockAbortedVitaReel(after2, 2, false, false)).toBe(false);
    expect(shouldUnlockAbortedVitaReel(after2, 0, true, false)).toBe(false);

    const completed = transitionSlotSpin(
      after2,
      { type: "REEL_STOP", reelIndex: 2, observedFace: 1 },
      config,
    ).state;
    expect(shouldUnlockAbortedVitaReel(completed, 2, true, false)).toBe(false);

    const frozenSpinning = {
      ...after2,
      freeze: { triggered: true, trigger: after2.freeze.trigger },
    };
    expect(shouldUnlockAbortedVitaReel(frozenSpinning, 2, false, false)).toBe(true);
    expect(shouldUnlockAbortedVitaReel(frozenSpinning, 0, false, false)).toBe(false);
  });

  it("フリーズ第3自動停止コミット後のクールダウン中はdisabledになってもsuspend_freezeせずkeepを返す", () => {
    const config: SlotSpinConfig = { allowVita: false };
    let state = createSpinStateWithSeq([0.05, 0.05, 0.05, 0.01], config, [0.1, 0.1, 0.5]);
    expect(state.freeze.triggered).toBe(true);
    for (const reelIndex of [0, 1, 2] as const) {
      state = transitionSlotSpin(state, { type: "REEL_STOP", reelIndex }, config).state;
    }
    expect(state.phase).toBe("completed");
    expect(state.freeze.triggered).toBe(true);

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: "round:2:actor:child1:roll:0",
        inFlightAttemptKey: null,
        spinState: state,
        isResultCommitted: true,
        isFreezeLocked: true,
      }),
    ).toBe("keep");
  });

  it("shouldAcceptAuthoritativeRollResultは最新の有効試行のみ受け入れ古い応答・不一致・ロック中を拒否する", () => {
    const validInput = {
      isMounted: true,
      isLatestRequest: true,
      disabled: false,
      isFreezeLocked: false,
      isTurnBannerLocked: false,
      spinPhase: "idle" as const,
      expectedAttemptKey: "1:p1:0",
      currentAttemptKey: "1:p1:0",
      responseAttemptKey: "1:p1:0",
    };

    expect(shouldAcceptAuthoritativeRollResult(validInput)).toBe(true);
    expect(shouldAcceptAuthoritativeRollResult({ ...validInput, spinPhase: "completed" })).toBe(
      true,
    );
    expect(shouldAcceptAuthoritativeRollResult({ ...validInput, isMounted: false })).toBe(false);
    expect(shouldAcceptAuthoritativeRollResult({ ...validInput, isLatestRequest: false })).toBe(
      false,
    );
    expect(shouldAcceptAuthoritativeRollResult({ ...validInput, disabled: true })).toBe(false);
    expect(shouldAcceptAuthoritativeRollResult({ ...validInput, isFreezeLocked: true })).toBe(
      false,
    );
    expect(shouldAcceptAuthoritativeRollResult({ ...validInput, isTurnBannerLocked: true })).toBe(
      false,
    );
    expect(shouldAcceptAuthoritativeRollResult({ ...validInput, spinPhase: "spinning" })).toBe(
      false,
    );
    expect(
      shouldAcceptAuthoritativeRollResult({ ...validInput, currentAttemptKey: "1:p1:1" }),
    ).toBe(false);
    expect(
      shouldAcceptAuthoritativeRollResult({ ...validInput, responseAttemptKey: "1:p2:0" }),
    ).toBe(false);
    expect(shouldAcceptAuthoritativeRollResult({ ...validInput, responseAttemptKey: null })).toBe(
      false,
    );
  });

  it("非同期commitRoll進行中の完了状態ではrollAttemptKey変化や一時disabledでもreset/suspend_freezeせずkeepを返す", () => {
    const config: SlotSpinConfig = { allowVita: false };
    let completed = createSpinStateWithSeq([0.05, 0.05, 0.05, 0.01], config, [0.1, 0.1, 0.5]);
    for (const reelIndex of [0, 1, 2] as const) {
      completed = transitionSlotSpin(completed, { type: "REEL_STOP", reelIndex }, config).state;
    }
    expect(completed.phase).toBe("completed");
    expect(completed.freeze.triggered).toBe(true);

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: "1:p2:0",
        inFlightAttemptKey: "1:p1:0",
        spinState: completed,
        isResultCommitted: false,
        isFreezeLocked: true,
        isCommittingRoll: true,
      }),
    ).toBe("keep");

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: "1:p1:0",
        inFlightAttemptKey: "1:p1:0",
        spinState: completed,
        isResultCommitted: false,
        isFreezeLocked: true,
        isCommittingRoll: true,
      }),
    ).toBe("keep");

    expect(
      resolveSlotAttemptLifecycleAction({
        disabled: true,
        rollAttemptKey: "1:p2:0",
        inFlightAttemptKey: "1:p1:0",
        spinState: completed,
        isResultCommitted: false,
        isFreezeLocked: true,
        isCommittingRoll: false,
      }),
    ).toBe("reset");
  });

  it("shouldPlayCommittedWinSoundは確定成功後の勝ち役・フリーズのみtrueを返し未確定や目なし・ヒフミではfalseを返す", () => {
    const config: SlotSpinConfig = { allowVita: false };
    const completeWithDice = (
      dice: readonly [1 | 2 | 3 | 4 | 5 | 6, 1 | 2 | 3 | 4 | 5 | 6, 1 | 2 | 3 | 4 | 5 | 6],
    ) => {
      let state = transitionSlotSpin(
        createInitialSlotSpinState(),
        { type: "SPIN_START", predeterminedDice: dice },
        config,
        () => 0.99,
      ).state;
      for (const reelIndex of [0, 1, 2] as const) {
        state = transitionSlotSpin(
          state,
          { type: "REEL_STOP", reelIndex },
          config,
          () => 0.99,
        ).state;
      }
      return state;
    };

    const shigoro = completeWithDice([4, 5, 6]);
    const menashi = completeWithDice([1, 4, 6]);
    const hifumi = completeWithDice([1, 2, 3]);
    let freezeCompleted = createSpinStateWithSeq([0.05, 0.05, 0.05, 0.01], config, [0.1, 0.1, 0.5]);
    for (const reelIndex of [0, 1, 2] as const) {
      freezeCompleted = transitionSlotSpin(
        freezeCompleted,
        { type: "REEL_STOP", reelIndex },
        config,
      ).state;
    }

    expect(shouldPlayCommittedWinSound(shigoro, false)).toBe(false);
    expect(shouldPlayCommittedWinSound(shigoro, true)).toBe(true);
    expect(shouldPlayCommittedWinSound(freezeCompleted, false)).toBe(false);
    expect(shouldPlayCommittedWinSound(freezeCompleted, true)).toBe(true);
    expect(shouldPlayCommittedWinSound(menashi, true)).toBe(false);
    expect(shouldPlayCommittedWinSound(hifumi, true)).toBe(false);
    expect(shouldPlayCommittedWinSound(createInitialSlotSpinState(), true)).toBe(false);
  });
});
