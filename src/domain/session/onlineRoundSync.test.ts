import { describe, expect, it } from "vitest";
import type { PlayingCard } from "@/domain/games/blackjack/cards";
import { resolveSubmittedRollAttempt } from "@/domain/games/chinchiro/onlineRollSync";
import { applyVerifiedRollToRound } from "@/domain/games/chinchiro/roundState";
import {
  applyOnlineRoundStartEvent,
  reconcilePendingStartOnSnapshot,
} from "@/domain/session/onlineRoundStartEvent";
import {
  applyOnlineBlackjackActionEvent,
  canActorSubmitBlackjackAction,
  isValidOnlineLineupForParticipants,
  type OnlineActiveRoundLineup,
  reconcileTrackedRoundWithSnapshot,
  resolveOnlineBlackjackRoundFromEvent,
  resolveOnlineChinchiroRoundFromEvent,
  resolveOnlineChinchiroRoundFromSnapshot,
  resolveSubmittedBlackjackAttempt,
} from "@/domain/session/onlineRoundSync";
import type { RoomMemberChipSnapshot } from "@/domain/session/participation";

const SAMPLE_DECK: readonly PlayingCard[] = [
  { suit: "spades", rank: 9 },
  { suit: "hearts", rank: 8 },
  { suit: "diamonds", rank: 10 },
  { suit: "clubs", rank: 7 },
  { suit: "spades", rank: 6 },
  { suit: "hearts", rank: 9 },
  { suit: "diamonds", rank: 5 },
  { suit: "clubs", rank: 4 },
  { suit: "spades", rank: 3 },
  { suit: "hearts", rank: 2 },
];

