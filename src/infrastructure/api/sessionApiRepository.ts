import { z } from "zod";
import type { ChinchiroHandRateSetting } from "@/domain/games/chinchiro/gameSettings";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { ReplayRound } from "@/domain/session/replay";
import type { GameType } from "@/domain/session/session";
import type { ApiClient } from "@/infrastructure/api/apiClient";
import {
  type AppUserRecord,
  type LastRoundSummary,
  type ParticipantRecord,
  parseSettingsReplay,
  type SessionRecord,
  type SessionRoundRecord,
  toOnlineReplayRounds,
} from "@/infrastructure/db/mappers";
import type { RecordOnlineRoundInput } from "@/infrastructure/db/onlineRoundSettlement";
import {
  type ActiveRoundLineup,
  parseChinchiroHandRateSetting,
  parseSessionSettings,
  type SessionSettings,
  safeParseSessionSettings,
} from "@/infrastructure/db/sessionSettings.schema";

const ApiSessionSchema = z.object({
  id: z.string().uuid(),
  mode: z.enum(["local", "online"]),
  status: z.enum(["waiting", "playing", "finished"]),
  inviteCode: z.string().nullable(),
  hostUserId: z.string().uuid(),
  settings: z.unknown(),
  createdAt: z.string().min(1),
  endedAt: z.string().nullable(),
});

const ApiParticipantSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  userId: z.string().uuid().nullable(),
  displayName: z.string().min(1),
  seatOrder: z.number().int().min(0),
  initialChips: z.number().int().min(0),
  addedChips: z.number().int().min(0),
  currentChips: z.number().int(),
});

const ApiLastRoundSummarySchema = z.object({
  roundNo: z.number().int().min(1),
  cycleNo: z.number().int().min(1),
  parentParticipantId: z.string().uuid(),
});

const ApiRoomSnapshotSchema = z.object({
  session: ApiSessionSchema,
  participants: z.array(ApiParticipantSchema),
  roundCount: z.number().int().min(0),
  lastRound: ApiLastRoundSummarySchema.nullable(),
});

const JoinRoomResponseSchema = z.object({
  sessionId: z.string().uuid(),
});

const SettleRoundResponseSchema = z.object({
  roundNo: z.number().int().min(1),
  applied: z.boolean(),
});

const SaveLocalSessionResponseSchema = z.object({
  sessionId: z.string().uuid(),
});

const ApiHistoryRoundSchema = z.object({
  gameType: z.enum(["chinchiro", "blackjack"]),
  roundNo: z.number().int().min(1),
  chipDeltas: z.record(z.string(), z.number().int()),
});

const ApiHistoryRawItemSchema = z.object({
  session: ApiSessionSchema,
  participants: z.array(z.unknown()),
  rounds: z.array(z.unknown()),
});

const ListHistoryResponseSchema = z.object({
  items: z.array(z.unknown()),
});

type ApiSessionPayload = z.infer<typeof ApiSessionSchema>;

export interface RoomSnapshot {
  readonly session: SessionRecord;
  readonly participants: readonly ParticipantRecord[];
  readonly roundCount: number;
  readonly lastRound: LastRoundSummary | null;
}

export interface SessionHistoryItem {
  readonly session: SessionRecord;
  readonly participants: readonly ParticipantRecord[];
  readonly rounds: readonly ReplayRound[];
}

export interface CreateOnlineRoomInput {
  readonly hostUser: AppUserRecord;
  readonly gameType?: GameType;
  readonly initialChips: number;
  readonly baseBet: number;
  readonly presentationFrequency?: PresentationFrequency;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly inviteCode?: string;
}

export type CreateOnlineRoomApiInput = Omit<CreateOnlineRoomInput, "hostUser"> & {
  readonly hostUser?: AppUserRecord;
};

export interface AddChipsToParticipantApiInput {
  readonly sessionId: string;
  readonly participantId: string;
  readonly amount: number;
}

export interface SaveLocalSessionHistoryApiInput {
  readonly hostUser?: AppUserRecord;
  readonly settings: Record<string, unknown>;
  readonly participants: readonly {
    readonly displayName: string;
    readonly seatOrder: number;
    readonly initialChips: number;
    readonly addedChips: number;
    readonly currentChips: number;
  }[];
}

export interface ListUserSessionHistoryOptions {
  readonly limit?: number;
}

