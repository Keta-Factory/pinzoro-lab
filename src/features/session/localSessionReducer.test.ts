import { describe, expect, it } from "vitest";
import { MAX_CUSTOM_BET_AMOUNT } from "@/domain/chips/customBetInput";
import {
  INITIAL_LOCAL_SESSION_STATE,
  type LocalSessionConfig,
  type LocalSessionStoreState,
  localSessionReducer,
} from "@/features/session/localSessionReducer";

const BASE_CHINCHIRO_CONFIG: LocalSessionConfig = {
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
    config: { ...BASE_CHINCHIRO_CONFIG, ...overrides },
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

function finishBlackjackRound(
  initial: LocalSessionStoreState,
  bustChildIds: readonly string[] = [],
): LocalSessionStoreState {
  const bustSet = new Set(bustChildIds);
  let state = initial;
  while (
    state.activeRound?.gameType === "blackjack" &&
    state.activeRound.state.phase !== "SETTLED"
  ) {
    const activeChildId =
      state.activeRound.state.childIds[state.activeRound.state.activeChildIndex];
    const action = activeChildId && bustSet.has(activeChildId) ? "HIT" : "STAND";
    state = localSessionReducer(state, { type: "APPLY_BLACKJACK_ACTION", action });
  }
  return state;
}

describe("localSessionReducer BET phase and game switching", () => {
  it("チンチロ開始時はBETフェーズに入り、子全員の個別BET確定後にラウンドが始まる", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);

    expect(state.betPhase).toEqual({
      parentId: "local-1",
      childIds: ["local-2", "local-3"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });
    expect(state.activeRound).toBeNull();
    expect(state.activeCycleNo).toBe(1);
    expect(state.roundBlock).toBeNull();

    expect(localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] })).toBe(state);
    expect(localSessionReducer(state, { type: "NEXT_ROUND" })).toBe(state);
    for (const amount of [0, -100, 1.5, Number.NaN]) {
      expect(
        localSessionReducer(state, {
          type: "CONFIRM_CHILD_BET",
          childId: "local-2",
          roundIndex: 0,
          amount,
        }),
      ).toBe(state);
    }
    expect(
      localSessionReducer(state, {
        type: "CONFIRM_CHILD_BET",
        childId: "local-3",
        roundIndex: 0,
        amount: 500,
      }),
    ).toBe(state);
    expect(
      localSessionReducer(state, {
        type: "CONFIRM_CHILD_BET",
        childId: "local-2",
        roundIndex: 1,
        amount: 500,
      }),
    ).toBe(state);

    state = localSessionReducer(state, {
      type: "CONFIRM_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: 500,
    });
    expect(state.betPhase?.activeChildIndex).toBe(1);
    expect(state.betPhase?.bets).toEqual({ "local-2": 500 });
    expect(state.activeRound).toBeNull();

    const duplicateConfirm = localSessionReducer(state, {
      type: "CONFIRM_CHILD_BET",
      childId: "local-2",
      roundIndex: 0,
      amount: 500,
    });
    expect(duplicateConfirm).toBe(state);
    expect(duplicateConfirm.betPhase?.activeChildIndex).toBe(1);
    expect(duplicateConfirm.betPhase?.bets).toEqual({ "local-2": 500 });
    expect(duplicateConfirm.activeRound).toBeNull();

    state = localSessionReducer(state, {
      type: "CONFIRM_CHILD_BET",
      childId: "local-3",
      roundIndex: 0,
      amount: 200,
    });
    expect(state.betPhase).toBeNull();
    expect(state.activeRound?.gameType).toBe("chinchiro");
    if (state.activeRound?.gameType === "chinchiro") {
      expect(state.activeRound.state.childBets).toEqual({ "local-2": 500, "local-3": 200 });
    }

    expect(localSessionReducer(state, { type: "NEXT_ROUND" })).toBe(state);
    expect(
      localSessionReducer(state, {
        type: "CONFIRM_CHILD_BET",
        childId: "local-3",
        roundIndex: 0,
        amount: 100,
      }),
    ).toBe(state);

    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([4500, -1500, 0]);

    const pausedState = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(pausedState.activeRound).toBeNull();
    expect(pausedState.betPhase).toBeNull();
    expect(pausedState.activeCycleNo).toBeNull();
    expect(pausedState.roundBlock).toEqual({
      reason: "insufficient_players",
      eligibleParticipantIds: ["local-1"],
      spectatingParticipantIds: ["local-2", "local-3"],
    });
    expect(pausedState.session?.participants[1]?.currentChips).toBe(-1500);
    expect(pausedState.session?.participants[2]?.currentChips).toBe(0);

    const reboughtState = localSessionReducer(pausedState, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 2000,
    });
    expect(reboughtState.roundBlock).toBeNull();
    expect(reboughtState.betPhase).toBeNull();
    expect(reboughtState.activeRound).toBeNull();
    expect(reboughtState.session?.participants[1]?.currentChips).toBe(500);
    expect(reboughtState.session?.currentParentIndex).toBe(1);
    expect(reboughtState.session?.cycleNo).toBe(1);

    const resumedState = localSessionReducer(reboughtState, { type: "NEXT_ROUND" });
    expect(resumedState.activeRound).toBeNull();
    expect(resumedState.roundBlock).toBeNull();
    expect(resumedState.betPhase).toEqual({
      parentId: "local-2",
      childIds: ["local-1"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });
    expect(
      localSessionReducer(resumedState, {
        type: "CONFIRM_CHILD_BET",
        childId: "local-1",
        roundIndex: 0,
        amount: 300,
      }),
    ).toBe(resumedState);
  });

  it("一部プレイヤーがBET確定後にデフォルトBET即開始しても確定済みBETを保持する", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [["local-2", 1000]]);
    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 500,
    });
    expect(state.betPhase?.bets).toEqual({ "local-2": 1000 });
    expect(state.session?.participants[1]?.currentChips).toBe(1500);

    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    expect(state.betPhase).toBeNull();
    expect(state.activeRound?.gameType).toBe("chinchiro");
    if (state.activeRound?.gameType === "chinchiro") {
      expect(state.activeRound.state.childBets).toEqual({ "local-2": 1000, "local-3": 100 });
    }
  });

  it("同一ゲームの再選択は進行中BETやラウンドを破棄せず、別ゲーム切替と終了・リセットが整合する", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [["local-2", 500]]);

    expect(localSessionReducer(state, { type: "SWITCH_GAME", gameType: "chinchiro" })).toBe(state);

    const finishedDuringBet = localSessionReducer(state, { type: "FINISH_SESSION" });
    expect(finishedDuringBet.betPhase).toBeNull();
    expect(finishedDuringBet.activeRound).toBeNull();
    expect(finishedDuringBet.activeCycleNo).toBeNull();
    expect(finishedDuringBet.roundBlock).toBeNull();
    expect(finishedDuringBet.summary).toHaveLength(3);
    expect(finishedDuringBet.summary.every((entry) => entry.netProfit === 0)).toBe(true);

    expect(localSessionReducer(state, { type: "RESET" })).toEqual(INITIAL_LOCAL_SESSION_STATE);
  });

  it("全員デフォルトBETで即開始し、精算結果と親番を引き継いだままブラックジャックとチンチロを往復できる", () => {
    let state = startChinchiro(["アリス", "ボブ"]);
    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    expect(state.betPhase).toBeNull();
    expect(state.activeRound?.gameType).toBe("chinchiro");

    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([1500, 500]);
    expect(state.session?.currentParentIndex).toBe(1);
    expect(state.session?.rounds[0]?.gameType).toBe("chinchiro");

    state = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });
    expect(state.config.gameType).toBe("blackjack");
    expect(state.betPhase).toBeNull();
    expect(state.activeRound?.gameType).toBe("blackjack");
    expect(state.activeRound?.state.parentId).toBe("local-2");

    state = finishBlackjackRound(state);
    expect(state.activeRound?.state.phase).toBe("SETTLED");
    expect(state.session?.rounds).toHaveLength(2);
    expect(state.session?.rounds[1]?.gameType).toBe("blackjack");

    const backToChinchiro = localSessionReducer(state, {
      type: "SWITCH_GAME",
      gameType: "chinchiro",
    });
    expect(backToChinchiro.config.gameType).toBe("chinchiro");
    expect(backToChinchiro.activeRound).toBeNull();
    expect(backToChinchiro.betPhase).not.toBeNull();
  });
});

