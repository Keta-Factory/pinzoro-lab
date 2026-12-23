import { describe, expect, it } from "vitest";
import { MAX_CUSTOM_BET_AMOUNT } from "@/domain/chips/customBetInput";
import {
  confirmChildBetInPhase,
  isValidChildBetAmount,
  resolveSkipBetPhaseAmounts,
  updateConfirmedChildBetInPhase,
} from "@/features/session/localBetPhase";
import {
  INITIAL_LOCAL_SESSION_STATE,
  type LocalSessionConfig,
  type LocalSessionStoreState,
  localSessionReducer,
} from "@/features/session/localSessionReducer";

const BASE_CONFIG: LocalSessionConfig = {
  gameType: "chinchiro",
  initialChips: 1000,
  baseBet: 100,
  maxRolls: 3,
  allowVita: false,
  vitaTriggerRate: 0,
  presentationFrequency: "normal",
};

function startChinchiro(
  playerNames: readonly string[],
  overrides?: Partial<LocalSessionConfig>,
): LocalSessionStoreState {
  return localSessionReducer(INITIAL_LOCAL_SESSION_STATE, {
    type: "START_SESSION",
    playerNames,
    config: { ...BASE_CONFIG, ...overrides },
  });
}

function confirmBets(
  initial: LocalSessionStoreState,
  roundIndex: number,
  entries: readonly (readonly [string, number])[],
): LocalSessionStoreState {
  return entries.reduce(
    (state, [childId, amount]) =>
      localSessionReducer(state, { type: "CONFIRM_CHILD_BET", childId, roundIndex, amount }),
    initial,
  );
}

describe("localBetPhase helpers", () => {
  it("isValidChildBetAmount は正整数・残高上限・MAX_CUSTOM_BET_AMOUNT 境界を正確に判定する", () => {
    expect(isValidChildBetAmount(1000, 1)).toBe(true);
    expect(isValidChildBetAmount(1000, 1000)).toBe(true);
    expect(isValidChildBetAmount(MAX_CUSTOM_BET_AMOUNT + 500, MAX_CUSTOM_BET_AMOUNT)).toBe(true);

    for (const amount of [
      0,
      -1,
      -100,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1001,
    ]) {
      expect(isValidChildBetAmount(1000, amount)).toBe(false);
    }
    expect(isValidChildBetAmount(MAX_CUSTOM_BET_AMOUNT + 500, MAX_CUSTOM_BET_AMOUNT + 1)).toBe(
      false,
    );
    expect(isValidChildBetAmount(0, 1)).toBe(false);
    expect(isValidChildBetAmount(-500, 100)).toBe(false);
  });

  it("confirmChildBetInPhase と updateConfirmedChildBetInPhase は異常値・不正対象・終了状態を拒否する", () => {
    const state = confirmBets(startChinchiro(["A", "B", "C", "D"]), 0, [["local-2", 500]]);
    const session = state.session;
    const betPhase = state.betPhase;
    if (!session || !betPhase) throw new Error("expected active betPhase");

    expect(
      confirmChildBetInPhase({
        session: { ...session, status: "finished" },
        betPhase,
        childId: "local-3",
        roundIndex: 0,
        amount: 100,
      }),
    ).toEqual({ status: "ignored" });

    expect(
      updateConfirmedChildBetInPhase({
        session: { ...session, status: "finished" },
        betPhase,
        childId: "local-2",
        roundIndex: 0,
        amount: 200,
      }),
    ).toBeNull();

    for (const amount of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, 0, -50]) {
      expect(
        updateConfirmedChildBetInPhase({
          session,
          betPhase,
          childId: "local-2",
          roundIndex: 0,
          amount,
        }),
      ).toBeNull();
    }

    expect(
      resolveSkipBetPhaseAmounts({
        session: { ...session, status: "finished" },
        betPhase,
        baseBet: 100,
      }),
    ).toBeNull();
  });
});