export interface SessionApiRepository {
  createOnlineRoom(input: CreateOnlineRoomApiInput): Promise<SessionRecord>;
  joinRoomByInviteCode(inviteCode: string): Promise<string>;
  loadRoomSnapshot(sessionId: string): Promise<RoomSnapshot>;
  updateSessionStatus(sessionId: string, status: "playing" | "finished"): Promise<SessionRecord>;
  startOnlineSessionWithLineup(
    sessionId: string,
    currentSettings: SessionSettings,
    activeRoundLineup: ActiveRoundLineup,
  ): Promise<SessionRecord>;
  updateSessionActiveLineup(
    sessionId: string,
    currentSettings: SessionSettings,
    activeRoundLineup: ActiveRoundLineup | null,
  ): Promise<SessionRecord>;
  updateSessionShortageSpectators(
    sessionId: string,
    currentSettings: SessionSettings,
    shortageSpectatorIds: readonly string[],
  ): Promise<SessionRecord>;
  updateSessionGameType(
    sessionId: string,
    currentSettings: SessionSettings,
    gameType: GameType,
  ): Promise<SessionRecord>;
  updateSessionChinchiroRates(
    sessionId: string,
    currentSettings: SessionSettings,
    chinchiroRates: ChinchiroHandRateSetting,
  ): Promise<SessionRecord>;
  addChipsToParticipant(input: AddChipsToParticipantApiInput): Promise<void>;
  recordOnlineRound(input: RecordOnlineRoundInput): Promise<void>;
  saveLocalSessionHistory(input: SaveLocalSessionHistoryApiInput): Promise<string>;
  listUserSessionHistory(
    userId?: string,
    options?: ListUserSessionHistoryOptions,
  ): Promise<SessionHistoryItem[]>;
}

function mapApiSession(row: ApiSessionPayload, settings: SessionSettings): SessionRecord {
  return {
    id: row.id,
    mode: row.mode,
    status: row.status,
    inviteCode: row.inviteCode,
    hostUserId: row.hostUserId,
    settings,
    createdAt: row.createdAt,
    endedAt: row.endedAt,
  };
}

function parseStrictApiSession(raw: unknown): SessionRecord {
  const row = ApiSessionSchema.parse(raw);
  return mapApiSession(row, parseSessionSettings(row.settings ?? {}));
}

function normalizePathId(raw: string, errorMessage: string): string {
  const normalized = raw.trim();
  if (!normalized) {
    throw new Error(errorMessage);
  }
  return normalized;
}

function buildCreateRoomPayload(input: CreateOnlineRoomApiInput): Record<string, unknown> {
  const validatedRates =
    input.chinchiroRates !== undefined
      ? parseChinchiroHandRateSetting(input.chinchiroRates)
      : undefined;
  const normalizedInviteCode = input.inviteCode?.trim().toUpperCase();

  return {
    initialChips: input.initialChips,
    baseBet: input.baseBet,
    ...(input.gameType !== undefined ? { gameType: input.gameType } : {}),
    ...(input.presentationFrequency !== undefined
      ? { presentationFrequency: input.presentationFrequency }
      : {}),
    ...(validatedRates !== undefined ? { chinchiroRates: validatedRates } : {}),
    ...(normalizedInviteCode ? { inviteCode: normalizedInviteCode } : {}),
  };
}

function parseResilientHistoryParticipants(rawRows: readonly unknown[]): ParticipantRecord[] {
  const participants: ParticipantRecord[] = [];
  for (const raw of rawRows) {
    const parsed = ApiParticipantSchema.safeParse(raw);
    if (parsed.success) {
      participants.push(parsed.data);
    }
  }
  return participants;
}

function parseResilientOnlineRounds(
  sessionId: string,
  rawRows: readonly unknown[],
): SessionRoundRecord[] {
  const rounds: SessionRoundRecord[] = [];
  for (const raw of rawRows) {
    const parsed = ApiHistoryRoundSchema.safeParse(raw);
    if (!parsed.success) {
      return [];
    }
    rounds.push({
      sessionId,
      gameType: parsed.data.gameType,
      roundNo: parsed.data.roundNo,
      chipDeltas: parsed.data.chipDeltas,
    });
  }
  return rounds;
}

function parseResilientHistoryItem(raw: unknown): SessionHistoryItem | null {
  const parsed = ApiHistoryRawItemSchema.safeParse(raw);
  if (!parsed.success) return null;

  const session = mapApiSession(
    parsed.data.session,
    safeParseSessionSettings(parsed.data.session.settings),
  );
  const participants = parseResilientHistoryParticipants(parsed.data.participants);
  const rounds =
    session.mode === "online"
      ? toOnlineReplayRounds(
          parseResilientOnlineRounds(session.id, parsed.data.rounds),
          participants,
        )
      : parseSettingsReplay(parsed.data.session.settings, participants.length);

  return {
    session,
    participants,
    rounds,
  };
}

