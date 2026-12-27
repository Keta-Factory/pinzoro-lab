import { afterEach, describe, expect, it, vi } from "vitest";
import { getApiToken, setApiTokenProvider } from "@/infrastructure/api/authTokenProvider";

describe("authTokenProvider", () => {
  afterEach(() => {
    setApiTokenProvider(null);
  });

  it("returns null when no provider is registered", async () => {
    await expect(getApiToken()).resolves.toBeNull();
  });

  it("returns trimmed token from registered async provider and normalizes blank values to null", async () => {
    const provider = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce("  jwt-token-123  ")
      .mockResolvedValueOnce("   ")
      .mockResolvedValueOnce(null);

    setApiTokenProvider(provider);

    await expect(getApiToken()).resolves.toBe("jwt-token-123");
    await expect(getApiToken()).resolves.toBeNull();
    await expect(getApiToken()).resolves.toBeNull();
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it("unregisters provider via setApiTokenProvider(null) or returned cleanup", async () => {
    const unregister = setApiTokenProvider(async () => "first-token");
    await expect(getApiToken()).resolves.toBe("first-token");

    unregister();
    await expect(getApiToken()).resolves.toBeNull();

    setApiTokenProvider(async () => "second-token");
    await expect(getApiToken()).resolves.toBe("second-token");

    setApiTokenProvider(null);
    await expect(getApiToken()).resolves.toBeNull();
  });

  it("ignores stale cleanup after provider replacement", async () => {
    const unregisterFirst = setApiTokenProvider(async () => "first-token");
    setApiTokenProvider(async () => "second-token");

    unregisterFirst();

    await expect(getApiToken()).resolves.toBe("second-token");
  });

  it("propagates errors thrown by the registered provider", async () => {
    setApiTokenProvider(async () => {
      throw new Error("token unavailable");
    });

    await expect(getApiToken()).rejects.toThrow("token unavailable");
  });

  it("returns null when provider is cleared or replaced while getApiToken is in flight", async () => {
    const first: { resolve?: (value: string | null) => void } = {};
    setApiTokenProvider(
      () =>
        new Promise<string | null>((resolve) => {
          first.resolve = resolve;
        }),
    );

    const inFlightClear = getApiToken();
    setApiTokenProvider(null);
    first.resolve?.("stale-jwt-1");
    await expect(inFlightClear).resolves.toBeNull();

    const second: { resolve?: (value: string | null) => void } = {};
    setApiTokenProvider(
      () =>
        new Promise<string | null>((resolve) => {
          second.resolve = resolve;
        }),
    );

    const inFlightReplace = getApiToken();
    setApiTokenProvider(async () => "new-user-jwt");
    second.resolve?.("old-user-jwt");
    await expect(inFlightReplace).resolves.toBeNull();
    await expect(getApiToken()).resolves.toBe("new-user-jwt");
  });
});
