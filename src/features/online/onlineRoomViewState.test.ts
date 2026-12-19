import { describe, expect, it } from "vitest";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import { createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import { deriveRoomViewState, formatBlockMessage } from "@/features/online/onlineRoomViewState";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";

function createSnapshot(overrides?: Partial<RoomSnapshot>): RoomSnapshot {
  return {
    session: {
      id: "session-1",
      mode: "online",
      status: "playing",
      inviteCode: "ABC123",
      hostUserId: "u1",
      createdAt: "2026-12-15T00:00:00Z",
      endedAt: null,
      settings: {
        gameType: "blackjack",
        initialChips: 1000,
        baseBet: 100,
        maxRolls: 3,
        allowVita: false,
        vitaTriggerRate: 0,
        presentationFrequency: "normal",
        chipTheme: "classic",
        activeRoundLineup: {
          roundNo: 2,
          cycleNo: 1,
          gameType: "blackjack",
          parentId: "p1",
          childIds: ["p2"],
          baseBet: 100,
        },
      },
    },
    participants: [
      {
        id: "p1",
        sessionId: "session-1",
        userId: "u1",
        displayName: "親",
        seatOrder: 0,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: "p2",
        sessionId: "session-1",
        userId: "u2",
        displayName: "子",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: "p3",
        sessionId: "session-1",
        userId: "u3",
        displayName: "復帰者",
        seatOrder: 2,
        initialChips: 1000,
        addedChips: 50,
        currentChips: 50,
      },
    ],
    roundCount: 1,
    lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: "p1" },
    ...overrides,
  };
}

