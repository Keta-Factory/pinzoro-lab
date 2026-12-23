import { describe, expect, it } from "vitest";
import {
  applyRollToRound,
  applyVerifiedRollToRound,
  type ChinchiroRoundState,
  createChinchiroRound,
  formatChinchiroRollAttemptKey,
  getChinchiroTurnPlayerId,
  hasChinchiroRoundStarted,
  parseChinchiroRollAttemptKey,
} from "@/domain/games/chinchiro/roundState";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";

function rollAllChildren(
  initial: ChinchiroRoundState,
  childRolls: readonly DiceRoll[],
): ChinchiroRoundState {
  let state = initial;
  for (const dice of childRolls) {
    state = applyRollToRound(state, dice);
  }
  return state;
}

describe("chinchiro roundState", () => {
  it("子全員のロール完了後に親ターンへ遷移し、親の確定で一括精算・ゼロサムになる", () => {
    let state = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
    });
    expect(state.phase).toBe("CHILD_TURNS");
    expect(state.activeChildIndex).toBe(0);
    expect(state.parentHand).toBeNull();
    expect(getChinchiroTurnPlayerId(state)).toBe("p2");

    state = applyRollToRound(state, [1, 4, 6]);
    expect(state.phase).toBe("CHILD_TURNS");
    expect(state.activeChildIndex).toBe(0);
    expect(state.rollsUsed).toBe(1);

    state = applyRollToRound(state, [4, 5, 6]);
    expect(state.phase).toBe("CHILD_TURNS");
    expect(state.activeChildIndex).toBe(1);
    expect(state.rollsUsed).toBe(0);
    expect(getChinchiroTurnPlayerId(state)).toBe("p3");

    state = applyRollToRound(state, [5, 5, 2]);
    expect(state.phase).toBe("PARENT_TURN");
    expect(state.activeChildIndex).toBe(2);
    expect(state.rollsUsed).toBe(0);
    expect(getChinchiroTurnPlayerId(state)).toBe("p1");

    state = applyRollToRound(state, [2, 2, 4]);
    expect(state.phase).toBe("SETTLED");
    expect(state.parentHand).toEqual({ kind: "POINT", value: 4, rank: 14, multiplier: 1 });
    expect(state.chipDeltas).toEqual({ p1: -100, p2: 200, p3: -100 });

    const sum = Object.values(state.chipDeltas).reduce((acc, v) => acc + v, 0);
    expect(sum).toBe(0);
  });

  it("親ピンゾロは全子と1対1比較し、子ピンゾロは引き分け・子出目と子ヒフミは5倍回収する", () => {
    const initial = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3", "p4"],
      baseBet: 100,
    });
    const parentTurn = rollAllChildren(initial, [
      [1, 1, 1],
      [2, 2, 4],
      [1, 2, 3],
    ]);
    expect(parentTurn.phase).toBe("PARENT_TURN");

    const settled = applyRollToRound(parentTurn, [1, 1, 1]);
    expect(settled.phase).toBe("SETTLED");
    expect(settled.chipDeltas).toEqual({ p1: 1000, p2: 0, p3: -500, p4: -500 });
  });

  it("親ヒフミは全子と1対1比較し、子ヒフミは引き分け・子目なしは2倍払い・子ピンゾロは5倍払いする", () => {
    const initial = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3", "p4"],
      baseBet: 100,
    });
    let state = applyRollToRound(initial, [3, 1, 2]);
    state = applyRollToRound(state, [1, 4, 6]);
    state = applyRollToRound(state, [2, 3, 5]);
    state = applyRollToRound(state, [1, 2, 5]);
    state = applyRollToRound(state, [1, 1, 1]);
    expect(state.phase).toBe("PARENT_TURN");

    const settled = applyRollToRound(state, [1, 2, 3]);
    expect(settled.phase).toBe("SETTLED");
    expect(settled.chipDeltas).toEqual({ p1: -700, p2: 0, p3: 200, p4: 500 });
  });

  it("親が3回連続目なしでも全子と1対1比較し、子目なしは引き分け・子ヒフミは2倍回収・子出目は1倍払いする", () => {
    const initial = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3", "p4"],
      baseBet: 100,
    });
    let state = applyRollToRound(initial, [1, 4, 6]);
    state = applyRollToRound(state, [2, 3, 5]);
    state = applyRollToRound(state, [1, 2, 5]);
    state = applyRollToRound(state, [1, 2, 3]);
    state = applyRollToRound(state, [2, 2, 4]);
    expect(state.phase).toBe("PARENT_TURN");

    state = applyRollToRound(state, [1, 4, 6]);
    expect(state.phase).toBe("PARENT_TURN");
    expect(state.rollsUsed).toBe(1);

    state = applyRollToRound(state, [2, 3, 5]);
    expect(state.phase).toBe("PARENT_TURN");
    expect(state.rollsUsed).toBe(2);

    state = applyRollToRound(state, [1, 2, 5]);
    expect(state.phase).toBe("SETTLED");
    expect(state.chipDeltas).toEqual({ p1: 100, p2: 0, p3: -200, p4: 100 });
  });

  it("子ごとの個別BET額で通常対戦・親ピンゾロ・親ヒフミ・親3回目なしがゼロサムで計算される", () => {
    let normal = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
      childBets: { p2: 500, p3: 50 },
    });
    normal = applyRollToRound(normal, [4, 5, 6]);
    normal = applyRollToRound(normal, [5, 5, 2]);
    normal = applyRollToRound(normal, [2, 2, 4]);
    expect(normal.phase).toBe("SETTLED");
    expect(normal.chipDeltas).toEqual({ p1: -950, p2: 1000, p3: -50 });

    let pinzoro = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
      childBets: { p2: 1000, p3: 200 },
    });
    pinzoro = rollAllChildren(pinzoro, [
      [2, 2, 5],
      [3, 3, 4],
    ]);
    pinzoro = applyRollToRound(pinzoro, [1, 1, 1]);
    expect(pinzoro.phase).toBe("SETTLED");
    expect(pinzoro.chipDeltas).toEqual({ p1: 6000, p2: -5000, p3: -1000 });

    let hifumi = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
      childBets: { p2: 500 },
    });
    hifumi = rollAllChildren(hifumi, [
      [2, 2, 5],
      [3, 3, 4],
    ]);
    hifumi = applyRollToRound(hifumi, [1, 2, 3]);
    expect(hifumi.phase).toBe("SETTLED");
    expect(hifumi.chipDeltas).toEqual({ p1: -1200, p2: 1000, p3: 200 });

    let menashi = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
      childBets: { p2: 300, p3: 200 },
    });
    menashi = rollAllChildren(menashi, [
      [2, 2, 5],
      [3, 3, 4],
    ]);
    menashi = applyRollToRound(menashi, [1, 4, 6]);
    menashi = applyRollToRound(menashi, [2, 3, 5]);
    menashi = applyRollToRound(menashi, [1, 2, 5]);
    expect(menashi.phase).toBe("SETTLED");
    expect(menashi.chipDeltas).toEqual({ p1: -500, p2: 300, p3: 200 });

    for (const invalidBet of [0, -50, 1.5, Number.NaN]) {
      expect(() =>
        createChinchiroRound({
          parentId: "p1",
          childIds: ["p2"],
          baseBet: 100,
          childBets: { p2: invalidBet },
        }),
      ).toThrow("子のベットは正の整数である必要があります");
    }
  });

  it("hasChinchiroRoundStarted は初期状態のみ false、進行後はすべて true を返す", () => {
    const initial = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
    });
    expect(hasChinchiroRoundStarted(initial)).toBe(false);

    const afterChild1Miss = applyRollToRound(initial, [1, 4, 6]);
    expect(hasChinchiroRoundStarted(afterChild1Miss)).toBe(true);

    const child2Turn = applyRollToRound(initial, [2, 2, 4]);
    expect(hasChinchiroRoundStarted(child2Turn)).toBe(true);

    const parentTurn = applyRollToRound(child2Turn, [3, 3, 5]);
    expect(hasChinchiroRoundStarted(parentTurn)).toBe(true);

    const settled = applyRollToRound(parentTurn, [4, 4, 6]);
    expect(hasChinchiroRoundStarted(settled)).toBe(true);
  });

  it("不正状態や精算済みラウンドへのロールで例外を投げる", () => {
    const initial = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
    });

    expect(() => applyRollToRound({ ...initial, activeChildIndex: 5 }, [2, 2, 4])).toThrow(
      "不正なラウンド状態です",
    );

    expect(() =>
      applyRollToRound(
        {
          ...initial,
          phase: "PARENT_TURN",
          activeChildIndex: 2,
          childHands: { p2: { kind: "POINT", value: 4, rank: 14, multiplier: 1 } },
        },
        [2, 2, 5],
      ),
    ).toThrow("不正なラウンド状態です");

    expect(() =>
      applyRollToRound(
        {
          ...initial,
          phase: "PARENT_TURN",
          childIds: [],
          activeChildIndex: 0,
          childHands: {},
        },
        [2, 2, 5],
      ),
    ).toThrow("不正なラウンド状態です");

    expect(() =>
      applyRollToRound(
        {
          ...initial,
          phase: "PARENT_TURN",
          childIds: ["toString"],
          activeChildIndex: 1,
          childHands: {},
        },
        [2, 2, 5],
      ),
    ).toThrow("不正なラウンド状態です");

    const settled = applyRollToRound(
      rollAllChildren(initial, [
        [2, 2, 4],
        [3, 3, 5],
      ]),
      [4, 4, 6],
    );
    expect(() => applyRollToRound(settled, [1, 1, 1])).toThrow(
      "精算済みのラウンドにはロールできません",
    );
  });

  it("保留中に同参加者の別端末から目なしが先に反映された場合、古い試行番号の保留結果を拒否する", () => {
    const initial = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
    });

    const firstFromOtherDevice = applyVerifiedRollToRound(
      initial,
      [1, 4, 6],
      { roundNo: 1, actorParticipantId: "p2", rollIndex: 0 },
      1,
    );
    expect(firstFromOtherDevice.accepted).toBe(true);
    if (!firstFromOtherDevice.accepted) return;
    expect(firstFromOtherDevice.state.phase).toBe("CHILD_TURNS");
    expect(firstFromOtherDevice.state.activeChildIndex).toBe(0);
    expect(firstFromOtherDevice.state.rollsUsed).toBe(1);

    const stalePendingFreeze = applyVerifiedRollToRound(
      firstFromOtherDevice.state,
      [1, 1, 1],
      { roundNo: 1, actorParticipantId: "p2", rollIndex: 0 },
      1,
    );
    expect(stalePendingFreeze).toEqual({ accepted: false, reason: "ATTEMPT_MISMATCH" });
    expect(firstFromOtherDevice.state.rollsUsed).toBe(1);
    expect(firstFromOtherDevice.state.chipDeltas).toEqual({});
  });

  it("保留中に別端末の有効な出目で手番や局が進んだ場合、古い保留結果が別参加者の手番や精算を汚染しない", () => {
    const initial = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
    });

    const child1Committed = applyVerifiedRollToRound(
      initial,
      [4, 5, 6],
      { roundNo: 1, actorParticipantId: "p2", rollIndex: 0 },
      1,
    );
    expect(child1Committed.accepted).toBe(true);
    if (!child1Committed.accepted) return;
    expect(getChinchiroTurnPlayerId(child1Committed.state)).toBe("p3");

    const staleChild1Roll = applyVerifiedRollToRound(
      child1Committed.state,
      [1, 1, 1],
      { roundNo: 1, actorParticipantId: "p2", rollIndex: 0 },
      1,
    );
    expect(staleChild1Roll).toEqual({ accepted: false, reason: "TURN_MISMATCH" });

    const legacyWrongTurnRoll = applyVerifiedRollToRound(
      child1Committed.state,
      [1, 1, 1],
      { actorParticipantId: "p2" },
      1,
    );
    expect(legacyWrongTurnRoll).toEqual({ accepted: false, reason: "TURN_MISMATCH" });

    const wrongRoundRoll = applyVerifiedRollToRound(
      child1Committed.state,
      [5, 5, 2],
      { roundNo: 1, actorParticipantId: "p3", rollIndex: 0 },
      2,
    );
    expect(wrongRoundRoll).toEqual({ accepted: false, reason: "ROUND_MISMATCH" });

    const child2Committed = applyVerifiedRollToRound(
      child1Committed.state,
      [5, 5, 2],
      { roundNo: 1, actorParticipantId: "p3", rollIndex: 0 },
      1,
    );
    expect(child2Committed.accepted).toBe(true);
    if (!child2Committed.accepted) return;
    expect(child2Committed.state.phase).toBe("PARENT_TURN");
    expect(getChinchiroTurnPlayerId(child2Committed.state)).toBe("p1");

    const settled = applyVerifiedRollToRound(
      child2Committed.state,
      [2, 2, 4],
      { roundNo: 1, actorParticipantId: "p1", rollIndex: 0 },
      1,
    );
    expect(settled.accepted).toBe(true);
    if (!settled.accepted) return;
    expect(settled.state.phase).toBe("SETTLED");
    expect(getChinchiroTurnPlayerId(settled.state)).toBeNull();

    const afterSettled = applyVerifiedRollToRound(
      settled.state,
      [1, 1, 1],
      { roundNo: 1, actorParticipantId: "p1", rollIndex: 0 },
      1,
    );
    expect(afterSettled).toEqual({ accepted: false, reason: "ROUND_SETTLED" });
  });

  it("試行キーの生成とパースが往復一致し、不正形式を拒否する", () => {
    const key = formatChinchiroRollAttemptKey({
      roundNo: 3,
      actorParticipantId: "11111111-1111-4111-8111-111111111111",
      rollIndex: 2,
    });
    expect(key).toBe("3:11111111-1111-4111-8111-111111111111:2");
    expect(parseChinchiroRollAttemptKey(key)).toEqual({
      roundNo: 3,
      actorParticipantId: "11111111-1111-4111-8111-111111111111",
      rollIndex: 2,
    });

    for (const bad of ["", "0:p1:0", "1::0", "1:p1:-1", "1:p1:abc", "abc:p1:0", "1:p1"]) {
      expect(parseChinchiroRollAttemptKey(bad)).toBeNull();
    }
  });

  it("同局・同手番で先行の目なし配信が欠落しても後続試行番号で追従して進行・精算でき、上限超過と再送は拒否する", () => {
    const initial = createChinchiroRound({
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
      maxRolls: 3,
    });
    const parentTurn = rollAllChildren(initial, [
      [2, 2, 4],
      [3, 3, 5],
    ]);
    expect(parentTurn.phase).toBe("PARENT_TURN");

    const outOfRange = applyVerifiedRollToRound(
      parentTurn,
      [1, 1, 1],
      { roundNo: 1, actorParticipantId: "p1", rollIndex: 3 },
      1,
    );
    expect(outOfRange).toEqual({ accepted: false, reason: "ATTEMPT_MISMATCH" });

    const secondAttemptMenashi = applyVerifiedRollToRound(
      parentTurn,
      [1, 4, 6],
      { roundNo: 1, actorParticipantId: "p1", rollIndex: 1 },
      1,
    );
    expect(secondAttemptMenashi.accepted).toBe(true);
    if (!secondAttemptMenashi.accepted) return;
    expect(secondAttemptMenashi.state.phase).toBe("PARENT_TURN");
    expect(secondAttemptMenashi.state.rollsUsed).toBe(2);

    const lateFirstAttempt = applyVerifiedRollToRound(
      secondAttemptMenashi.state,
      [1, 1, 1],
      { roundNo: 1, actorParticipantId: "p1", rollIndex: 0 },
      1,
    );
    expect(lateFirstAttempt).toEqual({ accepted: false, reason: "ATTEMPT_MISMATCH" });

    const duplicateSecondAttempt = applyVerifiedRollToRound(
      secondAttemptMenashi.state,
      [1, 1, 1],
      { roundNo: 1, actorParticipantId: "p1", rollIndex: 1 },
      1,
    );
    expect(duplicateSecondAttempt).toEqual({ accepted: false, reason: "ATTEMPT_MISMATCH" });

    const finalAttemptMenashi = applyVerifiedRollToRound(
      secondAttemptMenashi.state,
      [2, 3, 5],
      { roundNo: 1, actorParticipantId: "p1", rollIndex: 2 },
      1,
    );
    expect(finalAttemptMenashi.accepted).toBe(true);
    if (!finalAttemptMenashi.accepted) return;
    expect(finalAttemptMenashi.state.phase).toBe("SETTLED");
    expect(finalAttemptMenashi.state.chipDeltas).toEqual({ p1: -200, p2: 100, p3: 100 });
  });
});
