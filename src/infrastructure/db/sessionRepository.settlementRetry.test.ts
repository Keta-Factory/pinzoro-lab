import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { supabaseSessionRepository } from "./sessionRepository";

vi.mock("expo-crypto", () => ({
  getRandomValues: (arr: Uint8Array) => arr.fill(0),
}));
vi.mock("@/infrastructure/supabase/client", () => ({ getSupabaseClient: () => client }));

const SESSION_ID = "20000000-0000-4000-8000-000000000001";
const PLAYER_A = "20000000-0000-4000-8000-000000000011";
const PLAYER_B = "20000000-0000-4000-8000-000000000012";

const request = vi.fn<typeof fetch>();
const client = createClient("https://example.invalid", "test", {
  global: { fetch: request },
  auth: { persistSession: false, autoRefreshToken: false },
});

interface ParticipantRow {
  id: string;
  session_id: string;
  user_id: string;
  seat_order: number;
  display_name: string;
  initial_chips: number;
  added_chips: number;
  current_chips: number;
}

interface StoredRoundRow {
  session_id: string;
  game_type: string;
  cycle_no: number;
  round_no: number;
  parent_participant_id: string;
  result_json: { chipDeltas: Record<string, number> };
}

interface PendingSettlementPatch {
  appliedParticipantIds?: unknown;
  targetBaseChips?: unknown;
}

interface MockDbOptions {
  readonly failSessionPatch?: (nextSettings: Record<string, unknown>) => boolean;
  readonly onAfterParticipantPatch?: (targetId: string, row: ParticipantRow) => Response | null;
}

function createInitialParticipants(
  initialChipsA: number,
  initialChipsB: number,
): Record<string, ParticipantRow> {
  return {
    [PLAYER_A]: {
      id: PLAYER_A,
      session_id: SESSION_ID,
      user_id: PLAYER_A,
      seat_order: 0,
      display_name: "A",
      initial_chips: initialChipsA,
      added_chips: 0,
      current_chips: initialChipsA,
    },
    [PLAYER_B]: {
      id: PLAYER_B,
      session_id: SESSION_ID,
      user_id: PLAYER_B,
      seat_order: 1,
      display_name: "B",
      initial_chips: initialChipsB,
      added_chips: 0,
      current_chips: initialChipsB,
    },
  };
}

function handleSessionRequest(
  url: URL,
  method: string,
  init: RequestInit | undefined,
  state: { settingsJson: Record<string, unknown> },
  options?: MockDbOptions,
): Response {
  if (method === "GET") {
    if (url.searchParams.get("select") === "settings_json") {
      return Response.json({ settings_json: state.settingsJson });
    }
    return Response.json({
      id: SESSION_ID,
      mode: "online",
      status: "playing",
      invite_code: null,
      host_user_id: PLAYER_A,
      created_at: "2026-12-20T00:00:00Z",
      ended_at: null,
      settings_json: state.settingsJson,
    });
  }
  if (method !== "PATCH") return Response.json([]);
  const body = JSON.parse(String(init?.body ?? "{}")) as {
    settings_json?: Record<string, unknown>;
  };
  const nextSettings = body.settings_json ?? {};
  if (options?.failSessionPatch?.(nextSettings)) {
    return Response.json({ message: "failed to persist appliedParticipantIds" }, { status: 500 });
  }
  state.settingsJson = structuredClone(nextSettings);
  return Response.json([]);
}

function handleParticipantGet(url: URL, participants: Record<string, ParticipantRow>): Response {
  const targetId = url.searchParams.get("id")?.replace(/^eq\./, "");
  if (!targetId) {
    return Response.json(Object.values(participants).sort((a, b) => a.seat_order - b.seat_order));
  }
  const row = participants[targetId];
  if (!row) return Response.json([]);
  return Response.json({ added_chips: row.added_chips, current_chips: row.current_chips });
}

function handleParticipantPatch(
  url: URL,
  init: RequestInit | undefined,
  participants: Record<string, ParticipantRow>,
  options?: MockDbOptions,
): Response {
  const targetId = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
  const row = participants[targetId];
  if (!row) return Response.json([]);
  const expectedAdded = Number(url.searchParams.get("added_chips")?.replace(/^eq\./, ""));
  const expectedCurrent = Number(url.searchParams.get("current_chips")?.replace(/^eq\./, ""));
  if (row.added_chips !== expectedAdded || row.current_chips !== expectedCurrent) {
    return Response.json([]);
  }
  const body = JSON.parse(String(init?.body ?? "{}")) as {
    added_chips: number;
    current_chips: number;
  };
  row.added_chips = body.added_chips;
  row.current_chips = body.current_chips;
  return options?.onAfterParticipantPatch?.(targetId, row) ?? Response.json([{ id: targetId }]);
}

