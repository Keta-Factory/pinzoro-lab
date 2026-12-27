import { describe, expect, it, vi } from "vitest";
import { fetchMe } from "@/infrastructure/api/meClient";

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
