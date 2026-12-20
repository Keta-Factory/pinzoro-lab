import * as Crypto from "expo-crypto";
import type { ChinchiroHandRateSetting } from "@/domain/games/chinchiro/gameSettings";
import {
  DEFAULT_PRESENTATION_FREQUENCY,
  type PresentationFrequency,
} from "@/domain/games/chinchiro/presentationFrequency.data";
import type { ReplayRound } from "@/domain/session/replay";
import type { GameType } from "@/domain/session/session";
import {
  type AppUserRecord,
  type LastRoundSummary,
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
  type ActiveRoundLineup,
  type PendingSettlement,
  parseChinchiroHandRateSetting,
  parseSessionSettings,
  type SessionSettings,
} from "@/infrastructure/db/sessionSettings.schema";
import { getSupabaseClient } from "@/infrastructure/supabase/client";

const INVITE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const HISTORY_SESSION_LIMIT = 30;
const ROUNDS_PAGE_SIZE = 500;
const CHIP_UPDATE_MAX_RETRIES = 5;

function generateInviteCode(length = 6): string {
  const bytes = Crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => INVITE_CODE_ALPHABET[b % INVITE_CODE_ALPHABET.length]).join("");
}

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
}

function requireClient() {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error("Supabase の環境変数が設定されていません");
  }
  return client;
}

async function applyParticipantChipDeltaWithRetry(
  client: ReturnType<typeof requireClient>,
  participantId: string,
  deltas: { readonly chipDelta: number; readonly addedDelta: number },
): Promise<void> {
  for (let attempt = 0; attempt < CHIP_UPDATE_MAX_RETRIES; attempt += 1) {
    const current = await client
      .from("session_participants")
      .select("added_chips, current_chips")
      .eq("id", participantId)
      .single();

    if (current.error) throw new Error(current.error.message);

    const addedChips = current.data?.added_chips;
    const currentChips = current.data?.current_chips;
    if (
      typeof addedChips !== "number" ||
      typeof currentChips !== "number" ||
      !Number.isInteger(addedChips) ||
      !Number.isInteger(currentChips)
    ) {
      throw new Error("参加者のチップ残高の取得に失敗しました");
    }

    const updated = await client
      .from("session_participants")
      .update({
        added_chips: addedChips + deltas.addedDelta,
        current_chips: currentChips + deltas.chipDelta,
      })
      .eq("id", participantId)
      .eq("added_chips", addedChips)
      .eq("current_chips", currentChips)
      .select("id");

    if (updated.error) throw new Error(updated.error.message);
    if ((updated.data?.length ?? 0) > 0) {
      return;
    }
  }

  throw new Error("チップ残高の同時更新が競合しました。再試行してください");
}

function isDuplicateRoundInsertError(error: {
  readonly code?: string;
  readonly message: string;
}): boolean {
  return (
    error.code === "23505" ||
    error.message.includes("duplicate key") ||
    error.message.includes("session_rounds_unique_no")
  );
}

async function persistSessionPendingSettlement(
  client: ReturnType<typeof requireClient>,
  sessionId: string,
  currentSettings: SessionSettings,
  pendingSettlement: PendingSettlement | null,
): Promise<void> {
  const updated = await client
    .from("sessions")
    .update({
      settings_json: {
        ...currentSettings,
        pendingSettlement,
      },
    })
    .eq("id", sessionId);
  if (updated.error) throw new Error(updated.error.message);
}

async function loadOrInitPendingSettlement(
  client: ReturnType<typeof requireClient>,
  input: {
    readonly sessionId: string;
    readonly gameType: GameType;
    readonly cycleNo: number;
    readonly roundNo: number;
    readonly parentParticipantId: string;
    readonly chipDeltas: Readonly<Record<string, number>>;
  },
): Promise<{
  readonly currentSettings: SessionSettings;
  readonly pending: PendingSettlement;
} | null> {
  const sessionRes = await client
    .from("sessions")
    .select("settings_json")
    .eq("id", input.sessionId)
    .single();
  if (sessionRes.error) throw new Error(sessionRes.error.message);
  const currentSettings = parseSessionSettings(sessionRes.data?.settings_json ?? {});

  const existing = currentSettings.pendingSettlement;
  if (existing) {
    if (existing.roundNo !== input.roundNo) {
      throw new Error("未完了の精算が残っています。先に前回の精算を完了してください");
    }
    return { currentSettings, pending: existing };
  }

  const existingRound = await client
    .from("session_rounds")
    .select("round_no")
    .eq("session_id", input.sessionId)
    .eq("round_no", input.roundNo)
    .limit(1);
  if (existingRound.error) throw new Error(existingRound.error.message);
  if ((existingRound.data?.length ?? 0) > 0) {
    return null;
  }

  const pending: PendingSettlement = {
    roundNo: input.roundNo,
    cycleNo: input.cycleNo,
    gameType: input.gameType,
    parentParticipantId: input.parentParticipantId,
    chipDeltas: { ...input.chipDeltas },
    appliedParticipantIds: [],
  };
  await persistSessionPendingSettlement(client, input.sessionId, currentSettings, pending);
  return { currentSettings, pending };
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
    const client = requireClient();
    const inviteCode = generateInviteCode();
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
    const client = requireClient();
    const payload =
      status === "finished" ? { status, ended_at: new Date().toISOString() } : { status };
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

  async recordOnlineRound(input: {
    readonly sessionId: string;
    readonly gameType: GameType;
    readonly cycleNo: number;
    readonly roundNo: number;
    readonly parentParticipantId: string;
    readonly chipDeltas: Readonly<Record<string, number>>;
    readonly participants?: readonly ParticipantRecord[];
  }): Promise<void> {
    const client = requireClient();
    const resolved = await loadOrInitPendingSettlement(client, input);
    if (!resolved) return;

    const { currentSettings } = resolved;
    let { pending } = resolved;
    const appliedIds = new Set(pending.appliedParticipantIds);
    const entries = Object.entries(pending.chipDeltas).filter(([, delta]) => delta !== 0);

    for (const [participantId, chipDelta] of entries) {
      if (appliedIds.has(participantId)) continue;
      await applyParticipantChipDeltaWithRetry(client, participantId, {
        chipDelta,
        addedDelta: 0,
      });
      appliedIds.add(participantId);
      pending = { ...pending, appliedParticipantIds: [...appliedIds] };
      await persistSessionPendingSettlement(client, input.sessionId, currentSettings, pending);
    }

    const roundInsert = await client.from("session_rounds").insert({
      session_id: input.sessionId,
      game_type: pending.gameType,
      cycle_no: pending.cycleNo,
      round_no: pending.roundNo,
      parent_participant_id: pending.parentParticipantId,
      result_json: { chipDeltas: pending.chipDeltas },
    });
    if (roundInsert.error && !isDuplicateRoundInsertError(roundInsert.error)) {
      throw new Error(roundInsert.error.message);
    }

    await persistSessionPendingSettlement(client, input.sessionId, currentSettings, null);
  },

  async addChipsToParticipant(input: {
    readonly participantId: string;
    readonly amount: number;
  }): Promise<void> {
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
