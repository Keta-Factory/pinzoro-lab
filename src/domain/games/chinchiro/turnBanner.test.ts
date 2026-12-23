import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildChinchiroTurnKey,
  canDismissTurnBanner,
  createCasualChinchiroTurnBannerDescriptor,
  createChinchiroTurnBannerDescriptor,
  createInitialTurnBannerState,
  formatTurnBannerAccessibilityLabel,
  isTurnBannerBlockingSlotInput,
  resolveTurnBannerNextWakeDelayMs,
  shouldResetMarqueeOnTurnBannerTransition,
  TURN_BANNER_INPUT_GUARD_MS,
  TURN_BANNER_LINGER_MS,
  type TurnBannerState,
  transitionTurnBanner,
} from "@/domain/games/chinchiro/turnBanner";

const PARENT = { id: "player-parent", displayName: "タロウ", seatOrder: 0 } as const;
const CHILD_1 = { id: "player-child-1", displayName: "ハナコ", seatOrder: 1 } as const;
const CHILD_2 = { id: "player-child-2", displayName: "ケンジ", seatOrder: 2 } as const;

describe("turnBanner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ラウンド開始時の親1投目は余韻なしで即表示され、入力ガード後のみタップで閉じ、長時間放置しても自動消灯しない", () => {
    const parentDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
      parentHandLabel: "シゴロ",
      parentHandAccentColor: "#F6D395",
    });

    expect(parentDescriptor).toEqual({
      turnKey: buildChinchiroTurnKey({
        roundNo: 1,
        phase: "PARENT_TURN",
        activePlayerId: PARENT.id,
      }),
      playerId: PARENT.id,
      displayName: PARENT.displayName,
      role: "parent",
      seatOrder: PARENT.seatOrder,
      immediate: true,
    });
    expect(parentDescriptor?.parentHandLabel).toBeUndefined();
    expect(parentDescriptor?.parentHandAccentColor).toBeUndefined();

    const initial = createInitialTurnBannerState(parentDescriptor, false, Date.now());
    expect(initial.phase).toBe("visible");
    expect(isTurnBannerBlockingSlotInput(initial)).toBe(true);
    expect(canDismissTurnBanner(initial, Date.now())).toBe(false);
    expect(resolveTurnBannerNextWakeDelayMs(initial, Date.now())).toBe(TURN_BANNER_INPUT_GUARD_MS);

    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS - 1);
    const earlyTap = transitionTurnBanner(initial, { type: "TAP", nowMs: Date.now() });
    expect(earlyTap.phase).toBe("visible");
    expect(canDismissTurnBanner(earlyTap, Date.now())).toBe(false);
    expect(resolveTurnBannerNextWakeDelayMs(earlyTap, Date.now())).toBe(1);

    vi.advanceTimersByTime(60_000);
    const stillVisibleAfterLongWait = transitionTurnBanner(earlyTap, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(stillVisibleAfterLongWait.phase).toBe("visible");
    expect(isTurnBannerBlockingSlotInput(stillVisibleAfterLongWait)).toBe(true);
    expect(canDismissTurnBanner(stillVisibleAfterLongWait, Date.now())).toBe(true);
    expect(resolveTurnBannerNextWakeDelayMs(stillVisibleAfterLongWait, Date.now())).toBeNull();

    const dismissed = transitionTurnBanner(stillVisibleAfterLongWait, {
      type: "TAP",
      nowMs: Date.now(),
    });
    expect(dismissed.phase).toBe("dismissed");
    expect(isTurnBannerBlockingSlotInput(dismissed)).toBe(false);
    expect(canDismissTurnBanner(dismissed, Date.now())).toBe(false);
  });

  it("同一プレイヤーの目なし2投目・3投目では turnKey が変わらず dismissed のまま再表示されない", () => {
    const parentDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });

    let state = createInitialTurnBannerState(parentDescriptor, false, Date.now());
    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    state = transitionTurnBanner(state, { type: "TAP", nowMs: Date.now() });
    expect(state.phase).toBe("dismissed");

    const roll2Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    const afterRoll2 = transitionTurnBanner(state, {
      type: "SYNC",
      descriptor: roll2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(afterRoll2).toEqual(state);
    expect(afterRoll2.phase).toBe("dismissed");
    expect(isTurnBannerBlockingSlotInput(afterRoll2)).toBe(false);

    vi.advanceTimersByTime(1_000);
    const roll3Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    const afterRoll3 = transitionTurnBanner(afterRoll2, {
      type: "SYNC",
      descriptor: roll3Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(afterRoll3).toEqual(state);
    expect(afterRoll3.phase).toBe("dismissed");
    expect(shouldResetMarqueeOnTurnBannerTransition(afterRoll2, afterRoll3)).toBe(false);
  });

  it("親→子1・子1→子2の交代は550ms余韻を挟んで表示し、表示開始時だけマーキーをリセットし子のバナーに親の出目を含める", () => {
    const parentDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    let state = createInitialTurnBannerState(parentDescriptor, false, Date.now());
    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    state = transitionTurnBanner(state, { type: "TAP", nowMs: Date.now() });

    const child1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "5の目",
      parentHandAccentColor: "#F6D395",
    });
    expect(child1Descriptor?.role).toBe("child");
    expect(child1Descriptor?.immediate).toBe(false);
    expect(child1Descriptor?.parentHandLabel).toBe("5の目");
    expect(child1Descriptor?.parentHandAccentColor).toBe("#F6D395");

    const lingeringChild1 = transitionTurnBanner(state, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingeringChild1.phase).toBe("linger");
    expect(isTurnBannerBlockingSlotInput(lingeringChild1)).toBe(true);
    expect(shouldResetMarqueeOnTurnBannerTransition(state, lingeringChild1)).toBe(false);
    expect(resolveTurnBannerNextWakeDelayMs(lingeringChild1, Date.now())).toBe(
      TURN_BANNER_LINGER_MS,
    );

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS - 1);
    const beforeLingerEnds = transitionTurnBanner(lingeringChild1, {
      type: "LINGER_ELAPSED",
      nowMs: Date.now(),
    });
    expect(beforeLingerEnds.phase).toBe("linger");

    let scheduledState: TurnBannerState = beforeLingerEnds;
    const remainingDelay = resolveTurnBannerNextWakeDelayMs(scheduledState, Date.now());
    expect(remainingDelay).toBe(1);
    setTimeout(() => {
      scheduledState = transitionTurnBanner(scheduledState, {
        type: "LINGER_ELAPSED",
        nowMs: Date.now(),
      });
    }, remainingDelay ?? 0);

    vi.advanceTimersByTime(1);
    expect(scheduledState.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(beforeLingerEnds, scheduledState)).toBe(true);
    if (scheduledState.phase === "visible") {
      expect(scheduledState.descriptor.parentHandLabel).toBe("5の目");
      expect(scheduledState.descriptor.parentHandAccentColor).toBe("#F6D395");
    }

    const redundantSync = transitionTurnBanner(scheduledState, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(shouldResetMarqueeOnTurnBannerTransition(scheduledState, redundantSync)).toBe(false);

    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS - 1);
    expect(canDismissTurnBanner(scheduledState, Date.now())).toBe(false);
    vi.advanceTimersByTime(1);
    expect(canDismissTurnBanner(scheduledState, Date.now())).toBe(true);

    const child1Dismissed = transitionTurnBanner(scheduledState, {
      type: "TAP",
      nowMs: Date.now(),
    });
    expect(child1Dismissed.phase).toBe("dismissed");

    const child2Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_2,
      parentHandLabel: "5の目",
    });
    expect(child2Descriptor?.parentHandLabel).toBe("5の目");
    expect(child2Descriptor?.parentHandAccentColor).toBeUndefined();

    const lingeringChild2 = transitionTurnBanner(child1Dismissed, {
      type: "SYNC",
      descriptor: child2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingeringChild2.phase).toBe("linger");
    expect(isTurnBannerBlockingSlotInput(lingeringChild2)).toBe(true);

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS);
    const visibleChild2 = transitionTurnBanner(lingeringChild2, {
      type: "LINGER_ELAPSED",
      nowMs: Date.now(),
    });
    expect(visibleChild2.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(lingeringChild2, visibleChild2)).toBe(true);
  });

  it("SETTLED はどのフェーズからでも即 hidden に遷移し、次ラウンドの親ターンは即表示に戻る", () => {
    const settledDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "SETTLED",
      activePlayer: PARENT,
    });
    expect(settledDescriptor).toBeNull();

    const child1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "4の目",
    });
    const parent1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });

    const visibleState = createInitialTurnBannerState(parent1Descriptor, false, Date.now());
    const waitingState = createInitialTurnBannerState(parent1Descriptor, true, Date.now());
    const dismissedState = transitionTurnBanner(visibleState, {
      type: "TAP",
      nowMs: Date.now() + TURN_BANNER_INPUT_GUARD_MS,
    });
    const lingerState = transitionTurnBanner(dismissedState, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });

    for (const sourceState of [visibleState, waitingState, lingerState, dismissedState]) {
      const next = transitionTurnBanner(sourceState, {
        type: "SYNC",
        descriptor: settledDescriptor,
        isPresentationBusy: false,
        nowMs: Date.now(),
      });
      expect(next).toEqual({ phase: "hidden", lastTurnKey: null });
      expect(isTurnBannerBlockingSlotInput(next)).toBe(false);
    }

    const hiddenAfterSettled = transitionTurnBanner(lingerState, {
      type: "SYNC",
      descriptor: settledDescriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });

    const round2Parent = createChinchiroTurnBannerDescriptor({
      roundNo: 2,
      phase: "PARENT_TURN",
      activePlayer: CHILD_1,
    });
    const round2State = transitionTurnBanner(hiddenAfterSettled, {
      type: "SYNC",
      descriptor: round2Parent,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(round2State.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(hiddenAfterSettled, round2State)).toBe(true);
  });

  it("カットインやフリーズ再生中は waiting_presentation で待機し、余韻中の割り込みも一時停止して終了後に550ms余韻を開始する", () => {
    const parentDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    let state = createInitialTurnBannerState(parentDescriptor, false, Date.now());
    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    state = transitionTurnBanner(state, { type: "TAP", nowMs: Date.now() });

    const child1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "シゴロ",
    });

    const waitingDuringCutin = transitionTurnBanner(state, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: true,
      nowMs: Date.now(),
    });
    expect(waitingDuringCutin.phase).toBe("waiting_presentation");
    expect(isTurnBannerBlockingSlotInput(waitingDuringCutin)).toBe(true);
    expect(resolveTurnBannerNextWakeDelayMs(waitingDuringCutin, Date.now())).toBeNull();

    vi.advanceTimersByTime(2_000);
    const stillBusy = transitionTurnBanner(waitingDuringCutin, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: true,
      nowMs: Date.now(),
    });
    expect(stillBusy.phase).toBe("waiting_presentation");

    const lingerStarted = transitionTurnBanner(stillBusy, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingerStarted.phase).toBe("linger");
    expect(resolveTurnBannerNextWakeDelayMs(lingerStarted, Date.now())).toBe(TURN_BANNER_LINGER_MS);

    vi.advanceTimersByTime(200);
    const pausedByFreeze = transitionTurnBanner(lingerStarted, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: true,
      nowMs: Date.now(),
    });
    expect(pausedByFreeze.phase).toBe("waiting_presentation");
    expect(isTurnBannerBlockingSlotInput(pausedByFreeze)).toBe(true);

    vi.advanceTimersByTime(1_500);
    const resumedLinger = transitionTurnBanner(pausedByFreeze, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(resumedLinger.phase).toBe("linger");
    expect(resolveTurnBannerNextWakeDelayMs(resumedLinger, Date.now())).toBe(TURN_BANNER_LINGER_MS);

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS);
    const visibleAfterResume = transitionTurnBanner(resumedLinger, {
      type: "LINGER_ELAPSED",
      nowMs: Date.now(),
    });
    expect(visibleAfterResume.phase).toBe("visible");
  });

  it("子1のバナーを閉じる前に子2へ連続交代しても詰まらず子2のバナーへ切り替わる", () => {
    const child1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "3の目",
    });
    const visibleChild1 = createInitialTurnBannerState(child1Descriptor, false, Date.now());
    expect(visibleChild1.phase).toBe("visible");

    vi.advanceTimersByTime(100);
    const child2Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_2,
      parentHandLabel: "3の目",
    });
    const lingerChild2 = transitionTurnBanner(visibleChild1, {
      type: "SYNC",
      descriptor: child2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingerChild2.phase).toBe("linger");
    if (lingerChild2.phase === "linger") {
      expect(lingerChild2.descriptor.playerId).toBe(CHILD_2.id);
    }

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS);
    const visibleChild2 = transitionTurnBanner(lingerChild2, {
      type: "LINGER_ELAPSED",
      nowMs: Date.now(),
    });
    expect(visibleChild2.phase).toBe("visible");
    if (visibleChild2.phase === "visible") {
      expect(visibleChild2.descriptor.playerId).toBe(CHILD_2.id);
    }

    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    const dismissedChild2 = transitionTurnBanner(visibleChild2, {
      type: "TAP",
      nowMs: Date.now(),
    });
    expect(dismissedChild2.phase).toBe("dismissed");
    expect(isTurnBannerBlockingSlotInput(dismissedChild2)).toBe(false);
  });

  it("初期 hidden から immediate=false の子ターンを SYNC すると余韻なしで即 visible になり、activePlayer 未定義は null を返す", () => {
    expect(
      createChinchiroTurnBannerDescriptor({
        roundNo: 1,
        phase: "PARENT_TURN",
        activePlayer: undefined,
      }),
    ).toBeNull();

    const initialHidden = createInitialTurnBannerState(null, false, Date.now());
    expect(initialHidden).toEqual({ phase: "hidden", lastTurnKey: null });
    expect(isTurnBannerBlockingSlotInput(initialHidden)).toBe(false);
    expect(resolveTurnBannerNextWakeDelayMs(initialHidden, Date.now())).toBeNull();

    const child1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "4の目",
    });
    expect(child1Descriptor?.immediate).toBe(false);

    const visibleImmediately = transitionTurnBanner(initialHidden, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(visibleImmediately.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(initialHidden, visibleImmediately)).toBe(true);
  });

  it("shouldLinger=false の waiting_presentation は演出終了で直接 visible に遷移する", () => {
    const parentDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    const waitingParent = createInitialTurnBannerState(parentDescriptor, true, Date.now());
    expect(waitingParent.phase).toBe("waiting_presentation");
    if (waitingParent.phase === "waiting_presentation") {
      expect(waitingParent.shouldLinger).toBe(false);
    }

    vi.advanceTimersByTime(1_000);
    const visibleParent = transitionTurnBanner(waitingParent, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(visibleParent.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(waitingParent, visibleParent)).toBe(true);
    expect(resolveTurnBannerNextWakeDelayMs(visibleParent, Date.now())).toBe(
      TURN_BANNER_INPUT_GUARD_MS,
    );
  });

  it("visible 中に演出が割り込むと waiting_presentation へ退避し、再表示時に280ms入力ガードを再設定する", () => {
    const parentDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    const visible = createInitialTurnBannerState(parentDescriptor, false, Date.now());
    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    expect(canDismissTurnBanner(visible, Date.now())).toBe(true);

    const deferred = transitionTurnBanner(visible, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: true,
      nowMs: Date.now(),
    });
    expect(deferred.phase).toBe("waiting_presentation");
    if (deferred.phase === "waiting_presentation") {
      expect(deferred.shouldLinger).toBe(false);
    }
    expect(isTurnBannerBlockingSlotInput(deferred)).toBe(true);

    vi.advanceTimersByTime(1_200);
    const reopened = transitionTurnBanner(deferred, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(reopened.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(deferred, reopened)).toBe(true);
    expect(canDismissTurnBanner(reopened, Date.now())).toBe(false);
    expect(resolveTurnBannerNextWakeDelayMs(reopened, Date.now())).toBe(TURN_BANNER_INPUT_GUARD_MS);

    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS - 1);
    const blockedEarlyTap = transitionTurnBanner(reopened, { type: "TAP", nowMs: Date.now() });
    expect(blockedEarlyTap.phase).toBe("visible");

    vi.advanceTimersByTime(1);
    const dismissed = transitionTurnBanner(blockedEarlyTap, { type: "TAP", nowMs: Date.now() });
    expect(dismissed.phase).toBe("dismissed");
  });

  it("linger 中に showAtMs 以降の SYNC が来れば即 visible に昇格し、別プレイヤーへの連続切替時は新しい余韻タイマーへ張り替える", () => {
    const parentDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    const initial = createInitialTurnBannerState(parentDescriptor, false, Date.now());
    const child1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "5の目",
    });
    const child2Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_2,
      parentHandLabel: "5の目",
    });

    const lingerChild1 = transitionTurnBanner(initial, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingerChild1.phase).toBe("linger");

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS);
    const promotedBySync = transitionTurnBanner(lingerChild1, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(promotedBySync.phase).toBe("visible");

    const lingerAgain = transitionTurnBanner(initial, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    vi.advanceTimersByTime(300);
    const switchedDuringLinger = transitionTurnBanner(lingerAgain, {
      type: "SYNC",
      descriptor: child2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(switchedDuringLinger.phase).toBe("linger");
    if (switchedDuringLinger.phase === "linger") {
      expect(switchedDuringLinger.descriptor.playerId).toBe(CHILD_2.id);
      expect(switchedDuringLinger.showAtMs).toBe(Date.now() + TURN_BANNER_LINGER_MS);
    }

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS - 1);
    expect(
      transitionTurnBanner(switchedDuringLinger, { type: "LINGER_ELAPSED", nowMs: Date.now() })
        .phase,
    ).toBe("linger");
    vi.advanceTimersByTime(1);
    const visibleChild2 = transitionTurnBanner(switchedDuringLinger, {
      type: "LINGER_ELAPSED",
      nowMs: Date.now(),
    });
    expect(visibleChild2.phase).toBe("visible");
  });

  it("対象外フェーズの TAP と LINGER_ELAPSED は状態を変更しない厳密な no-op になる", () => {
    const parentDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    const child1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "2の目",
    });

    const hiddenState = createInitialTurnBannerState(null, false, Date.now());
    const waitingState = createInitialTurnBannerState(parentDescriptor, true, Date.now());
    const visibleState = createInitialTurnBannerState(parentDescriptor, false, Date.now());
    const dismissedState = transitionTurnBanner(visibleState, {
      type: "TAP",
      nowMs: Date.now() + TURN_BANNER_INPUT_GUARD_MS,
    });
    const lingerState = transitionTurnBanner(dismissedState, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });

    const futureMs = Date.now() + 10_000;
    for (const nonTappableState of [hiddenState, lingerState, waitingState, dismissedState]) {
      expect(transitionTurnBanner(nonTappableState, { type: "TAP", nowMs: futureMs })).toBe(
        nonTappableState,
      );
    }

    for (const nonLingerState of [hiddenState, visibleState, waitingState, dismissedState]) {
      expect(
        transitionTurnBanner(nonLingerState, { type: "LINGER_ELAPSED", nowMs: futureMs }),
      ).toBe(nonLingerState);
    }
  });

  it("formatTurnBannerAccessibilityLabel は王冠・丸ポチ・の番を含まず Maestro セレクタ契約に一致する", () => {
    const parentLabel = formatTurnBannerAccessibilityLabel(
      { role: "parent", displayName: "PLAYER 1" },
      "TAP TO START",
    );
    const childWithHandLabel = formatTurnBannerAccessibilityLabel(
      { role: "child", displayName: "PLAYER 2", parentHandLabel: "シゴロ（2倍）" },
      "TAP TO START",
    );
    const childConfirmLabel = formatTurnBannerAccessibilityLabel(
      { role: "child", displayName: "たろう", parentHandLabel: "4の目" },
      "TAP TO CONFIRM",
    );

    expect(parentLabel).toBe("NEXT PLAYER 親 PLAYER 1。TAP TO START");
    expect(childWithHandLabel).toBe("NEXT PLAYER 子 PLAYER 2。親の役 シゴロ（2倍）。TAP TO START");
    expect(childConfirmLabel).toBe("NEXT PLAYER 子 たろう。親の役 4の目。TAP TO CONFIRM");

    for (const label of [parentLabel, childWithHandLabel, childConfirmLabel]) {
      expect(label).not.toMatch(/[♛●]|の番/);
      expect(label).toMatch(/^NEXT PLAYER (親|子) .+。.*TAP TO (START|CONFIRM)$/);
    }
    expect(parentLabel).toMatch(/^NEXT PLAYER 親 .+。.*TAP TO (START|CONFIRM)$/);
    expect(childWithHandLabel).toMatch(/^NEXT PLAYER 子 .+。.*TAP TO (START|CONFIRM)$/);
    expect(childWithHandLabel).toContain("親の役 ");
  });

  it("createCasualChinchiroTurnBannerDescriptor は親/子を持たず先手・後手返し待ちバナーを生成する", () => {
    const first = createCasualChinchiroTurnBannerDescriptor({
      matchNumber: 1,
      turnSequence: 0,
      activePlayer: { id: "local-1", displayName: "PLAYER 1", seatOrder: 0 },
      roleLabel: "先手",
      immediate: true,
    });
    const second = createCasualChinchiroTurnBannerDescriptor({
      matchNumber: 1,
      turnSequence: 1,
      activePlayer: { id: "local-2", displayName: "PLAYER 2", seatOrder: 1 },
      roleLabel: "後手",
      immediate: false,
      firstRollLabel: "PLAYER 1 4のアラシ（返し待ち）",
      firstRollAccentColor: "#F59E0B",
    });

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (!first || !second) throw new Error("unreachable");

    expect(first.role).toBeNull();
    expect(second.role).toBeNull();
    expect(formatTurnBannerAccessibilityLabel(first, "TAP TO START")).toBe(
      "NEXT PLAYER 先手 PLAYER 1。TAP TO START",
    );
    expect(formatTurnBannerAccessibilityLabel(second, "TAP TO START")).toBe(
      "NEXT PLAYER 後手 PLAYER 2。先手 PLAYER 1 4のアラシ（返し待ち）。TAP TO START",
    );
  });
});
