import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "@/infrastructure/api/apiClient";
import { getApiBaseUrl, getWsBaseUrl } from "@/infrastructure/api/config";

describe("api/config URL helpers", () => {
  const originalApiUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalWsUrl = process.env.EXPO_PUBLIC_WS_BASE_URL;

  afterEach(() => {
    if (originalApiUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_BASE_URL;
    } else {
      process.env.EXPO_PUBLIC_API_BASE_URL = originalApiUrl;
    }
    if (originalWsUrl === undefined) {
      delete process.env.EXPO_PUBLIC_WS_BASE_URL;
    } else {
      process.env.EXPO_PUBLIC_WS_BASE_URL = originalWsUrl;
    }
  });

  it("trims and strips trailing slashes in getWsBaseUrl and getApiBaseUrl", () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "  https://api.example.com///  ";
    process.env.EXPO_PUBLIC_WS_BASE_URL = "  wss://ws.example.com/dev///  ";

    expect(getApiBaseUrl()).toBe("https://api.example.com");
    expect(getWsBaseUrl()).toBe("wss://ws.example.com/dev");
  });

  it("returns null when EXPO_PUBLIC_WS_BASE_URL is unset, blank, or slashes only", () => {
    delete process.env.EXPO_PUBLIC_WS_BASE_URL;
    expect(getWsBaseUrl()).toBeNull();

    process.env.EXPO_PUBLIC_WS_BASE_URL = "   ";
    expect(getWsBaseUrl()).toBeNull();

    process.env.EXPO_PUBLIC_WS_BASE_URL = "///";
    expect(getWsBaseUrl()).toBeNull();
  });
});

