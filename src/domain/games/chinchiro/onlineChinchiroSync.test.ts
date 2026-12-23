import { describe, expect, it } from "vitest";
import {
  applyOnlineChinchiroStateSync,
  buildOnlineChinchiroStateSyncPayload,
  compareChinchiroRoundProgress,
  parseChinchiroTurnKey,
  resolveActiveChinchiroTurnMeta,
  resolveChinchiroSyncRequestReplies,
  resolveTurnBannerAckSyncAction,
  shouldRequestChinchiroSyncOnRejectedRoll,
} from "@/domain/games/chinchiro/onlineChinchiroSync";
import {
  resolveSubmittedRollAttempt,
  type TrackedActiveRound,
  type VerifiedChinchiroRollRecord,
} from "@/domain/games/chinchiro/onlineRollSync";
import {
  createInitialOnlineTurnBannerGateState,
  recordOnlineTurnBannerAck,
  resolveOnlineTurnBannerGateStatus,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import {
  applyVerifiedRollToRound,
  createChinchiroRound,
} from "@/domain/games/chinchiro/roundState";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";
const SPECTATOR = "44444444-4444-4444-8444-444444444444";

function makeFreshRound(roundNo = 1): TrackedActiveRound {
  return {
    roundNo,
    cycleNo: 1,
    round: {
      gameType: "chinchiro",
      state: createChinchiroRound({
        parentId: P1,
        childIds: [P2, P3],
        baseBet: 100,
        maxRolls: 3,
      }),
    },
  };
}

function advanceRound(
  tracked: TrackedActiveRound,
  rolls: readonly VerifiedChinchiroRollRecord[],
): TrackedActiveRound {
  if (tracked.round.gameType !== "chinchiro") {
    throw new Error("expected chinchiro round");
  }
  let state = tracked.round.state;
  const history = [...(tracked.chinchiroRolls ?? [])];
  for (const roll of rolls) {
    const res = applyVerifiedRollToRound(
      state,
      roll.dice,
      {
        roundNo: tracked.roundNo,
        actorParticipantId: roll.actorParticipantId,
        rollIndex: roll.rollIndex,
      },
      tracked.roundNo,
    );
    if (!res.accepted) {
      throw new Error(`unexpected reject: ${res.reason}`);
    }
    state = res.state;
    history.push(roll);
  }
  return {
    ...tracked,
    round: { gameType: "chinchiro", state },
    chinchiroRolls: history,
  };
}

function requireDefined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error("expected defined value");
  }
  return value;
}

