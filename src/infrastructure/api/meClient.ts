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

const ApiErrorSchema = z.object({
  error: z.string().min(1),
  message: z.string().min(1),
});

export interface FetchMeOptions {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly authSubject: string;
  readonly fetcher?: typeof fetch;
}

export interface UpdateMeDisplayNameOptions extends FetchMeOptions {
  readonly displayName: string;
}

function parseMeResponse(raw: unknown, authSubject: string): AppUserRecord {
  const parsed = MeResponseSchema.parse(raw);
  return {
    id: parsed.id,
    authProvider: parsed.authProvider,
    authSubject,
    displayName: parsed.displayName,
    friendCode: parsed.friendCode,
    avatarUrl: parsed.avatarUrl,
    createdAt: parsed.createdAt,
  };
}

async function readApiErrorMessage(response: Response): Promise<string | null> {
  try {
    const raw: unknown = await response.json();
    const parsed = ApiErrorSchema.safeParse(raw);
    return parsed.success ? parsed.data.message : null;
  } catch {
    return null;
  }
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
  return parseMeResponse(raw, options.authSubject);
}

export async function updateMeDisplayName(
  options: UpdateMeDisplayNameOptions,
): Promise<AppUserRecord> {
  const fetcher = options.fetcher ?? fetch;
  const baseUrl = options.apiBaseUrl.replace(/\/+$/, "");
  const response = await fetcher(`${baseUrl}/me`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${options.token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ displayName: options.displayName }),
  });

  if (response.status === 401) {
    throw new Error("認証トークンが無効または期限切れです (401)");
  }
  if (!response.ok) {
    const apiMessage = await readApiErrorMessage(response);
    throw new Error(apiMessage ?? `表示名の更新に失敗しました (${response.status})`);
  }

  const raw: unknown = await response.json();
  return parseMeResponse(raw, options.authSubject);
}