function handleRoundRequest(
  url: URL,
  method: string,
  init: RequestInit | undefined,
  rounds: StoredRoundRow[],
): Response {
  if (method === "GET") {
    const roundNoParam = url.searchParams.get("round_no")?.replace(/^eq\./, "");
    if (roundNoParam) {
      return Response.json(rounds.filter((r) => r.round_no === Number(roundNoParam)));
    }
    const latest = [...rounds].sort((a, b) => b.round_no - a.round_no).slice(0, 1);
    const range = latest.length > 0 ? `0-0/${rounds.length}` : "*/0";
    return Response.json(latest, { headers: { "Content-Range": range } });
  }
  if (method !== "POST") return Response.json([]);
  const body = JSON.parse(String(init?.body ?? "{}")) as StoredRoundRow;
  if (rounds.some((r) => r.round_no === body.round_no)) {
    return Response.json(
      { code: "23505", message: "duplicate key value violates session_rounds_unique_no" },
      { status: 409 },
    );
  }
  rounds.push(structuredClone(body));
  return Response.json({}, { status: 201 });
}

function createInMemoryOnlineDb(initialChipsA = 1000, initialChipsB = 1000) {
  const participants = createInitialParticipants(initialChipsA, initialChipsB);
  const state: { settingsJson: Record<string, unknown> } = {
    settingsJson: {
      gameType: "chinchiro",
      initialChips: 1000,
      baseBet: 100,
    },
  };
  const rounds: StoredRoundRow[] = [];

  const installMock = (options?: MockDbOptions) => {
    request.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.pathname.endsWith("/sessions")) {
        return handleSessionRequest(url, method, init, state, options);
      }
      if (url.pathname.endsWith("/session_participants")) {
        return method === "GET"
          ? handleParticipantGet(url, participants)
          : handleParticipantPatch(url, init, participants, options);
      }
      if (url.pathname.endsWith("/session_rounds")) {
        return handleRoundRequest(url, method, init, rounds);
      }
      return Response.json([]);
    });
  };

  return {
    participants,
    rounds,
    getSettings: () => state.settingsJson,
    setSettings: (next: Record<string, unknown>) => {
      state.settingsJson = structuredClone(next);
    },
    installMock,
  };
}

function createFailAppliedSaveOnce(targetId: string) {
  let shouldFail = true;
  return (nextSettings: Record<string, unknown>): boolean => {
    const pending = nextSettings.pendingSettlement as PendingSettlementPatch | null | undefined;
    const applied = Array.isArray(pending?.appliedParticipantIds)
      ? pending.appliedParticipantIds
      : [];
    if (shouldFail && applied.includes(targetId)) {
      shouldFail = false;
      return true;
    }
    return false;
  };
}

const ROUND1_PAYLOAD = {
  sessionId: SESSION_ID,
  gameType: "chinchiro" as const,
  cycleNo: 1,
  roundNo: 1,
  parentParticipantId: PLAYER_B,
  chipDeltas: { [PLAYER_A]: -200, [PLAYER_B]: 200 },
};