describe("deriveRoomViewState", () => {
  it("固定BETでは次局親候補であっても基本BET未満の復帰者は次局BET不足見込みとして扱う", () => {
    const parentBSnapshot = createSnapshot({
      session: {
        ...createSnapshot().session,
        settings: {
          ...createSnapshot().session.settings,
          gameType: "chinchiro",
          activeRoundLineup: {
            roundNo: 2,
            cycleNo: 1,
            gameType: "chinchiro",
            parentId: "p2",
            childIds: ["p1"],
            baseBet: 100,
          },
        },
      },
      lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: "p1" },
    });
    const parentBTracked: TrackedActiveRound = {
      roundNo: 2,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: "p2", childIds: ["p1"], baseBet: 100 }),
      },
    };

    const nextParentView = deriveRoomViewState(parentBSnapshot, parentBTracked, "u3");
    expect(nextParentView.selfTableStatus).toBe("pending_return");
    expect(nextParentView.selfNextRoundBetShortage).toBe(true);

    const parentASnapshot = createSnapshot({
      session: {
        ...createSnapshot().session,
        settings: {
          ...createSnapshot().session.settings,
          gameType: "chinchiro",
          activeRoundLineup: {
            roundNo: 2,
            cycleNo: 1,
            gameType: "chinchiro",
            parentId: "p1",
            childIds: ["p2"],
            baseBet: 100,
          },
        },
      },
      lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: "p3" },
    });
    const parentATracked: TrackedActiveRound = {
      roundNo: 2,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: "p1", childIds: ["p2"], baseBet: 100 }),
      },
    };

    const shortChildView = deriveRoomViewState(parentASnapshot, parentATracked, "u3");
    expect(shortChildView.selfTableStatus).toBe("pending_return");
    expect(shortChildView.selfNextRoundBetShortage).toBe(true);

    const enoughSnapshot = createSnapshot({
      ...parentASnapshot,
      participants: parentASnapshot.participants.map((p) =>
        p.id === "p3" ? { ...p, addedChips: 100, currentChips: 100 } : p,
      ),
    });
    const enoughView = deriveRoomViewState(enoughSnapshot, parentATracked, "u3");
    expect(enoughView.selfTableStatus).toBe("pending_return");
    expect(enoughView.selfNextRoundBetShortage).toBe(false);
  });

  it("観戦承認済みの不足メンバーは局中も局間もspectatingで、基本BET以上へリバイすると局中pending_returnへ戻る", () => {
    const baseSnap = createSnapshot();
    const acknowledgedInRoundSnap = createSnapshot({
      session: {
        ...baseSnap.session,
        settings: {
          ...baseSnap.session.settings,
          gameType: "chinchiro",
          shortageSpectatorIds: ["p3"],
          activeRoundLineup: {
            roundNo: 2,
            cycleNo: 1,
            gameType: "chinchiro",
            parentId: "p2",
            childIds: ["p1"],
            baseBet: 100,
          },
        },
      },
    });
    const activeTracked: TrackedActiveRound = {
      roundNo: 2,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: "p2", childIds: ["p1"], baseBet: 100 }),
      },
    };

    const inRoundView = deriveRoomViewState(acknowledgedInRoundSnap, activeTracked, "u3");
    expect(inRoundView.shortageSpectatorIds).toEqual(["p3"]);
    expect(inRoundView.selfTableStatus).toBe("spectating");
    expect(inRoundView.selfNextRoundBetShortage).toBe(false);

    const betweenRoundsSnap = createSnapshot({
      ...acknowledgedInRoundSnap,
      roundCount: 2,
      session: {
        ...acknowledgedInRoundSnap.session,
        settings: {
          ...acknowledgedInRoundSnap.session.settings,
          activeRoundLineup: null,
        },
      },
    });
    const betweenRoundsView = deriveRoomViewState(betweenRoundsSnap, null, "u3");
    expect(betweenRoundsView.selfTableStatus).toBe("spectating");
    expect(betweenRoundsView.roundBlock).toBeNull();

    const reboughtInRoundSnap = createSnapshot({
      ...acknowledgedInRoundSnap,
      participants: acknowledgedInRoundSnap.participants.map((p) =>
        p.id === "p3" ? { ...p, addedChips: 100, currentChips: 100 } : p,
      ),
    });
    const reboughtView = deriveRoomViewState(reboughtInRoundSnap, activeTracked, "u3");
    expect(reboughtView.shortageSpectatorIds).toEqual([]);
    expect(reboughtView.selfTableStatus).toBe("pending_return");
    expect(reboughtView.selfNextRoundBetShortage).toBe(false);
  });

  it("4人中1人不足のcontinuationLineupは親候補・子不足いずれでも3人編成になり、残り2名未満時はnullになる", () => {
    const fourParticipants = [
      ...createSnapshot().participants.map((p) =>
        p.id === "p3" ? { ...p, currentChips: 1000 } : p,
      ),
      {
        id: "p4",
        sessionId: "session-1",
        userId: "u4",
        displayName: "メンバー4",
        seatOrder: 3,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
    ];

    const parentCandidateShortSnap = createSnapshot({
      participants: fourParticipants.map((p) => (p.id === "p2" ? { ...p, currentChips: 50 } : p)),
      roundCount: 1,
      lastRound: { roundNo: 1, cycleNo: 1, parentParticipantId: "p1" },
      session: {
        ...createSnapshot().session,
        settings: {
          ...createSnapshot().session.settings,
          gameType: "chinchiro",
          activeRoundLineup: null,
        },
      },
    });
    const parentShortView = deriveRoomViewState(parentCandidateShortSnap, null, "u1");
    expect(parentShortView.roundBlock?.reason).toBe("fixed_bet_shortage");
    if (parentShortView.roundBlock?.reason === "fixed_bet_shortage") {
      expect(parentShortView.roundBlock.shortageParticipantIds).toEqual(["p2"]);
      expect(parentShortView.roundBlock.continuationLineup).toEqual({
        parentId: "p3",
        childIds: ["p1", "p4"],
        cycleNo: 1,
      });
      expect(formatBlockMessage(parentShortView.roundBlock, "start")).toBe(
        "基本ベット（100）以上のチップを持つメンバーが揃うと開始できます",
      );
    }

    const childShortSnap = createSnapshot({
      ...parentCandidateShortSnap,
      participants: fourParticipants.map((p) => (p.id === "p4" ? { ...p, currentChips: 50 } : p)),
    });
    const childShortView = deriveRoomViewState(childShortSnap, null, "u1");
    expect(childShortView.roundBlock?.reason).toBe("fixed_bet_shortage");
    if (childShortView.roundBlock?.reason === "fixed_bet_shortage") {
      expect(childShortView.roundBlock.shortageParticipantIds).toEqual(["p4"]);
      expect(childShortView.roundBlock.continuationLineup).toEqual({
        parentId: "p2",
        childIds: ["p1", "p3"],
        cycleNo: 1,
      });
    }

    const cannotContinueSnap = createSnapshot({
      ...parentCandidateShortSnap,
      participants: fourParticipants.map((p) =>
        p.id === "p1" ? p : { ...p, currentChips: p.id === "p2" ? 50 : 0 },
      ),
    });
    const cannotContinueView = deriveRoomViewState(cannotContinueSnap, null, "u1");
    expect(cannotContinueView.roundBlock?.reason).toBe("fixed_bet_shortage");
    if (cannotContinueView.roundBlock?.reason === "fixed_bet_shortage") {
      expect(cannotContinueView.roundBlock.continuationLineup).toBeNull();
    }
  });

  it("BJ局中の再読込でtrackedRound=nullでもpersisted activeRoundLineupから状態を表示し、isMyTurnはfalseを維持する", () => {
    const snap = createSnapshot();

    const returnerView = deriveRoomViewState(snap, null, "u3");
    expect(returnerView.activeLineup).toEqual({ parentId: "p1", childIds: ["p2"] });
    expect(returnerView.selfTableStatus).toBe("pending_return");
    expect(returnerView.selfNextRoundBetShortage).toBe(true);
    expect(returnerView.isMyTurn).toBe(false);

    const activeChildView = deriveRoomViewState(snap, null, "u2");
    expect(activeChildView.selfTableStatus).toBe("active");
    expect(activeChildView.isMyTurn).toBe(false);

    const zeroChipSnapshot = createSnapshot({
      participants: snap.participants.map((p) =>
        p.id === "p3" ? { ...p, addedChips: 0, currentChips: 0 } : p,
      ),
    });
    const spectatorView = deriveRoomViewState(zeroChipSnapshot, null, "u3");
    expect(spectatorView.selfTableStatus).toBe("spectating");
    expect(spectatorView.isMyTurn).toBe(false);

    const staleLineupSnapshot = createSnapshot({
      roundCount: 2,
    });
    const staleView = deriveRoomViewState(staleLineupSnapshot, null, "u3");
    expect(staleView.activeLineup).toBeNull();
    expect(staleView.selfTableStatus).toBe("bet_shortage");
    expect(staleView.selfNextRoundBetShortage).toBe(true);
  });
});
