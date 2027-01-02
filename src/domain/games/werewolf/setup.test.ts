import { describe, expect, it } from "vitest";
import {
  buildRoleDeck,
  clampWerewolfCount,
  getMaxWerewolfCount,
  getMissVotesToLose,
  getWerewolfRoleCounts,
  resolveWerewolfPlayerNames,
  shuffleItems,
  validateWerewolfSetup,
  WEREWOLF_DEFAULT_DISCUSSION_MINUTES,
  WEREWOLF_DEFAULT_PLAYERS,
  WEREWOLF_DEFAULT_WEREWOLVES,
  WEREWOLF_MAX_PLAYERS,
  WEREWOLF_MIN_PLAYERS,
  WEREWOLF_SEER_COUNT,
} from "@/domain/games/werewolf/setup";

describe("werewolf setup rules", () => {
  it("exposes expected default configuration constants", () => {
    expect(WEREWOLF_MIN_PLAYERS).toBe(4);
    expect(WEREWOLF_MAX_PLAYERS).toBe(12);
    expect(WEREWOLF_DEFAULT_PLAYERS).toBe(5);
    expect(WEREWOLF_DEFAULT_WEREWOLVES).toBe(1);
    expect(WEREWOLF_SEER_COUNT).toBe(1);
    expect(WEREWOLF_DEFAULT_DISCUSSION_MINUTES).toBe(3);
  });

  it("computes the werewolf upper bound for 4 to 12 players", () => {
    const expectedMaxByPlayerCount: Record<number, number> = {
      4: 1,
      5: 2,
      6: 2,
      7: 3,
      8: 3,
      9: 4,
      10: 4,
      11: 5,
      12: 5,
    };

    for (
      let playerCount = WEREWOLF_MIN_PLAYERS;
      playerCount <= WEREWOLF_MAX_PLAYERS;
      playerCount += 1
    ) {
      expect(getMaxWerewolfCount(playerCount)).toBe(expectedMaxByPlayerCount[playerCount]);
    }
    expect(getMaxWerewolfCount(Number.NaN)).toBe(0);
  });

  it("validates every selectable role composition from 4 to 12 players", () => {
    let configurationCount = 0;

    for (
      let playerCount = WEREWOLF_MIN_PLAYERS;
      playerCount <= WEREWOLF_MAX_PLAYERS;
      playerCount += 1
    ) {
      const maxWerewolves = getMaxWerewolfCount(playerCount);
      for (let werewolfCount = 1; werewolfCount <= maxWerewolves; werewolfCount += 1) {
        configurationCount += 1;
        const counts = getWerewolfRoleCounts(playerCount, werewolfCount);
        const deck = buildRoleDeck(playerCount, werewolfCount);

        expect(counts.werewolf).toBe(werewolfCount);
        expect(counts.seer).toBe(1);
        expect(counts.villager).toBe(playerCount - werewolfCount - 1);
        expect(counts.werewolf + counts.seer + counts.villager).toBe(playerCount);
        expect(counts.villager).toBeGreaterThanOrEqual(2);
        expect(counts.werewolf).toBeLessThan(playerCount - counts.werewolf);

        expect(deck.filter((role) => role === "werewolf")).toHaveLength(counts.werewolf);
        expect(deck.filter((role) => role === "seer")).toHaveLength(1);
        expect(deck.filter((role) => role === "villager")).toHaveLength(counts.villager);

        const validation = validateWerewolfSetup({
          playerNames: Array.from({ length: playerCount }, () => ""),
          werewolfCount,
          discussionMinutes: 3,
        });
        expect(validation.ok).toBe(true);
      }
    }

    expect(configurationCount).toBe(29);
  });

  it("computes miss votes before loss for concrete player and werewolf combinations", () => {
    expect(getMissVotesToLose(4, 1)).toBe(1);
    expect(getMissVotesToLose(5, 1)).toBe(2);
    expect(getMissVotesToLose(5, 2)).toBe(1);
    expect(getMissVotesToLose(6, 1)).toBe(2);
    expect(getMissVotesToLose(6, 2)).toBe(1);
    expect(getMissVotesToLose(7, 1)).toBe(3);
    expect(getMissVotesToLose(7, 2)).toBe(2);
    expect(getMissVotesToLose(7, 3)).toBe(1);
    expect(getMissVotesToLose(12, 5)).toBe(1);
  });

  it("clamps werewolf count when player count decreases or non-finite inputs are passed", () => {
    expect(clampWerewolfCount(7, 3)).toBe(3);
    expect(clampWerewolfCount(6, 3)).toBe(2);
    expect(clampWerewolfCount(5, 3)).toBe(2);
    expect(clampWerewolfCount(4, 2)).toBe(1);
    expect(clampWerewolfCount(5, 0)).toBe(1);
    expect(clampWerewolfCount(13, 6)).toBe(5);
    expect(clampWerewolfCount(Number.NaN, 3)).toBe(2);
  });

  it("fills blank names with numbered defaults and rejects duplicates after filling", () => {
    expect(resolveWerewolfPlayerNames([" 太郎 ", "", "   ", "花子"])).toEqual([
      "太郎",
      "プレイヤー2",
      "プレイヤー3",
      "花子",
    ]);

    const duplicateWithFallback = validateWerewolfSetup({
      playerNames: ["", "プレイヤー1", "太郎", "花子"],
      werewolfCount: 1,
      discussionMinutes: 3,
    });
    expect(duplicateWithFallback.ok).toBe(false);
    if (!duplicateWithFallback.ok) {
      expect(duplicateWithFallback.code).toBe("DUPLICATE_PLAYER_NAME");
      expect(duplicateWithFallback.duplicateNames).toEqual(["プレイヤー1"]);
      expect(duplicateWithFallback.message).toContain("プレイヤー1");
    }

    const duplicateTrimmed = validateWerewolfSetup({
      playerNames: ["太郎", " 太郎 ", "花子", "次郎"],
      werewolfCount: 1,
      discussionMinutes: 3,
    });
    expect(duplicateTrimmed.ok).toBe(false);
    if (!duplicateTrimmed.ok) {
      expect(duplicateTrimmed.code).toBe("DUPLICATE_PLAYER_NAME");
      expect(duplicateTrimmed.duplicateNames).toEqual(["太郎"]);
    }
  });

  it("rejects out-of-range and non-integer player count, werewolf count, and discussion minutes", () => {
    const cases = [
      {
        input: { playerNames: ["A", "B", "C"], werewolfCount: 1, discussionMinutes: 3 },
        expectedCode: "INVALID_PLAYER_COUNT",
      },
      {
        input: {
          playerNames: Array.from({ length: 13 }, (_, index) => `P${index + 1}`),
          werewolfCount: 1,
          discussionMinutes: 3,
        },
        expectedCode: "INVALID_PLAYER_COUNT",
      },
      {
        input: { playerNames: ["A", "B", "C", "D"], werewolfCount: 0, discussionMinutes: 3 },
        expectedCode: "INVALID_WEREWOLF_COUNT",
      },
      {
        input: { playerNames: ["A", "B", "C", "D"], werewolfCount: 2, discussionMinutes: 3 },
        expectedCode: "INVALID_WEREWOLF_COUNT",
      },
      {
        input: { playerNames: ["A", "B", "C", "D", "E"], werewolfCount: 1.5, discussionMinutes: 3 },
        expectedCode: "INVALID_WEREWOLF_COUNT",
      },
      {
        input: { playerNames: ["A", "B", "C", "D"], werewolfCount: 1, discussionMinutes: 0 },
        expectedCode: "INVALID_DISCUSSION_MINUTES",
      },
      {
        input: { playerNames: ["A", "B", "C", "D"], werewolfCount: 1, discussionMinutes: 11 },
        expectedCode: "INVALID_DISCUSSION_MINUTES",
      },
      {
        input: { playerNames: ["A", "B", "C", "D"], werewolfCount: 1, discussionMinutes: 2.5 },
        expectedCode: "INVALID_DISCUSSION_MINUTES",
      },
    ] as const;

    for (const testCase of cases) {
      const result = validateWerewolfSetup(testCase.input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe(testCase.expectedCode);
      }
    }
  });

  it("rejects invalid direct arguments in buildRoleDeck", () => {
    expect(() => buildRoleDeck(3, 1)).toThrow();
    expect(() => buildRoleDeck(13, 1)).toThrow();
    expect(() => buildRoleDeck(5, 0)).toThrow();
    expect(() => buildRoleDeck(5, -1)).toThrow();
    expect(() => buildRoleDeck(5, 1.5)).toThrow();
    expect(() => buildRoleDeck(4, 2)).toThrow();
  });

  it("shuffles without bias across all permutations using injected randomness", () => {
    const input = ["A", "B", "C"] as const;
    const outcomes = new Map<string, number>();

    for (let first = 0; first < 3; first += 1) {
      for (let second = 0; second < 2; second += 1) {
        const samples = [first / 3 + 0.01, second / 2 + 0.01];
        let cursor = 0;
        const shuffled = shuffleItems(input, () => {
          const next = samples[cursor] ?? 0;
          cursor += 1;
          return next;
        });
        const key = shuffled.join("");
        outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
      }
    }

    expect(outcomes.size).toBe(6);
    for (const count of outcomes.values()) {
      expect(count).toBe(1);
    }
    expect(input).toEqual(["A", "B", "C"]);
  });

  it("rejects non-finite random values during shuffle", () => {
    expect(() => shuffleItems(["A", "B"], () => Number.NaN)).toThrow();
    expect(() => shuffleItems(["A", "B"], () => Number.POSITIVE_INFINITY)).toThrow();
  });
});
