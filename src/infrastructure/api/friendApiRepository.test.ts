import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "@/infrastructure/api/apiClient";
import { createFriendApiRepository } from "@/infrastructure/api/friendApiRepository";

const FRIENDSHIP_ID_1 = "11111111-1111-4111-8111-111111111111";
const FRIENDSHIP_ID_2 = "22222222-2222-4222-8222-222222222222";
const PEER_USER_ID_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PEER_USER_ID_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function buildRepo(mockFetch: typeof fetch) {
  const client = createApiClient({
    apiBaseUrl: "https://api.example.com",
    getToken: async () => "test-jwt",
    fetcher: mockFetch,
  });
  return createFriendApiRepository(client);
}

describe("createFriendApiRepository", () => {
  it("lists friends from GET /friends and validates items via Zod", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          friends: [
            {
              friendshipId: FRIENDSHIP_ID_1,
              peerUserId: PEER_USER_ID_1,
              displayName: "花子",
              friendCode: "HANA2345",
              status: "accepted",
              direction: "accepted",
            },
            {
              friendshipId: FRIENDSHIP_ID_2,
              peerUserId: PEER_USER_ID_2,
              displayName: "太郎",
              friendCode: "TARO6789",
              status: "pending",
              direction: "incoming",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const repo = buildRepo(mockFetch);
    const items = await repo.listFriends("ignored-current-user-id");

    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/friends", {
      method: "GET",
      headers: {
        Authorization: "Bearer test-jwt",
        Accept: "application/json",
      },
    });
    expect(items).toEqual([
      {
        friendshipId: FRIENDSHIP_ID_1,
        peerUserId: PEER_USER_ID_1,
        displayName: "花子",
        friendCode: "HANA2345",
        status: "accepted",
        direction: "accepted",
      },
      {
        friendshipId: FRIENDSHIP_ID_2,
        peerUserId: PEER_USER_ID_2,
        displayName: "太郎",
        friendCode: "TARO6789",
        status: "pending",
        direction: "incoming",
      },
    ]);
  });

  it("rejects malformed GET /friends payloads via Zod", async () => {
    const invalidPayloads = [
      {},
      {
        friends: [
          {
            friendshipId: "not-a-uuid",
            peerUserId: PEER_USER_ID_1,
            displayName: "花子",
            friendCode: "HANA2345",
            status: "accepted",
            direction: "accepted",
          },
        ],
      },
      {
        friends: [
          {
            friendshipId: FRIENDSHIP_ID_1,
            peerUserId: PEER_USER_ID_1,
            displayName: "花子",
            status: "pending",
            direction: "unknown_dir",
          },
        ],
      },
    ];

    for (const payload of invalidPayloads) {
      const mockFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
      const repo = buildRepo(mockFetch);
      await expect(repo.listFriends()).rejects.toThrow();
    }
  });

  it("normalizes friendCode and sends POST /friends/requests", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ friendshipId: FRIENDSHIP_ID_1 }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );

    const repo = buildRepo(mockFetch);
    await expect(repo.sendRequestByCode("  abcd2345  ")).resolves.toBeUndefined();

    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/friends/requests", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-jwt",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ friendCode: "ABCD2345" }),
    });
  });

  it("rejects short friendCode locally without calling fetch", async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const repo = buildRepo(mockFetch);

    await expect(repo.sendRequestByCode(" ab ")).rejects.toThrow(
      "フレンドコードを入力してください",
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("surfaces cannot_add_self, friend_code_not_found, and malformed send response errors", async () => {
    const selfFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "cannot_add_self",
          message: "自分自身にはフレンド申請できません",
        }),
        { status: 400 },
      ),
    );
    await expect(buildRepo(selfFetch).sendRequestByCode("MYCODE12")).rejects.toThrow(
      "自分自身にはフレンド申請できません",
    );

    const notFoundFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "friend_code_not_found",
          message: "該当するフレンドコードが見つかりませんでした",
        }),
        { status: 404 },
      ),
    );
    await expect(buildRepo(notFoundFetch).sendRequestByCode("UNKNOWN1")).rejects.toThrow(
      "該当するフレンドコードが見つかりませんでした",
    );

    const badPayloadFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ friendshipId: "invalid" }), { status: 201 }),
      );
    await expect(buildRepo(badPayloadFetch).sendRequestByCode("VALID123")).rejects.toThrow();
  });

  it("sends POST /friends/{id}/accept and validates status", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ status: "accepted" }), { status: 200 }));
    const repo = buildRepo(mockFetch);

    await expect(repo.acceptRequest(FRIENDSHIP_ID_1)).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledWith(
      `https://api.example.com/friends/${FRIENDSHIP_ID_1}/accept`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer test-jwt",
          Accept: "application/json",
        },
      },
    );

    await expect(repo.acceptRequest("   ")).rejects.toThrow("フレンド申請IDの形式が不正です");

    const badStatusFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ status: "pending" }), { status: 200 }));
    await expect(buildRepo(badStatusFetch).acceptRequest(FRIENDSHIP_ID_1)).rejects.toThrow();
  });

  it("sends DELETE /friends/{id}, validates status, and propagates HTTP errors", async () => {
    const okFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ status: "deleted" }), { status: 200 }));
    const repo = buildRepo(okFetch);

    await expect(repo.removeFriendship(FRIENDSHIP_ID_2)).resolves.toBeUndefined();
    expect(okFetch).toHaveBeenCalledWith(`https://api.example.com/friends/${FRIENDSHIP_ID_2}`, {
      method: "DELETE",
      headers: {
        Authorization: "Bearer test-jwt",
        Accept: "application/json",
      },
    });

    await expect(repo.removeFriendship("")).rejects.toThrow("フレンド申請IDの形式が不正です");

    const forbiddenFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: "forbidden", message: "アクセス権限がありません" }), {
        status: 403,
      }),
    );
    await expect(buildRepo(forbiddenFetch).removeFriendship(FRIENDSHIP_ID_2)).rejects.toThrow(
      "アクセス権限がありません",
    );

    const badResponseFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ status: "accepted" }), { status: 200 }));
    await expect(buildRepo(badResponseFetch).removeFriendship(FRIENDSHIP_ID_2)).rejects.toThrow();
  });
});
