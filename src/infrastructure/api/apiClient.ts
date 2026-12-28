import { z } from "zod";
import { getApiToken } from "@/infrastructure/api/authTokenProvider";
import { getApiBaseUrl, isAwsClerkConfigured } from "@/infrastructure/api/config";

const ApiErrorBodySchema = z.object({
  error: z.string().trim().min(1),
  message: z.string().optional(),
});

const KNOWN_ERROR_MESSAGES = new Map<string, string>([
  ["cannot_add_self", "自分自身にはフレンド申請できません"],
  ["friend_code_not_found", "該当するフレンドコードが見つかりませんでした"],
  ["session_not_found", "ルームが見つかりませんでした"],
  ["session_finished", "終了済みのルームでは操作できません"],
  ["invite_code_in_use", "その合言葉は現在使用中です。別の合言葉を入力してください"],
  ["participant_not_found", "参加者が見つかりません"],
  ["invalid_chip_deltas", "チップ増減の合計は0である必要があります"],
  ["invalid_participant", "ルームに所属しない参加者が含まれています"],
]);

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export interface ApiClientOptions {
  readonly apiBaseUrl: string;
  readonly getToken: () => Promise<string | null>;
  readonly fetcher?: typeof fetch;
}

export interface ApiRequestOptions {
  readonly fallbackErrorMessage?: string;
}

export interface ApiClient {
  get<T = unknown>(path: string, options?: ApiRequestOptions): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, options?: ApiRequestOptions): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown, options?: ApiRequestOptions): Promise<T>;
  delete<T = unknown>(path: string, options?: ApiRequestOptions): Promise<T>;
}

interface ParsedErrorBody {
  readonly code: string;
  readonly message: string | null;
}

async function readApiErrorBody(response: Response): Promise<ParsedErrorBody | null> {
  try {
    const raw: unknown = await response.json();
    const parsed = ApiErrorBodySchema.safeParse(raw);
    if (!parsed.success) return null;
    const trimmedMessage = parsed.data.message?.trim();
    return {
      code: parsed.data.error,
      message: trimmedMessage || null,
    };
  } catch {
    return null;
  }
}

function buildFallbackErrorMessage(status: number, fallbackErrorMessage?: string): string {
  if (fallbackErrorMessage) {
    return `${fallbackErrorMessage} (${status})`;
  }
  if (status === 403) {
    return "この操作を行う権限がありません (403)";
  }
  if (status === 404) {
    return "対象が見つかりませんでした (404)";
  }
  if (status === 409) {
    return "競合が発生しました。最新状態を確認してください (409)";
  }
  if (status >= 500) {
    return `サーバーエラーが発生しました (${status})`;
  }
  return `リクエストに失敗しました (${status})`;
}

async function toApiError(response: Response, fallbackErrorMessage?: string): Promise<ApiError> {
  const errorBody = await readApiErrorBody(response);
  if (response.status === 401) {
    return new ApiError(
      "認証トークンが無効または期限切れです (401)",
      401,
      errorBody?.code ?? "unauthorized",
    );
  }
  if (errorBody) {
    const knownMessage = KNOWN_ERROR_MESSAGES.get(errorBody.code);
    if (knownMessage) {
      return new ApiError(knownMessage, response.status, errorBody.code);
    }
    if (errorBody.message) {
      return new ApiError(errorBody.message, response.status, errorBody.code);
    }
  }
  return new ApiError(
    buildFallbackErrorMessage(response.status, fallbackErrorMessage),
    response.status,
    errorBody?.code ?? null,
  );
}

function buildRequestUrl(baseUrl: string, path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${baseUrl}${normalizedPath}`;
}

async function resolveBearerToken(getToken: () => Promise<string | null>): Promise<string> {
  let rawToken: string | null;
  try {
    rawToken = await getToken();
  } catch {
    throw new ApiError("認証トークンの取得に失敗しました (401)", 401, "unauthorized");
  }
  const token = rawToken?.trim();
  if (!token) {
    throw new ApiError("認証トークンの取得に失敗しました (401)", 401, "unauthorized");
  }
  return token;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.apiBaseUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error("APIベースURLが設定されていません");
  }
  const fetcher = options.fetcher ?? fetch;

  async function request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    requestOptions?: ApiRequestOptions,
  ): Promise<T> {
    const token = await resolveBearerToken(options.getToken);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };

    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await fetcher(buildRequestUrl(baseUrl, path), init);
    } catch {
      const message = requestOptions?.fallbackErrorMessage
        ? `${requestOptions.fallbackErrorMessage} (通信エラー)`
        : "通信に失敗しました。ネットワーク接続を確認してください";
      throw new ApiError(message, 0, "network_error");
    }

    if (!response.ok) {
      throw await toApiError(response, requestOptions?.fallbackErrorMessage);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    try {
      const parsed: unknown = await response.json();
      return parsed as T;
    } catch {
      throw new ApiError("サーバー応答の形式が不正です", response.status, "invalid_response");
    }
  }

  return {
    get(path, requestOptions) {
      return request("GET", path, undefined, requestOptions);
    },
    post(path, body, requestOptions) {
      return request("POST", path, body, requestOptions);
    },
    patch(path, body, requestOptions) {
      return request("PATCH", path, body, requestOptions);
    },
    delete(path, requestOptions) {
      return request("DELETE", path, undefined, requestOptions);
    },
  };
}

export function resolveConfiguredApiClient(): ApiClient | null {
  if (!isAwsClerkConfigured()) return null;
  const apiBaseUrl = getApiBaseUrl();
  if (!apiBaseUrl) return null;
  return createApiClient({
    apiBaseUrl,
    getToken: getApiToken,
  });
}
