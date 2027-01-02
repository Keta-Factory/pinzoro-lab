import {
  evaluateWerewolfWinner,
  getCurrentNightActor,
  getDiscussionRemainingMs,
  getLastWerewolfAttackTargetId,
  getNightActionCandidates,
  getNightActionKind,
  getPlayerById,
} from "@/domain/games/werewolf/selectors";
import {
  buildRoleDeck,
  type RandomSource,
  shuffleItems,
  validateWerewolfSetup,
  type WerewolfSetupInput,
} from "@/domain/games/werewolf/setup";
import type {
  DayLogEntry,
  NightSession,
  NightSubmittedChoice,
  WerewolfGameState,
  WerewolfPlayer,
} from "@/domain/games/werewolf/types";

function createNightSession(players: readonly WerewolfPlayer[]): NightSession {
  return {
    queuePlayerIds: players.filter((player) => player.alive).map((player) => player.id),
    currentIndex: 0,
    screen: "handoff",
    submittedByPlayerId: {},
    werewolfProposals: [],
  };
}

export function concealSecretScreen(state: WerewolfGameState): WerewolfGameState {
  if (state.stage.phase === "role_reveal") {
    return {
      ...state,
      stage: { phase: "role_handoff", playerIndex: state.stage.playerIndex },
    };
  }
  if (state.stage.phase === "night" && state.stage.night.screen !== "handoff") {
    return {
      ...state,
      stage: {
        phase: "night",
        night: {
          ...state.stage.night,
          screen: "handoff",
        },
      },
    };
  }
  return state;
}

export function createWerewolfGame(
  input: WerewolfSetupInput,
  random: RandomSource,
): WerewolfGameState {
  const validation = validateWerewolfSetup(input);
  if (!validation.ok) {
    throw new Error(validation.message);
  }
  const { config } = validation;
  const roleDeck = buildRoleDeck(config.playerNames.length, config.werewolfCount);
  const shuffledRoles = shuffleItems(roleDeck, random);

  const players: WerewolfPlayer[] = config.playerNames.map((name, index) => {
    const assignedRole = shuffledRoles[index];
    if (!assignedRole) {
      throw new Error("配役の割り当てに失敗しました");
    }
    return {
      id: `player-${index + 1}`,
      name,
      role: assignedRole,
      alive: true,
    };
  });

  return {
    config,
    day: 1,
    players,
    stage: { phase: "role_handoff", playerIndex: 0 },
    dayLogs: [],
  };
}

export function restartWerewolfGame(
  state: WerewolfGameState,
  random: RandomSource,
): WerewolfGameState {
  return createWerewolfGame(state.config, random);
}

export function revealCurrentRole(state: WerewolfGameState): WerewolfGameState {
  if (state.stage.phase !== "role_handoff") {
    return state;
  }
  return {
    ...state,
    stage: { phase: "role_reveal", playerIndex: state.stage.playerIndex },
  };
}

export function acknowledgeCurrentRole(state: WerewolfGameState): WerewolfGameState {
  if (state.stage.phase !== "role_reveal") {
    return state;
  }
  const nextIndex = state.stage.playerIndex + 1;
  if (nextIndex < state.players.length) {
    return {
      ...state,
      stage: { phase: "role_handoff", playerIndex: nextIndex },
    };
  }
  return {
    ...state,
    stage: {
      phase: "night",
      night: createNightSession(state.players),
    },
  };
}

export function openNightTurn(state: WerewolfGameState): WerewolfGameState {
  if (state.stage.phase !== "night" || state.stage.night.screen !== "handoff") {
    return state;
  }
  const actor = getCurrentNightActor(state);
  if (!actor) {
    return state;
  }
  const alreadySubmitted = state.stage.night.submittedByPlayerId[actor.id] !== undefined;
  return {
    ...state,
    stage: {
      phase: "night",
      night: {
        ...state.stage.night,
        screen: alreadySubmitted ? "result" : "action",
      },
    },
  };
}

