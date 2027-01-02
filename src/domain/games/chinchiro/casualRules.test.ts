import { describe, expect, it } from "vitest";
import {
  applyRollToCasualMatch,
  buildCasualStandings,
  type CasualPlayer,
  createCasualChinchiroMatch,
  getCasualActivePlayerIds,
  getCasualDuelRank,
  getCasualTurnPlayerId,
  restartCasualChinchiroMatch,
} from "@/domain/games/chinchiro/casualRules";
import { type OfflineChinchiroRollOutcome, SHONBEN_HAND } from "@/domain/games/chinchiro/diceRules";
import { type DiceRoll, evaluateHand } from "@/domain/games/chinchiro/rules";

function makePlayers(count: number): CasualPlayer[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    displayName: `PLAYER ${index + 1}`,
    seatOrder: index,
  }));
}

const PINZORO: DiceRoll = [1, 1, 1];
const ARASHI_6: DiceRoll = [6, 6, 6];
const ARASHI_5: DiceRoll = [5, 5, 5];
const ARASHI_4: DiceRoll = [4, 4, 4];
const ARASHI_3: DiceRoll = [3, 3, 3];
const ARASHI_2: DiceRoll = [2, 2, 2];
const SHIGORO: DiceRoll = [4, 5, 6];
const POINT_6: DiceRoll = [2, 2, 6];
const POINT_5: DiceRoll = [2, 2, 5];
const POINT_4: DiceRoll = [2, 2, 4];
const POINT_3: DiceRoll = [2, 2, 3];
const POINT_2: DiceRoll = [3, 3, 2];
const POINT_1: DiceRoll = [2, 2, 1];
const MENASHI: DiceRoll = [1, 3, 5];
const HIFUMI: DiceRoll = [1, 2, 3];

