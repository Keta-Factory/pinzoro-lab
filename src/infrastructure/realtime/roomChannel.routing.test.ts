import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setApiTokenProvider } from "@/infrastructure/api/authTokenProvider";
import type {
  WebSocketLike,
  WebSocketMessageEventLike,
} from "@/infrastructure/realtime/awsRoomChannel";
import { subscribeOnlineRoom } from "@/infrastructure/realtime/roomChannel";

const getSupabaseClientMock = vi.fn();

vi.mock("@/infrastructure/supabase/client", () => ({
  getSupabaseClient: () => getSupabaseClientMock(),
}));

const SESSION_ID = "11111111-1111-4111-8111-111111111111";

class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: WebSocketMessageEventLike) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  readonly sent: string[] = [];
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.readyState = 3;
  }

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  simulateMessage(data: unknown): void {
    this.onmessage?.({ data });
  }
}

const ORIGINAL_ENV = {
  api: process.env.EXPO_PUBLIC_API_BASE_URL,
  ws: process.env.EXPO_PUBLIC_WS_BASE_URL,
  clerk: process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY,
};

function restoreEnv(): void {
  if (ORIGINAL_ENV.api === undefined) {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  } else {
    process.env.EXPO_PUBLIC_API_BASE_URL = ORIGINAL_ENV.api;
  }
  if (ORIGINAL_ENV.ws === undefined) {
    delete process.env.EXPO_PUBLIC_WS_BASE_URL;
  } else {
    process.env.EXPO_PUBLIC_WS_BASE_URL = ORIGINAL_ENV.ws;
  }
  if (ORIGINAL_ENV.clerk === undefined) {
    delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  } else {
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = ORIGINAL_ENV.clerk;
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("subscribeOnlineRoom routing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    getSupabaseClientMock.mockReset();
    setApiTokenProvider(null);
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    delete process.env.EXPO_PUBLIC_WS_BASE_URL;
    delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setApiTokenProvider(null);
    restoreEnv();
  });

  it("delegates to AWS WebSocket with async getApiToken without calling Supabase when configured", async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid";
    process.env.EXPO_PUBLIC_WS_BASE_URL = "wss://ws.example.invalid/dev";
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
    setApiTokenProvider(async () => "ws-jwt-token");
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const onEvent = vi.fn();
    const onDatabaseChange = vi.fn();
    const onSubscribed = vi.fn();

    const channel = subscribeOnlineRoom(SESSION_ID, {
      onEvent,
      onDatabaseChange,
      onSubscribed,
    });

    await flushMicrotasks();

    expect(getSupabaseClientMock).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);
    const socket = FakeWebSocket.instances[0];
    expect(socket?.url).toBe(
      `wss://ws.example.invalid/dev?roomId=${encodeURIComponent(SESSION_ID)}&token=ws-jwt-token`,
    );

    socket?.simulateOpen();
    expect(onSubscribed).toHaveBeenCalledTimes(1);

    socket?.simulateMessage(JSON.stringify({ type: "db_changed" }));
    expect(onDatabaseChange).toHaveBeenCalledTimes(1);

    await channel.broadcast({ type: "GAME_CHANGED", gameType: "blackjack" });
    expect(socket?.sent).toEqual([
      JSON.stringify({ action: "send", event: { type: "GAME_CHANGED", gameType: "blackjack" } }),
    ]);

    channel.unsubscribe();
    expect(socket?.closed).toBe(true);
  });

  it("uses Supabase Realtime when AWS/Clerk is not configured", () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const subscribeMock = vi.fn().mockReturnThis();
    const onMock = vi.fn().mockReturnThis();
    const sendMock = vi.fn().mockResolvedValue(undefined);
    const fakeChannel = { on: onMock, subscribe: subscribeMock, send: sendMock };
    const removeChannelMock = vi.fn();

    getSupabaseClientMock.mockReturnValue({
      channel: vi.fn().mockReturnValue(fakeChannel),
      removeChannel: removeChannelMock,
    });

    const channel = subscribeOnlineRoom(SESSION_ID, {
      onEvent: vi.fn(),
      onDatabaseChange: vi.fn(),
    });

    expect(getSupabaseClientMock).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(0);

    channel.unsubscribe();
    expect(removeChannelMock).toHaveBeenCalledWith(fakeChannel);
  });

  it("returns no-op channel without calling Supabase when AWS/Clerk is configured but WS base URL is missing", async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid";
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const channel = subscribeOnlineRoom(SESSION_ID, {
      onEvent: vi.fn(),
      onDatabaseChange: vi.fn(),
    });

    await channel.broadcast({ type: "GAME_CHANGED", gameType: "blackjack" });
    channel.unsubscribe();

    expect(getSupabaseClientMock).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });
});
