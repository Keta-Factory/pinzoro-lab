import { z } from "zod";
import { resolveConfiguredApiClient } from "@/infrastructure/api/apiClient";
import {
  createFriendApiRepository,
  type FriendApiRepository,
  type FriendItem,
} from "@/infrastructure/api/friendApiRepository";
import { getSupabaseClient } from "@/infrastructure/supabase/client";

export type { FriendItem };

const FriendshipRowSchema = z.object({
  id: z.string().uuid(),
  requester_id: z.string().uuid(),
  addressee_id: z.string().uuid(),
  status: z.enum(["pending", "accepted"]),
  created_at: z.string(),
});

const PublicProfileRowSchema = z.object({
  id: z.string().uuid(),
  display_name: z.string().min(1),
  friend_code: z.string().min(1),
});

function resolveFriendApiRepository(): FriendApiRepository | null {
  const client = resolveConfiguredApiClient();
  return client ? createFriendApiRepository(client) : null;
}

function requireClient() {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Supabase の環境変数が設定されていません");
  }
  return client;
}

export const supabaseFriendRepository = {
  async listFriends(currentUserId: string): Promise<FriendItem[]> {
    const api = resolveFriendApiRepository();
    if (api) return api.listFriends(currentUserId);

    const client = requireClient();

    const rowsRes = await client
      .from("friendships")
      .select("*")
      .or(`requester_id.eq.${currentUserId},addressee_id.eq.${currentUserId}`)
      .order("created_at", { ascending: false });

    if (rowsRes.error) throw new Error(rowsRes.error.message);

    const rows = (rowsRes.data ?? []).map((raw) => FriendshipRowSchema.parse(raw));
    if (rows.length === 0) return [];

    const peerIds = Array.from(
      new Set(
        rows.map((row) =>
          row.requester_id === currentUserId ? row.addressee_id : row.requester_id,
        ),
      ),
    );

    const profilesRes = await client
      .from("users")
      .select("id, display_name, friend_code")
      .in("id", peerIds);

    if (profilesRes.error) throw new Error(profilesRes.error.message);

    const profileMap = new Map(
      (profilesRes.data ?? []).map((raw) => {
        const parsed = PublicProfileRowSchema.parse(raw);
        return [parsed.id, parsed] as const;
      }),
    );

    return rows.map((row) => {
      const peerUserId = row.requester_id === currentUserId ? row.addressee_id : row.requester_id;
      const profile = profileMap.get(peerUserId);
      let direction: FriendItem["direction"] = "outgoing";
      if (row.status === "accepted") {
        direction = "accepted";
      } else if (row.addressee_id === currentUserId) {
        direction = "incoming";
      }

      return {
        friendshipId: row.id,
        peerUserId,
        displayName: profile?.display_name ?? "不明なユーザー",
        friendCode: profile?.friend_code ?? "-",
        status: row.status,
        direction,
      };
    });
  },

  async sendRequestByCode(friendCode: string): Promise<void> {
    const api = resolveFriendApiRepository();
    if (api) return api.sendRequestByCode(friendCode);

    const client = requireClient();
    const normalized = friendCode.trim().toUpperCase();
    if (normalized.length < 4) {
      throw new Error("フレンドコードを入力してください");
    }

    const { error } = await client.rpc("send_friend_request_by_code", {
      p_friend_code: normalized,
    });
    if (error) {
      if (error.message.includes("FRIEND_CODE_NOT_FOUND")) {
        throw new Error("該当するフレンドコードが見つかりませんでした");
      }
      if (error.message.includes("CANNOT_ADD_SELF")) {
        throw new Error("自分自身にはフレンド申請できません");
      }
      throw new Error(error.message);
    }
  },

  async acceptRequest(friendshipId: string): Promise<void> {
    const api = resolveFriendApiRepository();
    if (api) return api.acceptRequest(friendshipId);

    const client = requireClient();
    const { error } = await client
      .from("friendships")
      .update({ status: "accepted" })
      .eq("id", friendshipId);
    if (error) throw new Error(error.message);
  },

  async removeFriendship(friendshipId: string): Promise<void> {
    const api = resolveFriendApiRepository();
    if (api) return api.removeFriendship(friendshipId);

    const client = requireClient();
    const { error } = await client.from("friendships").delete().eq("id", friendshipId);
    if (error) throw new Error(error.message);
  },
};