describe("createApiClient", () => {
  it("throws when apiBaseUrl is blank or slashes only", () => {
    expect(() =>
      createApiClient({
        apiBaseUrl: "   ",
        getToken: async () => "jwt-token-123",
      }),
    ).toThrow("APIベースURLが設定されていません");

    expect(() =>
      createApiClient({
        apiBaseUrl: "///",
        getToken: async () => "jwt-token-123",
      }),
    ).toThrow("APIベースURLが設定されていません");
  });

  it("sends GET, POST, PATCH, and DELETE with Bearer token and expected headers", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: "get" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: "post" }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: "patch" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: "delete" }), { status: 200 }));

    const client = createApiClient({
      apiBaseUrl: "https://api.example.com///",
      getToken: async () => "jwt-token-123",
      fetcher: mockFetch,
    });

    await expect(client.get("/friends")).resolves.toEqual({ ok: "get" });
    await expect(client.post("friends/requests", { friendCode: "ABCD" })).resolves.toEqual({
      ok: "post",
    });
    await expect(client.patch("/rooms/room-1", { status: "playing" })).resolves.toEqual({
      ok: "patch",
    });
    await expect(client.delete("/friends/f-1")).resolves.toEqual({ ok: "delete" });

    expect(mockFetch).toHaveBeenNthCalledWith(1, "https://api.example.com/friends", {
      method: "GET",
      headers: {
        Authorization: "Bearer jwt-token-123",
        Accept: "application/json",
      },
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, "https://api.example.com/friends/requests", {
      method: "POST",
      headers: {
        Authorization: "Bearer jwt-token-123",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ friendCode: "ABCD" }),
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, "https://api.example.com/rooms/room-1", {
      method: "PATCH",
      headers: {
        Authorization: "Bearer jwt-token-123",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "playing" }),
    });
    expect(mockFetch).toHaveBeenNthCalledWith(4, "https://api.example.com/friends/f-1", {
      method: "DELETE",
      headers: {
        Authorization: "Bearer jwt-token-123",
        Accept: "application/json",
      },
    });
  });

  it("omits Content-Type and body on bodyless POST and handles 204 No Content", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const client = createApiClient({
      apiBaseUrl: "https://api.example.com",
      getToken: async () => "jwt-token-123",
      fetcher: mockFetch,
    });

    await expect(client.post("/friends/f-1/accept")).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/friends/f-1/accept", {
      method: "POST",
      headers: {
        Authorization: "Bearer jwt-token-123",
        Accept: "application/json",
      },
    });
  });

  it("throws 401 ApiError without calling fetch when token is null, blank, or getToken rejects", async () => {
    const tokenProviders: (() => Promise<string | null>)[] = [
      async () => null,
      async () => "   ",
      async () => {
        throw new Error("clerk session expired");
      },
    ];

    for (const getToken of tokenProviders) {
      const mockFetch = vi.fn<typeof fetch>();
      const client = createApiClient({
        apiBaseUrl: "https://api.example.com",
        getToken,
        fetcher: mockFetch,
      });

      await expect(client.get("/friends")).rejects.toMatchObject({
        name: "ApiError",
        status: 401,
        code: "unauthorized",
      });
      expect(mockFetch).not.toHaveBeenCalled();
    }
  });

  it("maps 401, 403, 404, 409, 500, domain codes, and prototype keys safely", async () => {
    const cases = [
      {
        status: 401,
        body: JSON.stringify({ error: "unauthorized", message: "認証が必要です" }),
        expectedMessage: "認証トークンが無効または期限切れです (401)",
        expectedCode: "unauthorized",
      },
      {
        status: 400,
        body: JSON.stringify({ error: "cannot_add_self", message: "" }),
        expectedMessage: "自分自身にはフレンド申請できません",
        expectedCode: "cannot_add_self",
      },
      {
        status: 404,
        body: JSON.stringify({ error: "friend_code_not_found", message: "not found" }),
        expectedMessage: "該当するフレンドコードが見つかりませんでした",
        expectedCode: "friend_code_not_found",
      },
      {
        status: 400,
        body: JSON.stringify({
          error: "validation_error",
          message: "招待コードを入力してください",
        }),
        expectedMessage: "招待コードを入力してください",
        expectedCode: "validation_error",
      },
      {
        status: 400,
        body: JSON.stringify({ error: "toString", message: "   " }),
        expectedMessage: "リクエストに失敗しました (400)",
        expectedCode: "toString",
      },
      {
        status: 403,
        body: "<html><body>Forbidden</body></html>",
        expectedMessage: "この操作を行う権限がありません (403)",
        expectedCode: null,
      },
      {
        status: 404,
        body: "Not Found",
        expectedMessage: "対象が見つかりませんでした (404)",
        expectedCode: null,
      },
      {
        status: 409,
        body: "Conflict",
        expectedMessage: "競合が発生しました。最新状態を確認してください (409)",
        expectedCode: null,
      },
      {
        status: 409,
        body: JSON.stringify({ error: "session_finished", message: "finished" }),
        expectedMessage: "終了済みのルームでは操作できません",
        expectedCode: "session_finished",
      },
      {
        status: 409,
        body: JSON.stringify({ error: "invite_code_in_use", message: "" }),
        expectedMessage: "その合言葉は現在使用中です。別の合言葉を入力してください",
        expectedCode: "invite_code_in_use",
      },
      {
        status: 500,
        body: JSON.stringify({ message: "Internal Server Error" }),
        expectedMessage: "サーバーエラーが発生しました (500)",
        expectedCode: null,
      },
    ];

    for (const testCase of cases) {
      const mockFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(testCase.body, { status: testCase.status }));
      const client = createApiClient({
        apiBaseUrl: "https://api.example.com",
        getToken: async () => "jwt-token-123",
        fetcher: mockFetch,
      });

      const err = await client.get("/test").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({
        message: testCase.expectedMessage,
        status: testCase.status,
        code: testCase.expectedCode,
      });
    }
  });

  it("wraps network fetch rejection and non-JSON gateway errors into Japanese ApiErrors", async () => {
    const offlineFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Network failed"));
    const offlineClient = createApiClient({
      apiBaseUrl: "https://api.example.com",
      getToken: async () => "jwt-token-123",
      fetcher: offlineFetch,
    });

    await expect(offlineClient.get("/rooms/1")).rejects.toMatchObject({
      name: "ApiError",
      status: 0,
      code: "network_error",
      message: "通信に失敗しました。ネットワーク接続を確認してください",
    });
    await expect(
      offlineClient.get("/rooms/1", { fallbackErrorMessage: "ルーム情報の取得に失敗しました" }),
    ).rejects.toMatchObject({
      status: 0,
      code: "network_error",
      message: "ルーム情報の取得に失敗しました (通信エラー)",
    });

    const gatewayFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("Bad Gateway", { status: 502 }));
    const gatewayClient = createApiClient({
      apiBaseUrl: "https://api.example.com",
      getToken: async () => "jwt-token-123",
      fetcher: gatewayFetch,
    });

    await expect(
      gatewayClient.get("/rooms/1", { fallbackErrorMessage: "ルーム情報の取得に失敗しました" }),
    ).rejects.toThrow("ルーム情報の取得に失敗しました (502)");
  });

  it("throws ApiError when 200 OK response contains invalid JSON", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("{broken-json", { status: 200 }));
    const client = createApiClient({
      apiBaseUrl: "https://api.example.com",
      getToken: async () => "jwt-token-123",
      fetcher: mockFetch,
    });

    await expect(client.get("/friends")).rejects.toMatchObject({
      name: "ApiError",
      status: 200,
      code: "invalid_response",
    });
  });
});
