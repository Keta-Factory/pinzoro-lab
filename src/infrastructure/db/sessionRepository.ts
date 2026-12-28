import * as Crypto from "expo-crypto";
import type { ChinchiroHandRateSetting } from "@/domain/games/chinchiro/gameSettings";
import { DEFAULT_PRESENTATION_FREQUENCY } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { GameType } from "@/domain/session/session";
import { resolveConfiguredApiClient } from "@/infrastructure/api/apiClient";
import {
  type CreateOnlineRoomInput,
  createSessionApiRepository,
  type RoomSnapshot,
  type SessionApiRepository,
  type SessionHistoryItem,
} from "@/infrastructure/api/sessionApiRepository";
import {
  type AppUserRecord,
  type ParsedSessionHistoryRow,
  type ParticipantRecord,
  parseParticipantRow,
  parseSessionRow,
  parseSettingsReplay,
  type SessionRecord,
  type SessionRoundRecord,
  safeParseLastRoundSummary,
  safeParseParticipantRow,
  safeParseSessionHistoryRow,
  safeParseSessionRoundRow,
  toOnlineReplayRounds,
} from "@/infrastructure/db/mappers";
import {
  applyParticipantChipDeltaWithRetry,
  executeRecordOnlineRound,
  type RecordOnlineRoundInput,
} from "@/infrastructure/db/onlineRoundSettlement";
import {
  type ActiveRoundLineup,
  parseChinchiroHandRateSetting,
  type SessionSettings,
} from "@/infrastructure/db/sessionSettings.schema";
import { getSupabaseClient } from "@/infrastructure/supabase/client";

export type { CreateOnlineRoomInput, RoomSnapshot, SessionHistoryItem };

const INVITE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const HISTORY_SESSION_LIMIT = 30;
const ROUNDS_PAGE_SIZE = 500;

function generateInviteCode(length = 6): string {
  const bytes = Crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => INVITE_CODE_ALPHABET[b % INVITE_CODE_ALPHABET.length]).join("");
}

function resolveSessionApiRepository(): SessionApiRepository | null {
  const client = resolveConfiguredApiClient();
  return client ? createSessionApiRepository(client) : null;
}

function requireClient() {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Supabase の環境変数が設定されていません");
  }
  return client;
}

async function fetchOnlineSessionRounds(
  client: ReturnType<typeof requireClient>,
  onlineSessionIds: readonly string[],
  retryOnChange = true,
): Promise<readonly unknown[]> {
  if (onlineSessionIds.length === 0) return [];

  const rows: unknown[] = [];
  let total: number | null = null;

  do {
    const res = await client
      .from("session_rounds")
      .select("session_id, game_type, round_no, result_json", { count: "exact" })
      .in("session_id", [...onlineSessionIds])
      .order("session_id", { ascending: true })
      .order("round_no", { ascending: true })
      .range(rows.length, rows.length + ROUNDS_PAGE_SIZE - 1);

    if (res.error) return [];

    if (total !== null && res.count !== total) {
      return retryOnChange ? fetchOnlineSessionRounds(client, onlineSessionIds, false) : [];
    }
    total ??= res.count;
    if (!res.data?.length) break;
    rows.push(...res.data);
  } while (total === null || rows.length < total);
  return total !== null && rows.length !== total ? [] : rows;
}