describe("onlineChinchiroSync", () => {
  it("子2手番中に手番外参加者が再入室してもロール履歴再生で追いつき、全員タップ必須を維持したまま進行できる", () => {
    const peerRound = advanceRound(makeFreshRound(1), [
      { actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] as DiceRoll },
    ]);
    const payload = requireDefined(buildOnlineChinchiroStateSyncPayload(peerRound));

    const rejoinedP1 = makeFreshRound(1);
    expect(resolveActiveChinchiroTurnMeta(rejoinedP1).turnKey).toBe(`1:CHILD_TURNS:${P2}`);

    let p1Gate = syncOnlineTurnBannerGate(
      createInitialOnlineTurnBannerGateState(),
      `1:CHILD_TURNS:${P2}`,
      [P1, P2, P3],
    );
    p1Gate = recordOnlineTurnBannerAck(p1Gate, {
      turnKey: `1:CHILD_TURNS:${P3}`,
      participantId: P2,
      requiredParticipantIds: [P1, P2, P3],
    });
    p1Gate = recordOnlineTurnBannerAck(p1Gate, {
      turnKey: `1:CHILD_TURNS:${P3}`,
      participantId: P3,
      requiredParticipantIds: [P1, P2, P3],
    });

    const syncedP1 = applyOnlineChinchiroStateSync(rejoinedP1, payload);
    expect(syncedP1).not.toBeNull();
    expect(syncedP1?.round.gameType).toBe("chinchiro");
    if (syncedP1?.round.gameType === "chinchiro") {
      expect(syncedP1.round.state.phase).toBe("CHILD_TURNS");
      expect(syncedP1.round.state.activeChildIndex).toBe(1);
      expect(syncedP1.round.state.rollsUsed).toBe(0);
      expect(syncedP1.round.state.childHands[P2]).toEqual({
        kind: "POINT",
        value: 5,
        rank: 15,
        multiplier: 1,
      });
    }

    const meta = resolveActiveChinchiroTurnMeta(syncedP1);
    const activeTurnKey = requireDefined(meta.turnKey);
    expect(activeTurnKey).toBe(`1:CHILD_TURNS:${P3}`);

    p1Gate = syncOnlineTurnBannerGate(p1Gate, activeTurnKey, meta.requiredParticipantIds);
    const beforeP1Tap = resolveOnlineTurnBannerGateStatus(p1Gate, {
      turnKey: activeTurnKey,
      requiredParticipantIds: meta.requiredParticipantIds,
      selfParticipantId: P1,
    });
    expect(beforeP1Tap).toEqual({
      turnKey: `1:CHILD_TURNS:${P3}`,
      requiredCount: 3,
      acknowledgedCount: 2,
      selfAcknowledged: false,
      isReady: false,
    });

    p1Gate = recordOnlineTurnBannerAck(p1Gate, {
      turnKey: activeTurnKey,
      participantId: P1,
      requiredParticipantIds: meta.requiredParticipantIds,
    });
    const afterP1Tap = resolveOnlineTurnBannerGateStatus(p1Gate, {
      turnKey: activeTurnKey,
      requiredParticipantIds: meta.requiredParticipantIds,
      selfParticipantId: P1,
    });
    expect(afterP1Tap.isReady).toBe(true);
  });

  it("子1が目なしで1投した後に再入室しても rollsUsed=1 を復元し、2投目が rollIndex=1 で受理される", () => {
    const peerRound = advanceRound(makeFreshRound(1), [
      { actorParticipantId: P2, rollIndex: 0, dice: [1, 2, 4] as DiceRoll },
    ]);
    const payload = requireDefined(buildOnlineChinchiroStateSyncPayload(peerRound));
    const rejoinedChild1 = makeFreshRound(1);

    const syncedChild1 = applyOnlineChinchiroStateSync(rejoinedChild1, payload);
    expect(syncedChild1).not.toBeNull();
    if (syncedChild1?.round.gameType === "chinchiro") {
      expect(syncedChild1.round.state.phase).toBe("CHILD_TURNS");
      expect(syncedChild1.round.state.activeChildIndex).toBe(0);
      expect(syncedChild1.round.state.rollsUsed).toBe(1);
    }

    const nextAttempt = resolveSubmittedRollAttempt({
      selfParticipantId: P2,
      trackedRound: syncedChild1,
    });
    expect(nextAttempt).toEqual({
      roundNo: 1,
      actorParticipantId: P2,
      rollIndex: 1,
    });

    if (peerRound.round.gameType === "chinchiro" && nextAttempt) {
      const peerApply = applyVerifiedRollToRound(
        peerRound.round.state,
        [4, 5, 6],
        nextAttempt,
        peerRound.roundNo,
      );
      expect(peerApply.accepted).toBe(true);
    }
  });

  it("親の初投後再入室・スキップされたrollIndex・精算済み同期も安全に復元できる", () => {
    const parentAfterRoll1 = advanceRound(makeFreshRound(2), [
      { actorParticipantId: P2, rollIndex: 1, dice: [2, 2, 4] as DiceRoll },
      { actorParticipantId: P3, rollIndex: 0, dice: [3, 3, 5] as DiceRoll },
      { actorParticipantId: P1, rollIndex: 0, dice: [1, 3, 5] as DiceRoll },
    ]);
    const syncedParent = applyOnlineChinchiroStateSync(
      makeFreshRound(2),
      requireDefined(buildOnlineChinchiroStateSyncPayload(parentAfterRoll1)),
    );
    expect(syncedParent?.round.gameType).toBe("chinchiro");
    if (syncedParent?.round.gameType === "chinchiro") {
      expect(syncedParent.round.state.phase).toBe("PARENT_TURN");
      expect(syncedParent.round.state.activeChildIndex).toBe(2);
      expect(syncedParent.round.state.rollsUsed).toBe(1);
    }

    const settledRound = advanceRound(makeFreshRound(3), [
      { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] as DiceRoll },
      { actorParticipantId: P3, rollIndex: 0, dice: [3, 3, 5] as DiceRoll },
      { actorParticipantId: P1, rollIndex: 0, dice: [1, 1, 1] as DiceRoll },
    ]);
    const syncedSettled = applyOnlineChinchiroStateSync(
      makeFreshRound(3),
      requireDefined(buildOnlineChinchiroStateSyncPayload(settledRound)),
    );
    expect(syncedSettled?.round.gameType).toBe("chinchiro");
    if (syncedSettled?.round.gameType === "chinchiro") {
      expect(syncedSettled.round.state.phase).toBe("SETTLED");
      expect(syncedSettled.round.state.chipDeltas[P1]).toBe(1000);
    }
  });

  it("再接続時のロール履歴同期でも現在局のchinchiroRatesが欠落・変更されず維持される", () => {
    const customRates = {
      mode: "custom" as const,
      rates: { arashi: 0, pinzoro: 100, hifumi: 0, shigoro: 0 },
    };
    const peerRound = advanceRound({ ...makeFreshRound(1), chinchiroRates: customRates }, [
      { actorParticipantId: P2, rollIndex: 0, dice: [1, 2, 4] as DiceRoll },
    ]);
    const payload = requireDefined(buildOnlineChinchiroStateSyncPayload(peerRound));
    const rejoined: TrackedActiveRound = {
      ...makeFreshRound(1),
      chinchiroRates: customRates,
    };

    const synced = applyOnlineChinchiroStateSync(rejoined, payload);
    expect(synced).not.toBeNull();
    expect(synced?.chinchiroRates).toEqual(customRates);
    expect(synced?.chinchiroRolls).toEqual(payload.rolls);
  });

  it("ACKイベントの前後関係に応じて send_state / request_state / none をループなく判定する", () => {
    const fresh = makeFreshRound(1);
    const child1AfterRoll1 = advanceRound(fresh, [
      { actorParticipantId: P2, rollIndex: 0, dice: [1, 2, 4] as DiceRoll },
    ]);
    const child2Turn = advanceRound(fresh, [
      { actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] as DiceRoll },
    ]);
    const parentTurn = advanceRound(child2Turn, [
      { actorParticipantId: P3, rollIndex: 0, dice: [2, 2, 3] as DiceRoll },
    ]);

    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: child2Turn,
        eventTurnKey: `1:CHILD_TURNS:${P2}`,
        eventParticipantId: P1,
        eventIsReply: false,
        selfParticipantId: P3,
      }),
    ).toBe("send_state");

    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: parentTurn,
        eventTurnKey: `1:CHILD_TURNS:${P3}`,
        eventParticipantId: P2,
        eventIsReply: false,
        selfParticipantId: P1,
      }),
    ).toBe("send_state");

    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: child1AfterRoll1,
        eventTurnKey: `1:CHILD_TURNS:${P2}`,
        eventParticipantId: P2,
        eventIsReply: false,
        selfParticipantId: P1,
      }),
    ).toBe("send_state");

    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: fresh,
        eventTurnKey: `1:CHILD_TURNS:${P3}`,
        eventParticipantId: P3,
        eventIsReply: true,
        selfParticipantId: P1,
      }),
    ).toBe("request_state");

    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: child2Turn,
        eventTurnKey: `1:PARENT_TURN:${P1}`,
        eventParticipantId: P1,
        eventIsReply: true,
        selfParticipantId: P2,
      }),
    ).toBe("request_state");

    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: child2Turn,
        eventTurnKey: `1:CHILD_TURNS:${P3}`,
        eventParticipantId: P1,
        eventIsReply: false,
        selfParticipantId: P3,
      }),
    ).toBe("none");

    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: child2Turn,
        eventTurnKey: `1:CHILD_TURNS:${P2}`,
        eventParticipantId: P1,
        eventIsReply: true,
        selfParticipantId: P3,
      }),
    ).toBe("none");

    expect(
      resolveTurnBannerAckSyncAction({
        trackedRound: child2Turn,
        eventTurnKey: `1:CHILD_TURNS:${P2}`,
        eventParticipantId: SPECTATOR,
        eventIsReply: false,
        selfParticipantId: P3,
      }),
    ).toBe("none");
  });

  it("CHINCHIRO_SYNC_REQUEST の応答は正規ルーム参加者・同一局・保持済み状態に限定される", () => {
    const child2Turn = advanceRound(makeFreshRound(1), [
      { actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] as DiceRoll },
    ]);

    expect(
      resolveChinchiroSyncRequestReplies({
        trackedRound: child2Turn,
        requestRoundNo: 1,
        requesterParticipantId: P1,
        selfParticipantId: P3,
        roomParticipantIds: [P1, P2, P3, SPECTATOR],
        hasRecordedSelfAck: true,
      }),
    ).toEqual({ sendState: true, sendTurnBannerAck: true });

    expect(
      resolveChinchiroSyncRequestReplies({
        trackedRound: child2Turn,
        requestRoundNo: 1,
        requesterParticipantId: SPECTATOR,
        selfParticipantId: P3,
        roomParticipantIds: [P1, P2, P3, SPECTATOR],
        hasRecordedSelfAck: true,
      }),
    ).toEqual({ sendState: true, sendTurnBannerAck: true });

    expect(
      resolveChinchiroSyncRequestReplies({
        trackedRound: child2Turn,
        requestRoundNo: 1,
        requesterParticipantId: "99999999-9999-4999-8999-999999999999",
        selfParticipantId: P3,
        roomParticipantIds: [P1, P2, P3],
        hasRecordedSelfAck: true,
      }),
    ).toEqual({ sendState: false, sendTurnBannerAck: false });

    expect(
      resolveChinchiroSyncRequestReplies({
        trackedRound: makeFreshRound(1),
        requestRoundNo: 1,
        requesterParticipantId: P1,
        selfParticipantId: P3,
        roomParticipantIds: [P1, P2, P3],
        hasRecordedSelfAck: true,
      }),
    ).toEqual({ sendState: false, sendTurnBannerAck: true });
  });

  it("防御テスト: 不正な同期ペイロード・巻き戻し・既存確定役との矛盾をすべて拒否する", () => {
    const fresh = makeFreshRound(1);
    const child2Turn = advanceRound(fresh, [
      { actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] as DiceRoll },
    ]);
    const parentTurn = advanceRound(child2Turn, [
      { actorParticipantId: P3, rollIndex: 0, dice: [2, 2, 3] as DiceRoll },
    ]);

    expect(parseChinchiroTurnKey("invalid")).toBeNull();
    expect(parseChinchiroTurnKey("0:PARENT_TURN:p1")).toBeNull();
    expect(parseChinchiroTurnKey("1:SETTLED:p1")).toBeNull();
    expect(parseChinchiroTurnKey(`1:CHILD_TURNS:${P2}`)).toEqual({
      roundNo: 1,
      phase: "CHILD_TURNS",
      activePlayerId: P2,
    });

    expect(
      applyOnlineChinchiroStateSync(fresh, {
        roundNo: 2,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(fresh, {
        roundNo: 1,
        parentId: P2,
        childIds: [P1, P3],
        rolls: [{ actorParticipantId: P1, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(fresh, {
        roundNo: 1,
        parentId: P1,
        childIds: [P3, P2],
        rolls: [{ actorParticipantId: P3, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(fresh, {
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(fresh, {
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [{ actorParticipantId: P1, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(fresh, {
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [
          { actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] },
          { actorParticipantId: P3, rollIndex: 0, dice: [3, 3, 5] },
          { actorParticipantId: P1, rollIndex: 0, dice: [1, 1, 1] },
          { actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] },
        ],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(child2Turn, {
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [4, 4, 5] }],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(child2Turn, {
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [1, 2, 4] }],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(child2Turn, {
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [
          { actorParticipantId: P2, rollIndex: 0, dice: [3, 3, 2] },
          { actorParticipantId: P3, rollIndex: 0, dice: [1, 2, 4] },
        ],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(fresh, {
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [{ actorParticipantId: P2, rollIndex: Number.NaN, dice: [4, 4, 5] }],
      }),
    ).toBeNull();

    expect(
      applyOnlineChinchiroStateSync(fresh, {
        roundNo: 1,
        parentId: P1,
        childIds: [P2, P3],
        rolls: [{ actorParticipantId: P2, rollIndex: 1.5, dice: [4, 4, 5] }],
      }),
    ).toBeNull();

    if (
      fresh.round.gameType === "chinchiro" &&
      child2Turn.round.gameType === "chinchiro" &&
      parentTurn.round.gameType === "chinchiro"
    ) {
      expect(
        compareChinchiroRoundProgress(child2Turn.round.state, fresh.round.state),
      ).toBeGreaterThan(0);
      expect(compareChinchiroRoundProgress(fresh.round.state, child2Turn.round.state)).toBeLessThan(
        0,
      );
      expect(
        compareChinchiroRoundProgress(parentTurn.round.state, child2Turn.round.state),
      ).toBeGreaterThan(0);
      expect(
        compareChinchiroRoundProgress(child2Turn.round.state, parentTurn.round.state),
      ).toBeLessThan(0);
    }

    expect(
      shouldRequestChinchiroSyncOnRejectedRoll({
        rejectReason: "TURN_MISMATCH",
        attemptRoundNo: 1,
        currentRoundNo: 1,
        actorParticipantId: P2,
        selfParticipantId: P3,
      }),
    ).toBe(true);
    expect(
      shouldRequestChinchiroSyncOnRejectedRoll({
        rejectReason: "ATTEMPT_MISMATCH",
        attemptRoundNo: undefined,
        currentRoundNo: 1,
        actorParticipantId: P1,
        selfParticipantId: P3,
      }),
    ).toBe(true);
    expect(
      shouldRequestChinchiroSyncOnRejectedRoll({
        rejectReason: "TURN_MISMATCH",
        attemptRoundNo: 2,
        currentRoundNo: 1,
        actorParticipantId: P2,
        selfParticipantId: P3,
      }),
    ).toBe(false);
    expect(
      shouldRequestChinchiroSyncOnRejectedRoll({
        rejectReason: "TURN_MISMATCH",
        attemptRoundNo: 1,
        currentRoundNo: 1,
        actorParticipantId: P3,
        selfParticipantId: P3,
      }),
    ).toBe(false);
    expect(
      shouldRequestChinchiroSyncOnRejectedRoll({
        rejectReason: "ROUND_SETTLED",
        attemptRoundNo: 1,
        currentRoundNo: 1,
        actorParticipantId: P2,
        selfParticipantId: P3,
      }),
    ).toBe(false);
  });

  it("18人(親1・子17)の局編成で履歴同期がmaxRolls上限まで復元され過剰履歴は拒否される", () => {
    const parentId = "00000000-0000-4000-8000-000000000001";
    const childIds = Array.from(
      { length: 17 },
      (_, index) => `00000000-0000-4000-8000-${String(index + 2).padStart(12, "0")}`,
    );
    const makeEighteenRound = (maxRolls: number): TrackedActiveRound => ({
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({
          parentId,
          childIds,
          baseBet: 100,
          maxRolls,
        }),
      },
    });
    const buildMaxRollsHistory = (maxRolls: number): VerifiedChinchiroRollRecord[] => {
      const rolls: VerifiedChinchiroRollRecord[] = [];
      for (const childId of childIds) {
        for (let i = 0; i < maxRolls - 1; i += 1) {
          rolls.push({ actorParticipantId: childId, rollIndex: i, dice: [1, 2, 4] });
        }
        rolls.push({ actorParticipantId: childId, rollIndex: maxRolls - 1, dice: [2, 2, 3] });
      }
      for (let i = 0; i < maxRolls - 1; i += 1) {
        rolls.push({ actorParticipantId: parentId, rollIndex: i, dice: [1, 2, 4] });
      }
      rolls.push({ actorParticipantId: parentId, rollIndex: maxRolls - 1, dice: [4, 4, 5] });
      return rolls;
    };

    const rolls3 = buildMaxRollsHistory(3);
    expect(rolls3).toHaveLength(54);
    const synced3 = applyOnlineChinchiroStateSync(makeEighteenRound(3), {
      roundNo: 1,
      parentId,
      childIds,
      rolls: rolls3,
    });
    expect(synced3?.round.gameType).toBe("chinchiro");
    if (synced3?.round.gameType === "chinchiro") {
      expect(synced3.round.state.phase).toBe("SETTLED");
    }
    expect(
      applyOnlineChinchiroStateSync(makeEighteenRound(3), {
        roundNo: 1,
        parentId,
        childIds,
        rolls: [...rolls3, { actorParticipantId: parentId, rollIndex: 0, dice: [1, 2, 4] }],
      }),
    ).toBeNull();

    const rolls5 = buildMaxRollsHistory(5);
    expect(rolls5).toHaveLength(90);
    const synced5 = applyOnlineChinchiroStateSync(makeEighteenRound(5), {
      roundNo: 1,
      parentId,
      childIds,
      rolls: rolls5,
    });
    expect(synced5?.round.gameType).toBe("chinchiro");
    if (synced5?.round.gameType === "chinchiro") {
      expect(synced5.round.state.phase).toBe("SETTLED");
    }
    expect(
      applyOnlineChinchiroStateSync(makeEighteenRound(5), {
        roundNo: 1,
        parentId,
        childIds,
        rolls: [...rolls5, { actorParticipantId: parentId, rollIndex: 0, dice: [1, 2, 4] }],
      }),
    ).toBeNull();
  });
});
