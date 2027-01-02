export const WEREWOLF_MIN_PLAYERS = 4;
export const WEREWOLF_MAX_PLAYERS = 12;
export const WEREWOLF_DEFAULT_PLAYERS = 5;
export const WEREWOLF_MIN_WEREWOLVES = 1;
export const WEREWOLF_DEFAULT_WEREWOLVES = 1;
export const WEREWOLF_SEER_COUNT = 1;
export const WEREWOLF_MIN_DISCUSSION_MINUTES = 1;
export const WEREWOLF_MAX_DISCUSSION_MINUTES = 10;
export const WEREWOLF_DEFAULT_DISCUSSION_MINUTES = 3;

export type WerewolfRole = "werewolf" | "seer" | "villager";

export type RandomSource = () => number;

export interface WerewolfRoleCounts {
  readonly werewolf: number;
  readonly seer: number;
  readonly villager: number;
}

export interface WerewolfSetupInput {
  readonly playerNames: readonly string[];
  readonly werewolfCount: number;
  readonly discussionMinutes: number;
}

export interface ValidatedWerewolfConfig {
  readonly playerNames: readonly string[];
  readonly werewolfCount: number;
  readonly discussionMinutes: number;
}

export type WerewolfSetupErrorCode =
  | "INVALID_PLAYER_COUNT"
  | "INVALID_WEREWOLF_COUNT"
  | "INVALID_DISCUSSION_MINUTES"
  | "DUPLICATE_PLAYER_NAME";

export type WerewolfSetupValidation =
  | { readonly ok: true; readonly config: ValidatedWerewolfConfig }
  | {
      readonly ok: false;
      readonly code: WerewolfSetupErrorCode;
      readonly message: string;
      readonly duplicateNames?: readonly string[];
    };

export function getMaxWerewolfCount(playerCount: number): number {
  if (!Number.isFinite(playerCount)) {
    return 0;
  }
  return Math.max(0, Math.floor((Math.trunc(playerCount) - 1) / 2));
}

export function clampWerewolfCount(playerCount: number, werewolfCount: number): number {
  const normalizedPlayerCount = Number.isFinite(playerCount)
    ? Math.min(Math.max(Math.trunc(playerCount), WEREWOLF_MIN_PLAYERS), WEREWOLF_MAX_PLAYERS)
    : WEREWOLF_DEFAULT_PLAYERS;
  const maxWerewolves = Math.max(
    WEREWOLF_MIN_WEREWOLVES,
    getMaxWerewolfCount(normalizedPlayerCount),
  );
  const normalizedWerewolves = Number.isFinite(werewolfCount)
    ? Math.trunc(werewolfCount)
    : WEREWOLF_DEFAULT_WEREWOLVES;
  return Math.min(Math.max(WEREWOLF_MIN_WEREWOLVES, normalizedWerewolves), maxWerewolves);
}

export function getMissVotesToLose(playerCount: number, werewolfCount: number): number {
  return Math.max(0, Math.ceil((playerCount - 2 * werewolfCount) / 2));
}

export function getWerewolfRoleCounts(
  playerCount: number,
  werewolfCount: number,
): WerewolfRoleCounts {
  return {
    werewolf: werewolfCount,
    seer: WEREWOLF_SEER_COUNT,
    villager: playerCount - werewolfCount - WEREWOLF_SEER_COUNT,
  };
}

export function resolveWerewolfPlayerNames(rawNames: readonly string[]): readonly string[] {
  return rawNames.map((rawName, index) => {
    const trimmed = rawName.trim();
    return trimmed.length > 0 ? trimmed : `プレイヤー${index + 1}`;
  });
}

function findDuplicateNames(names: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const recorded = new Set<string>();

  for (const name of names) {
    if (seen.has(name)) {
      if (!recorded.has(name)) {
        duplicates.push(name);
        recorded.add(name);
      }
    } else {
      seen.add(name);
    }
  }
  return duplicates;
}

