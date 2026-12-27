import { z } from "zod";
import { parseRoomEvent, type RoomEvent } from "@/infrastructure/db/mappers";

export interface RoomChannel {
  broadcast(event: RoomEvent): Promise<void>;
  unsubscribe(): void;
}

const WS_READY_STATE_OPEN = 1;
const WS_READY_STATE_CLOSING = 2;
const WS_READY_STATE_CLOSED = 3;

const DEFAULT_RECONNECT_BASE_DELAY_MS = 1000;
const DEFAULT_RECONNECT_MAX_DELAY_MS = 30_000;

const WsIncomingMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("room_event"),
    event: z.unknown(),
  }),
  z.object({
    type: z.literal("db_changed"),
  }),
]);

export interface WebSocketMessageEventLike {
  readonly data: unknown;
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: WebSocketMessageEventLike) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

export interface AwsRoomChannelHandlers {
  readonly onEvent: (event: RoomEvent) => void;
  readonly onDatabaseChange: () => void;
  readonly onSubscribed?: () => void;
}

export interface SubscribeAwsOnlineRoomOptions {
  readonly wsBaseUrl: string;
  readonly getToken: () => Promise<string | null>;
  readonly WebSocket?: WebSocketConstructor;
  readonly reconnectBaseDelayMs?: number;
  readonly reconnectMaxDelayMs?: number;
}

interface ParsedWsBaseUrl {
  readonly pathPart: string;
  readonly existingQuery: string;
}

function parseWsBaseUrl(rawUrl: string): ParsedWsBaseUrl | null {
  const trimmed = rawUrl.trim();
  const hashIndex = trimmed.indexOf("#");
  const withoutHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const queryIndex = withoutHash.indexOf("?");
  const rawPath = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const existingQuery = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : "";
  const pathPart = rawPath.replace(/\/+$/, "");
  if (!pathPart) return null;
  return { pathPart, existingQuery };
}

function buildWsUrl(parsedBase: ParsedWsBaseUrl, sessionId: string, token: string): string {
  const params = `roomId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(token)}`;
  if (!parsedBase.existingQuery) {
    return `${parsedBase.pathPart}?${params}`;
  }
  const separator = parsedBase.existingQuery.endsWith("&") ? "" : "&";
  return `${parsedBase.pathPart}?${parsedBase.existingQuery}${separator}${params}`;
}

function resolveDelayMs(value: number | undefined, fallback: number, min: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return Math.max(min, fallback);
  }
  return Math.max(min, value);
}

function dispatchIncomingMessage(data: unknown, handlers: AwsRoomChannelHandlers): void {
  if (typeof data !== "string") return;

  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return;
  }

  const envelope = WsIncomingMessageSchema.safeParse(raw);
  if (!envelope.success) return;

  if (envelope.data.type === "db_changed") {
    handlers.onDatabaseChange();
    return;
  }

  try {
    const roomEvent = parseRoomEvent(envelope.data.event);
    handlers.onEvent(roomEvent);
  } catch {
    return;
  }
}

function detachSocketHandlers(socket: WebSocketLike): void {
  socket.onopen = null;
  socket.onmessage = null;
  socket.onerror = null;
  socket.onclose = null;
}

export function subscribeAwsOnlineRoom(
  sessionId: string,
  handlers: AwsRoomChannelHandlers,
  options: SubscribeAwsOnlineRoomOptions,
): RoomChannel {
  const parsedBaseUrl = parseWsBaseUrl(options.wsBaseUrl);
  const normalizedSessionId = sessionId.trim();
  const candidateSocketCtor: WebSocketConstructor | undefined =
    options.WebSocket ?? (globalThis.WebSocket as unknown as WebSocketConstructor | undefined);

  if (!parsedBaseUrl || !normalizedSessionId || !candidateSocketCtor) {
    return {
      broadcast: async () => undefined,
      unsubscribe: () => undefined,
    };
  }

  const SocketCtor = candidateSocketCtor;
  const resolvedBaseUrl = parsedBaseUrl;

  const baseDelayMs = resolveDelayMs(
    options.reconnectBaseDelayMs,
    DEFAULT_RECONNECT_BASE_DELAY_MS,
    1,
  );
  const maxDelayMs = resolveDelayMs(
    options.reconnectMaxDelayMs,
    DEFAULT_RECONNECT_MAX_DELAY_MS,
    baseDelayMs,
  );

  let disposed = false;
  let activeSocket: WebSocketLike | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;
  let connectSeq = 0;

  function scheduleReconnect(): void {
    if (disposed || reconnectTimer !== null) return;
    const delayMs = Math.min(baseDelayMs * 2 ** reconnectAttempt, maxDelayMs);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!disposed) {
        void connect();
      }
    }, delayMs);
  }

  function openSocket(url: string, seq: number): void {
    let socket: WebSocketLike;
    try {
      socket = new SocketCtor(url);
    } catch {
      if (!disposed && seq === connectSeq) {
        scheduleReconnect();
      }
      return;
    }

    activeSocket = socket;

    socket.onopen = () => {
      if (disposed || activeSocket !== socket) return;
      reconnectAttempt = 0;
      handlers.onSubscribed?.();
    };

    socket.onmessage = (event) => {
      if (disposed || activeSocket !== socket) return;
      dispatchIncomingMessage(event.data, handlers);
    };

    socket.onerror = () => undefined;

    socket.onclose = () => {
      detachSocketHandlers(socket);
      if (activeSocket === socket) {
        activeSocket = null;
      }
      if (disposed || seq !== connectSeq) return;
      scheduleReconnect();
    };
  }

  async function connect(): Promise<void> {
    if (disposed) return;
    const seq = ++connectSeq;

    let rawToken: string | null;
    try {
      rawToken = await options.getToken();
    } catch {
      if (!disposed && seq === connectSeq) {
        scheduleReconnect();
      }
      return;
    }

    if (disposed || seq !== connectSeq) return;
    const token = rawToken?.trim();
    if (!token) {
      scheduleReconnect();
      return;
    }

    openSocket(buildWsUrl(resolvedBaseUrl, normalizedSessionId, token), seq);
  }

  void connect();

  return {
    async broadcast(event: RoomEvent): Promise<void> {
      if (disposed || !activeSocket || activeSocket.readyState !== WS_READY_STATE_OPEN) {
        return;
      }
      try {
        activeSocket.send(JSON.stringify({ action: "send", event }));
      } catch {
        return;
      }
    },

    unsubscribe(): void {
      if (disposed) return;
      disposed = true;
      connectSeq += 1;

      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }

      if (activeSocket) {
        const socket = activeSocket;
        activeSocket = null;
        detachSocketHandlers(socket);
        if (
          socket.readyState !== WS_READY_STATE_CLOSING &&
          socket.readyState !== WS_READY_STATE_CLOSED
        ) {
          try {
            socket.close(1000, "unsubscribed");
          } catch {
            return;
          }
        }
      }
    },
  };
}
