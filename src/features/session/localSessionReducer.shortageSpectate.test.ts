import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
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

function settleChinchiroWithParentRoll(
  initial: LocalSessionStoreState,
  parentDice: DiceRoll,
): LocalSessionStoreState {
  let state = initial;
  while (
    state.activeRound?.gameType === "chinchiro" &&
    state.activeRound.state.phase === "CHILD_TURNS"
  ) {
    state = localSessionReducer(state, { type: "APPLY_ROLL", dice: [2, 2, 4] });
  }
  return localSessionReducer(state, { type: "APPLY_ROLL", dice: parentDice });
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

function mockImmediateChildNaturalBlackjackShuffle(): void {
  let callCount = 0;
  vi.spyOn(Math, "random").mockImplementation(() => {
    const current = callCount;
    callCount += 1;
    return current === 42 ? 0.2 : 0.99;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("localSessionReducer fixed_bet_shortage spectator continuation", () => {
  it("4人BJで子・親候補それぞれが基本BET未満のとき3人編成のcontinuationLineupを返し親番候補もスキップする", () => {
    let childShortage = startChinchiro(["アリス", "ボブ", "チャーリー", "デイブ"]);
    childShortage = confirmBetsInOrder(childShortage, 0, [
      ["local-2", 375],
      ["local-3", 50],
      ["local-4", 50],
    ]);
    childShortage = settleChinchiroWithParentRoll(childShortage, [1, 2, 3]);
    expect(childShortage.session?.participants.map((p) => p.currentChips)).toEqual([
      50, 1750, 1100, 1100,
    ]);

    const childBlocked = localSessionReducer(childShortage, {
      type: "SWITCH_GAME",
      gameType: "blackjack",
    });
    expect(childBlocked.roundBlock).toEqual({
      reason: "fixed_bet_shortage",
      continuationLineup: {
        parentId: "local-2",
        childIds: ["local-3", "local-4"],
        cycleNo: 1,
      },
      shortageParticipantIds: ["local-1"],
      requiredBet: 100,
      eligibleParticipantIds: ["local-2", "local-3", "local-4"],
      spectatingParticipantIds: [],
    });

    let parentShortage = startChinchiro(["アリス", "ボブ", "チャーリー", "デイブ"], {
      initialChips: 2000,
    });
    parentShortage = confirmBetsInOrder(parentShortage, 0, [
      ["local-2", 390],
      ["local-3", 100],
      ["local-4", 100],
    ]);
    parentShortage = settleChinchiroWithParentRoll(parentShortage, [1, 1, 1]);
    expect(parentShortage.session?.participants.map((p) => p.currentChips)).toEqual([
      4950, 50, 1500, 1500,
    ]);

    const parentBlocked = localSessionReducer(parentShortage, {
      type: "SWITCH_GAME",
      gameType: "blackjack",
    });
    expect(parentBlocked.roundBlock).toEqual({
      reason: "fixed_bet_shortage",
      continuationLineup: {
        parentId: "local-3",
        childIds: ["local-1", "local-4"],
        cycleNo: 1,
      },
      shortageParticipantIds: ["local-2"],
      requiredBet: 100,
      eligibleParticipantIds: ["local-1", "local-3", "local-4"],
      spectatingParticipantIds: [],
    });
  });

  it("CONTINUE_WITH_SHORTAGE_SPECTATORSで即3人開始し、毎局止まらず親スキップと周数ラップアラウンドを継続する", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    let state = startChinchiro(["アリス", "ボブ", "チャーリー", "デイブ"], {
      initialChips: 2000,
    });
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 390],
      ["local-3", 100],
      ["local-4", 100],
    ]);
    state = settleChinchiroWithParentRoll(state, [1, 1, 1]);
    state = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });

    state = localSessionReducer(state, { type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" });
    expect(state.roundBlock).toBeNull();
    expect(state.shortageSpectatorIds).toEqual(["local-2"]);
    expect(state.activeRound?.gameType).toBe("blackjack");
    expect(state.activeRound?.state.parentId).toBe("local-3");
    expect(state.activeRound?.state.childIds).toEqual(["local-1", "local-4"]);
    expect(state.activeCycleNo).toBe(1);

    state = finishBlackjackRound(state);
    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.roundBlock).toBeNull();
    expect(state.activeRound?.state.parentId).toBe("local-4");
    expect(state.activeRound?.state.childIds).toEqual(["local-1", "local-3"]);
    expect(state.activeCycleNo).toBe(1);

    state = finishBlackjackRound(state);
    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.roundBlock).toBeNull();
    expect(state.activeRound?.state.parentId).toBe("local-1");
    expect(state.activeRound?.state.childIds).toEqual(["local-3", "local-4"]);
    expect(state.activeCycleNo).toBe(2);

    state = finishBlackjackRound(state);
    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.roundBlock).toBeNull();
    expect(state.activeRound?.state.parentId).toBe("local-3");
    expect(state.activeRound?.state.childIds).toEqual(["local-1", "local-4"]);
    expect(state.activeCycleNo).toBe(2);
    expect(state.shortageSpectatorIds).toEqual(["local-2"]);
  });

  it("CONTINUE_WITH_SHORTAGE_SPECTATORSで配札即SETTLEDになるBJ局でも精算記録とshortageSpectatorIds維持を整合させる", () => {
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 375],
      ["local-3", 100],
    ]);
    state = settleChinchiroWithParentRoll(state, [1, 2, 3]);
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([50, 1750, 1200]);

    state = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });
    expect(state.roundBlock?.reason).toBe("fixed_bet_shortage");

    mockImmediateChildNaturalBlackjackShuffle();
    state = localSessionReducer(state, { type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" });

    expect(state.roundBlock).toBeNull();
    expect(state.shortageSpectatorIds).toEqual(["local-1"]);
    expect(state.activeCycleNo).toBe(1);
    expect(state.activeRound?.gameType).toBe("blackjack");
    expect(state.activeRound?.state.phase).toBe("SETTLED");
    expect(state.activeRound?.state.parentId).toBe("local-2");
    expect(state.activeRound?.state.childIds).toEqual(["local-3"]);
    if (state.activeRound?.gameType === "blackjack") {
      expect(state.activeRound.state.childStatuses).toEqual({ "local-3": "BLACKJACK" });
      expect(state.activeRound.state.chipDeltas).toEqual({ "local-2": -150, "local-3": 150 });
    }
    expect(state.session?.rounds).toHaveLength(2);
    expect(state.session?.rounds[1]).toMatchObject({
      gameType: "blackjack",
      parentParticipantId: "local-2",
      cycleNo: 1,
      chipDeltas: { "local-2": -150, "local-3": 150 },
    });
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([50, 1600, 1350]);

    vi.restoreAllMocks();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const nextState = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(nextState.roundBlock).toBeNull();
    expect(nextState.shortageSpectatorIds).toEqual(["local-1"]);
    expect(nextState.activeRound?.gameType).toBe("blackjack");
    expect(nextState.activeRound?.state.parentId).toBe("local-3");
    expect(nextState.activeRound?.state.childIds).toEqual(["local-2"]);
    expect(nextState.activeCycleNo).toBe(1);
  });

  it("観戦承認済みメンバーは中途半端なリバイでは観戦継続し、基本BET以上へのリバイで次局自動復帰・再不足時に再確認される", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    let state = startChinchiro(["アリス", "ボブ", "チャーリー", "デイブ"], {
      initialChips: 2000,
    });
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 390],
      ["local-3", 100],
      ["local-4", 100],
    ]);
    state = settleChinchiroWithParentRoll(state, [1, 1, 1]);
    state = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });
    state = localSessionReducer(state, { type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" });

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 40,
    });
    expect(state.session?.participants[1]?.currentChips).toBe(90);
    expect(state.shortageSpectatorIds).toEqual(["local-2"]);

    state = finishBlackjackRound(state);
    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.roundBlock).toBeNull();
    expect(state.activeRound?.state.parentId).toBe("local-4");
    expect(state.activeRound?.state.childIds).toEqual(["local-1", "local-3"]);
    expect(state.shortageSpectatorIds).toEqual(["local-2"]);

    state = localSessionReducer(state, {
      type: "ADD_CHIPS",
      participantId: "local-2",
      amount: 60,
    });
    expect(state.session?.participants[1]?.currentChips).toBe(150);
    expect(state.shortageSpectatorIds).toEqual([]);
    expect(state.activeRound?.state.childIds).toEqual(["local-1", "local-3"]);

    state = finishBlackjackRound(state);
    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.roundBlock).toBeNull();
    expect(state.activeRound?.state.parentId).toBe("local-1");
    expect(state.activeRound?.state.childIds).toEqual(["local-2", "local-3", "local-4"]);
    expect(state.activeCycleNo).toBe(2);

    state = finishBlackjackRound(state, ["local-2"]);
    expect(state.session?.participants[1]?.currentChips).toBe(50);

    state = localSessionReducer(state, { type: "NEXT_ROUND" });
    expect(state.activeRound).toBeNull();
    expect(state.roundBlock).toEqual({
      reason: "fixed_bet_shortage",
      continuationLineup: {
        parentId: "local-3",
        childIds: ["local-1", "local-4"],
        cycleNo: 2,
      },
      shortageParticipantIds: ["local-2"],
      requiredBet: 100,
      eligibleParticipantIds: ["local-1", "local-3", "local-4"],
      spectatingParticipantIds: [],
    });
  });

  it("残り基本BET以上が2名未満のときはcontinuationLineupがnullで観戦続行できない", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    let twoPlayers = startChinchiro(["アリス", "ボブ"]);
    twoPlayers = confirmBetsInOrder(twoPlayers, 0, [["local-2", 190]]);
    twoPlayers = settleChinchiroWithParentRoll(twoPlayers, [1, 1, 1]);
    twoPlayers = localSessionReducer(twoPlayers, { type: "SWITCH_GAME", gameType: "blackjack" });

    expect(twoPlayers.roundBlock).toEqual({
      reason: "fixed_bet_shortage",
      continuationLineup: null,
      shortageParticipantIds: ["local-2"],
      requiredBet: 100,
      eligibleParticipantIds: ["local-1"],
      spectatingParticipantIds: [],
    });
    expect(localSessionReducer(twoPlayers, { type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" })).toBe(
      twoPlayers,
    );

    let fourPlayers = startChinchiro(["アリス", "ボブ", "チャーリー", "デイブ"], {
      initialChips: 2000,
    });
    fourPlayers = confirmBetsInOrder(fourPlayers, 0, [
      ["local-2", 1950],
      ["local-3", 1950],
      ["local-4", 1150],
    ]);
    fourPlayers = localSessionReducer(fourPlayers, { type: "APPLY_ROLL", dice: [1, 1, 2] });
    fourPlayers = localSessionReducer(fourPlayers, { type: "APPLY_ROLL", dice: [1, 1, 2] });
    fourPlayers = localSessionReducer(fourPlayers, { type: "APPLY_ROLL", dice: [1, 1, 1] });
    fourPlayers = localSessionReducer(fourPlayers, { type: "APPLY_ROLL", dice: [1, 1, 5] });
    expect(fourPlayers.session?.participants.map((p) => p.currentChips)).toEqual([
      150, 50, 50, 7750,
    ]);

    fourPlayers = localSessionReducer(fourPlayers, { type: "SWITCH_GAME", gameType: "blackjack" });
    expect(fourPlayers.roundBlock).toEqual({
      reason: "fixed_bet_shortage",
      continuationLineup: {
        parentId: "local-4",
        childIds: ["local-1"],
        cycleNo: 1,
      },
      shortageParticipantIds: ["local-2", "local-3"],
      requiredBet: 100,
      eligibleParticipantIds: ["local-1", "local-4"],
      spectatingParticipantIds: [],
    });

    fourPlayers = localSessionReducer(fourPlayers, {
      type: "CONTINUE_WITH_SHORTAGE_SPECTATORS",
    });
    expect(fourPlayers.shortageSpectatorIds).toEqual(["local-2", "local-3"]);
    expect(fourPlayers.activeRound?.state.parentId).toBe("local-4");
    expect(fourPlayers.activeRound?.state.childIds).toEqual(["local-1"]);

    fourPlayers = finishBlackjackRound(fourPlayers, ["local-1"]);
    expect(fourPlayers.session?.participants[0]?.currentChips).toBe(50);

    fourPlayers = localSessionReducer(fourPlayers, { type: "NEXT_ROUND" });
    expect(fourPlayers.roundBlock).toEqual({
      reason: "fixed_bet_shortage",
      continuationLineup: null,
      shortageParticipantIds: ["local-1"],
      requiredBet: 100,
      eligibleParticipantIds: ["local-4"],
      spectatingParticipantIds: ["local-2", "local-3"],
    });
    expect(localSessionReducer(fourPlayers, { type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" })).toBe(
      fourPlayers,
    );
  });

  it("チンチロへ切り替えるとshortageSpectatorIdsを解除し残高50のまま自由額BETで続行できる", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 375],
      ["local-3", 100],
    ]);
    state = settleChinchiroWithParentRoll(state, [1, 2, 3]);
    expect(state.session?.participants.map((p) => p.currentChips)).toEqual([50, 1750, 1200]);

    state = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });
    state = localSessionReducer(state, { type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" });
    expect(state.shortageSpectatorIds).toEqual(["local-1"]);

    state = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "chinchiro" });
    expect(state.shortageSpectatorIds).toEqual([]);
    expect(state.roundBlock).toBeNull();
    expect(state.betPhase).toEqual({
      parentId: "local-2",
      childIds: ["local-1", "local-3"],
      cycleNo: 1,
      activeChildIndex: 0,
      bets: {},
    });

    state = confirmBetsInOrder(state, 1, [
      ["local-1", 50],
      ["local-3", 100],
    ]);
    expect(state.betPhase).toBeNull();
    expect(state.activeRound?.gameType).toBe("chinchiro");
    if (state.activeRound?.gameType === "chinchiro") {
      expect(state.activeRound.state.childBets).toEqual({ "local-1": 50, "local-3": 100 });
    }
  });

  it("観戦承認後にFINISH_SESSIONからRESUME_SESSIONで戻るとshortageSpectatorIdsと盤面を復元して続行できる", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    let state = startChinchiro(["アリス", "ボブ", "チャーリー"]);
    state = confirmBetsInOrder(state, 0, [
      ["local-2", 375],
      ["local-3", 100],
    ]);
    state = settleChinchiroWithParentRoll(state, [1, 2, 3]);
    state = localSessionReducer(state, { type: "SWITCH_GAME", gameType: "blackjack" });
    state = localSessionReducer(state, { type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" });
    expect(state.shortageSpectatorIds).toEqual(["local-1"]);
    const roundBeforeFinish = state.activeRound;

    const finished = localSessionReducer(state, { type: "FINISH_SESSION" });
    expect(finished.session?.status).toBe("finished");
    expect(finished.shortageSpectatorIds).toEqual([]);

    const resumed = localSessionReducer(finished, { type: "RESUME_SESSION" });
    expect(resumed.session?.status).toBe("playing");
    expect(resumed.shortageSpectatorIds).toEqual(["local-1"]);
    expect(resumed.activeRound).toEqual(roundBeforeFinish);
  });
});
