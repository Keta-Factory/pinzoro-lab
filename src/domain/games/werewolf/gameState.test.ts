import { describe, expect, it } from "vitest";
import {
  acknowledgeCurrentRole,
  completeNightTurn,
  concealSecretScreen,
  confirmVote,
  createWerewolfGame,
  extendDiscussionTimer,
  openNightTurn,
  openVotePhase,
  pauseDiscussionTimer,
  proceedFromMorning,
  restartWerewolfGame,
  returnToDiscussion,
  revealCurrentRole,
  startDiscussionTimer,
  submitNightAction,
  tickDiscussionTimer,
} from "@/domain/games/werewolf/gameState";
import {
  evaluateWerewolfWinner,
  formatDiscussionRemaining,
  getAlivePlayers,
  getCurrentNightActor,
  getCurrentNightChoice,
  getCurrentRolePlayer,
  getFellowWerewolves,
  getLastWerewolfAttackTargetId,
  getNightActionCandidates,
  getNightActionKind,
  isSecretWerewolfScreen,
} from "@/domain/games/werewolf/selectors";
import type { WerewolfGameState, WerewolfPlayer } from "@/domain/games/werewolf/types";

const IDENTITY_RANDOM = () => 0.999999;

function finishRoleReveals(initial: WerewolfGameState): WerewolfGameState {
  let state = initial;
  for (let count = 0; count < state.players.length; count += 1) {
    state = revealCurrentRole(state);
    state = acknowledgeCurrentRole(state);
  }
  return state;
}

function finishRemainingNightTurns(initial: WerewolfGameState): WerewolfGameState {
  let state = initial;
  while (state.stage.phase === "night") {
    state = openNightTurn(state);
    const actor = getCurrentNightActor(state);
    const firstCandidate = actor ? getNightActionCandidates(state, actor.id)[0] : undefined;
    expect(firstCandidate).toBeDefined();
    state = submitNightAction(state, firstCandidate?.id ?? "");
    state = completeNightTurn(state);
  }
  return state;
}

function makePlayers(
  roles: readonly WerewolfPlayer["role"][],
  aliveFlags?: readonly boolean[],
): WerewolfPlayer[] {
  return roles.map((role, index) => ({
    id: `player-${index + 1}`,
    name: `P${index + 1}`,
    role,
    alive: aliveFlags?.[index] ?? true,
  }));
}

describe("werewolf win condition boundaries", () => {
  it("declares villager victory when zero werewolves remain alive", () => {
    expect(
      evaluateWerewolfWinner(makePlayers(["werewolf", "seer", "villager"], [false, true, true])),
    ).toBe("villager");
    expect(evaluateWerewolfWinner(makePlayers(["werewolf", "villager"], [false, true]))).toBe(
      "villager",
    );
  });

  it("declares werewolf victory when alive werewolves equal or outnumber alive non-werewolves", () => {
    expect(evaluateWerewolfWinner(makePlayers(["werewolf", "seer"], [true, true]))).toBe(
      "werewolf",
    );
    expect(evaluateWerewolfWinner(makePlayers(["werewolf", "werewolf", "seer", "villager"]))).toBe(
      "werewolf",
    );
    expect(evaluateWerewolfWinner(makePlayers(["werewolf", "werewolf", "villager"]))).toBe(
      "werewolf",
    );
  });

  it("continues the game while alive werewolves are strictly fewer than alive non-werewolves", () => {
    expect(evaluateWerewolfWinner(makePlayers(["werewolf", "seer", "villager"]))).toBeNull();
    expect(
      evaluateWerewolfWinner(makePlayers(["werewolf", "werewolf", "seer", "villager", "villager"])),
    ).toBeNull();
  });
});