describe("localSessionReducer spectator participation and rebuy", () => {
  it("複数観戦者の親番スキップ、BET中・進行中リバイの次局自動復帰、席0観戦時の周回インクリメントを正しく扱う", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー", "デイブ"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 500],
      ["local-3", 500],
      ["local-4", 50],
    ]);
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([
      6250, -1500, -1500, 750,
    ]);

    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.betPhase).toEqual({
      parentId: "local-4",
      childIds: ["local-1"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });
    expect(state.activeCycleNo).toBe(1);

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-3",
      amount: 2000,
    });
    expect(state.betPhase).toEqual({
      parentId: "local-4",
      childIds: ["local-1"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });
    expect(state.session?.participants[2]?.currentChips).toBe(500);

    state = confirmBetsInOrder(state, 1, [["local-1", 2000]]);
    expect(state.activeRound?.gameType).toBe("chinchiro");
    expect(state.activeRound?.state.parentId).toBe("local-4");
    expect(state.activeRound?.state.childIds).toEqual(["local-1"]);

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 2000,
    });
    expect(state.activeRound?.state.parentId).toBe("local-4");
    expect(state.activeRound?.state.childIds).toEqual(["local-1"]);
    expect(state.activeCycleNo).toBe(1);

    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([
      -3750, 500, 500, 10750,
    ]);
    expect(state.session?.rounds[1]?.cycleNo).toBe(1);

    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.betPhase).toEqual({
      parentId: "local-2",
      childIds: ["local-3", "local-4"],
      cycleNo: 2,
      activeChildIndex: 0,
      bets: {},
    });
    expect(state.activeCycleNo).toBe(2);

    const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    expect(finished.summary).toHaveLength(4);
    expect(finished.summary.find((entry) => entry.participantId === "local-1")).toMatchObject({
      initialChips: 1000,
      addedChips: 0,
      currentChips: -3750,
      netProfit: -4750,
    });
    expect(finished.summary.find((entry) => entry.participantId === "local-2")).toMatchObject({
      initialChips: 1000,
      addedChips: 2000,
      currentChips: 500,
      netProfit: -2500,
    });
    expect(finished.summary.find((entry) => entry.participantId === "local-3")).toMatchObject({
      initialChips: 1000,
      addedChips: 2000,
      currentChips: 500,
      netProfit: -2500,
    });
    expect(finished.summary.find((entry) => entry.participantId === "local-4")).toMatchObject({
      initialChips: 1000,
      addedChips: 0,
      currentChips: 10750,
      netProfit: 9750,
    });
  });

  it("局間リバイ後はNEXT_ROUNDで席順どおり親番を引き継ぐ", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 500],
      ["local-3", 100],
    ]);
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([4000, -1500, 500]);

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 2000,
    });
    expect(state.activeRound?.state.phase).toBe("SETTLED");
    expect(state.session?.participants[1]?.currentChips).toBe(500);

    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.betPhase).toEqual({
      parentId: "local-2",
      childIds: ["local-1", "local-3"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });
  });

  it("参加可能メンバーが2名未満のときは一時停止し、ゲーム切替でも迂回できず、正残高リバイ後にNEXT_ROUNDで再開できる", () => {
    let state = startChinchiro(["アリス", "ボブ"]);
    state = confirmBetsInOrder(state, 0, [["local-2", 500]]);
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([3500, -1500]);

    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.betPhase).toBeNull();
    expect(state.activeRound).toBeNull();
    expect(state.roundBlock).toEqual({
      reason: "insufficient_players",
      eligibleParticipantIds: ["local-1"],
      spectatingParticipantIds: ["local-2"],
    });

    const switchedToBj = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });
    expect(switchedToBj.config.gameType).toBe("blackjack");
    expect(switchedToBj.activeRound).toBeNull();
    expect(switchedToBj.betPhase).toBeNull();
    expect(switchedToBj.roundBlock?.reason).toBe("insufficient_players");

    const switchedBack = localSessionReducer(switchedToBj, {
      type: "SWITCH_GAME",
      gameType: "chinchiro",
    });
    expect(switchedBack.config.gameType).toBe("chinchiro");
    expect(switchedBack.betPhase).toBeNull();
    expect(switchedBack.roundBlock?.reason).toBe("insufficient_players");

    const stillZero = localSessionReducer(switchedBack, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 1500,
    });
    expect(stillZero.session?.participants[1]?.currentChips).toBe(0);
    expect(stillZero.roundBlock?.reason).toBe("insufficient_players");
    expect(localSessionReducer(stillZero, { type: "NEXT_ROUND" }).betPhase).toBeNull();

    const recovered = localSessionReducer(stillZero, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 500,
    });
    expect(recovered.session?.participants[1]?.currentChips).toBe(500);
    expect(recovered.roundBlock).toBeNull();
    expect(recovered.betPhase).toBeNull();
    expect(recovered.activeRound).toBeNull();

    const resumed = localSessionReducer(recovered, { type: "NEXT_ROUND" });
    expect(resumed.roundBlock).toBeNull();
    expect(resumed.betPhase).toEqual({
      parentId: "local-2",
      childIds: ["local-1"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });
  });

  it("所持チップ超過BETと残高不足時のデフォルトBET即開始を拒否し、不足者が手動BET確定した後は残りをデフォルトBET即開始できる", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);

    expect(
      localSessionReducer(state, {
        type: "CONFIRM_CHILD_BET",
        childId: "local-2",
        roundIndex: 0,
        amount: 1001,
      }),
    ).toBe(state);

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: MAX_CUSTOM_BET_AMOUNT + 500,
    });
    expect(
      localSessionReducer(state, {
        type: "CONFIRM_CHILD_BET",
        childId: "local-2",
        roundIndex: 0,
        amount: MAX_CUSTOM_BET_AMOUNT + 1,
      }),
    ).toBe(state);

    state = confirmBetsInOrder(state, 0, [
      ["local-2", 375],
      ["local-3", 100],
    ]);
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 2, 3] });
    expect(state.session?.participants[0]?.currentChips).toBe(50);

    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.betPhase).toEqual({
      parentId: "local-2",
      childIds: ["local-1", "local-3"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });

    expect(localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" })).toBe(state);
    expect(
      localSessionReducer(state, {
        type: "CONFIRM_CHILD_BET",
        childId: "local-1",
        roundIndex: 1,
        amount: 51,
      }),
    ).toBe(state);

    state = confirmBetsInOrder(state, 1, [["local-1", 50]]);
    expect(state.betPhase?.activeChildIndex).toBe(1);
    expect(state.betPhase?.bets).toEqual({ "local-1": 50 });

    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    expect(state.betPhase).toBeNull();
    expect(state.activeRound?.gameType).toBe("chinchiro");
    if (state.activeRound?.gameType === "chinchiro") {
      expect(state.activeRound.state.childBets).toEqual({ "local-1": 50, "local-3": 100 });
    }
  });

  it("ブラックジャックで子の所持チップが基本BET未満なら一時停止し、チンチロ切替またはリバイで解除される", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 375],
      ["local-3", 100],
    ]);
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 2, 3] });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([50, 1750, 1200]);

    const bjBlocked = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });
    expect(bjBlocked.config.gameType).toBe("blackjack");
    expect(bjBlocked.activeRound).toBeNull();
    expect(bjBlocked.betPhase).toBeNull();
    expect(bjBlocked.roundBlock).toEqual({
      reason: "fixed_bet_shortage",
      continuationLineup: {
        parentId: "local-2",
        childIds: ["local-3"],
        cycleNo: 1,
      },
      shortageParticipantIds: ["local-1"],
      requiredBet: 100,
      eligibleParticipantIds: ["local-2", "local-3"],
      spectatingParticipantIds: [],
    });

    const switchedToChinchiro = localSessionReducer(bjBlocked, {
      type: "SWITCH_GAME",
      gameType: "chinchiro",
    });
    expect(switchedToChinchiro.roundBlock).toBeNull();
    expect(switchedToChinchiro.betPhase).toEqual({
      parentId: "local-2",
      childIds: ["local-1", "local-3"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });

    const bjRebought = localSessionReducer(bjBlocked, {
      type: "ADD_CHIPS",
      participantId: "local-1",
      amount: 50,
    });
    expect(bjRebought.roundBlock).toBeNull();
    expect(bjRebought.activeRound).toBeNull();

    const bjPlaying = localSessionReducer(bjRebought, { type: "NEXT_ROUND" });
    expect(bjPlaying.roundBlock).toBeNull();
    expect(bjPlaying.activeRound?.gameType).toBe("blackjack");
    expect(bjPlaying.activeRound?.state.parentId).toBe("local-2");
    expect(bjPlaying.activeRound?.state.childIds).toEqual(["local-1", "local-3"]);
    expect(bjPlaying.activeCycleNo).toBe(1);

    const bjSettled = finishBlackjackRound(bjPlaying);
    expect(bjSettled.activeRound?.state.phase).toBe("SETTLED");
    expect(bjSettled.session?.rounds).toHaveLength(2);
    expect(bjSettled.session?.rounds[1]?.gameType).toBe("blackjack");
  });

  it("ブラックジャックでも観戦者を除外して親交代・ラウンド進行する", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 500],
      ["local-3", 100],
    ]);
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([4000, -1500, 500]);

    const bjStarted = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });
    expect(bjStarted.roundBlock).toBeNull();
    expect(bjStarted.activeRound?.gameType).toBe("blackjack");
    expect(bjStarted.activeRound?.state.parentId).toBe("local-3");
    expect(bjStarted.activeRound?.state.childIds).toEqual(["local-1"]);

    const bjSettled = finishBlackjackRound(bjStarted);
    expect(bjSettled.activeRound?.state.phase).toBe("SETTLED");
    expect(bjSettled.session?.participants[1]?.currentChips).toBe(-1500);
    expect(bjSettled.session?.rounds[1]?.parentParticipantId).toBe("local-3");
    expect(bjSettled.session?.rounds[1]?.cycleNo).toBe(1);
  });

  it("局中ADD_CHIPSは進行中局のsession親番・周数を維持し、局間(精算後・一時停止)のADD_CHIPSは次局へ再同期する", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー", "デイブ"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 500],
      ["local-3", 500],
      ["local-4", 50],
    ]);
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(state.activeRound?.state.phase).toBe("SETTLED");
    expect(state.session?.currentParentIndex).toBe(3);
    expect(state.session?.cycleNo).toBe(1);

    const reboughtOnSettled = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-3",
      amount: 2000,
    });
    expect(reboughtOnSettled.session?.currentParentIndex).toBe(2);
    expect(reboughtOnSettled.session?.cycleNo).toBe(1);

    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.betPhase?.parentId).toBe("local-4");
    expect(state.session?.currentParentIndex).toBe(3);

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-3",
      amount: 2000,
    });
    expect(state.session?.currentParentIndex).toBe(3);
    expect(state.session?.cycleNo).toBe(1);

    state = confirmBetsInOrder(state, 1, [["local-1", 100]]);
    expect(state.activeRound?.state.parentId).toBe("local-4");

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 2000,
    });
    expect(state.session?.currentParentIndex).toBe(3);
    expect(state.session?.cycleNo).toBe(1);
  });

  it("空文字プレイヤー名は PLAYER N へフォールバックし、任意の入力名はそのまま保持する", () => {
    const state = startChinchiro(["", "  カスタム太郎  ", "   "]);
    expect(state.session?.participants.map((p) => p.displayName)).toEqual([
      "PLAYER 1",
      "カスタム太郎",
      "PLAYER 3",
    ]);
  });

  it("演出頻度の初期値は通常(normal)で、対局中もチップや進行中局を壊さず出現大・演出なしへ切り替えられる", () => {
    expect(INITIAL_LOCAL_SESSION_STATE.config.presentationFrequency).toBe("normal");
    let state = startChinchiro(["A", "B"], { presentationFrequency: "high" });
    expect(state.config.presentationFrequency).toBe("high");
    state = localSessionReducer(state, { type: "SKIP_BET_PHASE_WITH_DEFAULT" });
    const roundBefore = state.activeRound;
    const sessionBefore = state.session;

    state = localSessionReducer(state, {
      type: "SET_PRESENTATION_FREQUENCY",
      presentationFrequency: "none",
    });
    expect(state.config.presentationFrequency).toBe("none");
    expect(state.activeRound).toBe(roundBefore);
    expect(state.session).toBe(sessionBefore);
  });

  it("確定済み子のBET訂正は手番・他子・残高を保ったまま精算へ反映し、誤操作とフェーズ外は無視する", () => {
    const edit = (s: LocalSessionStoreState, childId: string, roundIndex: number, amount: number) =>
      localSessionReducer(s, { type: "UPDATE_CONFIRMED_CHILD_BET", childId, roundIndex, amount });
    expect(edit(INITIAL_LOCAL_SESSION_STATE, "local-2", 0, 200)).toBe(INITIAL_LOCAL_SESSION_STATE);
    const s1 = confirmBetsInOrder(startChinchiro(["A", "B", "C", "D"]), 0, [["local-2", 500]]);
    for (const id of ["local-3", "local-4", "local-1", "local-9"]) {
      expect(edit(s1, id, 0, 200)).toBe(s1);
    }
    for (const amt of [500, 0, -100, 1.5, Number.NaN, 1001, MAX_CUSTOM_BET_AMOUNT + 1]) {
      expect(edit(s1, "local-2", 0, amt)).toBe(s1);
    }
    expect(edit(s1, "local-2", 1, 200)).toBe(s1);
    const fin = localSessionReducer(s1, { type: "FINISH_SESSION" });
    expect(edit(fin, "local-2", 0, 200)).toBe(fin);
    const s2 = confirmBetsInOrder(s1, 0, [["local-3", 300]]);
    const edited = edit(s2, "local-2", 0, 200);
    expect(edited.betPhase).toEqual({ ...s2.betPhase, bets: { "local-2": 200, "local-3": 300 } });
    expect(edited.session).toBe(s2.session);
    expect(edited.activeRound).toBeNull();
    const playing = confirmBetsInOrder(edited, 0, [["local-4", 100]]);
    expect(edit(playing, "local-2", 0, 150)).toBe(playing);
    const settled = localSessionReducer(playing, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    expect(settled.session?.participants.map((p) => p.currentChips)).toEqual([4000, 0, -500, 500]);
    for (const r of [0, 1]) expect(edit(settled, "local-2", r, 150)).toBe(settled);
    let blk = confirmBetsInOrder(startChinchiro(["A", "B"]), 0, [["local-2", 500]]);
    blk = localSessionReducer(blk, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    blk = localSessionReducer(blk, { type: "NEXT_ROUND" });
    expect(blk.roundBlock).not.toBeNull();
    expect(edit(blk, "local-2", 1, 100)).toBe(blk);
    const bj = startChinchiro(["A", "B"], { gameType: "blackjack" });
    expect(edit(bj, "local-2", 0, 100)).toBe(bj);
  });
});