function resolveNightChoice(
  state: WerewolfGameState,
  actor: WerewolfPlayer,
  target: WerewolfPlayer,
): NightSubmittedChoice {
  const actionKind = getNightActionKind(state, actor.id);
  if (actionKind === "seer_inspect") {
    return {
      kind: "seer_inspect",
      targetId: target.id,
      isWerewolf: target.role === "werewolf",
    };
  }
  if (actionKind === "werewolf_attack") {
    return {
      kind: "werewolf_attack",
      targetId: target.id,
    };
  }
  return {
    kind: "dummy",
    targetId: target.id,
  };
}

export function submitNightAction(
  state: WerewolfGameState,
  targetPlayerId: string,
): WerewolfGameState {
  if (state.stage.phase !== "night" || state.stage.night.screen !== "action") {
    return state;
  }
  const { night } = state.stage;
  const actor = getCurrentNightActor(state);
  if (!actor) {
    return state;
  }
  if (night.submittedByPlayerId[actor.id] !== undefined) {
    return {
      ...state,
      stage: { phase: "night", night: { ...night, screen: "result" } },
    };
  }

  const candidates = getNightActionCandidates(state, actor.id);
  const target = candidates.find((candidate) => candidate.id === targetPlayerId);
  if (!target) {
    throw new Error("選択できない対象です");
  }

  const choice = resolveNightChoice(state, actor, target);
  const nextWerewolfProposals =
    choice.kind === "werewolf_attack"
      ? [...night.werewolfProposals, { werewolfId: actor.id, targetId: target.id }]
      : night.werewolfProposals;

  return {
    ...state,
    stage: {
      phase: "night",
      night: {
        ...night,
        screen: "result",
        submittedByPlayerId: {
          ...night.submittedByPlayerId,
          [actor.id]: choice,
        },
        werewolfProposals: nextWerewolfProposals,
      },
    },
  };
}

export function completeNightTurn(state: WerewolfGameState): WerewolfGameState {
  if (state.stage.phase !== "night" || state.stage.night.screen !== "result") {
    return state;
  }
  const { night } = state.stage;
  const nextIndex = night.currentIndex + 1;
  if (nextIndex < night.queuePlayerIds.length) {
    return {
      ...state,
      stage: {
        phase: "night",
        night: {
          ...night,
          currentIndex: nextIndex,
          screen: "handoff",
        },
      },
    };
  }

  const morningVictimId = state.day >= 2 ? getLastWerewolfAttackTargetId(night) : null;
  const nextPlayers =
    morningVictimId === null
      ? state.players
      : state.players.map((player) =>
          player.id === morningVictimId ? { ...player, alive: false } : player,
        );
  const winner = evaluateWerewolfWinner(nextPlayers);

  return {
    ...state,
    players: nextPlayers,
    stage: {
      phase: "morning",
      morningVictimId,
      winner,
    },
  };
}

export function proceedFromMorning(state: WerewolfGameState): WerewolfGameState {
  if (state.stage.phase !== "morning") {
    return state;
  }
  if (state.stage.winner !== null) {
    const finalLog: DayLogEntry = {
      day: state.day,
      morningVictimId: state.stage.morningVictimId,
      executedPlayerId: null,
    };
    return {
      ...state,
      dayLogs: [...state.dayLogs, finalLog],
      stage: { phase: "finished", winner: state.stage.winner },
    };
  }
  return {
    ...state,
    stage: {
      phase: "discussion",
      morningVictimId: state.stage.morningVictimId,
      timer: {
        status: "paused",
        remainingMs: state.config.discussionMinutes * 60_000,
      },
    },
  };
}

export function syncDiscussionTimer(state: WerewolfGameState, nowMs: number): WerewolfGameState {
  if (state.stage.phase !== "discussion" || state.stage.timer.status !== "running") {
    return state;
  }
  if (!Number.isFinite(nowMs)) {
    return state;
  }
  const remainingMs = getDiscussionRemainingMs(state.stage.timer, nowMs);
  if (remainingMs > 0) {
    return state;
  }
  return {
    ...state,
    stage: {
      ...state.stage,
      timer: { status: "paused", remainingMs: 0 },
    },
  };
}

export function startDiscussionTimer(state: WerewolfGameState, nowMs: number): WerewolfGameState {
  if (state.stage.phase !== "discussion" || !Number.isFinite(nowMs)) {
    return state;
  }
  const { timer } = state.stage;
  if (timer.status === "running") {
    return syncDiscussionTimer(state, nowMs);
  }
  const remainingMs = getDiscussionRemainingMs(timer, nowMs);
  if (remainingMs <= 0) {
    return state;
  }
  return {
    ...state,
    stage: {
      ...state.stage,
      timer: {
        status: "running",
        startedAtMs: nowMs,
        baseRemainingMs: remainingMs,
      },
    },
  };
}