export function createSessionApiRepository(client: ApiClient): SessionApiRepository {
  async function patchRoom(
    sessionId: string,
    payload: Record<string, unknown>,
    fallbackErrorMessage: string,
  ): Promise<SessionRecord> {
    const id = normalizePathId(sessionId, "セッションIDの形式が不正です");
    const raw = await client.patch(`/rooms/${encodeURIComponent(id)}`, payload, {
      fallbackErrorMessage,
    });
    return parseStrictApiSession(raw);
  }

  return {
    async createOnlineRoom(input): Promise<SessionRecord> {
      const payload = buildCreateRoomPayload(input);
      const raw = await client.post("/rooms", payload, {
        fallbackErrorMessage: "オンラインルームの作成に失敗しました",
      });
      return parseStrictApiSession(raw);
    },

    async joinRoomByInviteCode(inviteCode): Promise<string> {
      const normalized = inviteCode.trim().toUpperCase();
      if (normalized.length === 0) {
        throw new Error("招待コードを入力してください");
      }
      const raw = await client.post(
        "/rooms/join",
        { inviteCode: normalized },
        { fallbackErrorMessage: "ルームへの参加に失敗しました" },
      );
      return JoinRoomResponseSchema.parse(raw).sessionId;
    },

    async loadRoomSnapshot(sessionId): Promise<RoomSnapshot> {
      const id = normalizePathId(sessionId, "セッションIDの形式が不正です");
      const raw = await client.get(`/rooms/${encodeURIComponent(id)}`, {
        fallbackErrorMessage: "ルーム情報の取得に失敗しました",
      });
      const parsed = ApiRoomSnapshotSchema.parse(raw);
      const participants: readonly ParticipantRecord[] = parsed.participants;
      const lastRound: LastRoundSummary | null = parsed.lastRound;

      return {
        session: mapApiSession(parsed.session, parseSessionSettings(parsed.session.settings ?? {})),
        participants,
        roundCount: parsed.roundCount,
        lastRound,
      };
    },

    async updateSessionStatus(sessionId, status): Promise<SessionRecord> {
      return patchRoom(sessionId, { status }, "ルーム状態の更新に失敗しました");
    },

    async startOnlineSessionWithLineup(sessionId, _currentSettings, activeRoundLineup) {
      return patchRoom(
        sessionId,
        { status: "playing", activeRoundLineup },
        "オンラインセッションの開始に失敗しました",
      );
    },

    async updateSessionActiveLineup(sessionId, currentSettings, activeRoundLineup) {
      return patchRoom(
        sessionId,
        {
          activeRoundLineup,
          ...(currentSettings.shortageSpectatorIds !== undefined
            ? { shortageSpectatorIds: [...currentSettings.shortageSpectatorIds] }
            : {}),
        },
        "ラウンドラインナップの更新に失敗しました",
      );
    },

    async updateSessionShortageSpectators(sessionId, _currentSettings, shortageSpectatorIds) {
      return patchRoom(
        sessionId,
        { shortageSpectatorIds: [...shortageSpectatorIds] },
        "観戦者リストの更新に失敗しました",
      );
    },

    async updateSessionGameType(sessionId, _currentSettings, gameType) {
      return patchRoom(
        sessionId,
        { gameType, activeRoundLineup: null },
        "ゲーム種別の変更に失敗しました",
      );
    },

    async updateSessionChinchiroRates(sessionId, _currentSettings, chinchiroRates) {
      const validated = parseChinchiroHandRateSetting(chinchiroRates);
      return patchRoom(
        sessionId,
        { chinchiroRates: validated },
        "チンチロ役確率の更新に失敗しました",
      );
    },

    async addChipsToParticipant(input): Promise<void> {
      if (!Number.isInteger(input.amount) || input.amount <= 0) {
        throw new Error("追加チップは正の整数である必要があります");
      }
      const sessionId = normalizePathId(input.sessionId, "セッションIDの形式が不正です");
      const participantId = normalizePathId(input.participantId, "参加者IDの形式が不正です");

      const raw = await client.post(
        `/rooms/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/chips`,
        { amount: input.amount },
        { fallbackErrorMessage: "チップの追加に失敗しました" },
      );
      ApiParticipantSchema.parse(raw);
    },

    async recordOnlineRound(input): Promise<void> {
      const sessionId = normalizePathId(input.sessionId, "セッションIDの形式が不正です");
      const raw = await client.post(
        `/rooms/${encodeURIComponent(sessionId)}/rounds`,
        {
          gameType: input.gameType,
          cycleNo: input.cycleNo,
          roundNo: input.roundNo,
          parentParticipantId: input.parentParticipantId,
          chipDeltas: input.chipDeltas,
        },
        { fallbackErrorMessage: "ラウンド精算の記録に失敗しました" },
      );
      SettleRoundResponseSchema.parse(raw);
    },

    async saveLocalSessionHistory(input): Promise<string> {
      const raw = await client.post(
        "/sessions/local",
        {
          settings: input.settings,
          participants: input.participants.map((p) => ({
            displayName: p.displayName,
            seatOrder: p.seatOrder,
            initialChips: p.initialChips,
            addedChips: p.addedChips,
            currentChips: p.currentChips,
          })),
        },
        { fallbackErrorMessage: "ローカル履歴の保存に失敗しました" },
      );
      return SaveLocalSessionResponseSchema.parse(raw).sessionId;
    },

    async listUserSessionHistory(_userId, options): Promise<SessionHistoryItem[]> {
      let path = "/sessions/history";
      if (options?.limit !== undefined) {
        if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 50) {
          throw new Error("limitは1〜50の整数で指定してください");
        }
        path = `/sessions/history?limit=${options.limit}`;
      }

      const raw = await client.get(path, {
        fallbackErrorMessage: "セッション履歴の取得に失敗しました",
      });
      const parsed = ListHistoryResponseSchema.parse(raw);

      const results: SessionHistoryItem[] = [];
      for (const rawItem of parsed.items) {
        const mapped = parseResilientHistoryItem(rawItem);
        if (mapped) {
          results.push(mapped);
        }
      }
      return results;
    },
  };
}
