import {
  evaluateOfflineHand,
  normalizeOfflineRollOutcome,
  type OfflineChinchiroHand,
  type OfflineChinchiroRollOutcome,
} from "@/domain/games/chinchiro/diceRules";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";

export type ChinchiroPlayMode = "standard" | "casual";

export interface CasualPlayer {
  readonly id: string;
  readonly displayName: string;
  readonly seatOrder: number;
}

interface CasualRollRecord {
  readonly playerId: string;
  readonly dice: DiceRoll;
  readonly hand: OfflineChinchiroHand;
  readonly duelRank: number;
}

export type CasualParticipantOutcome =
  | { readonly status: "active" }
  | {
      readonly status: "escaped";
      readonly escapeOrder: number;
      readonly dice: DiceRoll;
      readonly hand: OfflineChinchiroHand;
    }
  | {
      readonly status: "lost";
      readonly reason: "hifumi" | "shonben" | "duel";
      readonly lossOrder: number;
      readonly dice: DiceRoll;
      readonly hand: OfflineChinchiroHand;
    }
  | {
      readonly status: "final_winner";
      readonly dice: DiceRoll;
      readonly hand: OfflineChinchiroHand;
    };

interface CasualLastActionSummary {
  readonly playerId: string;
  readonly dice: DiceRoll;
  readonly hand: OfflineChinchiroHand;
  readonly outcome:
    | "escaped"
    | "lost_hifumi"
    | "lost_shonben"
    | "continue"
    | "duel_first_rolled"
    | "duel_draw"
    | "duel_finished";
  readonly escapeOrder?: number;
}

interface CasualDuelDrawSummary {
  readonly duelRoundNo: number;
  readonly firstRoll: CasualRollRecord;
  readonly secondRoll: CasualRollRecord;
}

type CasualPhaseState =
  | {
      readonly phase: "ELIMINATION";
      readonly activePlayerId: string;
    }
  | {
      readonly phase: "FINAL_DUEL";
      readonly firstPlayerId: string;
      readonly secondPlayerId: string;
      readonly duelRoundNo: number;
      readonly firstRoll: CasualRollRecord | null;
      readonly lastDraw: CasualDuelDrawSummary | null;
    }
  | {
      readonly phase: "FINISHED";
      readonly finalWinnerId: string;
      readonly finalLoserId: string;
      readonly winningRoll: CasualRollRecord;
      readonly losingRoll: CasualRollRecord;
      readonly duelRoundNo: number;
    };

export interface CasualChinchiroState {
  readonly matchNumber: number;
  readonly turnSequence: number;
  readonly players: readonly CasualPlayer[];
  readonly outcomes: Readonly<Record<string, CasualParticipantOutcome>>;
  readonly escapedIds: readonly string[];
  readonly lostIds: readonly string[];
  readonly lastAction: CasualLastActionSummary | null;
  readonly stage: CasualPhaseState;
}

export interface CasualStandingEntry {
  readonly player: CasualPlayer;
  readonly outcome: Exclude<CasualParticipantOutcome, { readonly status: "active" }>;
}

export function getCasualDuelRank(hand: OfflineChinchiroHand): number {
  switch (hand.kind) {
    case "PINZORO":
      return 100;
    case "ARASHI":
      return 70 + hand.value;
    case "SHIGORO":
    case "POINT":
    case "MENASHI":
      return 0;
    case "HIFUMI":
      return -10;
    case "SHONBEN":
      return -20;
  }
}

export function getCasualTurnPlayerId(state: CasualChinchiroState): string | null {
  switch (state.stage.phase) {
    case "ELIMINATION":
      return state.stage.activePlayerId;
    case "FINAL_DUEL":
      return state.stage.firstRoll === null
        ? state.stage.firstPlayerId
        : state.stage.secondPlayerId;
    case "FINISHED":
      return null;
  }
}

export function getCasualActivePlayerIds(state: CasualChinchiroState): readonly string[] {
  return state.players
    .filter((player) => state.outcomes[player.id]?.status === "active")
    .map((player) => player.id);
}

function findNextActivePlayerId(
  players: readonly CasualPlayer[],
  outcomes: Readonly<Record<string, CasualParticipantOutcome>>,
  afterPlayerId: string,
): string {
  const startIndex = players.findIndex((player) => player.id === afterPlayerId);
  if (startIndex < 0) {
    throw new Error(`参加者が見つかりません: ${afterPlayerId}`);
  }
  for (let offset = 1; offset <= players.length; offset += 1) {
    const candidate = players[(startIndex + offset) % players.length];
    if (candidate && outcomes[candidate.id]?.status === "active") {
      return candidate.id;
    }
  }
  throw new Error("未決の参加者が見つかりません");
}