export function pauseDiscussionTimer(state: WerewolfGameState, nowMs: number): WerewolfGameState {
  if (state.stage.phase !== "discussion" || state.stage.timer.status !== "running") {
    return state;
  }
  if (!Number.isFinite(nowMs)) {
    return state;
  }
  return {
    ...state,
    stage: {
      ...state.stage,
      timer: {
        status: "paused",
        remainingMs: getDiscussionRemainingMs(state.stage.timer, nowMs),
      },
    },
  };
}

export function extendDiscussionTimer(
  state: WerewolfGameState,
  addedSeconds: number,
  nowMs: number,
): WerewolfGameState {
  if (state.stage.phase !== "discussion") {
    return state;
  }
  if (!Number.isInteger(addedSeconds) || addedSeconds <= 0) {
    return state;
  }
  const addedMs = addedSeconds * 1000;
  const { timer } = state.stage;
  if (timer.status === "paused") {
    return {
      ...state,
      stage: {
        ...state.stage,
        timer: {
          status: "paused",
          remainingMs: getDiscussionRemainingMs(timer, nowMs) + addedMs,
        },
      },
    };
  }
  if (!Number.isFinite(nowMs)) {
    return state;
  }
  const remainingMs = getDiscussionRemainingMs(timer, nowMs);
  if (remainingMs <= 0) {
    return {
      ...state,
      stage: {
        ...state.stage,
        timer: {
          status: "paused",
          remainingMs: addedMs,
        },
      },
    };
  }
  return {
    ...state,
    stage: {
      ...state.stage,
      timer: {
        status: "running",
        startedAtMs: nowMs,
        baseRemainingMs: remainingMs + addedMs,
      },
    },
  };
}

export function openVotePhase(state: WerewolfGameState, nowMs: number): WerewolfGameState {
  if (state.stage.phase !== "discussion") {
    return state;
  }
  if (state.stage.timer.status === "running" && !Number.isFinite(nowMs)) {
    return state;
  }
  return {
    ...state,
    stage: {
      phase: "vote",
      morningVictimId: state.stage.morningVictimId,
      discussionRemainingMs: getDiscussionRemainingMs(state.stage.timer, nowMs),
    },
  };
}

export function returnToDiscussion(state: WerewolfGameState): WerewolfGameState {
  if (state.stage.phase !== "vote") {
    return state;
  }
  const remainingMs = Number.isFinite(state.stage.discussionRemainingMs)
    ? Math.max(0, state.stage.discussionRemainingMs)
    : 0;
  return {
    ...state,
    stage: {
      phase: "discussion",
      morningVictimId: state.stage.morningVictimId,
      timer: {
        status: "paused",
        remainingMs,
      },
    },
  };
}

export function confirmVote(
  state: WerewolfGameState,
  targetPlayerId: string | null,
): WerewolfGameState {
  if (state.stage.phase !== "vote") {
    return state;
  }
  if (targetPlayerId !== null) {
    const target = getPlayerById(state.players, targetPlayerId);
    if (!target?.alive) {
      throw new Error("追放できないプレイヤーです");
    }
  }

  const nextPlayers =
    targetPlayerId === null
      ? state.players
      : state.players.map((player) =>
          player.id === targetPlayerId ? { ...player, alive: false } : player,
        );

  const dayLog: DayLogEntry = {
    day: state.day,
    morningVictimId: state.stage.morningVictimId,
    executedPlayerId: targetPlayerId,
  };
  const nextDayLogs = [...state.dayLogs, dayLog];
  const winner = evaluateWerewolfWinner(nextPlayers);

  if (winner !== null) {
    return {
      ...state,
      players: nextPlayers,
      dayLogs: nextDayLogs,
      stage: { phase: "finished", winner },
    };
  }

  return {
    ...state,
    day: state.day + 1,
    players: nextPlayers,
    dayLogs: nextDayLogs,
    stage: {
      phase: "night",
      night: createNightSession(nextPlayers),
    },
  };
}