describe("localSessionReducer UPDATE_CONFIRMED_CHILD_BET edge cases", () => {
  it("4人戦のBETフェーズ中に複数子の確定済みBETを複数回訂正でき、手番と他の子のBETを壊さない", () => {
    let state = startChinchiro(["親A", "子B", "子C", "子D"]);
    state = confirmBets(state, 0, [
      ["local-2", 500],
      ["local-3", 400],
    ]);
    const sessionBefore = state.session;

    state = localSessionReducer(state, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: 250,
    });
    state = localSessionReducer(state, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-3",
      roundIndex: 0,
      amount: 150,
    });
    state = localSessionReducer(state, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: 300,
    });

    expect(state.betPhase).toEqual({
      parentId: "local-1",
      childIds: ["local-2", "local-3", "local-4"],
      cycleNo: 1,
      activeChildIndex: 2,
      bets: { "local-2": 300, "local-3": 150 },
    });
    expect(state.session).toBe(sessionBefore);
    expect(state.activeRound).toBeNull();

    const started = confirmBets(state, 0, [["local-4", 200]]);
    expect(started.betPhase).toBeNull();
    expect(started.activeRound?.gameType).toBe("chinchiro");
    if (started.activeRound?.gameType === "chinchiro") {
      expect(started.activeRound.state.childBets).toEqual({
        "local-2": 300,
        "local-3": 150,
        "local-4": 200,
      });
    }
  });

  it("確定済みBET訂正後のSKIP_BET_PHASE_WITH_DEFAULTは訂正後の金額でラウンドを開始する", () => {
    let state = startChinchiro(["親A", "子B", "子C", "子D"]);
    state = confirmBets(state, 0, [["local-2", 800]]);
    state = localSessionReducer(state, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: 200,
    });

    const skipped = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    expect(skipped.betPhase).toBeNull();
    expect(skipped.activeRound?.gameType).toBe("chinchiro");
    if (skipped.activeRound?.gameType === "chinchiro") {
      expect(skipped.activeRound.state.childBets).toEqual({
        "local-2": 200,
        "local-3": 100,
        "local-4": 100,
      });
    }
  });

  it("BETフェーズ中のADD_CHIPSで残高が増えるとより高い額やMAX_CUSTOM_BET_AMOUNT境界まで訂正でき、超過は拒否する", () => {
    let state = startChinchiro(["親A", "子B", "子C"]);
    state = confirmBets(state, 0, [["local-2", 500]]);

    expect(
      localSessionReducer(state, {
        type: "UPDATE_CONFIRMED_CHILD_BET",
        childId: "local-2",
        roundIndex: 0,
        amount: 1200,
      }),
    ).toBe(state);

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 500,
    });
    expect(
      localSessionReducer(state, {
        type: "UPDATE_CONFIRMED_CHILD_BET",
        childId: "local-2",
        roundIndex: 0,
        amount: 1501,
      }),
    ).toBe(state);

    state = localSessionReducer(state, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: 1500,
    });
    expect(state.betPhase?.bets["local-2"]).toBe(1500);

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: MAX_CUSTOM_BET_AMOUNT,
    });
    expect(
      localSessionReducer(state, {
        type: "UPDATE_CONFIRMED_CHILD_BET",
        childId: "local-2",
        roundIndex: 0,
        amount: MAX_CUSTOM_BET_AMOUNT + 1,
      }),
    ).toBe(state);

    state = localSessionReducer(state, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: MAX_CUSTOM_BET_AMOUNT,
    });
    expect(state.betPhase?.bets["local-2"]).toBe(MAX_CUSTOM_BET_AMOUNT);
  });

  it("FINISH_SESSION中は訂正を拒否し、RESUME_SESSIONで訂正済みBETを保持したまま再訂正できる", () => {
    let state = startChinchiro(["親A", "子B", "子C"]);
    state = confirmBets(state, 0, [["local-2", 500]]);
    state = localSessionReducer(state, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: 200,
    });

    const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    expect(
      localSessionReducer(finished, {
        type: "UPDATE_CONFIRMED_CHILD_BET",
        childId: "local-2",
        roundIndex: 0,
        amount: 300,
      }),
    ).toBe(finished);

    const resumed = localSessionReducer(finished, { type: "RESUME_SESSION" });
    expect(resumed.betPhase).toEqual({
      parentId: "local-1",
      childIds: ["local-2", "local-3"],
      cycleNo: 1,
      activeChildIndex: 1,
      bets: { "local-2": 200 },
    });

    const editedAgain = localSessionReducer(resumed, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: 350,
    });
    expect(editedAgain.betPhase?.bets["local-2"]).toBe(350);
    expect(editedAgain.betPhase?.activeChildIndex).toBe(1);
  });

  it("観戦者や非対象IDへの訂正は拒否される", () => {
    let state = startChinchiro(["親A", "子B", "子C", "子D"]);
    state = confirmBets(state, 0, [
      ["local-2", 500],
      ["local-3", 50],
      ["local-4", 50],
    ]);
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [2, 2, 4] });
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [2, 2, 4] });
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [2, 2, 4] });
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.betPhase?.childIds).not.toContain("local-2");
    expect(state.betPhase?.childIds).toEqual(["local-1", "local-4"]);

    state = confirmBets(state, 1, [["local-1", 300]]);
    expect(
      localSessionReducer(state, {
        type: "UPDATE_CONFIRMED_CHILD_BET",
        childId: "local-2",
        roundIndex: 1,
        amount: 100,
      }),
    ).toBe(state);
    expect(
      localSessionReducer(state, {
        type: "UPDATE_CONFIRMED_CHILD_BET",
        childId: "local-1",
        roundIndex: 0,
        amount: 150,
      }),
    ).toBe(state);
    for (const badId of ["__proto__", "constructor", "toString"]) {
      expect(
        localSessionReducer(state, {
          type: "UPDATE_CONFIRMED_CHILD_BET",
          childId: badId,
          roundIndex: 1,
          amount: 150,
        }),
      ).toBe(state);
    }
    const updatedRound2 = localSessionReducer(state, {
      type: "UPDATE_CONFIRMED_CHILD_BET",
      childId: "local-1",
      roundIndex: 1,
      amount: 150,
    });
    expect(updatedRound2.betPhase?.bets["local-1"]).toBe(150);
  });
});