export function validateWerewolfSetup(input: WerewolfSetupInput): WerewolfSetupValidation {
  const playerCount = input.playerNames.length;
  if (playerCount < WEREWOLF_MIN_PLAYERS || playerCount > WEREWOLF_MAX_PLAYERS) {
    return {
      ok: false,
      code: "INVALID_PLAYER_COUNT",
      message: `参加人数は${WEREWOLF_MIN_PLAYERS}〜${WEREWOLF_MAX_PLAYERS}人で設定してください。`,
    };
  }

  const maxWerewolves = getMaxWerewolfCount(playerCount);
  if (
    !Number.isInteger(input.werewolfCount) ||
    input.werewolfCount < WEREWOLF_MIN_WEREWOLVES ||
    input.werewolfCount > maxWerewolves
  ) {
    return {
      ok: false,
      code: "INVALID_WEREWOLF_COUNT",
      message: `人狼の人数は${WEREWOLF_MIN_WEREWOLVES}〜${maxWerewolves}人で設定してください。`,
    };
  }

  if (
    !Number.isInteger(input.discussionMinutes) ||
    input.discussionMinutes < WEREWOLF_MIN_DISCUSSION_MINUTES ||
    input.discussionMinutes > WEREWOLF_MAX_DISCUSSION_MINUTES
  ) {
    return {
      ok: false,
      code: "INVALID_DISCUSSION_MINUTES",
      message: `議論時間は${WEREWOLF_MIN_DISCUSSION_MINUTES}〜${WEREWOLF_MAX_DISCUSSION_MINUTES}分で設定してください。`,
    };
  }

  const resolvedNames = resolveWerewolfPlayerNames(input.playerNames);
  const duplicateNames = findDuplicateNames(resolvedNames);
  if (duplicateNames.length > 0) {
    return {
      ok: false,
      code: "DUPLICATE_PLAYER_NAME",
      message: `同じ名前が重複しています（${duplicateNames.join("・")}）。別の名前に変更してください。`,
      duplicateNames,
    };
  }

  return {
    ok: true,
    config: {
      playerNames: resolvedNames,
      werewolfCount: input.werewolfCount,
      discussionMinutes: input.discussionMinutes,
    },
  };
}

export function buildRoleDeck(playerCount: number, werewolfCount: number): readonly WerewolfRole[] {
  if (
    !Number.isInteger(playerCount) ||
    playerCount < WEREWOLF_MIN_PLAYERS ||
    playerCount > WEREWOLF_MAX_PLAYERS
  ) {
    throw new Error("参加人数が範囲外です");
  }
  const maxWerewolves = getMaxWerewolfCount(playerCount);
  if (
    !Number.isInteger(werewolfCount) ||
    werewolfCount < WEREWOLF_MIN_WEREWOLVES ||
    werewolfCount > maxWerewolves
  ) {
    throw new Error("人狼の人数が範囲外です");
  }

  const counts = getWerewolfRoleCounts(playerCount, werewolfCount);
  const deck: WerewolfRole[] = [];
  for (let count = 0; count < counts.werewolf; count += 1) {
    deck.push("werewolf");
  }
  for (let count = 0; count < counts.seer; count += 1) {
    deck.push("seer");
  }
  for (let count = 0; count < counts.villager; count += 1) {
    deck.push("villager");
  }
  return deck;
}

export function shuffleItems<T>(items: readonly T[], random: RandomSource): readonly T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const sample = random();
    if (!Number.isFinite(sample)) {
      throw new Error("乱数は有限な数値である必要があります");
    }
    const clampedSample = Math.min(Math.max(sample, 0), 1 - Number.EPSILON);
    const swapIndex = Math.floor(clampedSample * (index + 1));
    const currentItem = result[index];
    const swapItem = result[swapIndex];
    if (currentItem !== undefined && swapItem !== undefined) {
      result[index] = swapItem;
      result[swapIndex] = currentItem;
    }
  }
  return result;
}
