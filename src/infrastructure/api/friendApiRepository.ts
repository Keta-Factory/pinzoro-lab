import { z } from "zod";
import type { ApiClient } from "@/infrastructure/api/apiClient";

export interface FriendItem {
  readonly friendshipId: string;
  readonly peerUserId: string;
  readonly displayName: string;
  readonly friendCode: string;
  readonly status: "pending" | "accepted";
  readonly direction: "incoming" | "outgoing" | "accepted";
}

const FriendItemSchema = z.object({
  friendshipId: z.string().uuid(),
  peerUserId: z.string().uuid(),
  displayName: z.string().min(1),
  friendCode: z.string().min(1),
  status: z.enum(["pending", "accepted"]),
  direction: z.enum(["incoming", "outgoing", "accepted"]),
});

const ListFriendsResponseSchema = z.object({
  friends: z.array(FriendItemSchema),
});

const SendFriendRequestResponseSchema = z.object({
  friendshipId: z.string().uuid(),
});

const AcceptFriendResponseSchema = z.object({
  status: z.literal("accepted"),
});

const DeleteFriendResponseSchema = z.object({
  status: z.literal("deleted"),
});

export interface FriendApiRepository {
  listFriends(currentUserId?: string): Promise<FriendItem[]>;
  sendRequestByCode(friendCode: string): Promise<void>;
  acceptRequest(friendshipId: string): Promise<void>;
  removeFriendship(friendshipId: string): Promise<void>;
}

function normalizeFriendshipId(friendshipId: string): string {
  const normalized = friendshipId.trim();
  if (!normalized) {
    throw new Error("フレンド申請IDの形式が不正です");
  }
  return normalized;
}

export function createFriendApiRepository(client: ApiClient): FriendApiRepository {
  return {
    async listFriends(_currentUserId?: string): Promise<FriendItem[]> {
      const raw = await client.get("/friends", {
        fallbackErrorMessage: "フレンド一覧の取得に失敗しました",
      });
      const parsed = ListFriendsResponseSchema.parse(raw);
      return parsed.friends;
    },

    async sendRequestByCode(friendCode: string): Promise<void> {
      const normalized = friendCode.trim().toUpperCase();
      if (normalized.length < 4) {
        throw new Error("フレンドコードを入力してください");
      }

      const raw = await client.post(
        "/friends/requests",
        { friendCode: normalized },
        { fallbackErrorMessage: "フレンド申請の送信に失敗しました" },
      );
      SendFriendRequestResponseSchema.parse(raw);
    },

    async acceptRequest(friendshipId: string): Promise<void> {
      const id = normalizeFriendshipId(friendshipId);
      const raw = await client.post(`/friends/${encodeURIComponent(id)}/accept`, undefined, {
        fallbackErrorMessage: "フレンド申請の承認に失敗しました",
      });
      AcceptFriendResponseSchema.parse(raw);
    },

    async removeFriendship(friendshipId: string): Promise<void> {
      const id = normalizeFriendshipId(friendshipId);
      const raw = await client.delete(`/friends/${encodeURIComponent(id)}`, {
        fallbackErrorMessage: "フレンドの削除に失敗しました",
      });
      DeleteFriendResponseSchema.parse(raw);
    },
  };
}
