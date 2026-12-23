import { describe, expect, it } from "vitest";
import type { ActiveRound } from "@/domain/games/activeRound";
import { createBlackjackRound } from "@/domain/games/blackjack/roundState";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import {
  resolveSubmittedRollAttempt,
  resolveTrackedRoundForSnapshot,
  shouldResetPendingChinchiroRoll,
  type TrackedActiveRound,
} from "@/domain/games/chinchiro/onlineRollSync";
import { applyRollToRound, createChinchiroRound } from "@/domain/games/chinchiro/roundState";

type ChinchiroActiveRound = Extract<ActiveRound, { readonly gameType: "chinchiro" }>;

function makeActiveChinchiro(parentId = "p1"): ChinchiroActiveRound {
  return {
    gameType: "chinchiro",
    state: createChinchiroRound({
      parentId,
      childIds: parentId === "p1" ? ["p2", "p3"] : ["p1", "p3"],
      baseBet: 100,
    }),
  };
}

function settleChinchiro(round: ChinchiroActiveRound): ChinchiroActiveRound["state"] {
  let state = round.state;
  for (let i = 0; i < state.childIds.length; i += 1) {
    state = applyRollToRound(state, [2, 2, 4]);
  }
  return applyRollToRound(state, [1, 1, 1]);
}

describe("onlineRollSync", () => {
  it("精算直後にDBのroundCountが増えてもSETTLED画面を維持し、進行中ラウンドの局ズレは新局へ更新する", () => {
    const round1Chinchiro = makeActiveChinchiro("p1");
    const round1Active: TrackedActiveRound = { roundNo: 1, round: round1Chinchiro };
    const keptActive = resolveTrackedRoundForSnapshot(
      round1Active,
      { sessionStatus: "playing", gameType: "chinchiro", roundCount: 0 },
      () => makeActiveChinchiro("p2"),
    );
    expect(keptActive).toBe(round1Active);

    const settledRound1: TrackedActiveRound = {
      roundNo: 1,
      round: {
        gameType: "chinchiro",
        state: settleChinchiro(round1Chinchiro),
      },
    };
    const keptAfterDbIncrement = resolveTrackedRoundForSnapshot(
      settledRound1,
      { sessionStatus: "playing", gameType: "chinchiro", roundCount: 1 },
      () => makeActiveChinchiro("p2"),
    );
    expect(keptAfterDbIncrement).toBe(settledRound1);

    const replacedStaleActive = resolveTrackedRoundForSnapshot(
      round1Active,
      { sessionStatus: "playing", gameType: "chinchiro", roundCount: 1 },
      () => makeActiveChinchiro("p2"),
    );
    expect(replacedStaleActive?.roundNo).toBe(2);
    expect(replacedStaleActive?.round.state.parentId).toBe("p2");

    const clearedAfterFinish = resolveTrackedRoundForSnapshot(
      settledRound1,
      { sessionStatus: "finished", gameType: "chinchiro", roundCount: 1 },
      () => makeActiveChinchiro("p2"),
    );
    expect(clearedAfterFinish).toBeNull();
  });

  it("ロール送信時のattemptKeyを厳密検証し、空文字・不正形式・他者ID・精算済みラウンドを拒否する", () => {
    const chinchiroRound = makeActiveChinchiro("p1");
    const tracked: TrackedActiveRound = { roundNo: 2, round: chinchiroRound };

    expect(
      resolveSubmittedRollAttempt({
        selfParticipantId: "p2",
        trackedRound: tracked,
        attemptKey: "2:p2:0",
      }),
    ).toEqual({ roundNo: 2, actorParticipantId: "p2", rollIndex: 0 });

    expect(
      resolveSubmittedRollAttempt({
        selfParticipantId: "p2",
        trackedRound: tracked,
      }),
    ).toEqual({ roundNo: 2, actorParticipantId: "p2", rollIndex: 0 });

    expect(
      resolveSubmittedRollAttempt({
        selfParticipantId: "p2",
        trackedRound: tracked,
        attemptKey: "",
      }),
    ).toBeNull();

    expect(
      resolveSubmittedRollAttempt({
        selfParticipantId: "p2",
        trackedRound: tracked,
        attemptKey: "2:p1:0",
      }),
    ).toBeNull();

    expect(
      resolveSubmittedRollAttempt({
        selfParticipantId: "p2",
        trackedRound: tracked,
        attemptKey: "broken",
      }),
    ).toBeNull();

    const settled: TrackedActiveRound = {
      roundNo: 2,
      round: {
        gameType: "chinchiro",
        state: settleChinchiro(chinchiroRound),
      },
    };
    expect(
      resolveSubmittedRollAttempt({
        selfParticipantId: "p2",
        trackedRound: settled,
        attemptKey: "2:p2:0",
      }),
    ).toBeNull();

    expect(
      resolveSubmittedRollAttempt({
        selfParticipantId: "spectator",
        trackedRound: tracked,
      }),
    ).toBeNull();
  });

  it("expectedLineupと一致する進行中ラウンドは維持し、食い違う古い端末は確定メンバーへ再構築する", () => {
    const round2Active: TrackedActiveRound = {
      roundNo: 2,
      cycleNo: 1,
      round: makeActiveChinchiro("p1"),
    };

    const keptSameLineup = resolveTrackedRoundForSnapshot(
      round2Active,
      {
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        expectedLineup: { parentId: "p1", childIds: ["p2", "p3"] },
        nextCycleNo: 1,
      },
      () => makeActiveChinchiro("p2"),
    );
    expect(keptSameLineup).toBe(round2Active);

    const rebuiltForAuthoritativeLineup = resolveTrackedRoundForSnapshot(
      round2Active,
      {
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        expectedLineup: { parentId: "p2", childIds: ["p1", "p3"] },
        nextCycleNo: 2,
      },
      () => makeActiveChinchiro("p2"),
    );
    expect(rebuiltForAuthoritativeLineup?.roundNo).toBe(2);
    expect(rebuiltForAuthoritativeLineup?.cycleNo).toBe(2);
    expect(rebuiltForAuthoritativeLineup?.round.state.parentId).toBe("p2");

    const settledRound1: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: settleChinchiro(makeActiveChinchiro("p1")),
      },
    };
    const advancedFromDbLineup = resolveTrackedRoundForSnapshot(
      settledRound1,
      {
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        expectedLineup: { parentId: "p2", childIds: ["p1", "p3"] },
        nextCycleNo: 1,
      },
      () => makeActiveChinchiro("p2"),
    );
    expect(advancedFromDbLineup?.roundNo).toBe(2);
    expect(advancedFromDbLineup?.round.state.parentId).toBe("p2");
  });

  it("明示停止(isExplicitlyPaused)でDB精算済みのSETTLEDを解除し、DB未反映や通常精算時はSETTLEDを維持する", () => {
    const settledChinchiro: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: settleChinchiro(makeActiveChinchiro("p1")),
      },
    };

    expect(
      resolveTrackedRoundForSnapshot(
        settledChinchiro,
        {
          sessionStatus: "playing",
          gameType: "chinchiro",
          roundCount: 1,
          isExplicitlyPaused: true,
        },
        () => null,
      ),
    ).toBeNull();

    expect(
      resolveTrackedRoundForSnapshot(
        settledChinchiro,
        {
          sessionStatus: "playing",
          gameType: "chinchiro",
          roundCount: 0,
          isExplicitlyPaused: true,
        },
        () => null,
      ),
    ).toBe(settledChinchiro);

    expect(
      resolveTrackedRoundForSnapshot(
        settledChinchiro,
        {
          sessionStatus: "playing",
          gameType: "chinchiro",
          roundCount: 1,
          isExplicitlyPaused: false,
        },
        () => null,
      ),
    ).toBe(settledChinchiro);
  });
});