describe("onlineRoundSync", () => {
  it("確定ラインナップの妥当性を検証し、重複・不在・親の混入・子0名を拒否する", () => {
    const members: readonly RoomMemberChipSnapshot[] = [
      { id: "p1", seatOrder: 0, currentChips: 1000 },
      { id: "p2", seatOrder: 1, currentChips: 1000 },
      { id: "p3", seatOrder: 2, currentChips: 0 },
    ];

    expect(isValidOnlineLineupForParticipants({ parentId: "p1", childIds: ["p2"] }, members)).toBe(
      true,
    );
    expect(isValidOnlineLineupForParticipants({ parentId: "p1", childIds: [] }, members)).toBe(
      false,
    );
    expect(isValidOnlineLineupForParticipants({ parentId: "p1", childIds: ["p1"] }, members)).toBe(
      false,
    );
    expect(
      isValidOnlineLineupForParticipants({ parentId: "p1", childIds: ["p2", "p2"] }, members),
    ).toBe(false);
    expect(
      isValidOnlineLineupForParticipants({ parentId: "missing", childIds: ["p2"] }, members),
    ).toBe(false);
    expect(
      isValidOnlineLineupForParticipants({ parentId: "p1", childIds: ["missing"] }, members),
    ).toBe(false);
  });

  it("局中リバイ後に再読込してもpersistedLineupの確定メンバーをそのまま復元し、途中合流させない", () => {
    const persistedLineup: OnlineActiveRoundLineup = {
      roundNo: 2,
      cycleNo: 1,
      gameType: "chinchiro",
      parentId: "p2",
      childIds: ["p1"],
      baseBet: 100,
    };
    const participantsAfterMidRoundRebuy: readonly RoomMemberChipSnapshot[] = [
      { id: "p1", seatOrder: 0, currentChips: 800 },
      { id: "p2", seatOrder: 1, currentChips: 1200 },
      { id: "p3", seatOrder: 2, currentChips: 1000 },
    ];

    const restored = resolveOnlineChinchiroRoundFromSnapshot({
      sessionStatus: "playing",
      gameType: "chinchiro",
      roundCount: 1,
      baseBet: 100,
      maxRolls: 3,
      participants: participantsAfterMidRoundRebuy,
      lastRound: { parentParticipantId: "p1", cycleNo: 1 },
      persistedLineup,
    });

    expect(restored).not.toBeNull();
    expect(restored?.roundNo).toBe(2);
    expect(restored?.cycleNo).toBe(1);
    expect(restored?.round.state.parentId).toBe("p2");
    expect(restored?.round.state.childIds).toEqual(["p1"]);
  });

  it("ホストが明示停止したpersistedLineup=nullでは再読込時に自動開始しない", () => {
    const members: readonly RoomMemberChipSnapshot[] = [
      { id: "p1", seatOrder: 0, currentChips: 1000 },
      { id: "p2", seatOrder: 1, currentChips: 1000 },
    ];

    expect(
      resolveOnlineChinchiroRoundFromSnapshot({
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        baseBet: 100,
        maxRolls: 3,
        participants: members,
        lastRound: { parentParticipantId: "p1", cycleNo: 1 },
        persistedLineup: null,
      }),
    ).toBeNull();
  });

  it("旧セッション(persistedLineup=undefined)では2名未満や固定ベット不足で自動開始をブロックし、親スキップと周数を引き継ぐ", () => {
    expect(
      resolveOnlineChinchiroRoundFromSnapshot({
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        baseBet: 100,
        maxRolls: 3,
        participants: [
          { id: "p1", seatOrder: 0, currentChips: 1000 },
          { id: "p2", seatOrder: 1, currentChips: 0 },
        ],
        lastRound: { parentParticipantId: "p1", cycleNo: 1 },
        persistedLineup: undefined,
      }),
    ).toBeNull();

    expect(
      resolveOnlineChinchiroRoundFromSnapshot({
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        baseBet: 200,
        maxRolls: 3,
        participants: [
          { id: "p1", seatOrder: 0, currentChips: 1000 },
          { id: "p2", seatOrder: 1, currentChips: 150 },
        ],
        lastRound: { parentParticipantId: "p2", cycleNo: 1 },
        persistedLineup: undefined,
      }),
    ).toBeNull();

    const skippedAndWrapped = resolveOnlineChinchiroRoundFromSnapshot({
      sessionStatus: "playing",
      gameType: "chinchiro",
      roundCount: 2,
      baseBet: 100,
      maxRolls: 3,
      participants: [
        { id: "p1", seatOrder: 0, currentChips: 0 },
        { id: "p2", seatOrder: 1, currentChips: 900 },
        { id: "p3", seatOrder: 2, currentChips: 1100 },
      ],
      lastRound: { parentParticipantId: "p3", cycleNo: 1 },
      persistedLineup: undefined,
    });

    expect(skippedAndWrapped?.roundNo).toBe(3);
    expect(skippedAndWrapped?.cycleNo).toBe(2);
    expect(skippedAndWrapped?.round.state.parentId).toBe("p2");
    expect(skippedAndWrapped?.round.state.childIds).toEqual(["p3"]);
  });

  it("遅延到着したBLACKJACK_ROUND_STARTEDやNEXT_ROUND_STARTEDでも局中リバイ前の確定メンバーを適用する", () => {
    const participantsAfterRebuy: readonly RoomMemberChipSnapshot[] = [
      { id: "p1", seatOrder: 0, currentChips: 1000 },
      { id: "p2", seatOrder: 1, currentChips: 1000 },
      { id: "p3", seatOrder: 2, currentChips: 1000 },
    ];

    const bj = resolveOnlineBlackjackRoundFromEvent({
      sessionStatus: "playing",
      gameType: "blackjack",
      roundCount: 1,
      participants: participantsAfterRebuy,
      baseBet: 100,
      lastRound: { parentParticipantId: "p1", cycleNo: 1 },
      persistedLineup: null,
      event: {
        roundNo: 2,
        cycleNo: 1,
        deck: SAMPLE_DECK,
        parentId: "p2",
        childIds: ["p1"],
        baseBet: 100,
      },
    });
    expect(bj?.roundNo).toBe(2);
    expect(bj?.cycleNo).toBe(1);
    expect(bj?.round.state.parentId).toBe("p2");
    expect(bj?.round.state.childIds).toEqual(["p1"]);

    const chinchiro = resolveOnlineChinchiroRoundFromEvent({
      sessionStatus: "playing",
      gameType: "chinchiro",
      roundCount: 1,
      baseBet: 100,
      maxRolls: 3,
      participants: participantsAfterRebuy,
      lastRound: { parentParticipantId: "p1", cycleNo: 1 },
      persistedLineup: null,
      event: {
        roundNo: 2,
        cycleNo: 2,
        parentId: "p2",
        childIds: ["p1"],
        baseBet: 150,
      },
    });
    expect(chinchiro?.roundNo).toBe(2);
    expect(chinchiro?.cycleNo).toBe(2);
    expect(chinchiro?.round.state.parentId).toBe("p2");
    expect(chinchiro?.round.state.childIds).toEqual(["p1"]);
    expect(chinchiro?.round.state.baseBet).toBe(150);
  });

  it("観戦者・親・手番外の子・重複actionIndex・古いroundNoによる操作をチンチロとBJの両方で拒否する", () => {
    const members: readonly RoomMemberChipSnapshot[] = [
      { id: "p1", seatOrder: 0, currentChips: 1000 },
      { id: "p2", seatOrder: 1, currentChips: 1000 },
      { id: "p3", seatOrder: 2, currentChips: 1000 },
      { id: "spectator", seatOrder: 3, currentChips: 0 },
    ];

    const chinchiro = resolveOnlineChinchiroRoundFromSnapshot({
      sessionStatus: "playing",
      gameType: "chinchiro",
      roundCount: 0,
      baseBet: 100,
      maxRolls: 3,
      participants: members,
      lastRound: null,
      persistedLineup: {
        roundNo: 1,
        cycleNo: 1,
        gameType: "chinchiro",
        parentId: "p1",
        childIds: ["p2", "p3"],
        baseBet: 100,
      },
    });
    expect(chinchiro).not.toBeNull();
    if (chinchiro?.round.gameType !== "chinchiro") return;

    expect(
      resolveSubmittedRollAttempt({
        selfParticipantId: "spectator",
        trackedRound: chinchiro,
      }),
    ).toBeNull();
    expect(
      applyVerifiedRollToRound(
        chinchiro.round.state,
        [1, 1, 1],
        { actorParticipantId: "spectator", roundNo: 1, rollIndex: 0 },
        1,
      ),
    ).toEqual({ accepted: false, reason: "TURN_MISMATCH" });

    const bj = resolveOnlineBlackjackRoundFromEvent({
      sessionStatus: "playing",
      gameType: "blackjack",
      roundCount: 1,
      participants: members,
      baseBet: 100,
      lastRound: { parentParticipantId: "p1", cycleNo: 1 },
      persistedLineup: null,
      event: {
        roundNo: 2,
        cycleNo: 1,
        deck: SAMPLE_DECK,
        parentId: "p1",
        childIds: ["p2", "p3"],
        baseBet: 100,
      },
    });
    expect(bj).not.toBeNull();
    if (!bj) return;

    expect(
      resolveSubmittedBlackjackAttempt({ selfParticipantId: "spectator", trackedRound: bj }),
    ).toBeNull();
    expect(
      resolveSubmittedBlackjackAttempt({ selfParticipantId: "p1", trackedRound: bj }),
    ).toBeNull();
    expect(
      resolveSubmittedBlackjackAttempt({ selfParticipantId: "p3", trackedRound: bj }),
    ).toBeNull();
    expect(
      canActorSubmitBlackjackAction({ actorParticipantId: "spectator", trackedRound: bj }),
    ).toBe(false);
    expect(canActorSubmitBlackjackAction({ actorParticipantId: "p2", trackedRound: bj })).toBe(
      true,
    );

    const attempt = resolveSubmittedBlackjackAttempt({ selfParticipantId: "p2", trackedRound: bj });
    expect(attempt).toEqual({
      roundNo: 2,
      actorParticipantId: "p2",
      actionIndex: 0,
      dealVersion: 1,
    });

    expect(
      applyOnlineBlackjackActionEvent(bj, "HIT", {
        actorParticipantId: "spectator",
        roundNo: 2,
        actionIndex: 0,
      }),
    ).toEqual({ accepted: false, reason: "TURN_MISMATCH" });

    expect(
      applyOnlineBlackjackActionEvent(bj, "HIT", {
        actorParticipantId: "p2",
        roundNo: 1,
        actionIndex: 0,
      }),
    ).toEqual({ accepted: false, reason: "ROUND_MISMATCH" });

    const first = applyOnlineBlackjackActionEvent(bj, "STAND", {
      actorParticipantId: "p2",
      roundNo: 2,
      actionIndex: 0,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    expect(first.trackedRound.cycleNo).toBe(1);

    expect(
      applyOnlineBlackjackActionEvent(first.trackedRound, "STAND", {
        actorParticipantId: "p2",
        roundNo: 2,
        actionIndex: 0,
      }),
    ).toEqual({ accepted: false, reason: "TURN_MISMATCH" });

    expect(
      applyOnlineBlackjackActionEvent(first.trackedRound, "STAND", {
        actorParticipantId: "p3",
        roundNo: 2,
        actionIndex: 0,
      }),
    ).toEqual({ accepted: false, reason: "ACTION_MISMATCH" });
  });

  it("ホストが一時停止(persistedLineup=null)へ遷移したとき、精算済みゲストのSETTLEDを解除し、通常精算時は維持する", () => {
    const insufficientMembers: readonly RoomMemberChipSnapshot[] = [
      { id: "p1", seatOrder: 0, currentChips: 2000 },
      { id: "p2", seatOrder: 1, currentChips: 0 },
    ];
    const chinchiroRound1 = resolveOnlineChinchiroRoundFromSnapshot({
      sessionStatus: "playing",
      gameType: "chinchiro",
      roundCount: 0,
      baseBet: 100,
      maxRolls: 3,
      participants: [
        { id: "p1", seatOrder: 0, currentChips: 1000 },
        { id: "p2", seatOrder: 1, currentChips: 1000 },
      ],
      lastRound: null,
      persistedLineup: {
        roundNo: 1,
        cycleNo: 1,
        gameType: "chinchiro",
        parentId: "p1",
        childIds: ["p2"],
        baseBet: 100,
      },
    });
    expect(chinchiroRound1?.round.gameType).toBe("chinchiro");
    if (chinchiroRound1?.round.gameType !== "chinchiro") return;

    const childRoll = applyVerifiedRollToRound(
      chinchiroRound1.round.state,
      [2, 2, 4],
      { actorParticipantId: "p2", roundNo: 1, rollIndex: 0 },
      1,
    );
    expect(childRoll.accepted).toBe(true);
    if (!childRoll.accepted) return;

    const settledChinchiroRoll = applyVerifiedRollToRound(
      childRoll.state,
      [1, 1, 1],
      { actorParticipantId: "p1", roundNo: 1, rollIndex: 0 },
      1,
    );
    expect(settledChinchiroRoll.accepted).toBe(true);
    if (!settledChinchiroRoll.accepted) return;

    const settledChinchiro = {
      roundNo: 1,
      cycleNo: 1,
      round: { gameType: "chinchiro" as const, state: settledChinchiroRoll.state },
    };

    expect(
      reconcileTrackedRoundWithSnapshot(settledChinchiro, {
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        baseBet: 100,
        maxRolls: 3,
        participants: insufficientMembers,
        lastRound: { parentParticipantId: "p1", cycleNo: 1 },
        persistedLineup: {
          roundNo: 1,
          cycleNo: 1,
          gameType: "chinchiro",
          parentId: "p1",
          childIds: ["p2"],
          baseBet: 100,
        },
      }),
    ).toBe(settledChinchiro);

    expect(
      reconcileTrackedRoundWithSnapshot(settledChinchiro, {
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 1,
        baseBet: 100,
        maxRolls: 3,
        participants: insufficientMembers,
        lastRound: { parentParticipantId: "p1", cycleNo: 1 },
        persistedLineup: null,
      }),
    ).toBeNull();

    expect(
      reconcileTrackedRoundWithSnapshot(settledChinchiro, {
        sessionStatus: "playing",
        gameType: "chinchiro",
        roundCount: 0,
        baseBet: 100,
        maxRolls: 3,
        participants: insufficientMembers,
        lastRound: null,
        persistedLineup: null,
      }),
    ).toBe(settledChinchiro);

    const bjRound1 = resolveOnlineBlackjackRoundFromEvent({
      sessionStatus: "playing",
      gameType: "blackjack",
      roundCount: 0,
      baseBet: 100,
      participants: [
        { id: "p1", seatOrder: 0, currentChips: 1000 },
        { id: "p2", seatOrder: 1, currentChips: 1000 },
      ],
      lastRound: null,
      persistedLineup: null,
      event: {
        roundNo: 1,
        cycleNo: 1,
        deck: SAMPLE_DECK,
        parentId: "p1",
        childIds: ["p2"],
        baseBet: 100,
      },
    });
    expect(bjRound1).not.toBeNull();
    if (!bjRound1) return;

    const settledBjAction = applyOnlineBlackjackActionEvent(bjRound1, "STAND", {
      actorParticipantId: "p2",
      roundNo: 1,
      actionIndex: 0,
    });
    expect(settledBjAction.accepted).toBe(true);
    if (!settledBjAction.accepted) return;
    expect(settledBjAction.trackedRound.round.state.phase).toBe("SETTLED");

    const shortageMembers: readonly RoomMemberChipSnapshot[] = [
      { id: "p1", seatOrder: 0, currentChips: 1000 },
      { id: "p2", seatOrder: 1, currentChips: 50 },
    ];
    expect(
      reconcileTrackedRoundWithSnapshot(settledBjAction.trackedRound, {
        sessionStatus: "playing",
        gameType: "blackjack",
        roundCount: 1,
        baseBet: 100,
        maxRolls: 3,
        participants: shortageMembers,
        lastRound: { parentParticipantId: "p1", cycleNo: 1 },
        persistedLineup: {
          roundNo: 1,
          cycleNo: 1,
          gameType: "blackjack",
          parentId: "p1",
          childIds: ["p2"],
          baseBet: 100,
        },
      }),
    ).toBe(settledBjAction.trackedRound);

    expect(
      reconcileTrackedRoundWithSnapshot(settledBjAction.trackedRound, {
        sessionStatus: "playing",
        gameType: "blackjack",
        roundCount: 1,
        baseBet: 100,
        maxRolls: 3,
        participants: shortageMembers,
        lastRound: { parentParticipantId: "p1", cycleNo: 1 },
        persistedLineup: null,
      }),
    ).toBeNull();
  });

  it("遅延・順不同・重複した開始イベントで進行中のチンチロおよびBJラウンドを破壊・リセットしない", () => {
    const members: readonly RoomMemberChipSnapshot[] = [
      { id: "p1", seatOrder: 0, currentChips: 1000 },
      { id: "p2", seatOrder: 1, currentChips: 1000 },
      { id: "p3", seatOrder: 2, currentChips: 1000 },
    ];
    const round2ChinchiroLineup: OnlineActiveRoundLineup = {
      roundNo: 2,
      cycleNo: 1,
      gameType: "chinchiro",
      parentId: "p2",
      childIds: ["p3", "p1"],
      baseBet: 100,
    };
    const round2ChinchiroSnapshot = {
      sessionStatus: "playing" as const,
      gameType: "chinchiro" as const,
      roundCount: 1,
      baseBet: 100,
      maxRolls: 3,
      participants: members,
      lastRound: { parentParticipantId: "p1", cycleNo: 1 },
      persistedLineup: round2ChinchiroLineup,
    };

    const round2Initial = resolveOnlineChinchiroRoundFromSnapshot(round2ChinchiroSnapshot);
    expect(round2Initial?.round.gameType).toBe("chinchiro");
    if (round2Initial?.round.gameType !== "chinchiro") return;

    const afterChild1Roll = applyVerifiedRollToRound(
      round2Initial.round.state,
      [2, 2, 5],
      { actorParticipantId: "p3", roundNo: 2, rollIndex: 0 },
      2,
    );
    expect(afterChild1Roll.accepted).toBe(true);
    if (!afterChild1Roll.accepted) return;
    expect(afterChild1Roll.state.phase).toBe("CHILD_TURNS");
    expect(afterChild1Roll.state.activeChildIndex).toBe(1);

    const round2InProgress = {
      roundNo: 2,
      cycleNo: 1,
      round: { gameType: "chinchiro" as const, state: afterChild1Roll.state },
    };

    expect(
      applyOnlineRoundStartEvent({
        currentTracked: round2InProgress,
        snapshot: round2ChinchiroSnapshot,
        event: {
          type: "NEXT_ROUND_STARTED",
          roundNo: 1,
          cycleNo: 1,
          parentId: "p1",
          childIds: ["p2", "p3"],
          baseBet: 100,
        },
      }),
    ).toEqual({ action: "ignore" });

    expect(
      applyOnlineRoundStartEvent({
        currentTracked: round2InProgress,
        snapshot: round2ChinchiroSnapshot,
        event: {
          type: "NEXT_ROUND_STARTED",
          roundNo: 2,
          cycleNo: 1,
          parentId: "p2",
          childIds: ["p3", "p1"],
          baseBet: 100,
        },
      }),
    ).toEqual({ action: "ignore" });

    expect(
      applyOnlineRoundStartEvent({
        currentTracked: round2InProgress,
        snapshot: round2ChinchiroSnapshot,
        event: {
          type: "NEXT_ROUND_STARTED",
          roundNo: 2,
          cycleNo: 1,
        },
      }),
    ).toEqual({ action: "ignore" });

    expect(
      reconcilePendingStartOnSnapshot(round2InProgress, round2ChinchiroSnapshot, {
        type: "NEXT_ROUND_STARTED",
        roundNo: 2,
        cycleNo: 1,
        parentId: "p2",
        childIds: ["p3", "p1"],
        baseBet: 100,
      }),
    ).toEqual({ trackedRound: round2InProgress, nextPending: null });

    const deferredWhileUnsettled = applyOnlineRoundStartEvent({
      currentTracked: round2InProgress,
      snapshot: round2ChinchiroSnapshot,
      event: {
        type: "NEXT_ROUND_STARTED",
        roundNo: 3,
        cycleNo: 1,
        parentId: "p3",
        childIds: ["p1", "p2"],
        baseBet: 100,
      },
    });
    expect(deferredWhileUnsettled.action).toBe("defer");
    if (deferredWhileUnsettled.action === "defer") {
      expect(deferredWhileUnsettled.clearTracked).toBe(false);
    }

    const round2BjSnapshot = {
      sessionStatus: "playing" as const,
      gameType: "blackjack" as const,
      roundCount: 1,
      baseBet: 100,
      maxRolls: 3,
      participants: members,
      lastRound: { parentParticipantId: "p1", cycleNo: 1 },
      persistedLineup: {
        roundNo: 2,
        cycleNo: 1,
        gameType: "blackjack" as const,
        parentId: "p2",
        childIds: ["p3", "p1"],
        baseBet: 100,
      },
    };
    const bjStartEvent = {
      type: "BLACKJACK_ROUND_STARTED" as const,
      roundNo: 2,
      cycleNo: 1,
      deck: SAMPLE_DECK,
      parentId: "p2",
      childIds: ["p3", "p1"],
      baseBet: 100,
    };
    const startedBj = applyOnlineRoundStartEvent({
      currentTracked: null,
      snapshot: round2BjSnapshot,
      event: bjStartEvent,
    });
    expect(startedBj.action).toBe("apply");
    if (startedBj.action !== "apply") return;

    const afterBjHit = applyOnlineBlackjackActionEvent(startedBj.trackedRound, "HIT", {
      actorParticipantId: "p3",
      roundNo: 2,
      actionIndex: 0,
    });
    expect(afterBjHit.accepted).toBe(true);
    if (!afterBjHit.accepted) return;

    expect(
      applyOnlineRoundStartEvent({
        currentTracked: afterBjHit.trackedRound,
        snapshot: round2BjSnapshot,
        event: bjStartEvent,
      }),
    ).toEqual({ action: "ignore" });

    expect(
      reconcilePendingStartOnSnapshot(afterBjHit.trackedRound, round2BjSnapshot, bjStartEvent),
    ).toEqual({ trackedRound: afterBjHit.trackedRound, nextPending: null });
  });
});
