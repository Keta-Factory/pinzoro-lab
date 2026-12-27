import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setApiTokenProvider } from "@/infrastructure/api/authTokenProvider";
import { supabaseFriendRepository } from "@/infrastructure/db/friendRepository";

const getSupabaseClientMock = vi.fn();

vi.mock("@/infrastructure/supabase/client", () => ({
  getSupabaseClient: () => getSupabaseClientMock(),
}));

const FRIENDSHIP_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PEER_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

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

describe("supabaseFriendRepository routing", () => {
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

  it("delegates all friend operations to Go API without calling Supabase when AWS/Clerk is configured", async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid/";
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
    setApiTokenProvider(async () => "clerk-jwt");

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          friends: [
            {
              friendshipId: FRIENDSHIP_ID,
              peerUserId: PEER_USER_ID,
              displayName: "花子",
              friendCode: "HANA1234",
              status: "accepted",
              direction: "accepted",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ friendshipId: FRIENDSHIP_ID }))
      .mockResolvedValueOnce(Response.json({ status: "accepted" }))
      .mockResolvedValueOnce(Response.json({ status: "deleted" }));

    vi.stubGlobal("fetch", fetchMock);

    const friends = await supabaseFriendRepository.listFriends(USER_ID);
    expect(friends).toEqual([
      {
        friendshipId: FRIENDSHIP_ID,
        peerUserId: PEER_USER_ID,
        displayName: "花子",
        friendCode: "HANA1234",
        status: "accepted",
        direction: "accepted",
      },
    ]);

    await supabaseFriendRepository.sendRequestByCode("hana1234");
    await supabaseFriendRepository.acceptRequest(FRIENDSHIP_ID);
    await supabaseFriendRepository.removeFriendship(FRIENDSHIP_ID);

    expect(getSupabaseClientMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.example.invalid/friends");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      headers: { Authorization: "Bearer clerk-jwt", Accept: "application/json" },
    });
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://api.example.invalid/friends/requests");
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `https://api.example.invalid/friends/${FRIENDSHIP_ID}/accept`,
    );
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      `https://api.example.invalid/friends/${FRIENDSHIP_ID}`,
    );
  });

  it("falls back to Supabase client when AWS/Clerk is not configured", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const orderMock = vi.fn().mockResolvedValue({ data: [], error: null });
    const orMock = vi.fn().mockReturnValue({ order: orderMock });
    const selectMock = vi.fn().mockReturnValue({ or: orMock });
    const rpcMock = vi.fn().mockResolvedValue({ error: null });
    const eqUpdateMock = vi.fn().mockResolvedValue({ error: null });
    const updateMock = vi.fn().mockReturnValue({ eq: eqUpdateMock });
    const eqDeleteMock = vi.fn().mockResolvedValue({ error: null });
    const deleteMock = vi.fn().mockReturnValue({ eq: eqDeleteMock });

    getSupabaseClientMock.mockReturnValue({
      from: vi.fn().mockReturnValue({
        select: selectMock,
        update: updateMock,
        delete: deleteMock,
      }),
      rpc: rpcMock,
    });

    await expect(supabaseFriendRepository.listFriends(USER_ID)).resolves.toEqual([]);
    await supabaseFriendRepository.sendRequestByCode("ABCD");
    await supabaseFriendRepository.acceptRequest(FRIENDSHIP_ID);
    await supabaseFriendRepository.removeFriendship(FRIENDSHIP_ID);

    expect(getSupabaseClientMock).toHaveBeenCalledTimes(4);
    expect(rpcMock).toHaveBeenCalledWith("send_friend_request_by_code", { p_friend_code: "ABCD" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to Supabase when only one of API URL or Clerk key is configured", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const orderMock = vi.fn().mockResolvedValue({ data: [], error: null });
    getSupabaseClientMock.mockReturnValue({
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          or: vi.fn().mockReturnValue({ order: orderMock }),
        }),
      }),
    });

    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid";
    await expect(supabaseFriendRepository.listFriends(USER_ID)).resolves.toEqual([]);

    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
    await expect(supabaseFriendRepository.listFriends(USER_ID)).resolves.toEqual([]);

    expect(getSupabaseClientMock).toHaveBeenCalledTimes(2);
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

    await expect(supabaseFriendRepository.listFriends(USER_ID)).rejects.toThrow("500");
    expect(getSupabaseClientMock).not.toHaveBeenCalled();
  });
});
