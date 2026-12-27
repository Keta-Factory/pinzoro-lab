import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  subscribeAwsOnlineRoom,
  type WebSocketLike,
  type WebSocketMessageEventLike,
} from "@/infrastructure/realtime/awsRoomChannel";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const PARTICIPANT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

class MockWebSocket implements WebSocketLike {
  static instances: MockWebSocket[] = [];
  static throwOnConstructCount = 0;

  readonly url: string;
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: WebSocketMessageEventLike) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  readonly sent: string[] = [];
  readonly closeCalls: { readonly code?: number; readonly reason?: string }[] = [];
  throwOnSend = false;
  throwOnClose = false;

  constructor(url: string) {
    if (MockWebSocket.throwOnConstructCount > 0) {
      MockWebSocket.throwOnConstructCount -= 1;
      throw new Error("socket init failed");
    }
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    if (this.throwOnSend) {
      throw new Error("socket send failed");
    }
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    this.readyState = 3;
    if (this.throwOnClose) {
      throw new Error("socket close failed");
    }
  }

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  simulateMessage(data: unknown): void {
    this.onmessage?.({ data });
  }

  simulateClose(): void {
    this.readyState = 3;
    this.onclose?.({});
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("subscribeAwsOnlineRoom", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    MockWebSocket.throwOnConstructCount = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("connects with encoded roomId and token, invokes onSubscribed, and broadcasts room events", async () => {
    const onEvent = vi.fn();
    const onDatabaseChange = vi.fn();
    const onSubscribed = vi.fn();

    const channel = subscribeAwsOnlineRoom(
      SESSION_ID,
      { onEvent, onDatabaseChange, onSubscribed },
      {
        wsBaseUrl: "wss://ws.example.com/dev///",
        getToken: async () => "token+with/special=chars",
        WebSocket: MockWebSocket,
      },
    );

    await flushMicrotasks();

    expect(MockWebSocket.instances).toHaveLength(1);
    const socket = MockWebSocket.instances[0];
    expect(socket?.url).toBe(
      `wss://ws.example.com/dev?roomId=${encodeURIComponent(SESSION_ID)}&token=${encodeURIComponent("token+with/special=chars")}`,
    );

    await channel.broadcast({ type: "SPIN_STARTED", actorParticipantId: PARTICIPANT_ID });
    expect(socket?.sent).toEqual([]);

    socket?.simulateOpen();
    expect(onSubscribed).toHaveBeenCalledTimes(1);

    await channel.broadcast({ type: "SPIN_STARTED", actorParticipantId: PARTICIPANT_ID });
    expect(socket?.sent).toEqual([
      JSON.stringify({
        action: "send",
        event: { type: "SPIN_STARTED", actorParticipantId: PARTICIPANT_ID },
      }),
    ]);

    if (socket) socket.throwOnSend = true;
    await expect(
      channel.broadcast({ type: "SPIN_STARTED", actorParticipantId: PARTICIPANT_ID }),
    ).resolves.toBeUndefined();

    channel.unsubscribe();
  });

  it("preserves existing query params and strips fragments in wsBaseUrl", async () => {
    const channel = subscribeAwsOnlineRoom(
      SESSION_ID,
      { onEvent: vi.fn(), onDatabaseChange: vi.fn() },
      {
        wsBaseUrl: "wss://ws.example.com/dev/?stage=1&path=a/#frag",
        getToken: async () => "jwt-token",
        WebSocket: MockWebSocket,
      },
    );

    await flushMicrotasks();
    expect(MockWebSocket.instances[0]?.url).toBe(
      `wss://ws.example.com/dev?stage=1&path=a/&roomId=${encodeURIComponent(SESSION_ID)}&token=jwt-token`,
    );

    channel.unsubscribe();
  });

  it("routes valid room_event and db_changed messages and ignores malformed payloads", async () => {
    const onEvent = vi.fn();
    const onDatabaseChange = vi.fn();

    const channel = subscribeAwsOnlineRoom(
      SESSION_ID,
      { onEvent, onDatabaseChange },
      {
        wsBaseUrl: "wss://ws.example.com/dev",
        getToken: async () => "jwt-token",
        WebSocket: MockWebSocket,
      },
    );

    await flushMicrotasks();
    const socket = MockWebSocket.instances[0];
    socket?.simulateOpen();

    socket?.simulateMessage(
      JSON.stringify({
        type: "room_event",
        roomId: SESSION_ID,
        from: "conn-1",
        event: {
          type: "REEL_STOPPED",
          actorParticipantId: PARTICIPANT_ID,
          reelIndex: 1,
          value: 6,
        },
      }),
    );
    expect(onEvent).toHaveBeenCalledWith({
      type: "REEL_STOPPED",
      actorParticipantId: PARTICIPANT_ID,
      reelIndex: 1,
      value: 6,
    });

    socket?.simulateMessage(
      JSON.stringify({
        type: "db_changed",
        sessionId: SESSION_ID,
        reason: "session_updated",
      }),
    );
    expect(onDatabaseChange).toHaveBeenCalledTimes(1);

    socket?.simulateMessage("not-json");
    socket?.simulateMessage(12345);
    socket?.simulateMessage(JSON.stringify({ type: "unknown_type" }));
    socket?.simulateMessage(
      JSON.stringify({
        type: "room_event",
        event: { type: "SPIN_STARTED", actorParticipantId: "not-a-uuid" },
      }),
    );

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onDatabaseChange).toHaveBeenCalledTimes(1);

    channel.unsubscribe();
  });

  it("reconnects with exponential backoff, detaches closed sockets, and resets backoff after open", async () => {
    let tokenSeq = 0;
    const onSubscribed = vi.fn();
    const onEvent = vi.fn();

    const channel = subscribeAwsOnlineRoom(
      SESSION_ID,
      { onEvent, onDatabaseChange: vi.fn(), onSubscribed },
      {
        wsBaseUrl: "wss://ws.example.com/dev",
        getToken: async () => `jwt-${++tokenSeq}`,
        WebSocket: MockWebSocket,
        reconnectBaseDelayMs: 1000,
        reconnectMaxDelayMs: 3500,
      },
    );

    await flushMicrotasks();
    const firstSocket = MockWebSocket.instances[0];
    expect(firstSocket?.url).toContain("token=jwt-1");

    firstSocket?.simulateClose();
    expect(firstSocket?.onopen).toBeNull();
    expect(firstSocket?.onmessage).toBeNull();
    expect(firstSocket?.onclose).toBeNull();

    await vi.advanceTimersByTimeAsync(999);
    expect(MockWebSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(MockWebSocket.instances[1]?.url).toContain("token=jwt-2");

    MockWebSocket.instances[1]?.simulateClose();
    await vi.advanceTimersByTimeAsync(1999);
    expect(MockWebSocket.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(MockWebSocket.instances).toHaveLength(3);

    MockWebSocket.instances[2]?.simulateClose();
    await vi.advanceTimersByTimeAsync(3499);
    expect(MockWebSocket.instances).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(MockWebSocket.instances).toHaveLength(4);

    MockWebSocket.instances[3]?.simulateOpen();
    expect(onSubscribed).toHaveBeenCalledTimes(1);

    MockWebSocket.instances[3]?.simulateClose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(MockWebSocket.instances).toHaveLength(5);

    channel.unsubscribe();
  });

  it("retries with backoff when getToken fails, WebSocket constructor throws, or NaN delays are passed", async () => {
    MockWebSocket.throwOnConstructCount = 1;
    const getToken = vi
      .fn<() => Promise<string | null>>()
      .mockRejectedValueOnce(new Error("token error"))
      .mockResolvedValueOnce(null)
      .mockResolvedValue("recovered-token");

    const channel = subscribeAwsOnlineRoom(
      SESSION_ID,
      { onEvent: vi.fn(), onDatabaseChange: vi.fn() },
      {
        wsBaseUrl: "wss://ws.example.com/dev",
        getToken,
        WebSocket: MockWebSocket,
        reconnectBaseDelayMs: Number.NaN,
        reconnectMaxDelayMs: Number.NaN,
      },
    );

    await flushMicrotasks();
    expect(MockWebSocket.instances).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1000);
    expect(MockWebSocket.instances).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(2000);
    expect(MockWebSocket.instances).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(4000);
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(MockWebSocket.instances[0]?.url).toContain("token=recovered-token");

    channel.unsubscribe();
  });

  it("cancels pending reconnect timers, tolerates close errors, and ignores late tokens on unsubscribe", async () => {
    let resolveToken: ((value: string | null) => void) | null = null;
    const delayedChannel = subscribeAwsOnlineRoom(
      SESSION_ID,
      { onEvent: vi.fn(), onDatabaseChange: vi.fn() },
      {
        wsBaseUrl: "wss://ws.example.com/dev",
        getToken: () =>
          new Promise<string | null>((resolve) => {
            resolveToken = resolve;
          }),
        WebSocket: MockWebSocket,
      },
    );

    delayedChannel.unsubscribe();
    if (resolveToken) {
      (resolveToken as (value: string | null) => void)("late-token");
    }
    await flushMicrotasks();
    expect(MockWebSocket.instances).toHaveLength(0);

    const activeChannel = subscribeAwsOnlineRoom(
      SESSION_ID,
      { onEvent: vi.fn(), onDatabaseChange: vi.fn() },
      {
        wsBaseUrl: "wss://ws.example.com/dev",
        getToken: async () => "jwt-token",
        WebSocket: MockWebSocket,
      },
    );

    await flushMicrotasks();
    const socket = MockWebSocket.instances[0];
    socket?.simulateOpen();
    if (socket) socket.throwOnClose = true;

    expect(() => activeChannel.unsubscribe()).not.toThrow();
    expect(socket?.closeCalls).toEqual([{ code: 1000, reason: "unsubscribed" }]);

    await activeChannel.broadcast({ type: "SPIN_STARTED", actorParticipantId: PARTICIPANT_ID });
    expect(socket?.sent).toEqual([]);

    const pendingReconnectChannel = subscribeAwsOnlineRoom(
      SESSION_ID,
      { onEvent: vi.fn(), onDatabaseChange: vi.fn() },
      {
        wsBaseUrl: "wss://ws.example.com/dev",
        getToken: async () => "jwt-token",
        WebSocket: MockWebSocket,
      },
    );
    await flushMicrotasks();
    MockWebSocket.instances[1]?.simulateClose();
    pendingReconnectChannel.unsubscribe();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it("returns no-op channel when wsBaseUrl or sessionId is blank or query-only", async () => {
    const invalidInputs = [
      { sessionId: SESSION_ID, wsBaseUrl: "   " },
      { sessionId: SESSION_ID, wsBaseUrl: "?stage=1" },
      { sessionId: "   ", wsBaseUrl: "wss://ws.example.com/dev" },
    ];

    for (const input of invalidInputs) {
      const channel = subscribeAwsOnlineRoom(
        input.sessionId,
        { onEvent: vi.fn(), onDatabaseChange: vi.fn() },
        {
          wsBaseUrl: input.wsBaseUrl,
          getToken: async () => "jwt-token",
          WebSocket: MockWebSocket,
        },
      );
      await flushMicrotasks();
      await expect(
        channel.broadcast({ type: "SPIN_STARTED", actorParticipantId: PARTICIPANT_ID }),
      ).resolves.toBeUndefined();
      expect(() => channel.unsubscribe()).not.toThrow();
    }

    expect(MockWebSocket.instances).toHaveLength(0);
  });
});
