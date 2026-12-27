import { z } from "zod";
import type { AppUserRecord } from "@/infrastructure/db/mappers";

const MeResponseSchema = z.object({
  id: z.string().uuid(),
  authProvider: z.string().min(1),
  displayName: z.string().min(1),
  friendCode: z.string().min(1),
  avatarUrl: z.string().url().nullable(),
  createdAt: z.string(),
});

export interface FetchMeOptions {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly authSubject: string;
  readonly fetcher?: typeof fetch;
}

export async function fetchMe(options: FetchMeOptions): Promise<AppUserRecord> {
  const fetcher = options.fetcher ?? fetch;
  const baseUrl = options.apiBaseUrl.replace(/\/+$/, "");
  const response = await fetcher(`${baseUrl}/me`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${options.token}`,
      Accept: "application/json",
    },
  });

  if (response.status === 401) {
    throw new Error("認証トークンが無効または期限切れです (401)");
  }
  if (!response.ok) {
    throw new Error(`ユーザー情報の取得に失敗しました (${response.status})`);
  }

  const raw: unknown = await response.json();
  const parsed = MeResponseSchema.parse(raw);

  return {
    id: parsed.id,
    authProvider: parsed.authProvider,
    authSubject: options.authSubject,
    displayName: parsed.displayName,
    friendCode: parsed.friendCode,
    avatarUrl: parsed.avatarUrl,
    createdAt: parsed.createdAt,
  };
}