export function createCasualChinchiroMatch(
  players: readonly CasualPlayer[],
  matchNumber = 1,
): CasualChinchiroState {
  if (players.length < 2) {
    throw new Error("お気軽チンチロの参加者は2名以上必要です");
  }
  const seenIds = new Set<string>();
  const normalizedPlayers: CasualPlayer[] = players.map((player, index) => {
    if (seenIds.has(player.id)) {
      throw new Error(`参加者IDが重複しています: ${player.id}`);
    }
    seenIds.add(player.id);
    return {
      id: player.id,
      displayName: player.displayName,
      seatOrder: index,
    };
  });

  const outcomes: Record<string, CasualParticipantOutcome> = {};
  for (const player of normalizedPlayers) {
    outcomes[player.id] = { status: "active" };
  }

  const firstPlayer = normalizedPlayers[0];
  const secondPlayer = normalizedPlayers[1];
  if (!firstPlayer || !secondPlayer) {
    throw new Error("お気軽チンチロの参加者は2名以上必要です");
  }

  const stage: CasualPhaseState =
    normalizedPlayers.length === 2
      ? {
          phase: "FINAL_DUEL",
          firstPlayerId: firstPlayer.id,
          secondPlayerId: secondPlayer.id,
          duelRoundNo: 1,
          firstRoll: null,
          lastDraw: null,
        }
      : {
          phase: "ELIMINATION",
          activePlayerId: firstPlayer.id,
        };

  return {
    matchNumber,
    turnSequence: 0,
    players: normalizedPlayers,
    outcomes,
    escapedIds: [],
    lostIds: [],
    lastAction: null,
    stage,
  };
}

function applyEliminationRoll(
  state: CasualChinchiroState,
  stage: Extract<CasualPhaseState, { readonly phase: "ELIMINATION" }>,
  rollOutcome: OfflineChinchiroRollOutcome,
): CasualChinchiroState {
  const actorId = stage.activePlayerId;
  const { dice } = rollOutcome;
  const hand = evaluateOfflineHand(rollOutcome);
  let nextOutcomes = state.outcomes;
  let nextEscapedIds = state.escapedIds;
  let nextLostIds = state.lostIds;
  let lastAction: CasualLastActionSummary;

  if (hand.kind === "PINZORO" || hand.kind === "ARASHI") {
    const escapeOrder = state.escapedIds.length + 1;
    nextOutcomes = {
      ...state.outcomes,
      [actorId]: { status: "escaped", escapeOrder, dice, hand },
    };
    nextEscapedIds = [...state.escapedIds, actorId];
    lastAction = { playerId: actorId, dice, hand, outcome: "escaped", escapeOrder };
  } else if (hand.kind === "HIFUMI") {
    const lossOrder = state.lostIds.length + 1;
    nextOutcomes = {
      ...state.outcomes,
      [actorId]: { status: "lost", reason: "hifumi", lossOrder, dice, hand },
    };
    nextLostIds = [...state.lostIds, actorId];
    lastAction = { playerId: actorId, dice, hand, outcome: "lost_hifumi" };
  } else if (hand.kind === "SHONBEN") {
    const lossOrder = state.lostIds.length + 1;
    nextOutcomes = {
      ...state.outcomes,
      [actorId]: { status: "lost", reason: "shonben", lossOrder, dice, hand },
    };
    nextLostIds = [...state.lostIds, actorId];
    lastAction = { playerId: actorId, dice, hand, outcome: "lost_shonben" };
  } else {
    lastAction = { playerId: actorId, dice, hand, outcome: "continue" };
  }

  const remainingCount = state.players.filter(
    (player) => nextOutcomes[player.id]?.status === "active",
  ).length;

  const nextStage: CasualPhaseState =
    remainingCount === 2
      ? (() => {
          const firstPlayerId = findNextActivePlayerId(state.players, nextOutcomes, actorId);
          const secondPlayerId = findNextActivePlayerId(state.players, nextOutcomes, firstPlayerId);
          return {
            phase: "FINAL_DUEL",
            firstPlayerId,
            secondPlayerId,
            duelRoundNo: 1,
            firstRoll: null,
            lastDraw: null,
          };
        })()
      : {
          phase: "ELIMINATION",
          activePlayerId: findNextActivePlayerId(state.players, nextOutcomes, actorId),
        };

  return {
    ...state,
    turnSequence: state.turnSequence + 1,
    outcomes: nextOutcomes,
    escapedIds: nextEscapedIds,
    lostIds: nextLostIds,
    lastAction,
    stage: nextStage,
  };
}