describe("recordOnlineRound 残高更新直後の反映済みID保存失敗と再試行", () => {
  it("Aの残高更新成功直後にappliedParticipantIds保存だけ失敗しても再試行で二重反映せず次局へ進める", async () => {
    const db = createInMemoryOnlineDb(1000, 1000);
    db.installMock({ failSessionPatch: createFailAppliedSaveOnce(PLAYER_A) });

    await expect(supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD)).rejects.toThrow(
      "failed to persist appliedParticipantIds",
    );

    expect(db.participants[PLAYER_A]?.current_chips).toBe(800);
    expect(db.participants[PLAYER_B]?.current_chips).toBe(1000);
    expect(db.rounds).toHaveLength(0);
    expect(db.getSettings().pendingSettlement).toMatchObject({
      roundNo: 1,
      appliedParticipantIds: [],
      targetBaseChips: { [PLAYER_A]: 800 },
    });

    await supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD);

    expect(db.participants[PLAYER_A]?.current_chips).toBe(800);
    expect(db.participants[PLAYER_B]?.current_chips).toBe(1200);
    expect(db.rounds).toHaveLength(1);
    expect(db.rounds[0]?.round_no).toBe(1);
    expect(db.getSettings().pendingSettlement).toBeNull();

    const snapshotAfterRound1 = await supabaseSessionRepository.loadRoomSnapshot(SESSION_ID);
    expect(snapshotAfterRound1.roundCount).toBe(1);
    expect(snapshotAfterRound1.session.settings.pendingSettlement).toBeNull();

    await supabaseSessionRepository.recordOnlineRound({
      sessionId: SESSION_ID,
      gameType: "chinchiro",
      cycleNo: 1,
      roundNo: 2,
      parentParticipantId: PLAYER_A,
      chipDeltas: { [PLAYER_A]: 100, [PLAYER_B]: -100 },
    });

    expect(db.participants[PLAYER_A]?.current_chips).toBe(900);
    expect(db.participants[PLAYER_B]?.current_chips).toBe(1100);
    expect(db.rounds).toHaveLength(2);
    expect(db.getSettings().pendingSettlement).toBeNull();
  });

  it("Bの残高更新成功直後にappliedParticipantIds保存だけ失敗しても再試行で二重反映せず次局へ進める", async () => {
    const db = createInMemoryOnlineDb(1000, 1000);
    db.installMock({ failSessionPatch: createFailAppliedSaveOnce(PLAYER_B) });

    await expect(supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD)).rejects.toThrow(
      "failed to persist appliedParticipantIds",
    );

    expect(db.participants[PLAYER_A]?.current_chips).toBe(800);
    expect(db.participants[PLAYER_B]?.current_chips).toBe(1200);
    expect(db.rounds).toHaveLength(0);
    expect(db.getSettings().pendingSettlement).toMatchObject({
      roundNo: 1,
      appliedParticipantIds: [PLAYER_A],
      targetBaseChips: { [PLAYER_A]: 800, [PLAYER_B]: 1200 },
    });

    await supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD);

    expect(db.participants[PLAYER_A]?.current_chips).toBe(800);
    expect(db.participants[PLAYER_B]?.current_chips).toBe(1200);
    expect(db.rounds).toHaveLength(1);
    expect(db.getSettings().pendingSettlement).toBeNull();
  });

  it("残高更新PATCHがDB反映後に応答エラーとなっても再試行で二重反映しない", async () => {
    const db = createInMemoryOnlineDb(1000, 1000);
    let dropAResponseOnce = true;

    db.installMock({
      onAfterParticipantPatch: (targetId) => {
        if (dropAResponseOnce && targetId === PLAYER_A) {
          dropAResponseOnce = false;
          return Response.json({ message: "connection reset after commit" }, { status: 500 });
        }
        return null;
      },
    });

    await expect(supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD)).rejects.toThrow(
      "connection reset after commit",
    );
    expect(db.participants[PLAYER_A]?.current_chips).toBe(800);
    expect(db.participants[PLAYER_B]?.current_chips).toBe(1000);

    await supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD);

    expect(db.participants[PLAYER_A]?.current_chips).toBe(800);
    expect(db.participants[PLAYER_B]?.current_chips).toBe(1200);
    expect(db.rounds).toHaveLength(1);
    expect(db.getSettings().pendingSettlement).toBeNull();
  });

  it("A残高更新直後の保存失敗後にAがリバイしても再試行でリバイと精算の両方を正確に保持する", async () => {
    const db = createInMemoryOnlineDb(100, 1000);
    db.installMock({ failSessionPatch: createFailAppliedSaveOnce(PLAYER_A) });

    await expect(supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD)).rejects.toThrow(
      "failed to persist appliedParticipantIds",
    );
    expect(db.participants[PLAYER_A]?.current_chips).toBe(-100);
    expect(db.getSettings().pendingSettlement).toMatchObject({
      targetBaseChips: { [PLAYER_A]: -100 },
    });

    await supabaseSessionRepository.addChipsToParticipant({
      sessionId: SESSION_ID,
      participantId: PLAYER_A,
      amount: 500,
    });
    expect(db.participants[PLAYER_A]).toMatchObject({ added_chips: 500, current_chips: 400 });

    await supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD);

    expect(db.participants[PLAYER_A]).toMatchObject({ added_chips: 500, current_chips: 400 });
    expect(db.participants[PLAYER_B]?.current_chips).toBe(1200);
    expect(db.rounds).toHaveLength(1);
    expect(db.getSettings().pendingSettlement).toBeNull();
  });

  it("記録済みtargetBaseChipsと現在残高が精算前後のどちらとも一致しない場合は上書きせずエラーにする", async () => {
    const db = createInMemoryOnlineDb(1000, 1000);
    db.setSettings({
      gameType: "chinchiro",
      initialChips: 1000,
      baseBet: 100,
      pendingSettlement: {
        roundNo: 1,
        cycleNo: 1,
        gameType: "chinchiro",
        parentParticipantId: PLAYER_B,
        chipDeltas: { [PLAYER_A]: -200, [PLAYER_B]: 200 },
        appliedParticipantIds: [],
        targetBaseChips: { [PLAYER_A]: 500 },
      },
    });
    db.installMock();

    await expect(supabaseSessionRepository.recordOnlineRound(ROUND1_PAYLOAD)).rejects.toThrow(
      "参加者のチップ残高に不整合が検出されました",
    );
    expect(db.participants[PLAYER_A]?.current_chips).toBe(1000);
    expect(db.rounds).toHaveLength(0);
  });
});
