import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setApiTokenProvider } from "@/infrastructure/api/authTokenProvider";
import { supabaseSessionRepository } from "@/infrastructure/db/sessionRepository";

const getSupabaseClientMock = vi.fn();

vi.mock("expo-crypto", () => ({
  getRandomValues: (arr: Uint8Array) => arr.fill(0),
}));

vi.mock("@/infrastructure/supabase/client", () => ({
  getSupabaseClient: () => getSupabaseClientMock(),
}));

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const HOST_USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PARTICIPANT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PARTICIPANT_ID_2 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const API_SESSION_PAYLOAD = {
  id: SESSION_ID,
  mode: "online" as const,
  status: "playing" as const,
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
  createdAt: "2026-12-27T00:00:00Z",
  endedAt: null,
};

const API_PARTICIPANT_PAYLOAD = {
  id: PARTICIPANT_ID,
  sessionId: SESSION_ID,
  userId: HOST_USER_ID,
  displayName: "ホスト",
  seatOrder: 0,
  initialChips: 1000,
  addedChips: 500,
  currentChips: 1500,
};

const BASE_SETTINGS = {
  gameType: "chinchiro" as const,
  initialChips: 1000,
  baseBet: 100,
  maxRolls: 3,
  allowVita: false,
  vitaTriggerRate: 0,
  presentationFrequency: "normal" as const,
  chipTheme: "classic" as const,
};

const LINEUP = {
  roundNo: 1,
  cycleNo: 1,
  gameType: "chinchiro" as const,
  parentId: PARTICIPANT_ID,
  childIds: [PARTICIPANT_ID_2],
  baseBet: 100,
};

const HOST_USER = {
  id: HOST_USER_ID,
  authProvider: "clerk" as const,
  authSubject: "user_clerk_1",
  displayName: "ホスト",
  friendCode: "HOST1234",
  avatarUrl: null,
  createdAt: "2026-12-27T00:00:00Z",
};

const ORIGINAL_ENV = {
  api: process.env.EXPO_PUBLIC_API_BASE_URL,
  clerk: process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY,
};

function restoreEnv(): void {
  if (ORIGINAL_ENV.api === undefined) {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  } else {
    process.env.EXPO_PUBLIC_API_BASE_URL = ORIGINAL_ENV.api;
  }
  if (ORIGINAL_ENV.clerk === undefined) {
    delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  } else {
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = ORIGINAL_ENV.clerk;
  }
}

