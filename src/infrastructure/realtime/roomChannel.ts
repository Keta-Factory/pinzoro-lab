import { getApiToken } from "@/infrastructure/api/authTokenProvider";
import { getWsBaseUrl, isAwsClerkConfigured } from "@/infrastructure/api/config";
import { parseRoomEvent, type RoomEvent } from "@/infrastructure/db/mappers";
import { type RoomChannel, subscribeAwsOnlineRoom } from "@/infrastructure/realtime/awsRoomChannel";
import { getSupabaseClient } from "@/infrastructure/supabase/client";

export type { RoomChannel };

export function subscribeOnlineRoom(
  sessionId: string,
  handlers: {
    readonly onEvent: (event: RoomEvent) => void;
    readonly onDatabaseChange: () => void;
    readonly onSubscribed?: () => void;
  },
): RoomChannel {
  if (isAwsClerkConfigured()) {
    const wsBaseUrl = getWsBaseUrl();
    if (!wsBaseUrl) {
      return {
        broadcast: async () => undefined,
        unsubscribe: () => undefined,
      };
    }
    return subscribeAwsOnlineRoom(sessionId, handlers, {
      wsBaseUrl,
      getToken: getApiToken,
    });
  }

  const client = getSupabaseClient();
  if (!client) {
    return {
      broadcast: async () => undefined,
      unsubscribe: () => undefined,
    };
  }

  const channel = client
    .channel(`room:${sessionId}`)
    .on("broadcast", { event: "room_event" }, ({ payload }) => {
      try {
        handlers.onEvent(parseRoomEvent(payload));
      } catch {
        return;
      }
    })
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "sessions",
        filter: `id=eq.${sessionId}`,
      },
      () => handlers.onDatabaseChange(),
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "session_participants",
        filter: `session_id=eq.${sessionId}`,
      },
      () => handlers.onDatabaseChange(),
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        handlers.onSubscribed?.();
      }
    });

  return {
    async broadcast(event) {
      await channel.send({
        type: "broadcast",
        event: "room_event",
        payload: event,
      });
    },
    unsubscribe() {
      void client.removeChannel(channel);
    },
  };
}
