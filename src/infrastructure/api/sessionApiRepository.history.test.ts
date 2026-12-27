import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "@/infrastructure/api/apiClient";
import { createSessionApiRepository } from "@/infrastructure/api/sessionApiRepository";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const LOCAL_SESSION_ID = "22222222-2222-4222-8222-222222222222";
const CORRUPTED_ROUNDS_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const HOST_USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GUEST_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PARTICIPANT_1_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PARTICIPANT_2_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function buildSessionPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION_ID,
    mode: "online",
    status: "finished",
    inviteCode: "ABC234",
    hostUserId: HOST_USER_ID,
    settings: {
      gameType: "chinchiro",
      initialChips: 1000,
      baseBet: 100,
    },
    createdAt: "2026-12-27T05:00:00Z",
    endedAt: "2026-12-27T06:00:00Z",
    ...overrides,
  };
}

function buildParticipantPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: PARTICIPANT_1_ID,
    sessionId: SESSION_ID,
    userId: HOST_USER_ID,
    displayName: "Keita",
    seatOrder: 0,
    initialChips: 1000,
    addedChips: 0,
    currentChips: 1000,
    ...overrides,
  };
}

function buildRepo(mockFetch: typeof fetch) {
  const client = createApiClient({
    apiBaseUrl: "https://api.example.com",
    getToken: async () => "test-jwt",
    fetcher: mockFetch,
  });
  return createSessionApiRepository(client);
}

describe("createSessionApiRepository - local save and session history", () => {
  it("saves local session history via POST /sessions/local", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ sessionId: LOCAL_SESSION_ID }), { status: 201 }),
      );
    const repo = buildRepo(mockFetch);

    const savedId = await repo.saveLocalSessionHistory({
      settings: {
        gameType: "chinchiro",
        replay: [{ gameType: "chinchiro", deltas: [100, -100] }],
      },
      participants: [
        {
          displayName: "Keita",
          seatOrder: 0,
          initialChips: 1000,
          addedChips: 0,
          currentChips: 1100,
        },
        {
          displayName: "Hanako",
          seatOrder: 1,
          initialChips: 1000,
          addedChips: 0,
          currentChips: 900,
        },
      ],
    });

    expect(savedId).toBe(LOCAL_SESSION_ID);
    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/sessions/local", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-jwt",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        settings: {
          gameType: "chinchiro",
          replay: [{ gameType: "chinchiro", deltas: [100, -100] }],
        },
        participants: [
          {
            displayName: "Keita",
            seatOrder: 0,
            initialChips: 1000,
            addedChips: 0,
            currentChips: 1100,
          },
          {
            displayName: "Hanako",
            seatOrder: 1,
            initialChips: 1000,
            addedChips: 0,
            currentChips: 900,
          },
        ],
      }),
    });
  });

  it("maps online and local history items and omits limit query when unspecified", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              session: buildSessionPayload({ id: SESSION_ID, mode: "online" }),
              participants: [
                buildParticipantPayload({ id: PARTICIPANT_1_ID, seatOrder: 0 }),
                buildParticipantPayload({
                  id: PARTICIPANT_2_ID,
                  userId: GUEST_USER_ID,
                  displayName: "Hanako",
                  seatOrder: 1,
                }),
              ],
              rounds: [
                {
                  gameType: "blackjack",
                  roundNo: 2,
                  chipDeltas: { [PARTICIPANT_1_ID]: -50, [PARTICIPANT_2_ID]: 50 },
                },
                {
                  gameType: "chinchiro",
                  roundNo: 1,
                  chipDeltas: { [PARTICIPANT_1_ID]: 200, [PARTICIPANT_2_ID]: -200 },
                },
              ],
            },
            {
              session: buildSessionPayload({
                id: LOCAL_SESSION_ID,
                mode: "local",
                inviteCode: null,
                settings: {
                  gameType: "chinchiro",
                  replay: [{ gameType: "chinchiro", deltas: [300, -300] }],
                },
              }),
              participants: [
                buildParticipantPayload({
                  id: PARTICIPANT_1_ID,
                  sessionId: LOCAL_SESSION_ID,
                  seatOrder: 0,
                }),
                buildParticipantPayload({
                  id: PARTICIPANT_2_ID,
                  sessionId: LOCAL_SESSION_ID,
                  userId: null,
                  displayName: "ゲスト",
                  seatOrder: 1,
                }),
              ],
              rounds: [],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const repo = buildRepo(mockFetch);
    const history = await repo.listUserSessionHistory(HOST_USER_ID);

    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/sessions/history", {
      method: "GET",
      headers: {
        Authorization: "Bearer test-jwt",
        Accept: "application/json",
      },
    });
    expect(history).toHaveLength(2);
    expect(history[0]?.rounds).toEqual([
      { gameType: "chinchiro", deltas: [200, -200] },
      { gameType: "blackjack", deltas: [-50, 50] },
    ]);
    expect(history[1]?.rounds).toEqual([{ gameType: "chinchiro", deltas: [300, -300] }]);
  });

  it("skips corrupted session/participant rows and clears rounds only for corrupted online sessions", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            { session: { id: "not-a-uuid" }, participants: [], rounds: [] },
            {
              session: buildSessionPayload({ id: CORRUPTED_ROUNDS_SESSION_ID, mode: "online" }),
              participants: [
                buildParticipantPayload({ sessionId: CORRUPTED_ROUNDS_SESSION_ID }),
                { id: "bad-participant" },
              ],
              rounds: [
                {
                  gameType: "unknown_future_game",
                  roundNo: 1,
                  chipDeltas: { [PARTICIPANT_1_ID]: 100 },
                },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const history = await buildRepo(mockFetch).listUserSessionHistory(HOST_USER_ID, { limit: 10 });
    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/sessions/history?limit=10", {
      method: "GET",
      headers: {
        Authorization: "Bearer test-jwt",
        Accept: "application/json",
      },
    });
    expect(history).toHaveLength(1);
    expect(history[0]?.session.id).toBe(CORRUPTED_ROUNDS_SESSION_ID);
    expect(history[0]?.participants).toHaveLength(1);
    expect(history[0]?.rounds).toEqual([]);
  });

  it("rejects invalid limits locally and malformed top-level history response via Zod", async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const repo = buildRepo(mockFetch);

    for (const limit of [0, 51, 1.5]) {
      await expect(repo.listUserSessionHistory(HOST_USER_ID, { limit })).rejects.toThrow(
        "limitは1〜50の整数で指定してください",
      );
    }
    expect(mockFetch).not.toHaveBeenCalled();

    const malformedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ wrongKey: [] }), { status: 200 }));
    await expect(buildRepo(malformedFetch).listUserSessionHistory()).rejects.toThrow();
  });
});
