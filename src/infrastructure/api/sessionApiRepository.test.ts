import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "@/infrastructure/api/apiClient";
import { createSessionApiRepository } from "@/infrastructure/api/sessionApiRepository";
import { parseSessionSettings } from "@/infrastructure/db/sessionSettings.schema";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const HOST_USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GUEST_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PARTICIPANT_1_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PARTICIPANT_2_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function buildSessionPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION_ID,
    mode: "online",
    status: "waiting",
    inviteCode: "ABC234",
    hostUserId: HOST_USER_ID,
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
    },
    createdAt: "2026-12-27T05:00:00Z",
    endedAt: null,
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

describe("createSessionApiRepository - room lifecycle", () => {
  it("creates an online room via POST /rooms and parses SessionRecord", async () => {
    const customRates = {
      mode: "custom" as const,
      rates: { arashi: 5, pinzoro: 5, hifumi: 5, shigoro: 5 },
    };
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify(
          buildSessionPayload({
            settings: {
              gameType: "chinchiro",
              initialChips: 2000,
              baseBet: 200,
              presentationFrequency: "high",
              chinchiroRates: customRates,
            },
          }),
        ),
        { status: 201 },
      ),
    );

    const repo = buildRepo(mockFetch);
    const created = await repo.createOnlineRoom({
      hostUser: {
        id: HOST_USER_ID,
        authProvider: "clerk",
        authSubject: "user_1",
        displayName: "Keita",
        friendCode: "ABCD2345",
        avatarUrl: null,
        createdAt: "2026-12-27T00:00:00Z",
      },
      gameType: "chinchiro",
      initialChips: 2000,
      baseBet: 200,
      presentationFrequency: "high",
      chinchiroRates: customRates,
    });

    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/rooms", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-jwt",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        initialChips: 2000,
        baseBet: 200,
        gameType: "chinchiro",
        presentationFrequency: "high",
        chinchiroRates: customRates,
      }),
    });
    expect(created.id).toBe(SESSION_ID);
    expect(created.settings.initialChips).toBe(2000);
    expect(created.settings.chinchiroRates).toEqual(customRates);
  });

  it("sends normalized custom inviteCode in POST /rooms, omits blank inviteCode, and handles 409 invite_code_in_use", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildSessionPayload({ inviteCode: "NOMI" })), { status: 201 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildSessionPayload({ inviteCode: "ABC234" })), {
          status: 201,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "invite_code_in_use",
            message: "その合言葉は現在使用中です。別の合言葉を入力してください",
          }),
          { status: 409 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "validation_error",
            message: "合言葉は3〜12文字の半角英数字で入力してください",
          }),
          { status: 400 },
        ),
      );

    const repo = buildRepo(mockFetch);

    const withCustom = await repo.createOnlineRoom({
      initialChips: 1000,
      baseBet: 100,
      inviteCode: "  nomi ",
    });
    expect(withCustom.inviteCode).toBe("NOMI");
    expect(JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body))).toEqual({
      initialChips: 1000,
      baseBet: 100,
      inviteCode: "NOMI",
    });

    await repo.createOnlineRoom({
      initialChips: 1000,
      baseBet: 100,
      inviteCode: "   ",
    });
    expect(JSON.parse(String(mockFetch.mock.calls[1]?.[1]?.body))).toEqual({
      initialChips: 1000,
      baseBet: 100,
    });

    await expect(
      repo.createOnlineRoom({
        initialChips: 1000,
        baseBet: 100,
        inviteCode: "1111",
      }),
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 409,
      code: "invite_code_in_use",
      message: "その合言葉は現在使用中です。別の合言葉を入力してください",
    });

    await expect(
      repo.createOnlineRoom({
        initialChips: 1000,
        baseBet: 100,
        inviteCode: "12",
      }),
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      code: "validation_error",
      message: "合言葉は3〜12文字の半角英数字で入力してください",
    });
  });

  it("joins a room via POST /rooms/join and rejects empty invite code locally", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ sessionId: SESSION_ID }), { status: 200 }));
    const repo = buildRepo(mockFetch);

    await expect(repo.joinRoomByInviteCode("  abc234 ")).resolves.toBe(SESSION_ID);
    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/rooms/join", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-jwt",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ inviteCode: "ABC234" }),
    });

    await expect(repo.joinRoomByInviteCode("   ")).rejects.toThrow("招待コードを入力してください");
  });

  it("loads room snapshot via GET /rooms/{sessionId} with lastRound and null lastRound", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            session: buildSessionPayload({ status: "playing" }),
            participants: [
              buildParticipantPayload(),
              buildParticipantPayload({
                id: PARTICIPANT_2_ID,
                userId: GUEST_USER_ID,
                displayName: "Hanako",
                seatOrder: 1,
              }),
            ],
            roundCount: 2,
            lastRound: {
              roundNo: 2,
              cycleNo: 1,
              parentParticipantId: PARTICIPANT_1_ID,
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            session: buildSessionPayload(),
            participants: [buildParticipantPayload()],
            roundCount: 0,
            lastRound: null,
          }),
          { status: 200 },
        ),
      );

    const repo = buildRepo(mockFetch);
    const snap = await repo.loadRoomSnapshot(SESSION_ID);
    expect(snap.session.status).toBe("playing");
    expect(snap.participants).toHaveLength(2);
    expect(snap.roundCount).toBe(2);
    expect(snap.lastRound).toEqual({
      roundNo: 2,
      cycleNo: 1,
      parentParticipantId: PARTICIPANT_1_ID,
    });

    const emptySnap = await repo.loadRoomSnapshot(SESSION_ID);
    expect(emptySnap.roundCount).toBe(0);
    expect(emptySnap.lastRound).toBeNull();
  });

  it("rejects malformed snapshot payloads via Zod", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          session: buildSessionPayload(),
          participants: [{ id: "not-a-uuid" }],
          roundCount: 0,
          lastRound: null,
        }),
        { status: 200 },
      ),
    );

    await expect(buildRepo(mockFetch).loadRoomSnapshot(SESSION_ID)).rejects.toThrow();
  });
});