function applyFinalDuelRoll(
  state: CasualChinchiroState,
  stage: Extract<CasualPhaseState, { readonly phase: "FINAL_DUEL" }>,
  rollOutcome: OfflineChinchiroRollOutcome,
): CasualChinchiroState {
  const { dice } = rollOutcome;
  const hand = evaluateOfflineHand(rollOutcome);
  const duelRank = getCasualDuelRank(hand);

  if (stage.firstRoll === null) {
    const firstRoll: CasualRollRecord = {
      playerId: stage.firstPlayerId,
      dice,
      hand,
      duelRank,
    };
    return {
      ...state,
      turnSequence: state.turnSequence + 1,
      lastAction: {
        playerId: stage.firstPlayerId,
        dice,
        hand,
        outcome: "duel_first_rolled",
      },
      stage: {
        ...stage,
        firstRoll,
        lastDraw: null,
      },
    };
  }

  const secondRoll: CasualRollRecord = {
    playerId: stage.secondPlayerId,
    dice,
    hand,
    duelRank,
  };

  if (stage.firstRoll.duelRank === secondRoll.duelRank) {
    return {
      ...state,
      turnSequence: state.turnSequence + 1,
      lastAction: {
        playerId: stage.secondPlayerId,
        dice,
        hand,
        outcome: "duel_draw",
      },
      stage: {
        phase: "FINAL_DUEL",
        firstPlayerId: stage.firstPlayerId,
        secondPlayerId: stage.secondPlayerId,
        duelRoundNo: stage.duelRoundNo + 1,
        firstRoll: null,
        lastDraw: {
          duelRoundNo: stage.duelRoundNo,
          firstRoll: stage.firstRoll,
          secondRoll,
        },
      },
    };
  }

  const firstWon = stage.firstRoll.duelRank > secondRoll.duelRank;
  const winningRoll = firstWon ? stage.firstRoll : secondRoll;
  const losingRoll = firstWon ? secondRoll : stage.firstRoll;
  const lossOrder = state.lostIds.length + 1;

  return {
    ...state,
    turnSequence: state.turnSequence + 1,
    outcomes: {
      ...state.outcomes,
      [winningRoll.playerId]: {
        status: "final_winner",
        dice: winningRoll.dice,
        hand: winningRoll.hand,
      },
      [losingRoll.playerId]: {
        status: "lost",
        reason: "duel",
        lossOrder,
        dice: losingRoll.dice,
        hand: losingRoll.hand,
      },
    },
    lostIds: [...state.lostIds, losingRoll.playerId],
    lastAction: {
      playerId: stage.secondPlayerId,
      dice,
      hand,
      outcome: "duel_finished",
    },
    stage: {
      phase: "FINISHED",
      finalWinnerId: winningRoll.playerId,
      finalLoserId: losingRoll.playerId,
      winningRoll,
      losingRoll,
      duelRoundNo: stage.duelRoundNo,
    },
  };
}

export function applyRollToCasualMatch(
  state: CasualChinchiroState,
  input: DiceRoll | OfflineChinchiroRollOutcome,
): CasualChinchiroState {
  if (state.stage.phase === "FINISHED") {
    throw new Error("決着済みのお気軽チンチロにはロールできません");
  }
  const rollOutcome = normalizeOfflineRollOutcome(input);
  if (state.stage.phase === "ELIMINATION") {
    return applyEliminationRoll(state, state.stage, rollOutcome);
  }
  return applyFinalDuelRoll(state, state.stage, rollOutcome);
}

export function restartCasualChinchiroMatch(state: CasualChinchiroState): CasualChinchiroState {
  return createCasualChinchiroMatch(state.players, state.matchNumber + 1);
}

export function buildCasualStandings(state: CasualChinchiroState): readonly CasualStandingEntry[] {
  if (state.stage.phase !== "FINISHED") {
    return [];
  }
  const playersById = new Map(state.players.map((player) => [player.id, player]));
  const standings: CasualStandingEntry[] = [];

  for (const playerId of state.escapedIds) {
    const player = playersById.get(playerId);
    const outcome = state.outcomes[playerId];
    if (player && outcome && outcome.status === "escaped") {
      standings.push({ player, outcome });
    }
  }

  const finalWinner = playersById.get(state.stage.finalWinnerId);
  const winnerOutcome = state.outcomes[state.stage.finalWinnerId];
  if (finalWinner && winnerOutcome && winnerOutcome.status === "final_winner") {
    standings.push({ player: finalWinner, outcome: winnerOutcome });
  }

  const finalLoser = playersById.get(state.stage.finalLoserId);
  const loserOutcome = state.outcomes[state.stage.finalLoserId];
  if (finalLoser && loserOutcome && loserOutcome.status === "lost") {
    standings.push({ player: finalLoser, outcome: loserOutcome });
  }

  for (const playerId of state.lostIds) {
    if (playerId === state.stage.finalLoserId) continue;
    const player = playersById.get(playerId);
    const outcome = state.outcomes[playerId];
    if (player && outcome && outcome.status === "lost") {
      standings.push({ player, outcome });
    }
  }

  return standings;
}
