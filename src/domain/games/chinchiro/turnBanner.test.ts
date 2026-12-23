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
  type TurnBannerConfirmedHand,
  type TurnBannerState,
  transitionTurnBanner,
} from "@/domain/games/chinchiro/turnBanner";

const PARENT = { id: "player-parent", displayName: "タロウ", seatOrder: 0 } as const;
const CHILD_1 = { id: "player-child-1", displayName: "ハナコ", seatOrder: 1 } as const;
const CHILD_2 = { id: "player-child-2", displayName: "ケンジ", seatOrder: 2 } as const;

const CONFIRMED_CHILDREN: readonly TurnBannerConfirmedHand[] = [
  {
    playerId: CHILD_1.id,
    displayName: CHILD_1.displayName,
    handLabel: "5の目",
    accentColor: "#34D399",
  },
  {
    playerId: CHILD_2.id,
    displayName: CHILD_2.displayName,
    handLabel: "シゴロ（2倍）",
    accentColor: "#38BDF8",
  },
];

function makeChildBanner(
  activePlayer: typeof CHILD_1 | typeof CHILD_2,
  activeChildIndex: number,
  roundNo = 1,
) {
  return createChinchiroTurnBannerDescriptor({
    roundNo,
    phase: "CHILD_TURNS",
    activePlayer,
    activeChildIndex,
  });
}

function makeParentBanner(
  activeChildIndex = 2,
  confirmedHands: readonly TurnBannerConfirmedHand[] = CONFIRMED_CHILDREN,
  roundNo = 1,
) {
  return createChinchiroTurnBannerDescriptor({
    roundNo,
    phase: "PARENT_TURN",
    activePlayer: PARENT,
    activeChildIndex,
    confirmedHands,
  });
}

