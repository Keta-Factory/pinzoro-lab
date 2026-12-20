import type { SupabaseClient } from "@supabase/supabase-js";
import type { GameType } from "@/domain/session/session";
import type { ParticipantRecord } from "@/infrastructure/db/mappers";
import {
  type PendingSettlement,
  parseSessionSettings,
  type SessionSettings,
} from "@/infrastructure/db/sessionSettings.schema";

const CHIP_UPDATE_MAX_RETRIES = 5;

interface ParticipantChipRow {
  readonly addedChips: number;
  readonly currentChips: number;
}

export interface RecordOnlineRoundInput {
  readonly sessionId: string;
  readonly gameType: GameType;
  readonly cycleNo: number;
  readonly roundNo: number;
  readonly parentParticipantId: string;
  readonly chipDeltas: Readonly<Record<string, number>>;
  readonly participants?: readonly ParticipantRecord[];
}

async function fetchParticipantChipRow(
  client: SupabaseClient,
  participantId: string,
): Promise<ParticipantChipRow> {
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

  return { addedChips, currentChips };
}

export async function applyParticipantChipDeltaWithRetry(
  client: SupabaseClient,
  participantId: string,
  deltas: { readonly chipDelta: number; readonly addedDelta: number },
): Promise<void> {
  for (let attempt = 0; attempt < CHIP_UPDATE_MAX_RETRIES; attempt += 1) {
    const row = await fetchParticipantChipRow(client, participantId);
    const updated = await client
      .from("session_participants")
      .update({
        added_chips: row.addedChips + deltas.addedDelta,
        current_chips: row.currentChips + deltas.chipDelta,
      })
      .eq("id", participantId)
      .eq("added_chips", row.addedChips)
      .eq("current_chips", row.currentChips)
      .select("id");

    if (updated.error) throw new Error(updated.error.message);
    if ((updated.data?.length ?? 0) > 0) {
      return;
    }
  }

  throw new Error("チップ残高の同時更新が競合しました。再試行してください");
}

async function applyParticipantSettlementWithRetry(
  client: SupabaseClient,
  participantId: string,
  input: {
    readonly chipDelta: number;
    readonly targetBaseChips: number;
    readonly initialRow?: ParticipantChipRow;
  },
): Promise<void> {
  const expectedBaseBefore = input.targetBaseChips - input.chipDelta;

  for (let attempt = 0; attempt < CHIP_UPDATE_MAX_RETRIES; attempt += 1) {
    const row =
      attempt === 0 && input.initialRow
        ? input.initialRow
        : await fetchParticipantChipRow(client, participantId);

    const currentBaseChips = row.currentChips - row.addedChips;
    if (currentBaseChips === input.targetBaseChips) {
      return;
    }
    if (currentBaseChips !== expectedBaseBefore) {
      throw new Error("参加者のチップ残高に不整合が検出されました");
    }

    const updated = await client
      .from("session_participants")
      .update({
        added_chips: row.addedChips,
        current_chips: row.addedChips + input.targetBaseChips,
      })
      .eq("id", participantId)
      .eq("added_chips", row.addedChips)
      .eq("current_chips", row.currentChips)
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
  client: SupabaseClient,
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
  client: SupabaseClient,
  input: RecordOnlineRoundInput,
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

function readRecordedTargetBaseChips(
  pending: PendingSettlement,
  participantId: string,
): number | undefined {
  const map = pending.targetBaseChips;
  if (!map || !Object.hasOwn(map, participantId)) return undefined;
  return map[participantId];
}

async function settleParticipantEntry(
  client: SupabaseClient,
  sessionId: string,
  currentSettings: SessionSettings,
  pending: PendingSettlement,
  participantId: string,
  chipDelta: number,
): Promise<PendingSettlement> {
  let nextPending = pending;
  let targetBaseChips = readRecordedTargetBaseChips(nextPending, participantId);
  let initialRow: ParticipantChipRow | undefined;

  if (targetBaseChips === undefined) {
    initialRow = await fetchParticipantChipRow(client, participantId);
    targetBaseChips = initialRow.currentChips - initialRow.addedChips + chipDelta;
    nextPending = {
      ...nextPending,
      targetBaseChips: {
        ...nextPending.targetBaseChips,
        [participantId]: targetBaseChips,
      },
    };
    await persistSessionPendingSettlement(client, sessionId, currentSettings, nextPending);
  }

  await applyParticipantSettlementWithRetry(client, participantId, {
    chipDelta,
    targetBaseChips,
    initialRow,
  });

  const nextAppliedIds = Array.from(new Set([...nextPending.appliedParticipantIds, participantId]));
  nextPending = { ...nextPending, appliedParticipantIds: nextAppliedIds };
  await persistSessionPendingSettlement(client, sessionId, currentSettings, nextPending);
  return nextPending;
}

export async function executeRecordOnlineRound(
  client: SupabaseClient,
  input: RecordOnlineRoundInput,
): Promise<void> {
  const resolved = await loadOrInitPendingSettlement(client, input);
  if (!resolved) return;

  const { currentSettings } = resolved;
  let { pending } = resolved;
  const appliedIds = new Set(pending.appliedParticipantIds);
  const entries = Object.entries(pending.chipDeltas).filter(([, delta]) => delta !== 0);

  for (const [participantId, chipDelta] of entries) {
    if (appliedIds.has(participantId)) continue;
    pending = await settleParticipantEntry(
      client,
      input.sessionId,
      currentSettings,
      pending,
      participantId,
      chipDelta,
    );
    appliedIds.add(participantId);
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
}