function makeTrackedChinchiro(overrides?: {
  readonly roundNo?: number;
  readonly parentId?: string;
  readonly childIds?: readonly string[];
  readonly chinchiroRates?: ChinchiroHandRateSetting;
}): TrackedActiveRound {
  return {
    roundNo: overrides?.roundNo ?? 1,
    cycleNo: 1,
    ...(overrides?.chinchiroRates !== undefined
      ? { chinchiroRates: overrides.chinchiroRates }
      : {}),
    round: {
      gameType: "chinchiro",
      state: createChinchiroRound({
        parentId: overrides?.parentId ?? "p1",
        childIds: overrides?.childIds ?? ["p2", "p3"],
        baseBet: 100,
      }),
    },
  };
}

function makeTrackedBlackjack(roundNo = 1): TrackedActiveRound {
  return {
    roundNo,
    cycleNo: 1,
    dealVersion: 1,
    round: {
      gameType: "blackjack",
      state: createBlackjackRound({
        parentId: "p1",
        childIds: ["p2", "p3"],
        baseBet: 100,
      }),
    },
  };
}

describe("shouldResetPendingChinchiroRoll", () => {
  const customRates: ChinchiroHandRateSetting = {
    mode: "custom",
    rates: { arashi: 10, pinzoro: 5, hifumi: 5, shigoro: 10 },
  };

  it("局が終了したとき(nextRound === null)に保留抽選を破棄する", () => {
    const prev = makeTrackedChinchiro();
    expect(shouldResetPendingChinchiroRoll(prev, null)).toBe(true);
    expect(shouldResetPendingChinchiroRoll(null, null)).toBe(true);
  });

  it("次の局へ進んだときに保留抽選を破棄する", () => {
    const prev = makeTrackedChinchiro({ roundNo: 1 });
    const next = makeTrackedChinchiro({ roundNo: 2 });
    expect(shouldResetPendingChinchiroRoll(prev, next)).toBe(true);
  });

  it("別ゲームへ切り替わったときに保留抽選を破棄する", () => {
    const chinchiro = makeTrackedChinchiro({ roundNo: 1 });
    const blackjack = makeTrackedBlackjack(1);
    expect(shouldResetPendingChinchiroRoll(chinchiro, blackjack)).toBe(true);
    expect(shouldResetPendingChinchiroRoll(blackjack, chinchiro)).toBe(true);
  });

  it("同じ局番号で親が変更されたときに保留抽選を破棄する", () => {
    const prev = makeTrackedChinchiro({ roundNo: 1, parentId: "p1", childIds: ["p2", "p3"] });
    const swappedWithChild = makeTrackedChinchiro({
      roundNo: 1,
      parentId: "p2",
      childIds: ["p1", "p3"],
    });
    const replacedParentOnly = makeTrackedChinchiro({
      roundNo: 1,
      parentId: "p4",
      childIds: ["p2", "p3"],
    });
    expect(shouldResetPendingChinchiroRoll(prev, swappedWithChild)).toBe(true);
    expect(shouldResetPendingChinchiroRoll(prev, replacedParentOnly)).toBe(true);
  });

  it("同じ局番号で子が交代または増減したときに保留抽選を破棄する", () => {
    const prev = makeTrackedChinchiro({ roundNo: 1, parentId: "p1", childIds: ["p2", "p3"] });
    const replacedChild = makeTrackedChinchiro({
      roundNo: 1,
      parentId: "p1",
      childIds: ["p2", "p4"],
    });
    const shrunkChildren = makeTrackedChinchiro({
      roundNo: 1,
      parentId: "p1",
      childIds: ["p2"],
    });
    const expandedChildren = makeTrackedChinchiro({
      roundNo: 1,
      parentId: "p1",
      childIds: ["p2", "p3", "p4"],
    });
    expect(shouldResetPendingChinchiroRoll(prev, replacedChild)).toBe(true);
    expect(shouldResetPendingChinchiroRoll(prev, shrunkChildren)).toBe(true);
    expect(shouldResetPendingChinchiroRoll(prev, expandedChildren)).toBe(true);
  });

  it("同じ局番号で子の順番が変更されたときに保留抽選を破棄する", () => {
    const prev = makeTrackedChinchiro({ roundNo: 1, parentId: "p1", childIds: ["p2", "p3"] });
    const reordered = makeTrackedChinchiro({ roundNo: 1, parentId: "p1", childIds: ["p3", "p2"] });
    expect(shouldResetPendingChinchiroRoll(prev, reordered)).toBe(true);
  });

  it("同じ局番号で役確率設定が変わったときに保留抽選を破棄する", () => {
    const prev = makeTrackedChinchiro({
      roundNo: 1,
      chinchiroRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    });
    const next = makeTrackedChinchiro({ roundNo: 1, chinchiroRates: customRates });
    expect(shouldResetPendingChinchiroRoll(prev, next)).toBe(true);
  });

  it("同じ局・同じ参加者順の別オブジェクト再読み込みでは保留抽選を維持する", () => {
    const prev = makeTrackedChinchiro({
      roundNo: 1,
      parentId: "p1",
      childIds: ["p2", "p3"],
      chinchiroRates: customRates,
    });
    const reloaded = makeTrackedChinchiro({
      roundNo: 1,
      parentId: "p1",
      childIds: ["p2", "p3"],
      chinchiroRates: {
        mode: "custom",
        rates: { arashi: 10, pinzoro: 5, hifumi: 5, shigoro: 10 },
      },
    });
    expect(reloaded).not.toBe(prev);
    expect(reloaded.round).not.toBe(prev.round);
    expect(reloaded.round.state).not.toBe(prev.round.state);
    expect(shouldResetPendingChinchiroRoll(prev, reloaded)).toBe(false);

    const prevImplicitDefault = makeTrackedChinchiro({ roundNo: 1 });
    const reloadedExplicitDefault = makeTrackedChinchiro({
      roundNo: 1,
      chinchiroRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    });
    expect(shouldResetPendingChinchiroRoll(prevImplicitDefault, reloadedExplicitDefault)).toBe(
      false,
    );

    const progressed: TrackedActiveRound = {
      ...prevImplicitDefault,
      round: {
        gameType: "chinchiro",
        state: applyRollToRound(
          prevImplicitDefault.round.gameType === "chinchiro"
            ? prevImplicitDefault.round.state
            : createChinchiroRound({ parentId: "p1", childIds: ["p2", "p3"], baseBet: 100 }),
          [1, 2, 4],
        ),
      },
    };
    expect(shouldResetPendingChinchiroRoll(prevImplicitDefault, progressed)).toBe(false);
    expect(shouldResetPendingChinchiroRoll(null, prevImplicitDefault)).toBe(false);
  });
});