export const supabaseSessionRepository = {
  async createOnlineRoom(input: CreateOnlineRoomInput): Promise<SessionRecord> {
    const api = resolveSessionApiRepository();
    if (api) return api.createOnlineRoom(input);

    const client = requireClient();
    const customInviteCode = input.inviteCode?.trim().toUpperCase() || undefined;
    if (customInviteCode !== undefined && !/^[A-Z0-9]{3,12}$/.test(customInviteCode)) {
      throw new Error("合言葉は3〜12文字の半角英数字で入力してください");
    }
    const inviteCode = customInviteCode ?? generateInviteCode();
    const validatedChinchiroRates =
      input.chinchiroRates !== undefined
        ? parseChinchiroHandRateSetting(input.chinchiroRates)
        : undefined;

    const created = await client
      .from("sessions")
      .insert({
        mode: "online",
        status: "waiting",
        invite_code: inviteCode,
        host_user_id: input.hostUser.id,
        settings_json: {
          gameType: input.gameType ?? "chinchiro",
          initialChips: input.initialChips,
          baseBet: input.baseBet,
          maxRolls: 3,
          allowVita: false,
          vitaTriggerRate: 0,
          presentationFrequency: input.presentationFrequency ?? DEFAULT_PRESENTATION_FREQUENCY,
          ...(validatedChinchiroRates !== undefined
            ? { chinchiroRates: validatedChinchiroRates }
            : {}),
          chipTheme: "classic",
          activeRoundLineup: null,
        },
      })
      .select("*")
      .single();

    if (created.error) {
      if (customInviteCode !== undefined && created.error.code === "23505") {
        throw new Error("その合言葉は現在使用中です。別の合言葉を入力してください");
      }
      throw new Error(created.error.message);
    }

    const session = parseSessionRow(created.data);
    const joinedHost = await client.from("session_participants").insert({
      session_id: session.id,
      user_id: input.hostUser.id,
      display_name: input.hostUser.displayName,
      seat_order: 0,
      initial_chips: input.initialChips,
      added_chips: 0,
      current_chips: input.initialChips,
    });

    if (joinedHost.error) {
      throw new Error(joinedHost.error.message);
    }

    return session;
  },

  async joinRoomByInviteCode(inviteCode: string): Promise<string> {
    const api = resolveSessionApiRepository();
    if (api) return api.joinRoomByInviteCode(inviteCode);

    const client = requireClient();
    const normalized = inviteCode.trim().toUpperCase();
    if (normalized.length === 0) {
      throw new Error("招待コードを入力してください");
    }

    const { data, error } = await client.rpc("join_session_by_invite_code", {
      p_invite_code: normalized,
    });
    if (error || typeof data !== "string") {
      throw new Error(error?.message ?? "ルームが見つかりませんでした");
    }
    return data;
  },

  async loadRoomSnapshot(sessionId: string): Promise<RoomSnapshot> {
    const api = resolveSessionApiRepository();
    if (api) return api.loadRoomSnapshot(sessionId);

    const client = requireClient();

    const [sessionRes, participantsRes, roundsRes] = await Promise.all([
      client.from("sessions").select("*").eq("id", sessionId).single(),
      client
        .from("session_participants")
        .select("*")
        .eq("session_id", sessionId)
        .order("seat_order", { ascending: true }),
      client
        .from("session_rounds")
        .select("round_no, cycle_no, parent_participant_id", { count: "exact" })
        .eq("session_id", sessionId)
        .order("round_no", { ascending: false })
        .limit(1),
    ]);

    if (sessionRes.error) throw new Error(sessionRes.error.message);
    if (participantsRes.error) throw new Error(participantsRes.error.message);
    if (roundsRes.error) throw new Error(roundsRes.error.message);

    const latestRoundRow = roundsRes.data?.[0];
    return {
      session: parseSessionRow(sessionRes.data),
      participants: (participantsRes.data ?? []).map(parseParticipantRow),
      roundCount: roundsRes.count ?? 0,
      lastRound: latestRoundRow ? safeParseLastRoundSummary(latestRoundRow) : null,
    };
  },

  async updateSessionStatus(
    sessionId: string,
    status: "playing" | "finished",
  ): Promise<SessionRecord> {
    const api = resolveSessionApiRepository();
    if (api) return api.updateSessionStatus(sessionId, status);

    const client = requireClient();
    const payload =
      status === "finished"
        ? { status, ended_at: new Date().toISOString(), invite_code: null }
        : { status };
    const updated = await client
      .from("sessions")
      .update(payload)
      .eq("id", sessionId)
      .select("*")
      .single();

    if (updated.error) throw new Error(updated.error.message);
    return parseSessionRow(updated.data);
  },

  async startOnlineSessionWithLineup(
    sessionId: string,
    currentSettings: SessionSettings,
    activeRoundLineup: ActiveRoundLineup,
  ): Promise<SessionRecord> {
    const api = resolveSessionApiRepository();
    if (api) return api.startOnlineSessionWithLineup(sessionId, currentSettings, activeRoundLineup);

    const client = requireClient();
    const updated = await client
      .from("sessions")
      .update({
        status: "playing",
        settings_json: {
          ...currentSettings,
          activeRoundLineup,
        },
      })
      .eq("id", sessionId)
      .select("*")
      .single();

    if (updated.error) throw new Error(updated.error.message);
    return parseSessionRow(updated.data);
  },

  async updateSessionActiveLineup(
    sessionId: string,
    currentSettings: SessionSettings,
    activeRoundLineup: ActiveRoundLineup | null,
  ): Promise<SessionRecord> {
    const api = resolveSessionApiRepository();
    if (api) return api.updateSessionActiveLineup(sessionId, currentSettings, activeRoundLineup);

    const client = requireClient();
    const updated = await client
      .from("sessions")
      .update({
        settings_json: {
          ...currentSettings,
          activeRoundLineup,
        },
      })
      .eq("id", sessionId)
      .select("*")
      .single();

    if (updated.error) throw new Error(updated.error.message);
    return parseSessionRow(updated.data);
  },

  async updateSessionShortageSpectators(
    sessionId: string,
    currentSettings: SessionSettings,
    shortageSpectatorIds: readonly string[],
  ): Promise<SessionRecord> {
    const api = resolveSessionApiRepository();
    if (api) {
      return api.updateSessionShortageSpectators(sessionId, currentSettings, shortageSpectatorIds);
    }

    const client = requireClient();
    const updated = await client
      .from("sessions")
      .update({
        settings_json: {
          ...currentSettings,
          shortageSpectatorIds: [...shortageSpectatorIds],
        },
      })
      .eq("id", sessionId)
      .select("*")
      .single();

    if (updated.error) throw new Error(updated.error.message);
    return parseSessionRow(updated.data);
  },

  async updateSessionGameType(
    sessionId: string,
    currentSettings: SessionSettings,
    gameType: GameType,
  ): Promise<SessionRecord> {
    const api = resolveSessionApiRepository();
    if (api) return api.updateSessionGameType(sessionId, currentSettings, gameType);

    const client = requireClient();
    const updated = await client
      .from("sessions")
      .update({
        settings_json: {
          ...currentSettings,
          gameType,
          activeRoundLineup: null,
        },
      })
      .eq("id", sessionId)
      .select("*")
      .single();

    if (updated.error) throw new Error(updated.error.message);
    return parseSessionRow(updated.data);
  },

  async updateSessionChinchiroRates(
    sessionId: string,
    currentSettings: SessionSettings,
    chinchiroRates: ChinchiroHandRateSetting,
  ): Promise<SessionRecord> {
    const api = resolveSessionApiRepository();
    if (api) return api.updateSessionChinchiroRates(sessionId, currentSettings, chinchiroRates);

    const validated = parseChinchiroHandRateSetting(chinchiroRates);
    const client = requireClient();
    const updated = await client
      .from("sessions")
      .update({
        settings_json: {
          ...currentSettings,
          chinchiroRates: validated,
        },
      })
      .eq("id", sessionId)
      .select("*")
      .single();

    if (updated.error) throw new Error(updated.error.message);
    return parseSessionRow(updated.data);
  },

  async recordOnlineRound(input: RecordOnlineRoundInput): Promise<void> {
    const api = resolveSessionApiRepository();
    if (api) return api.recordOnlineRound(input);

    await executeRecordOnlineRound(requireClient(), input);
  },

  async addChipsToParticipant(input: {
    readonly sessionId: string;
    readonly participantId: string;
    readonly amount: number;
  }): Promise<void> {
    const api = resolveSessionApiRepository();
    if (api) {
      const sessionId = input.sessionId.trim();
      if (!sessionId) {
        throw new Error("セッションIDの形式が不正です");
      }
      return api.addChipsToParticipant({
        sessionId,
        participantId: input.participantId,
        amount: input.amount,
      });
    }

    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new Error("追加チップは正の整数である必要があります");
    }
    const client = requireClient();
    await applyParticipantChipDeltaWithRetry(client, input.participantId, {
      chipDelta: input.amount,
      addedDelta: input.amount,
    });
  },

  async saveLocalSessionHistory(input: {
    readonly hostUser: AppUserRecord;
    readonly settings: Record<string, unknown>;
    readonly participants: readonly {
      readonly displayName: string;
      readonly seatOrder: number;
      readonly initialChips: number;
      readonly addedChips: number;
      readonly currentChips: number;
    }[];
  }): Promise<string> {
    const api = resolveSessionApiRepository();
    if (api) return api.saveLocalSessionHistory(input);

    const client = requireClient();
    const now = new Date().toISOString();

    const created = await client
      .from("sessions")
      .insert({
        mode: "local",
        status: "finished",
        invite_code: null,
        host_user_id: input.hostUser.id,
        settings_json: input.settings,
        ended_at: now,
      })
      .select("id")
      .single();

    if (created.error || !created.data?.id) {
      throw new Error(created.error?.message ?? "ローカル履歴の保存に失敗しました");
    }

    const sessionId = String(created.data.id);
    const rows = input.participants.map((p, index) => ({
      session_id: sessionId,
      user_id: index === 0 ? input.hostUser.id : null,
      display_name: p.displayName,
      seat_order: p.seatOrder,
      initial_chips: p.initialChips,
      added_chips: p.addedChips,
      current_chips: p.currentChips,
    }));

    const inserted = await client.from("session_participants").insert(rows);
    if (inserted.error) throw new Error(inserted.error.message);
    return sessionId;
  },

  async listUserSessionHistory(userId: string): Promise<SessionHistoryItem[]> {
    const api = resolveSessionApiRepository();
    if (api) return api.listUserSessionHistory(userId);

    const client = requireClient();

    const memberships = await client
      .from("session_participants")
      .select("session_id")
      .eq("user_id", userId);
    if (memberships.error) throw new Error(memberships.error.message);

    const sessionIds = Array.from(
      new Set((memberships.data ?? []).map((row) => String(row.session_id))),
    );
    if (sessionIds.length === 0) return [];

    const sessionsRes = await client
      .from("sessions")
      .select("*")
      .in("id", sessionIds)
      .order("created_at", { ascending: false })
      .limit(HISTORY_SESSION_LIMIT);
    if (sessionsRes.error) throw new Error(sessionsRes.error.message);

    const parsedSessions: ParsedSessionHistoryRow[] = [];
    for (const raw of sessionsRes.data ?? []) {
      const parsed = safeParseSessionHistoryRow(raw);
      if (parsed) parsedSessions.push(parsed);
    }
    if (parsedSessions.length === 0) return [];

    const targetSessionIds = parsedSessions.map(({ session }) => session.id);
    const onlineSessionIds = parsedSessions
      .filter(({ session }) => session.mode === "online")
      .map(({ session }) => session.id);

    const [participantsRes, rawRoundRows] = await Promise.all([
      client
        .from("session_participants")
        .select("*")
        .in("session_id", targetSessionIds)
        .order("seat_order", { ascending: true }),
      fetchOnlineSessionRounds(client, onlineSessionIds),
    ]);

    if (participantsRes.error) throw new Error(participantsRes.error.message);

    const participantsBySession = groupParticipantsBySession(participantsRes.data ?? []);
    const { roundsBySession, incomplete } = groupRoundsBySession(rawRoundRows);

    return parsedSessions.map(({ session, rawSettingsJson }) => {
      const participants = participantsBySession.get(session.id) ?? [];
      const rounds =
        session.mode === "online"
          ? toOnlineReplayRounds(
              incomplete.has(session.id) ? [] : (roundsBySession.get(session.id) ?? []),
              participants,
            )
          : parseSettingsReplay(rawSettingsJson, participants.length);
      return {
        session,
        participants,
        rounds,
      };
    });
  },
};

function groupParticipantsBySession(rawRows: readonly unknown[]): Map<string, ParticipantRecord[]> {
  const grouped = new Map<string, ParticipantRecord[]>();
  for (const raw of rawRows) {
    const parsed = safeParseParticipantRow(raw);
    if (!parsed) continue;
    const list = grouped.get(parsed.sessionId) ?? [];
    list.push(parsed);
    grouped.set(parsed.sessionId, list);
  }
  return grouped;
}

function groupRoundsBySession(rawRows: readonly unknown[]): {
  roundsBySession: Map<string, SessionRoundRecord[]>;
  incomplete: Set<string>;
} {
  const roundsBySession = new Map<string, SessionRoundRecord[]>();
  const incomplete = new Set<string>();
  for (const raw of rawRows) {
    const parsed = safeParseSessionRoundRow(raw);
    if (!parsed) {
      if (
        raw &&
        typeof raw === "object" &&
        "session_id" in raw &&
        typeof raw.session_id === "string"
      ) {
        incomplete.add(raw.session_id);
      }
      continue;
    }
    const list = roundsBySession.get(parsed.sessionId) ?? [];
    list.push(parsed);
    roundsBySession.set(parsed.sessionId, list);
  }
  return { roundsBySession, incomplete };
}
