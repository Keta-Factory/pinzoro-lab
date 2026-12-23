import { describe, expect, it } from "vitest";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import { applyRollToRound, createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import {
  needsSettlementFlushBeforeSwitch,
  resolveDealLineupForHost,
  shouldPreserveActiveChinchiroRound,
} from "@/features/online/onlineRoomHelpers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";

function makeSnap(overrides?: Partial<RoomSnapshot>): RoomSnapshot {
  return {
    session: {
      id: "s1",
      mode: "online",
      status: "playing",
      inviteCode: "ABC123",
      hostUserId: "u1",
      createdAt: "2026-12-15T00:00:00Z",
      endedAt: null,
      settings: {
        gameType: "chinchiro",
        initialChips: 1000,
        baseBet: 100,
        maxRolls: 3,
        allowVita: false,
        vitaTriggerRate: 0,
        presentationFrequency: "normal",
        chipTheme: "classic",
        activeRoundLineup: null,
        pendingSettlement: null,
      },
    },
    participants: [],
    roundCount: 0,
    lastRound: null,
    ...overrides,
  };
}

describe("onlineRoomHelpers", () => {
  it("resolveDealLineupForHost は進行中BJの保存済み編成では編成を維持してdealVersionを上げ、待機状態では新規編成を作成する", () => {
    const participants = [
      {
        id: "p1",
        sessionId: "s1",
        userId: "u1",
        displayName: "親",
        seatOrder: 0,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: "p2",
        sessionId: "s1",
        userId: "u2",
        displayName: "子",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: "p3",
        sessionId: "s1",
        userId: "u3",
        displayName: "復帰者",
        seatOrder: 2,
        initialChips: 1000,
        addedChips: 1000,
        currentChips: 1000,
      },
    ];

    const interruptedBjSnap = makeSnap({
      participants,
      roundCount: 1,
      lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: "p1" },
      session: {
        ...makeSnap().session,
        settings: {
          ...makeSnap().session.settings,
          gameType: "blackjack",
          activeRoundLineup: {
            roundNo: 2,
            cycleNo: 1,
            gameType: "blackjack",
            parentId: "p2",
            childIds: ["p1"],
            baseBet: 100,
            dealVersion: 1,
          },
        },
      },
    });

    expect(resolveDealLineupForHost(interruptedBjSnap, "blackjack")).toEqual({
      status: "redeal",
      lineup: {
        roundNo: 2,
        cycleNo: 1,
        gameType: "blackjack",
        parentId: "p2",
        childIds: ["p1"],
        baseBet: 100,
        dealVersion: 2,
      },
    });

    const idleBjSnap = makeSnap({
      participants,
      roundCount: 1,
      lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: "p1" },
      session: {
        ...makeSnap().session,
        settings: {
          ...makeSnap().session.settings,
          gameType: "blackjack",
          activeRoundLineup: null,
        },
      },
    });

    expect(resolveDealLineupForHost(idleBjSnap, "blackjack")).toEqual({
      status: "new",
      lineup: {
        roundNo: 2,
        cycleNo: 1,
        gameType: "blackjack",
        parentId: "p2",
        childIds: ["p1", "p3"],
        baseBet: 100,
        dealVersion: 1,
      },
    });
  });

  it("resolveDealLineupForHost はshortageSpectatorIdsに含まれる不足メンバーを除外して次局編成を作成する", () => {
    const participants = [
      {
        id: "p1",
        sessionId: "s1",
        userId: "u1",
        displayName: "A",
        seatOrder: 0,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: "p2",
        sessionId: "s1",
        userId: "u2",
        displayName: "B",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 50,
      },
      {
        id: "p3",
        sessionId: "s1",
        userId: "u3",
        displayName: "C",
        seatOrder: 2,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: "p4",
        sessionId: "s1",
        userId: "u4",
        displayName: "D",
        seatOrder: 3,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
    ];
    const snap = makeSnap({
      participants,
      roundCount: 1,
      lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: "p1" },
      session: {
        ...makeSnap().session,
        settings: {
          ...makeSnap().session.settings,
          gameType: "chinchiro",
          shortageSpectatorIds: ["p2"],
        },
      },
    });

    expect(resolveDealLineupForHost(snap, "chinchiro")).toEqual({
      status: "new",
      lineup: {
        roundNo: 2,
        cycleNo: 1,
        gameType: "chinchiro",
        parentId: "p3",
        childIds: ["p1", "p4"],
        baseBet: 100,
        dealVersion: 1,
      },
    });
  });

  it("shouldPreserveActiveChinchiroRound は同一lineupで進行済みチンチロ局のみ保護する", () => {
    const lineup = {
      roundNo: 1,
      cycleNo: 1,
      gameType: "chinchiro" as const,
      parentId: "p1",
      childIds: ["p2", "p3"],
      baseBet: 100,
    };
    const initial: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: "p1", childIds: ["p2", "p3"], baseBet: 100 }),
      },
    };
    expect(shouldPreserveActiveChinchiroRound(initial, lineup)).toBe(false);

    const rolledOnce: TrackedActiveRound = {
      ...initial,
      round: {
        gameType: "chinchiro",
        state: applyRollToRound(
          createChinchiroRound({ parentId: "p1", childIds: ["p2", "p3"], baseBet: 100 }),
          [1, 2, 4],
        ),
      },
    };
    expect(shouldPreserveActiveChinchiroRound(rolledOnce, lineup)).toBe(true);

    const secondChildTurnState = applyRollToRound(
      createChinchiroRound({ parentId: "p1", childIds: ["p2", "p3"], baseBet: 100 }),
      [2, 2, 5],
    );
    const secondChildTurn: TrackedActiveRound = {
      ...initial,
      round: {
        gameType: "chinchiro",
        state: secondChildTurnState,
      },
    };
    expect(shouldPreserveActiveChinchiroRound(secondChildTurn, lineup)).toBe(true);

    const parentTurn: TrackedActiveRound = {
      ...initial,
      round: {
        gameType: "chinchiro",
        state: applyRollToRound(secondChildTurnState, [3, 3, 4]),
      },
    };
    expect(shouldPreserveActiveChinchiroRound(parentTurn, lineup)).toBe(true);
    expect(shouldPreserveActiveChinchiroRound(parentTurn, { ...lineup, roundNo: 2 })).toBe(false);
    expect(
      shouldPreserveActiveChinchiroRound(parentTurn, { ...lineup, childIds: ["p3", "p2"] }),
    ).toBe(false);
  });

  it("needsSettlementFlushBeforeSwitch は未保存精算済み局とpendingSettlementを検知する", () => {
    const afterChild = applyRollToRound(
      createChinchiroRound({ parentId: "p1", childIds: ["p2"], baseBet: 100 }),
      [2, 2, 4],
    );
    const settledRound: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: applyRollToRound(afterChild, [1, 1, 1]),
      },
    };

    expect(needsSettlementFlushBeforeSwitch(settledRound, makeSnap({ roundCount: 0 }))).toEqual({
      hasUnpersistedSettled: true,
      hasPendingSettlement: false,
    });
    expect(needsSettlementFlushBeforeSwitch(settledRound, makeSnap({ roundCount: 1 }))).toEqual({
      hasUnpersistedSettled: false,
      hasPendingSettlement: false,
    });

    const withPending = makeSnap({
      roundCount: 0,
      session: {
        ...makeSnap().session,
        settings: {
          ...makeSnap().session.settings,
          pendingSettlement: {
            roundNo: 1,
            cycleNo: 1,
            gameType: "chinchiro",
            parentParticipantId: "p1",
            chipDeltas: { p1: 100, p2: -100 },
            appliedParticipantIds: ["p1"],
          },
        },
      },
    });
    expect(needsSettlementFlushBeforeSwitch(null, withPending)).toEqual({
      hasUnpersistedSettled: false,
      hasPendingSettlement: true,
    });
  });
});