describe("werewolf secret screen protection and role reveal", () => {
  it("reveals fellow werewolves only to wolves and conceals role reveal back to handoff", () => {
    const initial = createWerewolfGame(
      {
        playerNames: ["狼1", "狼2", "占", "村1", "村2"],
        werewolfCount: 2,
        discussionMinutes: 3,
      },
      IDENTITY_RANDOM,
    );

    expect(getCurrentRolePlayer(initial)?.name).toBe("狼1");
    expect(isSecretWerewolfScreen(initial)).toBe(false);
    expect(concealSecretScreen(initial)).toBe(initial);

    expect(getFellowWerewolves(initial.players, "player-1").map((player) => player.name)).toEqual([
      "狼2",
    ]);
    expect(getFellowWerewolves(initial.players, "player-3")).toEqual([]);

    const revealed = revealCurrentRole(initial);
    expect(isSecretWerewolfScreen(revealed)).toBe(true);
    expect(concealSecretScreen(revealed).stage).toEqual({ phase: "role_handoff", playerIndex: 0 });
  });

  it("keeps night handoff closed on stale submitNightAction and allows reopening unsubmitted action", () => {
    let state = finishRoleReveals(
      createWerewolfGame(
        {
          playerNames: ["狼1", "占", "村1", "村2"],
          werewolfCount: 1,
          discussionMinutes: 3,
        },
        IDENTITY_RANDOM,
      ),
    );

    state = openNightTurn(state);
    expect(getNightActionKind(state, "player-1")).toBe("werewolf_first_night_dummy");
    const concealedBeforeSubmit = concealSecretScreen(state);
    expect(isSecretWerewolfScreen(concealedBeforeSubmit)).toBe(false);
    const reopenedBeforeSubmit = openNightTurn(concealedBeforeSubmit);
    expect(reopenedBeforeSubmit.stage.phase).toBe("night");
    if (reopenedBeforeSubmit.stage.phase === "night") {
      expect(reopenedBeforeSubmit.stage.night.screen).toBe("action");
    }

    state = completeNightTurn(submitNightAction(reopenedBeforeSubmit, "player-3"));
    state = openNightTurn(state);
    expect(getNightActionKind(state, "player-2")).toBe("seer_inspect");
    state = submitNightAction(state, "player-1");
    expect(getCurrentNightChoice(state)).toEqual({
      kind: "seer_inspect",
      targetId: "player-1",
      isWerewolf: true,
    });

    const concealedAfterSubmit = concealSecretScreen(state);
    expect(isSecretWerewolfScreen(concealedAfterSubmit)).toBe(false);

    const staleSubmit = submitNightAction(concealedAfterSubmit, "player-3");
    expect(isSecretWerewolfScreen(staleSubmit)).toBe(false);
    expect(staleSubmit).toBe(concealedAfterSubmit);

    const reopenedAfterSubmit = openNightTurn(concealedAfterSubmit);
    expect(reopenedAfterSubmit.stage.phase).toBe("night");
    if (reopenedAfterSubmit.stage.phase === "night") {
      expect(reopenedAfterSubmit.stage.night.screen).toBe("result");
    }
    const reattemptOnResult = submitNightAction(reopenedAfterSubmit, "player-3");
    expect(getCurrentNightChoice(reattemptOnResult)).toEqual({
      kind: "seer_inspect",
      targetId: "player-1",
      isWerewolf: true,
    });
  });

  it("reports non-werewolf inspection accurately and leaves day 1 without a morning victim", () => {
    let state = finishRoleReveals(
      createWerewolfGame(
        {
          playerNames: ["狼1", "占", "村1", "村2"],
          werewolfCount: 1,
          discussionMinutes: 3,
        },
        IDENTITY_RANDOM,
      ),
    );

    state = completeNightTurn(submitNightAction(openNightTurn(state), "player-3"));
    state = submitNightAction(openNightTurn(state), "player-4");
    expect(getCurrentNightChoice(state)).toEqual({
      kind: "seer_inspect",
      targetId: "player-4",
      isWerewolf: false,
    });
    state = finishRemainingNightTurns(completeNightTurn(state));

    expect(state.stage).toEqual({
      phase: "morning",
      morningVictimId: null,
      winner: null,
    });
    expect(getAlivePlayers(state)).toHaveLength(4);
    expect(concealSecretScreen(state)).toBe(state);
  });
});

