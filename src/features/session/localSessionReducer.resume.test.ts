import { describe, expect, it, vi } from "vitest";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import {
  INITIAL_LOCAL_SESSION_STATE,
  type LocalSessionStoreState,
  localSessionReducer,
} from "@/features/session/localSessionReducer";

const BASE_CHINCHIRO_CONFIG = {
  gameType: "chinchiro" as const,
  initialChips: 1000,
  baseBet: 100,
  maxRolls: 3,
  allowVita: false,
  vitaTriggerRate: 0,
  presentationFrequency: "normal" as const,
};

function startChinchiro(
  playerNames: readonly string[],
  baseState = INITIAL_LOCAL_SESSION_STATE,
): LocalSessionStoreState {
  return localSessionReducer(baseState, {
    type: "START_SESSION",
    playerNames,
    config: BASE_CHINCHIRO_CONFIG,
  });
}

function confirmBetsInOrder(
  initial: LocalSessionStoreState,
  roundIndex: number,
  entries: readonly (readonly [string, number])[],
): LocalSessionStoreState {
  return entries.reduce(
    (state, [childId, amount]) =>
      localSessionReducer(state, {
        type: "CONFIRM_CHILD_BET",
        childId,
        roundIndex,
        amount,
      }),
    initial,
  );
}

function applyRoll(state: LocalSessionStoreState, dice: DiceRoll): LocalSessionStoreState {
  return localSessionReducer(state, { type: "APPLY_ROLL", dice });
}

function settleChinchiroWithParentRoll(
  initial: LocalSessionStoreState,
  parentDice: DiceRoll,
): LocalSessionStoreState {
  let state = initial;
  while (
    state.activeRound?.gameType === "chinchiro" &&
    state.activeRound.state.phase === "CHILD_TURNS"
  ) {
    state = applyRoll(state, [2, 2, 4]);
  }
  return applyRoll(state, parentDice);
}

function finishBlackjackRound(initial: LocalSessionStoreState): LocalSessionStoreState {
  let state = initial;
  while (
    state.activeRound?.gameType === "blackjack" &&
    state.activeRound.state.phase !== "SETTLED"
  ) {
    state = localSessionReducer(state, { type: "APPLY_BLACKJACK_ACTION", action: "STAND" });
  }
  return state;
}