describe("createSessionApiRepository - room updates, chips, and settlement", () => {
  it("sends PATCH /rooms/{sessionId} for all 6 update methods", async () => {
    const currentSettings = parseSessionSettings({});
    const lineup = {
      roundNo: 1,
      cycleNo: 1,
      gameType: "chinchiro" as const,
      parentId: PARTICIPANT_1_ID,
      childIds: [PARTICIPANT_2_ID],
      baseBet: 100,
    };
    const customRates = {
      mode: "custom" as const,
      rates: { arashi: 10, pinzoro: 10, hifumi: 10, shigoro: 10 },
    };

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () => new Response(JSON.stringify(buildSessionPayload()), { status: 200 }),
      );
    const repo = buildRepo(mockFetch);

    await repo.updateSessionStatus(SESSION_ID, "finished");
    await repo.startOnlineSessionWithLineup(SESSION_ID, currentSettings, lineup);
    await repo.updateSessionActiveLineup(SESSION_ID, currentSettings, null);
    await repo.updateSessionShortageSpectators(SESSION_ID, currentSettings, [PARTICIPANT_2_ID]);
    await repo.updateSessionGameType(SESSION_ID, currentSettings, "blackjack");
    await repo.updateSessionChinchiroRates(SESSION_ID, currentSettings, customRates);

    const bodies = mockFetch.mock.calls.map((call) => JSON.parse(String(call[1]?.body)));
    expect(bodies).toEqual([
      { status: "finished" },
      { status: "playing", activeRoundLineup: lineup },
      { activeRoundLineup: null },
      { shortageSpectatorIds: [PARTICIPANT_2_ID] },
      { gameType: "blackjack", activeRoundLineup: null },
      { chinchiroRates: customRates },
    ]);

    for (const call of mockFetch.mock.calls) {
      expect(call[0]).toBe(`https://api.example.com/rooms/${SESSION_ID}`);
      expect(call[1]?.method).toBe("PATCH");
    }
  });

  it("includes shortageSpectatorIds in updateSessionActiveLineup PATCH payload when defined", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () => new Response(JSON.stringify(buildSessionPayload()), { status: 200 }),
      );
    const repo = buildRepo(mockFetch);
    const lineup = {
      roundNo: 2,
      cycleNo: 1,
      gameType: "chinchiro" as const,
      parentId: PARTICIPANT_1_ID,
      childIds: [PARTICIPANT_2_ID],
      baseBet: 100,
    };

    await repo.updateSessionActiveLineup(
      SESSION_ID,
      { ...parseSessionSettings({}), shortageSpectatorIds: [PARTICIPANT_2_ID] },
      lineup,
    );
    await repo.updateSessionActiveLineup(
      SESSION_ID,
      { ...parseSessionSettings({}), shortageSpectatorIds: [] },
      null,
    );

    const bodies = mockFetch.mock.calls.map((call) => JSON.parse(String(call[1]?.body)));
    expect(bodies).toEqual([
      { activeRoundLineup: lineup, shortageSpectatorIds: [PARTICIPANT_2_ID] },
      { activeRoundLineup: null, shortageSpectatorIds: [] },
    ]);
  });

  it("rejects invalid chinchiro rates asynchronously before calling PATCH", async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const repo = buildRepo(mockFetch);

    await expect(
      repo.updateSessionChinchiroRates(SESSION_ID, parseSessionSettings({}), {
        mode: "custom",
        rates: { arashi: 60, pinzoro: 50, hifumi: 0, shigoro: 0 },
      }),
    ).rejects.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("adds chips via POST /rooms/{sessionId}/participants/{participantId}/chips and validates inputs", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify(buildParticipantPayload({ addedChips: 500, currentChips: 1500 })),
          { status: 200 },
        ),
      );
    const repo = buildRepo(mockFetch);

    await expect(
      repo.addChipsToParticipant({
        sessionId: SESSION_ID,
        participantId: PARTICIPANT_1_ID,
        amount: 500,
      }),
    ).resolves.toBeUndefined();

    expect(mockFetch).toHaveBeenCalledWith(
      `https://api.example.com/rooms/${SESSION_ID}/participants/${PARTICIPANT_1_ID}/chips`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer test-jwt",
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ amount: 500 }),
      },
    );

    for (const amount of [0, -100, 12.5]) {
      await expect(
        repo.addChipsToParticipant({
          sessionId: SESSION_ID,
          participantId: PARTICIPANT_1_ID,
          amount,
        }),
      ).rejects.toThrow("追加チップは正の整数である必要があります");
    }

    await expect(
      repo.addChipsToParticipant({
        sessionId: "   ",
        participantId: PARTICIPANT_1_ID,
        amount: 100,
      }),
    ).rejects.toThrow("セッションIDの形式が不正です");
    await expect(
      repo.addChipsToParticipant({
        sessionId: SESSION_ID,
        participantId: "",
        amount: 100,
      }),
    ).rejects.toThrow("参加者IDの形式が不正です");
  });

  it("records online round via POST /rooms/{sessionId}/rounds for both 201 and idempotent 200", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ roundNo: 1, applied: true }), { status: 201 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ roundNo: 1, applied: false }), { status: 200 }),
      );
    const repo = buildRepo(mockFetch);

    const payload = {
      sessionId: SESSION_ID,
      gameType: "chinchiro" as const,
      cycleNo: 1,
      roundNo: 1,
      parentParticipantId: PARTICIPANT_1_ID,
      chipDeltas: {
        [PARTICIPANT_1_ID]: 200,
        [PARTICIPANT_2_ID]: -200,
      },
    };

    await expect(repo.recordOnlineRound(payload)).resolves.toBeUndefined();
    await expect(repo.recordOnlineRound(payload)).resolves.toBeUndefined();

    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      `https://api.example.com/rooms/${SESSION_ID}/rounds`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer test-jwt",
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          gameType: "chinchiro",
          cycleNo: 1,
          roundNo: 1,
          parentParticipantId: PARTICIPANT_1_ID,
          chipDeltas: payload.chipDeltas,
        }),
      },
    );
  });

  it("propagates 400/409 errors and rejects malformed round settlement responses", async () => {
    const conflictFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "session_finished",
          message: "終了済みのルームでは操作できません",
        }),
        { status: 409 },
      ),
    );
    await expect(
      buildRepo(conflictFetch).recordOnlineRound({
        sessionId: SESSION_ID,
        gameType: "chinchiro",
        cycleNo: 1,
        roundNo: 1,
        parentParticipantId: PARTICIPANT_1_ID,
        chipDeltas: { [PARTICIPANT_1_ID]: 100, [PARTICIPANT_2_ID]: -100 },
      }),
    ).rejects.toThrow("終了済みのルームでは操作できません");

    const malformedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ roundNo: 0 }), { status: 201 }));
    await expect(
      buildRepo(malformedFetch).recordOnlineRound({
        sessionId: SESSION_ID,
        gameType: "chinchiro",
        cycleNo: 1,
        roundNo: 1,
        parentParticipantId: PARTICIPANT_1_ID,
        chipDeltas: { [PARTICIPANT_1_ID]: 100, [PARTICIPANT_2_ID]: -100 },
      }),
    ).rejects.toThrow();
  });
});