describe("werewolf multi-day flow and timer", () => {
  it("uses the last werewolf choice on day 2+ and excludes dead players from queues and votes", () => {
    let state = finishRemainingNightTurns(
      finishRoleReveals(
        createWerewolfGame(
          {
            playerNames: ["狼1", "狼2", "占", "村1", "村2", "村3"],
            werewolfCount: 2,
            discussionMinutes: 3,
          },
          IDENTITY_RANDOM,
        ),
      ),
    );

    state = confirmVote(openVotePhase(proceedFromMorning(state)), "player-3");
    expect(state.day).toBe(2);
    expect(state.stage.phase).toBe("night");
    if (state.stage.phase === "night") {
      expect(state.stage.night.queuePlayerIds).toEqual([
        "player-1",
        "player-2",
        "player-4",
        "player-5",
        "player-6",
      ]);
    }

    state = openNightTurn(state);
    expect(getNightActionKind(state, "player-1")).toBe("werewolf_attack");
    expect(getNightActionCandidates(state, "player-1").map((player) => player.id)).toEqual([
      "player-4",
      "player-5",
      "player-6",
    ]);
    expect(() => submitNightAction(state, "player-2")).toThrow();
    expect(() => submitNightAction(state, "player-3")).toThrow();
    state = completeNightTurn(submitNightAction(state, "player-4"));

    state = openNightTurn(state);
    if (state.stage.phase === "night") {
      expect(state.stage.night.werewolfProposals).toEqual([
        { werewolfId: "player-1", targetId: "player-4" },
      ]);
    }
    state = submitNightAction(state, "player-5");
    if (state.stage.phase === "night") {
      expect(getLastWerewolfAttackTargetId(state.stage.night)).toBe("player-5");
    }

    state = finishRemainingNightTurns(completeNightTurn(state));
    expect(state.stage).toEqual({
      phase: "morning",
      morningVictimId: "player-5",
      winner: "werewolf",
    });

    const finished = proceedFromMorning(state);
    expect(finished.stage).toEqual({ phase: "finished", winner: "werewolf" });
    expect(finished.dayLogs).toEqual([
      { day: 1, morningVictimId: null, executedPlayerId: "player-3" },
      { day: 2, morningVictimId: "player-5", executedPlayerId: null },
    ]);

    const restarted = restartWerewolfGame(finished, IDENTITY_RANDOM);
    expect(restarted.day).toBe(1);
    expect(restarted.players.map((player) => player.name)).toEqual([
      "狼1",
      "狼2",
      "占",
      "村1",
      "村2",
      "村3",
    ]);
    expect(restarted.dayLogs).toEqual([]);
  });

  it("handles discussion timer bounds, vote roundtrip, dead player rejection, and vote victories", () => {
    let state = proceedFromMorning(
      finishRemainingNightTurns(
        finishRoleReveals(
          createWerewolfGame(
            {
              playerNames: ["狼1", "狼2", "占", "村1", "村2"],
              werewolfCount: 2,
              discussionMinutes: 1,
            },
            IDENTITY_RANDOM,
          ),
        ),
      ),
    );

    state = startDiscussionTimer(state);
    state = tickDiscussionTimer(state, 0);
    state = tickDiscussionTimer(state, -5);
    state = tickDiscussionTimer(state, 1.5);
    state = tickDiscussionTimer(state, 60);
    expect(state.stage.phase).toBe("discussion");
    if (state.stage.phase === "discussion") {
      expect(state.stage.remainingSeconds).toBe(0);
      expect(state.stage.timerRunning).toBe(false);
    }

    const cannotStartAtZero = startDiscussionTimer(state);
    if (cannotStartAtZero.stage.phase === "discussion") {
      expect(cannotStartAtZero.stage.timerRunning).toBe(false);
    }

    state = startDiscussionTimer(extendDiscussionTimer(state, 60));
    state = tickDiscussionTimer(state, 15);
    state = returnToDiscussion(openVotePhase(state));
    if (state.stage.phase === "discussion") {
      expect(state.stage.remainingSeconds).toBe(45);
      expect(state.stage.timerRunning).toBe(false);
    }
    state = pauseDiscussionTimer(startDiscussionTimer(state));
    expect(formatDiscussionRemaining(45)).toBe("00:45");
    expect(formatDiscussionRemaining(145)).toBe("02:25");
    expect(formatDiscussionRemaining(-10)).toBe("00:00");

    const wolfWinByVote = confirmVote(openVotePhase(state), "player-4");
    expect(wolfWinByVote.stage).toEqual({ phase: "finished", winner: "werewolf" });

    const afterExileOneWolf = confirmVote(openVotePhase(state), "player-1");
    const day2Vote = openVotePhase(
      proceedFromMorning(finishRemainingNightTurns(afterExileOneWolf)),
    );
    expect(() => confirmVote(day2Vote, "player-1")).toThrow();
    const villagerWinByVote = confirmVote(day2Vote, "player-2");
    expect(villagerWinByVote.stage).toEqual({ phase: "finished", winner: "villager" });
  });
});