describe("localSessionReducer finish and resume", () => {
  it("BETフェーズ中に終了して再開すると入力済みBETと手番をそのまま復元して続行できる", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [["local-2", 400]]);
    const expectedBetPhase = state.betPhase;

    const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    expect(finished.session?.status).toBe("finished");
    expect(finished.betPhase).toBeNull();
    expect(finished.summary).toHaveLength(3);

    const resumed = localSessionReducer(finished, { type: "RESUME_SESSION" });
    expect(resumed.session?.status).toBe("playing");
    expect(resumed.betPhase).toEqual(expectedBetPhase);
    expect(resumed.activeRound).toBeNull();
    expect(resumed.activeCycleNo).toBe(1);
    expect(resumed.roundBlock).toBeNull();
    expect(resumed.summary).toEqual([]);

    const started = confirmBetsInOrder(resumed, 0, [["local-3", 200]]);
    expect(started.betPhase).toBeNull();
    expect(started.activeRound?.gameType).toBe("chinchiro");
    if (started.activeRound?.gameType === "chinchiro") {
      expect(started.activeRound.state.childBets).toEqual({ "local-2": 400, "local-3": 200 });
    }
  });

  it("チンチロの子ターン中・親ターン中に終了して再開すると進行中ラウンドをそのまま復元する", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 400],
      ["local-3", 200],
    ]);

    state = applyRoll(state, [1, 2, 4]);
    expect(state.activeRound?.state.phase).toBe("CHILD_TURNS");
    const childTurnRound = state.activeRound;

    let finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    state = localSessionReducer(finished, { type: "RESUME_SESSION" });
    expect(state.session?.status).toBe("playing");
    expect(state.activeRound).toEqual(childTurnRound);
    expect(state.activeCycleNo).toBe(1);
    expect(state.summary).toEqual([]);

    state = applyRoll(state, [4, 4, 5]);
    state = applyRoll(state, [3, 3, 2]);
    expect(state.activeRound?.state.phase).toBe("PARENT_TURN");
    const parentTurnRound = state.activeRound;

    finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    state = localSessionReducer(finished, { type: "RESUME_SESSION" });
    expect(state.session?.status).toBe("playing");
    expect(state.activeRound).toEqual(parentTurnRound);

    const settled = applyRoll(state, [6, 6, 4]);
    expect(settled.activeRound?.state.phase).toBe("SETTLED");
    expect(settled.session?.rounds).toHaveLength(1);
  });

  it("ブラックジャック進行中に終了して再開すると手札と手番を復元して最後まで進行できる", () => {
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      let state = localSessionReducer(startChinchiro(["アリス", "ボブ", "チャーリー"]), {
        type: "SWITCH_GAME",
        gameType: "blackjack",
      });
      expect(state.activeRound?.gameType).toBe("blackjack");
      expect(state.activeRound?.state.phase).toBe("CHILD_TURNS");

      state = localSessionReducer(state, { type: "APPLY_BLACKJACK_ACTION", action: "STAND" });
      const midRound = state.activeRound;

      const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
      state = localSessionReducer(finished, { type: "RESUME_SESSION" });
      expect(state.session?.status).toBe("playing");
      expect(state.activeRound).toEqual(midRound);
      expect(state.activeCycleNo).toBe(1);
      expect(state.summary).toEqual([]);

      const settled = finishBlackjackRound(state);
      expect(settled.activeRound?.state.phase).toBe("SETTLED");
      expect(settled.session?.rounds).toHaveLength(1);
      expect(settled.session?.rounds[0]?.gameType).toBe("blackjack");
    } finally {
      randomSpy.mockRestore();
    }
  });

  it("局の精算完了直後に終了して再開すると精算完了状態を復元しNEXT_ROUNDで次局へ進める", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    state = settleChinchiroWithParentRoll(state, [1, 1, 1]);
    expect(state.activeRound?.state.phase).toBe("SETTLED");
    const settledRound = state.activeRound;

    const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    const resumed = localSessionReducer(finished, { type: "RESUME_SESSION" });
    expect(resumed.session?.status).toBe("playing");
    expect(resumed.activeRound).toEqual(settledRound);
    expect(resumed.session?.rounds).toHaveLength(1);

    const next = localSessionReducer(resumed, { type: "NEXT_ROUND" });
    expect(next.activeRound).toBeNull();
    expect(next.betPhase?.parentId).toBe("local-2");
  });

  it("roundBlockの一時停止中およびリバイ直後の待機中に終了して再開すると元の状態を復元する", () => {
    let state = confirmBetsInOrder(startChinchiro(["アリス", "ボブ"]), 0, [["local-2", 500]]);
    state = settleChinchiroWithParentRoll(state, [1, 1, 1]);
    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.roundBlock?.reason).toBe("insufficient_players");
    const expectedBlock = state.roundBlock;

    const finishedBlocked = localSessionReducer(state, { type: "FINISH_SESSION" });
    const resumedBlocked = localSessionReducer(finishedBlocked, { type: "RESUME_SESSION" });
    expect(resumedBlocked.session?.status).toBe("playing");
    expect(resumedBlocked.roundBlock).toEqual(expectedBlock);
    expect(resumedBlocked.betPhase).toBeNull();
    expect(resumedBlocked.activeRound).toBeNull();

    const rebought = localSessionReducer(resumedBlocked, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 2000,
    });
    expect(rebought.roundBlock).toBeNull();
    expect(rebought.betPhase).toBeNull();
    expect(rebought.activeRound).toBeNull();

    const finishedWaiting = localSessionReducer(rebought, { type: "FINISH_SESSION" });
    const resumedWaiting = localSessionReducer(finishedWaiting, { type: "RESUME_SESSION" });
    expect(resumedWaiting.session?.status).toBe("playing");
    expect(resumedWaiting.roundBlock).toBeNull();
    expect(resumedWaiting.betPhase).toBeNull();
    expect(resumedWaiting.activeRound).toBeNull();
    expect(resumedWaiting.activeCycleNo).toBeNull();

    const startedNext = localSessionReducer(resumedWaiting, { type: "NEXT_ROUND" });
    expect(startedNext.betPhase?.parentId).toBe("local-2");
  });

  it("再開後に追加チップと追加ラウンドを消化して再終了すると最新収支でsummaryが更新される", () => {
    let state = startChinchiro(["アリス", "ボブ"]);
    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    state = settleChinchiroWithParentRoll(state, [1, 1, 1]);

    const firstFinished = localSessionReducer(state, { type: "FINISH_SESSION" });
    expect(
      firstFinished.summary.find((entry) => entry.participantId === "local-1")?.netProfit,
    ).toBe(500);

    state = localSessionReducer(firstFinished, { type: "RESUME_SESSION" });
    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 500,
    });
    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    state = settleChinchiroWithParentRoll(state, [1, 1, 1]);

    const secondFinished = localSessionReducer(state, { type: "FINISH_SESSION" });
    expect(secondFinished.session?.rounds).toHaveLength(2);
    expect(secondFinished.summary.find((entry) => entry.participantId === "local-1")).toMatchObject(
      {
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
        netProfit: 0,
      },
    );
    expect(secondFinished.summary.find((entry) => entry.participantId === "local-2")).toMatchObject(
      {
        initialChips: 1000,
        addedChips: 500,
        currentChips: 1500,
        netProfit: 0,
      },
    );
  });

  it("二重FINISH_SESSIONや未終了時RESUME_SESSION、終了中SWITCH_GAMEを安全に扱う", () => {
    const playing = confirmBetsInOrder(startChinchiro(["アリス", "ボブ", "チャーリー"]), 0, [
      ["local-2", 300],
    ]);
    expect(localSessionReducer(INITIAL_LOCAL_SESSION_STATE, { type: "RESUME_SESSION" })).toBe(
      INITIAL_LOCAL_SESSION_STATE,
    );
    expect(localSessionReducer(playing, { type: "RESUME_SESSION" })).toBe(playing);

    const finishedOnce = localSessionReducer(playing, { type: "FINISH_SESSION" });
    const finishedTwice = localSessionReducer(finishedOnce, { type: "FINISH_SESSION" });
    expect(finishedTwice).toBe(finishedOnce);

    const switchedWhileFinished = localSessionReducer(finishedTwice, {
      type: "SWITCH_GAME",
      gameType: "blackjack",
    });
    expect(switchedWhileFinished).toBe(finishedTwice);
    expect(switchedWhileFinished.config.gameType).toBe("chinchiro");

    const resumed = localSessionReducer(switchedWhileFinished, { type: "RESUME_SESSION" });
    expect(resumed.betPhase).toEqual(playing.betPhase);
    expect(localSessionReducer(resumed, { type: "RESUME_SESSION" })).toBe(resumed);
  });

  it("退避スナップショット欠損時のフォールバックとRESET・START_SESSIONでのクリアが整合する", () => {
    let state = startChinchiro(["アリス", "ボブ"]);
    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    state = settleChinchiroWithParentRoll(state, [1, 1, 1]);

    const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    const fallback = localSessionReducer(
      { ...finished, resumeSnapshot: null },
      { type: "RESUME_SESSION" },
    );
    expect(fallback.session?.status).toBe("playing");
    expect(fallback.summary).toEqual([]);
    expect(fallback.betPhase?.parentId).toBe("local-2");

    const resetState = localSessionReducer(finished, { type: "RESET" });
    expect(resetState).toEqual(INITIAL_LOCAL_SESSION_STATE);
    expect(localSessionReducer(resetState, { type: "RESUME_SESSION" })).toBe(resetState);

    const restarted = startChinchiro(["アリス", "ボブ"], finished);
    expect(restarted.resumeSnapshot).toBeNull();
    expect(restarted.session?.status).toBe("playing");
    expect(restarted.betPhase?.bets).toEqual({});
  });
});
