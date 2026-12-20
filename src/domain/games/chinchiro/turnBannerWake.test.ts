import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createChinchiroTurnBannerDescriptor,
  createInitialTurnBannerState,
  resolveTurnBannerWakeAction,
  TURN_BANNER_INPUT_GUARD_MS,
  TURN_BANNER_LINGER_MS,
  transitionTurnBanner,
} from "@/domain/games/chinchiro/turnBanner";

const PARENT = { id: "player-parent", displayName: "PLAYER 1", seatOrder: 0 } as const;
const CHILD_1 = { id: "player-child-1", displayName: "PLAYER 2", seatOrder: 1 } as const;
const CHILD_2 = { id: "player-child-2", displayName: "PLAYER 3", seatOrder: 2 } as const;

describe("resolveTurnBannerWakeAction", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("旧 linger タイマーが新しい linger 状態へ切り替わった直後に発火しても早出し遷移しない", () => {
    const parentDesc = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    const child1Desc = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "5の目",
    });
    const child2Desc = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_2,
      parentHandLabel: "5の目",
    });

    const initial = createInitialTurnBannerState(parentDesc, false, Date.now());
    const oldLinger = transitionTurnBanner(initial, {
      type: "SYNC",
      descriptor: child1Desc,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(oldLinger.phase).toBe("linger");

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS - 5);
    const newerLinger = transitionTurnBanner(oldLinger, {
      type: "SYNC",
      descriptor: child2Desc,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(newerLinger.phase).toBe("linger");

    vi.advanceTimersByTime(5);
    const staleFire = resolveTurnBannerWakeAction({
      scheduled: oldLinger,
      current: newerLinger,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(staleFire).toEqual({ action: "noop" });

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS - 6);
    const slightlyEarlyFire = resolveTurnBannerWakeAction({
      scheduled: newerLinger,
      current: newerLinger,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(slightlyEarlyFire).toEqual({ action: "reschedule" });

    vi.advanceTimersByTime(1);
    const exactFire = resolveTurnBannerWakeAction({
      scheduled: newerLinger,
      current: newerLinger,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(exactFire.action).toBe("transition");
    if (exactFire.action === "transition") {
      expect(exactFire.nextState.phase).toBe("visible");
      if (exactFire.nextState.phase === "visible") {
        expect(exactFire.nextState.descriptor.playerId).toBe(CHILD_2.id);
        expect(exactFire.nextState.shownAtMs).toBe(Date.now());
        expect(exactFire.nextState.dismissableAtMs).toBe(Date.now() + TURN_BANNER_INPUT_GUARD_MS);
      }
    }
  });

  it("演出ビジー中・別フェーズへ遷移済み・旧 visible タイマーはすべて noop になり、現行 visible タイマーのみ refresh_guard を返す", () => {
    const parentDesc = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "PARENT_TURN",
      activePlayer: PARENT,
    });
    const child1Desc = createChinchiroTurnBannerDescriptor({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayer: CHILD_1,
      parentHandLabel: "4の目",
    });

    const visibleParent = createInitialTurnBannerState(parentDesc, false, Date.now());
    const lingerChild = transitionTurnBanner(visibleParent, {
      type: "SYNC",
      descriptor: child1Desc,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });

    vi.advanceTimersByTime(TURN_BANNER_LINGER_MS);
    expect(
      resolveTurnBannerWakeAction({
        scheduled: lingerChild,
        current: lingerChild,
        isPresentationBusy: true,
        nowMs: Date.now(),
      }),
    ).toEqual({ action: "noop" });

    const visibleChild = transitionTurnBanner(lingerChild, {
      type: "LINGER_ELAPSED",
      nowMs: Date.now(),
    });
    expect(
      resolveTurnBannerWakeAction({
        scheduled: lingerChild,
        current: visibleChild,
        isPresentationBusy: false,
        nowMs: Date.now(),
      }),
    ).toEqual({ action: "noop" });

    expect(
      resolveTurnBannerWakeAction({
        scheduled: visibleParent,
        current: visibleChild,
        isPresentationBusy: false,
        nowMs: Date.now(),
      }),
    ).toEqual({ action: "noop" });

    expect(
      resolveTurnBannerWakeAction({
        scheduled: visibleChild,
        current: visibleChild,
        isPresentationBusy: true,
        nowMs: Date.now(),
      }),
    ).toEqual({ action: "noop" });

    expect(
      resolveTurnBannerWakeAction({
        scheduled: visibleChild,
        current: visibleChild,
        isPresentationBusy: false,
        nowMs: Date.now(),
      }),
    ).toEqual({ action: "refresh_guard" });

    const pausedChild1 = transitionTurnBanner(lingerChild, {
      type: "SYNC",
      descriptor: child1Desc,
      isPresentationBusy: true,
      nowMs: Date.now(),
    });
    vi.advanceTimersByTime(200);
    const reenteredChild1Linger = transitionTurnBanner(pausedChild1, {
      type: "SYNC",
      descriptor: child1Desc,
      isPresentationBusy: false,
      nowMs: Date.now(),
    });
    expect(reenteredChild1Linger.phase).toBe("linger");
    expect(
      resolveTurnBannerWakeAction({
        scheduled: lingerChild,
        current: reenteredChild1Linger,
        isPresentationBusy: false,
        nowMs: Date.now(),
      }),
    ).toEqual({ action: "noop" });
  });
});
