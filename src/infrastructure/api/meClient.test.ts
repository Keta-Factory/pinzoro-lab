import { describe, expect, it, vi } from "vitest";
import { fetchMe, updateMeDisplayName } from "@/infrastructure/api/meClient";

describe("fetchMe", () => {
  it("parses valid /me response into AppUserRecord", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "11111111-1111-4111-8111-111111111111",
          authProvider: "clerk",
          displayName: "Keita",
          friendCode: "ABCD2345",
          avatarUrl: "https://img.clerk.com/avatar.png",
          createdAt: "2026-12-27T05:00:00Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const user = await fetchMe({
      apiBaseUrl: "https://api.example.com/",
      token: "jwt-token-123",
      authSubject: "user_abc",
      fetcher: mockFetch,
    });

    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/me", {
      method: "GET",
      headers: {
        Authorization: "Bearer jwt-token-123",
        Accept: "application/json",
      },
    });
    expect(user).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      authProvider: "clerk",
      authSubject: "user_abc",
      displayName: "Keita",
      friendCode: "ABCD2345",
      avatarUrl: "https://img.clerk.com/avatar.png",
      createdAt: "2026-12-27T05:00:00Z",
    });
  });

  it("throws clear error on 401 unauthorized", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 }),
      );

    await expect(
      fetchMe({
        apiBaseUrl: "https://api.example.com",
        token: "bad-token",
        authSubject: "user_abc",
        fetcher: mockFetch,
      }),
    ).rejects.toThrow("401");
  });

  it("rejects malformed payload via Zod schema", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "not-a-uuid",
          authProvider: "clerk",
          displayName: "",
          friendCode: "ABCD2345",
          avatarUrl: null,
          createdAt: "2026-12-27T05:00:00Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    await expect(
      fetchMe({
        apiBaseUrl: "https://api.example.com",
        token: "jwt-token-123",
        authSubject: "user_abc",
        fetcher: mockFetch,
      }),
    ).rejects.toThrow();
  });
});

describe("updateMeDisplayName", () => {
  it("sends PATCH /me and parses updated AppUserRecord", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "11111111-1111-4111-8111-111111111111",
          authProvider: "clerk",
          displayName: "ピンゾロ太郎",
          friendCode: "ABCD2345",
          avatarUrl: null,
          createdAt: "2026-12-27T05:00:00Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const user = await updateMeDisplayName({
      apiBaseUrl: "https://api.example.com/",
      token: "jwt-token-123",
      authSubject: "user_abc",
      displayName: "ピンゾロ太郎",
      fetcher: mockFetch,
    });

    expect(mockFetch).toHaveBeenCalledWith("https://api.example.com/me", {
      method: "PATCH",
      headers: {
        Authorization: "Bearer jwt-token-123",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ displayName: "ピンゾロ太郎" }),
    });
    expect(user).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      authProvider: "clerk",
      authSubject: "user_abc",
      displayName: "ピンゾロ太郎",
      friendCode: "ABCD2345",
      avatarUrl: null,
      createdAt: "2026-12-27T05:00:00Z",
    });
  });

  it("throws server validation message on 400 response", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "validation_error",
          message: "表示名は1〜24文字で入力してください",
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
    );

    await expect(
      updateMeDisplayName({
        apiBaseUrl: "https://api.example.com",
        token: "jwt-token-123",
        authSubject: "user_abc",
        displayName: "",
        fetcher: mockFetch,
      }),
    ).rejects.toThrow("表示名は1〜24文字で入力してください");
  });

  it("throws clear error on 401 unauthorized", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: "unauthorized", message: "認証が必要です" }), {
        status: 401,
      }),
    );

    await expect(
      updateMeDisplayName({
        apiBaseUrl: "https://api.example.com",
        token: "expired",
        authSubject: "user_abc",
        displayName: "Keita",
        fetcher: mockFetch,
      }),
    ).rejects.toThrow("401");
  });

  it("falls back to Japanese status error on non-JSON or raw gateway error payload", async () => {
    const gatewayFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ message: "Internal Server Error" }), { status: 502 }),
      );

    await expect(
      updateMeDisplayName({
        apiBaseUrl: "https://api.example.com",
        token: "jwt-token-123",
        authSubject: "user_abc",
        displayName: "Keita",
        fetcher: gatewayFetch,
      }),
    ).rejects.toThrow("表示名の更新に失敗しました (502)");

    const textFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("Bad Gateway", { status: 502 }));

    await expect(
      updateMeDisplayName({
        apiBaseUrl: "https://api.example.com",
        token: "jwt-token-123",
        authSubject: "user_abc",
        displayName: "Keita",
        fetcher: textFetch,
      }),
    ).rejects.toThrow("表示名の更新に失敗しました (502)");
  });

  it("rejects malformed 200 payload via Zod schema", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ id: "bad-id" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(
      updateMeDisplayName({
        apiBaseUrl: "https://api.example.com",
        token: "jwt-token-123",
        authSubject: "user_abc",
        displayName: "Keita",
        fetcher: mockFetch,
      }),
    ).rejects.toThrow();
  });
});