describe("supabaseSessionRepository routing", () => {
  beforeEach(() => {
    getSupabaseClientMock.mockReset();
    setApiTokenProvider(null);
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setApiTokenProvider(null);
    restoreEnv();
  });

  it("delegates all 13 session methods to Go API without calling Supabase when AWS/Clerk is configured", async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid";
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
    setApiTokenProvider(async () => "clerk-jwt");

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(API_SESSION_PAYLOAD))
      .mockResolvedValueOnce(Response.json({ sessionId: SESSION_ID }))
      .mockResolvedValueOnce(
        Response.json({
          session: API_SESSION_PAYLOAD,
          participants: [API_PARTICIPANT_PAYLOAD],
          roundCount: 0,
          lastRound: null,
        }),
      )
      .mockResolvedValueOnce(Response.json(API_SESSION_PAYLOAD))
      .mockResolvedValueOnce(Response.json(API_SESSION_PAYLOAD))
      .mockResolvedValueOnce(Response.json(API_SESSION_PAYLOAD))
      .mockResolvedValueOnce(Response.json(API_SESSION_PAYLOAD))
      .mockResolvedValueOnce(Response.json(API_SESSION_PAYLOAD))
      .mockResolvedValueOnce(Response.json(API_SESSION_PAYLOAD))
      .mockResolvedValueOnce(Response.json({ roundNo: 1, applied: true }))
      .mockResolvedValueOnce(Response.json(API_PARTICIPANT_PAYLOAD))
      .mockResolvedValueOnce(Response.json({ sessionId: SESSION_ID }))
      .mockResolvedValueOnce(Response.json({ items: [] }));

    vi.stubGlobal("fetch", fetchMock);

    await supabaseSessionRepository.createOnlineRoom({
      hostUser: HOST_USER,
      initialChips: 1000,
      baseBet: 100,
    });
    await expect(supabaseSessionRepository.joinRoomByInviteCode("abc234")).resolves.toBe(
      SESSION_ID,
    );
    await expect(supabaseSessionRepository.loadRoomSnapshot(SESSION_ID)).resolves.toMatchObject({
      roundCount: 0,
    });
    await supabaseSessionRepository.updateSessionStatus(SESSION_ID, "playing");
    await supabaseSessionRepository.startOnlineSessionWithLineup(SESSION_ID, BASE_SETTINGS, LINEUP);
    await supabaseSessionRepository.updateSessionActiveLineup(
      SESSION_ID,
      { ...BASE_SETTINGS, shortageSpectatorIds: [PARTICIPANT_ID_2] },
      LINEUP,
    );
    await supabaseSessionRepository.updateSessionShortageSpectators(SESSION_ID, BASE_SETTINGS, [
      PARTICIPANT_ID_2,
    ]);
    await supabaseSessionRepository.updateSessionGameType(SESSION_ID, BASE_SETTINGS, "blackjack");
    await supabaseSessionRepository.updateSessionChinchiroRates(SESSION_ID, BASE_SETTINGS, {
      mode: "default",
    });
    await supabaseSessionRepository.recordOnlineRound({
      sessionId: SESSION_ID,
      gameType: "chinchiro",
      cycleNo: 1,
      roundNo: 1,
      parentParticipantId: PARTICIPANT_ID,
      chipDeltas: { [PARTICIPANT_ID]: 100, [PARTICIPANT_ID_2]: -100 },
    });
    await supabaseSessionRepository.addChipsToParticipant({
      sessionId: SESSION_ID,
      participantId: PARTICIPANT_ID,
      amount: 500,
    });
    await expect(
      supabaseSessionRepository.saveLocalSessionHistory({
        hostUser: HOST_USER,
        settings: {},
        participants: [
          {
            displayName: "ホスト",
            seatOrder: 0,
            initialChips: 1000,
            addedChips: 0,
            currentChips: 1200,
          },
        ],
      }),
    ).resolves.toBe(SESSION_ID);
    await expect(supabaseSessionRepository.listUserSessionHistory(HOST_USER_ID)).resolves.toEqual(
      [],
    );

    expect(getSupabaseClientMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(13);
    expect(fetchMock.mock.calls.map((call) => [call[1]?.method, call[0]])).toEqual([
      ["POST", "https://api.example.invalid/rooms"],
      ["POST", "https://api.example.invalid/rooms/join"],
      ["GET", `https://api.example.invalid/rooms/${SESSION_ID}`],
      ["PATCH", `https://api.example.invalid/rooms/${SESSION_ID}`],
      ["PATCH", `https://api.example.invalid/rooms/${SESSION_ID}`],
      ["PATCH", `https://api.example.invalid/rooms/${SESSION_ID}`],
      ["PATCH", `https://api.example.invalid/rooms/${SESSION_ID}`],
      ["PATCH", `https://api.example.invalid/rooms/${SESSION_ID}`],
      ["PATCH", `https://api.example.invalid/rooms/${SESSION_ID}`],
      ["POST", `https://api.example.invalid/rooms/${SESSION_ID}/rounds`],
      [
        "POST",
        `https://api.example.invalid/rooms/${SESSION_ID}/participants/${PARTICIPANT_ID}/chips`,
      ],
      ["POST", "https://api.example.invalid/sessions/local"],
      ["GET", "https://api.example.invalid/sessions/history"],
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[5]?.[1]?.body))).toEqual({
      activeRoundLineup: LINEUP,
      shortageSpectatorIds: [PARTICIPANT_ID_2],
    });
    expect(JSON.parse(String(fetchMock.mock.calls[10]?.[1]?.body))).toEqual({ amount: 500 });
  });

  it("rejects addChipsToParticipant when AWS/Clerk is configured with blank sessionId", async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid";
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
    setApiTokenProvider(async () => "clerk-jwt");

    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      supabaseSessionRepository.addChipsToParticipant({
        sessionId: "   ",
        participantId: PARTICIPANT_ID,
        amount: 500,
      }),
    ).rejects.toThrow("セッションIDの形式が不正です");

    expect(getSupabaseClientMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses Supabase client when AWS/Clerk is not configured or only partially configured", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const rpcMock = vi.fn().mockResolvedValue({ data: SESSION_ID, error: null });
    getSupabaseClientMock.mockReturnValue({ rpc: rpcMock });

    await expect(supabaseSessionRepository.joinRoomByInviteCode("abc234")).resolves.toBe(
      SESSION_ID,
    );

    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid";
    await expect(supabaseSessionRepository.joinRoomByInviteCode("abc234")).resolves.toBe(
      SESSION_ID,
    );

    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
    await expect(supabaseSessionRepository.joinRoomByInviteCode("abc234")).resolves.toBe(
      SESSION_ID,
    );

    expect(getSupabaseClientMock).toHaveBeenCalledTimes(3);
    expect(rpcMock).toHaveBeenCalledWith("join_session_by_invite_code", {
      p_invite_code: "ABC234",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("propagates Go API errors without falling back to Supabase when AWS/Clerk is configured", async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid";
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
    setApiTokenProvider(async () => "clerk-jwt");

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 500 })),
    );

    await expect(supabaseSessionRepository.loadRoomSnapshot(SESSION_ID)).rejects.toThrow("500");
    expect(getSupabaseClientMock).not.toHaveBeenCalled();
  });
});