describe("turnBanner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ラウンド開始時の子1投目は余韻なしで即表示され、入力ガード後のみタップで閉じ、長時間放置しても自動消灯しない", () => {
    const child1Descriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      activeChildIndex: 0,
      confirmedHands: CONFIRMED_CHILDREN,
    });

    expect(child1Descriptor).toEqual({
      turnKey: buildChinchiroTurnKey({
        roundNo: 1,
        phase: "CHILD_TURNS",
        activePlayerId: CHILD_1.id,
      }),
      playerId: CHILD_1.id,
      displayName: CHILD_1.displayName,
      role: "child",
      seatOrder: CHILD_1.seatOrder,
      immediate: true,
    });
    expect(child1Descriptor?.confirmedHands).toBeUndefined();

    const omittedIndexDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
    });
    expect(omittedIndexDescriptor?.immediate).toBe(false);

    const initial = createInitialTurnBannerState(child1Descriptor, false, Date.now());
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
      descriptor: child1Descriptor,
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
    const child1Descriptor = makeChildBanner(CHILD_1, 0);

    let state = createInitialTurnBannerState(child1Descriptor, false, Date.now());
    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    state = transitionTurnBanner(state, { type: "TAP", nowMs: Date.now() });
    expect(state.phase).toBe("dismissed");

    const afterRoll2 = transitionTurnBanner(state, {
      type: "SYNC",
      descriptor: makeChildBanner(CHILD_1, 0),
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(afterRoll2).toEqual(state);
    expect(afterRoll2.phase).toBe("dismissed");
    expect(isTurnBannerBlockingSlotInput(afterRoll2)).toBe(false);

    vi.advanceTimersByTime(1_000);
    const afterRoll3 = transitionTurnBanner(afterRoll2, {
      type: "SYNC",
      descriptor: makeChildBanner(CHILD_1, 0),
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(afterRoll3).toEqual(state);
    expect(afterRoll3.phase).toBe("dismissed");
    expect(shouldResetMarqueeOnTurnBannerTransition(afterRoll2, afterRoll3)).toBe(false);
  });

  it("子1→子2・子2→親の交代は550ms余韻を挟んで表示し、表示開始時だけマーキーをリセットし親のバナーに確定済みの子の役を含める", () => {
    let state = createInitialTurnBannerState(makeChildBanner(CHILD_1, 0), false, Date.now());
    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    state = transitionTurnBanner(state, { type: "TAP", nowMs: Date.now() });

    const child2Descriptor = makeChildBanner(CHILD_2, 1);
    expect(child2Descriptor?.role).toBe("child");
    expect(child2Descriptor?.immediate).toBe(false);
    expect(child2Descriptor?.confirmedHands).toBeUndefined();

    const lingeringChild2 = transitionTurnBanner(state, {
      type: "SYNC",
      descriptor: child2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingeringChild2.phase).toBe("linger");
    expect(isTurnBannerBlockingSlotInput(lingeringChild2)).toBe(true);
    expect(shouldResetMarqueeOnTurnBannerTransition(state, lingeringChild2)).toBe(false);
    expect(resolveTurnBannerNextWakeDelayMs(lingeringChild2, Date.now())).toBe(
      TURN_BANNER_LINGER_MS,
    );

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS - 1);
    const beforeLingerEnds = transitionTurnBanner(lingeringChild2, {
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

    const redundantSync = transitionTurnBanner(scheduledState, {
      type: "SYNC",
      descriptor: child2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(shouldResetMarqueeOnTurnBannerTransition(scheduledState, redundantSync)).toBe(false);

    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS - 1);
    expect(canDismissTurnBanner(scheduledState, Date.now())).toBe(false);
    vi.advanceTimersByTime(1);
    expect(canDismissTurnBanner(scheduledState, Date.now())).toBe(true);

    const child2Dismissed = transitionTurnBanner(scheduledState, {
      type: "TAP",
      nowMs: Date.now(),
    });
    expect(child2Dismissed.phase).toBe("dismissed");

    const parentDescriptor = makeParentBanner(2);
    expect(parentDescriptor?.role).toBe("parent");
    expect(parentDescriptor?.immediate).toBe(false);
    expect(parentDescriptor?.confirmedHands).toEqual(CONFIRMED_CHILDREN);

    const lingeringParent = transitionTurnBanner(child2Dismissed, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingeringParent.phase).toBe("linger");
    expect(isTurnBannerBlockingSlotInput(lingeringParent)).toBe(true);

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS);
    const visibleParent = transitionTurnBanner(lingeringParent, {
      type: "LINGER_ELAPSED",
      nowMs: Date.now(),
    });
    expect(visibleParent.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(lingeringParent, visibleParent)).toBe(true);
    if (visibleParent.phase === "visible") {
      expect(visibleParent.descriptor.confirmedHands).toEqual(CONFIRMED_CHILDREN);
    }
  });

  it("SETTLED はどのフェーズからでも即 hidden に遷移し、次ラウンドの子1ターンは即表示に戻る", () => {
    const settledDescriptor = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "SETTLED",
      activePlayer: PARENT,
    });
    expect(settledDescriptor).toBeNull();

    const child1Descriptor = makeChildBanner(CHILD_1, 0);
    const parent1Descriptor = makeParentBanner(2);

    const visibleState = createInitialTurnBannerState(child1Descriptor, false, Date.now());
    const waitingState = createInitialTurnBannerState(child1Descriptor, true, Date.now());
    const dismissedState = transitionTurnBanner(visibleState, {
      type: "TAP",
      nowMs: Date.now() + TURN_BANNER_INPUT_GUARD_MS,
    });
    const lingerState = transitionTurnBanner(dismissedState, {
      type: "SYNC",
      descriptor: parent1Descriptor,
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

    const round2State = transitionTurnBanner(hiddenAfterSettled, {
      type: "SYNC",
      descriptor: makeChildBanner(CHILD_2, 0, 2),
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(round2State.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(hiddenAfterSettled, round2State)).toBe(true);
  });

  it("カットインやフリーズ再生中は waiting_presentation で待機し、余韻中の割り込みも一時停止して終了後に550ms余韻を開始する", () => {
    let state = createInitialTurnBannerState(makeChildBanner(CHILD_1, 0), false, Date.now());
    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    state = transitionTurnBanner(state, { type: "TAP", nowMs: Date.now() });

    const parentDescriptor = makeParentBanner(1);

    const waitingDuringCutin = transitionTurnBanner(state, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: true,
      nowMs: Date.now(),
    });
    expect(waitingDuringCutin.phase).toBe("waiting_presentation");
    expect(isTurnBannerBlockingSlotInput(waitingDuringCutin)).toBe(true);
    expect(resolveTurnBannerNextWakeDelayMs(waitingDuringCutin, Date.now())).toBeNull();

    vi.advanceTimersByTime(2_000);
    const stillBusy = transitionTurnBanner(waitingDuringCutin, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: true,
      nowMs: Date.now(),
    });
    expect(stillBusy.phase).toBe("waiting_presentation");

    const lingerStarted = transitionTurnBanner(stillBusy, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingerStarted.phase).toBe("linger");
    expect(resolveTurnBannerNextWakeDelayMs(lingerStarted, Date.now())).toBe(TURN_BANNER_LINGER_MS);

    vi.advanceTimersByTime(200);
    const pausedByFreeze = transitionTurnBanner(lingerStarted, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: true,
      nowMs: Date.now(),
    });
    expect(pausedByFreeze.phase).toBe("waiting_presentation");
    expect(isTurnBannerBlockingSlotInput(pausedByFreeze)).toBe(true);

    vi.advanceTimersByTime(1_500);
    const resumedLinger = transitionTurnBanner(pausedByFreeze, {
      type: "SYNC",
      descriptor: parentDescriptor,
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
    const visibleChild1 = createInitialTurnBannerState(
      makeChildBanner(CHILD_1, 0),
      false,
      Date.now(),
    );
    expect(visibleChild1.phase).toBe("visible");

    vi.advanceTimersByTime(100);
    const lingerChild2 = transitionTurnBanner(visibleChild1, {
      type: "SYNC",
      descriptor: makeChildBanner(CHILD_2, 1),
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

  it("初期 hidden から immediate=false の親ターンを SYNC すると余韻なしで即 visible になり、activePlayer 未定義は null を返す", () => {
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

    const parentDescriptor = makeParentBanner(2);
    expect(parentDescriptor?.immediate).toBe(false);

    const visibleImmediately = transitionTurnBanner(initialHidden, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(visibleImmediately.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(initialHidden, visibleImmediately)).toBe(true);
  });

  it("shouldLinger=false の waiting_presentation は演出終了で直接 visible に遷移する", () => {
    const child1Descriptor = makeChildBanner(CHILD_1, 0);
    const waitingChild = createInitialTurnBannerState(child1Descriptor, true, Date.now());
    expect(waitingChild.phase).toBe("waiting_presentation");
    if (waitingChild.phase === "waiting_presentation") {
      expect(waitingChild.shouldLinger).toBe(false);
    }

    vi.advanceTimersByTime(1_000);
    const visibleChild = transitionTurnBanner(waitingChild, {
      type: "SYNC",
      descriptor: child1Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(visibleChild.phase).toBe("visible");
    expect(shouldResetMarqueeOnTurnBannerTransition(waitingChild, visibleChild)).toBe(true);
    expect(resolveTurnBannerNextWakeDelayMs(visibleChild, Date.now())).toBe(
      TURN_BANNER_INPUT_GUARD_MS,
    );
  });

  it("visible 中に演出が割り込むと waiting_presentation へ退避し、再表示時に280ms入力ガードを再設定する", () => {
    const child1Descriptor = makeChildBanner(CHILD_1, 0);
    const visible = createInitialTurnBannerState(child1Descriptor, false, Date.now());
    vi.advanceTimersByTime(TURN_BANNER_INPUT_GUARD_MS);
    expect(canDismissTurnBanner(visible, Date.now())).toBe(true);

    const deferred = transitionTurnBanner(visible, {
      type: "SYNC",
      descriptor: child1Descriptor,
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
      descriptor: child1Descriptor,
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
    const initial = createInitialTurnBannerState(makeChildBanner(CHILD_1, 0), false, Date.now());
    const child2Descriptor = makeChildBanner(CHILD_2, 1);
    const parentDescriptor = makeParentBanner(2);

    const lingerChild2 = transitionTurnBanner(initial, {
      type: "SYNC",
      descriptor: child2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(lingerChild2.phase).toBe("linger");

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS);
    const promotedBySync = transitionTurnBanner(lingerChild2, {
      type: "SYNC",
      descriptor: child2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(promotedBySync.phase).toBe("visible");

    const lingerAgain = transitionTurnBanner(initial, {
      type: "SYNC",
      descriptor: child2Descriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    vi.advanceTimersByTime(300);
    const switchedDuringLinger = transitionTurnBanner(lingerAgain, {
      type: "SYNC",
      descriptor: parentDescriptor,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(switchedDuringLinger.phase).toBe("linger");
    if (switchedDuringLinger.phase === "linger") {
      expect(switchedDuringLinger.descriptor.playerId).toBe(PARENT.id);
      expect(switchedDuringLinger.showAtMs).toBe(Date.now() + TURN_BANNER_LINGER_MS);
    }

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS - 1);
    expect(
      transitionTurnBanner(switchedDuringLinger, { type: "LINGER_ELAPSED", nowMs: Date.now() })
        .phase,
    ).toBe("linger");
    vi.advanceTimersByTime(1);
    const visibleParent = transitionTurnBanner(switchedDuringLinger, {
      type: "LINGER_ELAPSED",
      nowMs: Date.now(),
    });
    expect(visibleParent.phase).toBe("visible");
  });

  it("対象外フェーズの TAP と LINGER_ELAPSED は状態を変更しない厳密な no-op になる", () => {
    const child1Descriptor = makeChildBanner(CHILD_1, 0);
    const child2Descriptor = makeChildBanner(CHILD_2, 1);

    const hiddenState = createInitialTurnBannerState(null, false, Date.now());
    const waitingState = createInitialTurnBannerState(child1Descriptor, true, Date.now());
    const visibleState = createInitialTurnBannerState(child1Descriptor, false, Date.now());
    const dismissedState = transitionTurnBanner(visibleState, {
      type: "TAP",
      nowMs: Date.now() + TURN_BANNER_INPUT_GUARD_MS,
    });
    const lingerState = transitionTurnBanner(dismissedState, {
      type: "SYNC",
      descriptor: child2Descriptor,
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
    const childLabel = formatTurnBannerAccessibilityLabel(
      { role: "child", displayName: "PLAYER 2" },
      "TAP TO START",
    );
    const parentWithChildrenLabel = formatTurnBannerAccessibilityLabel(
      {
        role: "parent",
        displayName: "PLAYER 1",
        confirmedHands: [
          { playerId: "p2", displayName: "PLAYER 2", handLabel: "シゴロ（2倍）" },
          { playerId: "p3", displayName: "PLAYER 3", handLabel: "4の目" },
        ],
      },
      "TAP TO START",
    );
    const parentConfirmLabel = formatTurnBannerAccessibilityLabel(
      {
        role: "parent",
        displayName: "たろう",
        confirmedHands: [{ playerId: "p2", displayName: "はなこ", handLabel: "4の目" }],
      },
      "TAP TO CONFIRM",
    );

    expect(childLabel).toBe("NEXT PLAYER 子 PLAYER 2。TAP TO START");
    expect(parentWithChildrenLabel).toBe(
      "NEXT PLAYER 親 PLAYER 1。子の役 PLAYER 2 シゴロ（2倍）・PLAYER 3 4の目。TAP TO START",
    );
    expect(parentConfirmLabel).toBe("NEXT PLAYER 親 たろう。子の役 はなこ 4の目。TAP TO CONFIRM");

    for (const label of [childLabel, parentWithChildrenLabel, parentConfirmLabel]) {
      expect(label).not.toMatch(/[♛●]|の番/);
      expect(label).toMatch(/^NEXT PLAYER (親|子) .+。.*TAP TO (START|CONFIRM)$/);
    }
    expect(childLabel).toMatch(/^NEXT PLAYER 子 .+。.*TAP TO (START|CONFIRM)$/);
    expect(parentWithChildrenLabel).toMatch(/^NEXT PLAYER 親 .+。.*TAP TO (START|CONFIRM)$/);
    expect(parentWithChildrenLabel).toContain("子の役 ");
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
