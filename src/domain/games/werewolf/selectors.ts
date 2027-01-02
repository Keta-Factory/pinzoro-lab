import type {
  DiscussionTimerState,
  NightSession,
  NightSubmittedChoice,
  WerewolfGameState,
  WerewolfNightActionKind,
  WerewolfPlayer,
  WerewolfWinner,
} from "@/domain/games/werewolf/types";

export function getPlayerById(
  players: readonly WerewolfPlayer[],
  playerId: string,
): WerewolfPlayer | undefined {
  return players.find((player) => player.id === playerId);
}

export function getAlivePlayers(state: WerewolfGameState): readonly WerewolfPlayer[] {
  return state.players.filter((player) => player.alive);
}

export function getFellowWerewolves(
  players: readonly WerewolfPlayer[],
  playerId: string,
): readonly WerewolfPlayer[] {
  const actor = getPlayerById(players, playerId);
  if (actor?.role !== "werewolf") {
    return [];
  }
  return players.filter((other) => other.role === "werewolf" && other.id !== playerId);
}

export function getCurrentRolePlayer(state: WerewolfGameState): WerewolfPlayer | null {
  if (state.stage.phase !== "role_handoff" && state.stage.phase !== "role_reveal") {
    return null;
  }
  return state.players[state.stage.playerIndex] ?? null;
}

export function getCurrentNightActor(state: WerewolfGameState): WerewolfPlayer | null {
  if (state.stage.phase !== "night") {
    return null;
  }
  const actorId = state.stage.night.queuePlayerIds[state.stage.night.currentIndex];
  if (!actorId) {
    return null;
  }
  return getPlayerById(state.players, actorId) ?? null;
}

export function getCurrentNightChoice(state: WerewolfGameState): NightSubmittedChoice | null {
  if (state.stage.phase !== "night") {
    return null;
  }
  const actor = getCurrentNightActor(state);
  if (!actor) {
    return null;
  }
  return state.stage.night.submittedByPlayerId[actor.id] ?? null;
}

export function getLastWerewolfAttackTargetId(night: NightSession): string | null {
  const lastProposal = night.werewolfProposals[night.werewolfProposals.length - 1];
  return lastProposal?.targetId ?? null;
}

export function getNightActionKind(
  state: WerewolfGameState,
  actorId: string,
): WerewolfNightActionKind | null {
  const actor = getPlayerById(state.players, actorId);
  if (!actor?.alive) {
    return null;
  }
  if (actor.role === "seer") {
    return "seer_inspect";
  }
  if (actor.role === "werewolf") {
    return state.day >= 2 ? "werewolf_attack" : "werewolf_first_night_dummy";
  }
  return "villager_dummy";
}

export function getNightActionCandidates(
  state: WerewolfGameState,
  actorId: string,
): readonly WerewolfPlayer[] {
  const actor = getPlayerById(state.players, actorId);
  if (!actor?.alive) {
    return [];
  }
  if (actor.role === "werewolf" && state.day >= 2) {
    return state.players.filter((candidate) => candidate.alive && candidate.role !== "werewolf");
  }
  return state.players.filter((candidate) => candidate.alive && candidate.id !== actor.id);
}

export function evaluateWerewolfWinner(players: readonly WerewolfPlayer[]): WerewolfWinner | null {
  let aliveWerewolves = 0;
  let aliveNonWerewolves = 0;

  for (const player of players) {
    if (!player.alive) {
      continue;
    }
    if (player.role === "werewolf") {
      aliveWerewolves += 1;
    } else {
      aliveNonWerewolves += 1;
    }
  }

  if (aliveWerewolves === 0) {
    return "villager";
  }
  if (aliveWerewolves >= aliveNonWerewolves) {
    return "werewolf";
  }
  return null;
}

export function isSecretWerewolfScreen(state: WerewolfGameState): boolean {
  if (state.stage.phase === "role_reveal") {
    return true;
  }
  if (state.stage.phase === "night") {
    return state.stage.night.screen !== "handoff";
  }
  return false;
}

export function getDiscussionRemainingMs(timer: DiscussionTimerState, nowMs: number): number {
  if (timer.status === "paused") {
    return Number.isFinite(timer.remainingMs) ? Math.max(0, timer.remainingMs) : 0;
  }
  const baseMs = Number.isFinite(timer.baseRemainingMs) ? Math.max(0, timer.baseRemainingMs) : 0;
  if (!Number.isFinite(nowMs) || !Number.isFinite(timer.startedAtMs)) {
    return baseMs;
  }
  const elapsedMs = Math.max(0, nowMs - timer.startedAtMs);
  return Math.max(0, baseMs - elapsedMs);
}

export function getDiscussionRemainingSeconds(timer: DiscussionTimerState, nowMs: number): number {
  return Math.ceil(getDiscussionRemainingMs(timer, nowMs) / 1000);
}

export function formatDiscussionRemaining(remainingSeconds: number): string {
  const clamped = Number.isFinite(remainingSeconds) ? Math.max(0, Math.floor(remainingSeconds)) : 0;
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