describe("casualRules", () => {
  describe("getCasualDuelRank", () => {
    it("確定仕様のランク表に完全一致する", () => {
      expect(getCasualDuelRank(evaluateHand(PINZORO))).toBe(100);
      expect(getCasualDuelRank(evaluateHand(ARASHI_6))).toBe(76);
      expect(getCasualDuelRank(evaluateHand(ARASHI_5))).toBe(75);
      expect(getCasualDuelRank(evaluateHand(ARASHI_4))).toBe(74);
      expect(getCasualDuelRank(evaluateHand(ARASHI_3))).toBe(73);
      expect(getCasualDuelRank(evaluateHand(ARASHI_2))).toBe(72);

      for (const roll of [SHIGORO, POINT_6, POINT_5, POINT_4, POINT_3, POINT_2, POINT_1, MENASHI]) {
        expect(getCasualDuelRank(evaluateHand(roll))).toBe(0);
      }

      expect(getCasualDuelRank(evaluateHand(HIFUMI))).toBe(-10);
    });
  });

  describe("3人以上の勝ち抜け・即負け・観戦・最終対決移行", () => {
    it("シゴロ・通常1〜6・目なしは全て同格続行し目なしも振り直しなしで次へ進む", () => {
      let state = createCasualChinchiroMatch(makePlayers(3));
      expect(state.stage).toEqual({ phase: "ELIMINATION", activePlayerId: "p1" });

      state = applyRollToCasualMatch(state, SHIGORO);
      expect(getCasualTurnPlayerId(state)).toBe("p2");
      expect(state.outcomes.p1).toEqual({ status: "active" });

      state = applyRollToCasualMatch(state, POINT_6);
      expect(getCasualTurnPlayerId(state)).toBe("p3");
      expect(state.outcomes.p2).toEqual({ status: "active" });

      state = applyRollToCasualMatch(state, MENASHI);
      expect(getCasualTurnPlayerId(state)).toBe("p1");
      expect(state.outcomes.p3).toEqual({ status: "active" });

      state = applyRollToCasualMatch(state, POINT_1);
      expect(getCasualTurnPlayerId(state)).toBe("p2");
      expect(state.stage.phase).toBe("ELIMINATION");
      expect(getCasualActivePlayerIds(state)).toEqual(["p1", "p2", "p3"]);
    });

    it("4人戦でピンゾロ・嵐は1抜け/2抜け観戦、一二三は即負け観戦になり以降スキップされる", () => {
      let state = createCasualChinchiroMatch(makePlayers(4));

      state = applyRollToCasualMatch(state, PINZORO);
      expect(state.outcomes.p1).toMatchObject({ status: "escaped", escapeOrder: 1 });
      expect(state.escapedIds).toEqual(["p1"]);
      expect(state.stage).toEqual({ phase: "ELIMINATION", activePlayerId: "p2" });

      state = applyRollToCasualMatch(state, MENASHI);
      expect(getCasualTurnPlayerId(state)).toBe("p3");

      state = applyRollToCasualMatch(state, POINT_4);
      expect(getCasualTurnPlayerId(state)).toBe("p4");

      state = applyRollToCasualMatch(state, SHIGORO);
      expect(getCasualTurnPlayerId(state)).toBe("p2");

      state = applyRollToCasualMatch(state, HIFUMI);
      expect(state.outcomes.p2).toMatchObject({ status: "lost", reason: "hifumi", lossOrder: 1 });
      expect(state.lostIds).toEqual(["p2"]);
      expect(state.stage).toEqual({
        phase: "FINAL_DUEL",
        firstPlayerId: "p3",
        secondPlayerId: "p4",
        duelRoundNo: 1,
        firstRoll: null,
        lastDraw: null,
      });
    });

    it("5人戦で1抜け・2抜け・即負けを経て残り2人到達直後から新たに先手後手各1投へ移行する", () => {
      let state = createCasualChinchiroMatch(makePlayers(5));

      state = applyRollToCasualMatch(state, ARASHI_3);
      expect(state.outcomes.p1).toMatchObject({ status: "escaped", escapeOrder: 1 });
      expect(getCasualTurnPlayerId(state)).toBe("p2");

      state = applyRollToCasualMatch(state, HIFUMI);
      expect(state.outcomes.p2).toMatchObject({ status: "lost", reason: "hifumi" });
      expect(getCasualTurnPlayerId(state)).toBe("p3");

      state = applyRollToCasualMatch(state, POINT_5);
      expect(getCasualTurnPlayerId(state)).toBe("p4");

      state = applyRollToCasualMatch(state, PINZORO);
      expect(state.outcomes.p4).toMatchObject({ status: "escaped", escapeOrder: 2 });
      expect(state.escapedIds).toEqual(["p1", "p4"]);
      expect(state.stage).toEqual({
        phase: "FINAL_DUEL",
        firstPlayerId: "p5",
        secondPlayerId: "p3",
        duelRoundNo: 1,
        firstRoll: null,
        lastDraw: null,
      });

      state = applyRollToCasualMatch(state, ARASHI_4);
      expect(state.stage.phase).toBe("FINAL_DUEL");
      expect(getCasualTurnPlayerId(state)).toBe("p3");

      state = applyRollToCasualMatch(state, ARASHI_5);
      expect(state.stage.phase).toBe("FINISHED");
      if (state.stage.phase !== "FINISHED") throw new Error("unreachable");
      expect(state.stage.finalWinnerId).toBe("p3");
      expect(state.stage.finalLoserId).toBe("p5");

      const standings = buildCasualStandings(state);
      expect(standings.map((entry) => [entry.player.id, entry.outcome.status])).toEqual([
        ["p1", "escaped"],
        ["p4", "escaped"],
        ["p3", "final_winner"],
        ["p5", "lost"],
        ["p2", "lost"],
      ]);
    });

    it("3人戦でP3が抜けた場合はP1先手・P2後手で最終対決へ移行する", () => {
      let state = createCasualChinchiroMatch(makePlayers(3));
      state = applyRollToCasualMatch(state, MENASHI);
      state = applyRollToCasualMatch(state, SHIGORO);
      state = applyRollToCasualMatch(state, ARASHI_6);

      expect(state.stage).toEqual({
        phase: "FINAL_DUEL",
        firstPlayerId: "p1",
        secondPlayerId: "p2",
        duelRoundNo: 1,
        firstRoll: null,
        lastDraw: null,
      });
    });
  });

  describe("2人開始と最終対決の返し全組合せ", () => {
    it("2人開始は最初から最終対決（先手P1・後手P2）になる", () => {
      const state = createCasualChinchiroMatch(makePlayers(2));
      expect(state.stage).toEqual({
        phase: "FINAL_DUEL",
        firstPlayerId: "p1",
        secondPlayerId: "p2",
        duelRoundNo: 1,
        firstRoll: null,
        lastDraw: null,
      });
      expect(getCasualTurnPlayerId(state)).toBe("p1");
    });

    it("先手がピンゾロでも一二三でも即決着せず必ず後手が振る", () => {
      for (const firstDice of [PINZORO, ARASHI_6, SHIGORO, POINT_3, MENASHI, HIFUMI]) {
        const start = createCasualChinchiroMatch(makePlayers(2));
        const afterFirst = applyRollToCasualMatch(start, firstDice);
        expect(afterFirst.stage.phase).toBe("FINAL_DUEL");
        if (afterFirst.stage.phase !== "FINAL_DUEL") throw new Error("unreachable");
        expect(afterFirst.stage.firstRoll?.playerId).toBe("p1");
        expect(afterFirst.stage.firstRoll?.dice).toEqual(firstDice);
        expect(getCasualTurnPlayerId(afterFirst)).toBe("p2");
      }
    });

    it("4嵐 vs 5嵐は高い5嵐側が勝つ（先手・後手両方）", () => {
      let s1 = createCasualChinchiroMatch(makePlayers(2));
      s1 = applyRollToCasualMatch(s1, ARASHI_4);
      s1 = applyRollToCasualMatch(s1, ARASHI_5);
      expect(s1.stage.phase).toBe("FINISHED");
      if (s1.stage.phase !== "FINISHED") throw new Error("unreachable");
      expect(s1.stage.finalWinnerId).toBe("p2");

      let s2 = createCasualChinchiroMatch(makePlayers(2));
      s2 = applyRollToCasualMatch(s2, ARASHI_5);
      s2 = applyRollToCasualMatch(s2, ARASHI_4);
      expect(s2.stage.phase).toBe("FINISHED");
      if (s2.stage.phase !== "FINISHED") throw new Error("unreachable");
      expect(s2.stage.finalWinnerId).toBe("p1");
    });

    it("ピンゾロ vs 6嵐はピンゾロ側が勝つ", () => {
      let state = createCasualChinchiroMatch(makePlayers(2));
      state = applyRollToCasualMatch(state, ARASHI_6);
      state = applyRollToCasualMatch(state, PINZORO);
      expect(state.stage.phase).toBe("FINISHED");
      if (state.stage.phase !== "FINISHED") throw new Error("unreachable");
      expect(state.stage.finalWinnerId).toBe("p2");
    });

    it("同じ嵐同士・ピンゾロ同士・一二三同士は引き分けで次巡へ進む", () => {
      for (const pair of [
        [ARASHI_4, ARASHI_4],
        [ARASHI_6, ARASHI_6],
        [PINZORO, PINZORO],
        [HIFUMI, HIFUMI],
      ] as const) {
        let state = createCasualChinchiroMatch(makePlayers(2));
        state = applyRollToCasualMatch(state, pair[0]);
        state = applyRollToCasualMatch(state, pair[1]);
        expect(state.stage.phase).toBe("FINAL_DUEL");
        if (state.stage.phase !== "FINAL_DUEL") throw new Error("unreachable");
        expect(state.stage.duelRoundNo).toBe(2);
        expect(state.stage.firstRoll).toBeNull();
        expect(state.stage.lastDraw?.duelRoundNo).toBe(1);
        expect(getCasualTurnPlayerId(state)).toBe("p1");
      }
    });

    it("一二三 vs 通常（シゴロ・出目1〜6・目なし）は全て通常側が勝つ（先手・後手両方）", () => {
      const zeroRankRolls = [
        SHIGORO,
        POINT_6,
        POINT_5,
        POINT_4,
        POINT_3,
        POINT_2,
        POINT_1,
        MENASHI,
      ];

      for (const normalRoll of zeroRankRolls) {
        let hifumiFirst = createCasualChinchiroMatch(makePlayers(2));
        hifumiFirst = applyRollToCasualMatch(hifumiFirst, HIFUMI);
        hifumiFirst = applyRollToCasualMatch(hifumiFirst, normalRoll);
        expect(hifumiFirst.stage.phase).toBe("FINISHED");
        if (hifumiFirst.stage.phase !== "FINISHED") throw new Error("unreachable");
        expect(hifumiFirst.stage.finalWinnerId).toBe("p2");

        let hifumiSecond = createCasualChinchiroMatch(makePlayers(2));
        hifumiSecond = applyRollToCasualMatch(hifumiSecond, normalRoll);
        hifumiSecond = applyRollToCasualMatch(hifumiSecond, HIFUMI);
        expect(hifumiSecond.stage.phase).toBe("FINISHED");
        if (hifumiSecond.stage.phase !== "FINISHED") throw new Error("unreachable");
        expect(hifumiSecond.stage.finalWinnerId).toBe("p1");
      }
    });

    it("通常出目・シゴロ・目なしは全てランク0で同格引き分けになり次巡へ進む", () => {
      const pairs: readonly (readonly [DiceRoll, DiceRoll])[] = [
        [SHIGORO, POINT_6],
        [SHIGORO, POINT_1],
        [SHIGORO, MENASHI],
        [POINT_6, POINT_1],
        [POINT_5, MENASHI],
        [MENASHI, POINT_2],
        [MENASHI, MENASHI],
      ];

      for (const [firstDice, secondDice] of pairs) {
        let state = createCasualChinchiroMatch(makePlayers(2));
        state = applyRollToCasualMatch(state, firstDice);
        state = applyRollToCasualMatch(state, secondDice);
        expect(state.stage.phase).toBe("FINAL_DUEL");
        if (state.stage.phase !== "FINAL_DUEL") throw new Error("unreachable");
        expect(state.stage.duelRoundNo).toBe(2);
        expect(state.stage.firstRoll).toBeNull();
      }
    });

    it("複数巡の引き分け後に決着できる", () => {
      let state = createCasualChinchiroMatch(makePlayers(2));
      state = applyRollToCasualMatch(state, SHIGORO);
      state = applyRollToCasualMatch(state, MENASHI);
      state = applyRollToCasualMatch(state, HIFUMI);
      state = applyRollToCasualMatch(state, HIFUMI);
      expect(state.stage.phase).toBe("FINAL_DUEL");
      if (state.stage.phase !== "FINAL_DUEL") throw new Error("unreachable");
      expect(state.stage.duelRoundNo).toBe(3);

      state = applyRollToCasualMatch(state, POINT_1);
      state = applyRollToCasualMatch(state, ARASHI_2);
      expect(state.stage.phase).toBe("FINISHED");
      if (state.stage.phase !== "FINISHED") throw new Error("unreachable");
      expect(state.stage.duelRoundNo).toBe(3);
      expect(state.stage.finalWinnerId).toBe("p2");
      expect(state.stage.finalLoserId).toBe("p1");
    });

    it("先手ピンゾロvs後手6嵐、先手嵐vs後手通常・ヒフミは先手が勝つ", () => {
      for (const [firstDice, secondDice] of [
        [PINZORO, ARASHI_6],
        [ARASHI_2, SHIGORO],
        [ARASHI_2, POINT_6],
        [ARASHI_2, MENASHI],
        [ARASHI_2, HIFUMI],
      ] as const) {
        let state = createCasualChinchiroMatch(makePlayers(2));
        state = applyRollToCasualMatch(state, firstDice);
        state = applyRollToCasualMatch(state, secondDice);
        expect(state.stage.phase).toBe("FINISHED");
        if (state.stage.phase !== "FINISHED") throw new Error("unreachable");
        expect(state.stage.finalWinnerId).toBe("p1");
        expect(state.stage.finalLoserId).toBe("p2");
      }
    });

    it("未決着時は buildCasualStandings が空配列を返し、複数ヒフミ即負け経由でも全員の結果を返す", () => {
      let state = createCasualChinchiroMatch(makePlayers(4));
      expect(buildCasualStandings(state)).toEqual([]);

      state = applyRollToCasualMatch(state, HIFUMI);
      state = applyRollToCasualMatch(state, HIFUMI);
      expect(state.stage.phase).toBe("FINAL_DUEL");
      expect(buildCasualStandings(state)).toEqual([]);

      state = applyRollToCasualMatch(state, PINZORO);
      state = applyRollToCasualMatch(state, ARASHI_6);
      expect(state.stage.phase).toBe("FINISHED");

      const standings = buildCasualStandings(state);
      expect(standings.map((entry) => [entry.player.id, entry.outcome.status])).toEqual([
        ["p3", "final_winner"],
        ["p4", "lost"],
        ["p1", "lost"],
        ["p2", "lost"],
      ]);
    });
  });

  describe("再戦と異常系境界", () => {
    it("もう一度勝負で全員の状態・勝ち抜け順・負け・手番がリセットされ matchNumber が増える", () => {
      let state = createCasualChinchiroMatch(makePlayers(4));
      state = applyRollToCasualMatch(state, PINZORO);
      state = applyRollToCasualMatch(state, HIFUMI);
      state = applyRollToCasualMatch(state, ARASHI_2);
      state = applyRollToCasualMatch(state, PINZORO);
      expect(state.stage.phase).toBe("FINISHED");

      const restarted = restartCasualChinchiroMatch(state);
      expect(restarted.matchNumber).toBe(2);
      expect(restarted.turnSequence).toBe(0);
      expect(restarted.escapedIds).toEqual([]);
      expect(restarted.lostIds).toEqual([]);
      expect(restarted.lastAction).toBeNull();
      expect(restarted.stage).toEqual({ phase: "ELIMINATION", activePlayerId: "p1" });
      expect(getCasualActivePlayerIds(restarted)).toEqual(["p1", "p2", "p3", "p4"]);
    });

    it("2人戦の再戦は最初から最終対決 第1巡へリセットされる", () => {
      let state = createCasualChinchiroMatch(makePlayers(2));
      state = applyRollToCasualMatch(state, PINZORO);
      state = applyRollToCasualMatch(state, MENASHI);
      expect(state.stage.phase).toBe("FINISHED");

      const restarted = restartCasualChinchiroMatch(state);
      expect(restarted.matchNumber).toBe(2);
      expect(restarted.stage).toEqual({
        phase: "FINAL_DUEL",
        firstPlayerId: "p1",
        secondPlayerId: "p2",
        duelRoundNo: 1,
        firstRoll: null,
        lastDraw: null,
      });
    });

    it("1名開始・重複ID・決着後ロールは例外を投げる", () => {
      expect(() => createCasualChinchiroMatch(makePlayers(1))).toThrow();
      expect(() =>
        createCasualChinchiroMatch([
          { id: "dup", displayName: "A", seatOrder: 0 },
          { id: "dup", displayName: "B", seatOrder: 1 },
        ]),
      ).toThrow();

      let finished = createCasualChinchiroMatch(makePlayers(2));
      finished = applyRollToCasualMatch(finished, PINZORO);
      finished = applyRollToCasualMatch(finished, MENASHI);
      expect(() => applyRollToCasualMatch(finished, PINZORO)).toThrow();
    });
  });

  describe("ションベン対応（勝ち抜け即負け・最終対決最下位・引き分け再戦）", () => {
    const SHONBEN_OUTCOME: OfflineChinchiroRollOutcome = {
      kind: "shonben",
      spilledDieIndex: 0,
      dice: [2, 3, 5],
    };

    it("勝ち抜け中のションベンはヒフミと区別されたreason:shonbenで即負け観戦になり残り2名で最終対決へ進む", () => {
      let state = createCasualChinchiroMatch(makePlayers(4));

      state = applyRollToCasualMatch(state, SHONBEN_OUTCOME);
      expect(state.outcomes.p1).toMatchObject({
        status: "lost",
        reason: "shonben",
        lossOrder: 1,
        hand: SHONBEN_HAND,
      });
      expect(state.lastAction?.outcome).toBe("lost_shonben");
      expect(state.lostIds).toEqual(["p1"]);
      expect(state.stage).toEqual({ phase: "ELIMINATION", activePlayerId: "p2" });

      state = applyRollToCasualMatch(state, HIFUMI);
      expect(state.outcomes.p2).toMatchObject({
        status: "lost",
        reason: "hifumi",
        lossOrder: 2,
      });
      expect(state.lastAction?.outcome).toBe("lost_hifumi");
      expect(state.stage).toEqual({
        phase: "FINAL_DUEL",
        firstPlayerId: "p3",
        secondPlayerId: "p4",
        duelRoundNo: 1,
        firstRoll: null,
        lastDraw: null,
      });
    });

    it("最終対決ではションベンがヒフミより下の最下位で負け、両者ションベンなら引き分けで再戦になる", () => {
      expect(getCasualDuelRank(SHONBEN_HAND)).toBe(-20);
      expect(getCasualDuelRank(SHONBEN_HAND)).toBeLessThan(getCasualDuelRank(evaluateHand(HIFUMI)));

      let drawThenFinish = createCasualChinchiroMatch(makePlayers(2));
      drawThenFinish = applyRollToCasualMatch(drawThenFinish, SHONBEN_OUTCOME);
      drawThenFinish = applyRollToCasualMatch(drawThenFinish, SHONBEN_OUTCOME);
      expect(drawThenFinish.stage.phase).toBe("FINAL_DUEL");
      if (drawThenFinish.stage.phase === "FINAL_DUEL") {
        expect(drawThenFinish.stage.duelRoundNo).toBe(2);
        expect(drawThenFinish.stage.firstRoll).toBeNull();
        expect(drawThenFinish.stage.lastDraw?.firstRoll.hand).toEqual(SHONBEN_HAND);
        expect(drawThenFinish.stage.lastDraw?.secondRoll.hand).toEqual(SHONBEN_HAND);
      }

      drawThenFinish = applyRollToCasualMatch(drawThenFinish, HIFUMI);
      drawThenFinish = applyRollToCasualMatch(drawThenFinish, SHONBEN_OUTCOME);
      expect(drawThenFinish.stage.phase).toBe("FINISHED");
      if (drawThenFinish.stage.phase === "FINISHED") {
        expect(drawThenFinish.stage.finalWinnerId).toBe("p1");
        expect(drawThenFinish.stage.finalLoserId).toBe("p2");
        expect(drawThenFinish.stage.winningRoll.hand.kind).toBe("HIFUMI");
        expect(drawThenFinish.stage.losingRoll.hand).toEqual(SHONBEN_HAND);
      }

      const standings = buildCasualStandings(drawThenFinish);
      expect(standings.map((entry) => entry.player.id)).toEqual(["p1", "p2"]);

      let shonbenFirst = createCasualChinchiroMatch(makePlayers(2));
      shonbenFirst = applyRollToCasualMatch(shonbenFirst, SHONBEN_OUTCOME);
      expect(shonbenFirst.stage.phase).toBe("FINAL_DUEL");
      expect(getCasualTurnPlayerId(shonbenFirst)).toBe("p2");

      shonbenFirst = applyRollToCasualMatch(shonbenFirst, HIFUMI);
      expect(shonbenFirst.stage.phase).toBe("FINISHED");
      if (shonbenFirst.stage.phase === "FINISHED") {
        expect(shonbenFirst.stage.finalWinnerId).toBe("p2");
        expect(shonbenFirst.stage.finalLoserId).toBe("p1");
        expect(shonbenFirst.stage.winningRoll.hand.kind).toBe("HIFUMI");
        expect(shonbenFirst.stage.losingRoll.hand).toEqual(SHONBEN_HAND);
      }
    });
  });
});
