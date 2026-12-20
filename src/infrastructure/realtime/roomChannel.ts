import { parseRoomEvent, type RoomEvent } from "@/infrastructure/db/mappers";
import { getSupabaseClient } from "@/infrastructure/supabase/client";

export interface RoomChannel {
  broadcast(event: RoomEvent): Promise<void>;
  unsubscribe(): void;
}

export function subscribeOnlineRoom(
  sessionId: string,
  handlers: {
    readonly onEvent: (event: RoomEvent) => void;
    readonly onDatabaseChange: () => void;
    readonly onSubscribed?: () => void;
  },
): RoomChannel {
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
