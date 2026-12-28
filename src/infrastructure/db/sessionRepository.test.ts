import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { supabaseSessionRepository } from "./sessionRepository";

vi.mock("expo-crypto", () => ({
  getRandomValues: (arr: Uint8Array) => arr.fill(0),
}));
vi.mock("@/infrastructure/supabase/client", () => ({ getSupabaseClient: () => client }));

const id = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const request = vi.fn<typeof fetch>();
const client = createClient("https://example.invalid", "test", {
  global: { fetch: request },
  auth: { persistSession: false, autoRefreshToken: false },
});
const session = {
  id,
  mode: "online",
  status: "finished",
  invite_code: null,
  host_user_id: id,
  created_at: "2026-12-14",
  ended_at: null,
  settings_json: {},
};
const participants = [id, other].map((pid, i) => ({
  id: pid,
  session_id: id,
  user_id: pid,
  seat_order: i,
  display_name: "ゲスト",
  initial_chips: 1000,
  added_chips: 0,
  current_chips: 1000,
}));
const round = {
  session_id: id,
  game_type: "blackjack",
  result_json: { chipDeltas: { [other]: 100, [id]: -100 } },
};
async function history(rows: unknown[], sessions: unknown[] = [session]) {
  request.mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/sessions")) return Response.json(sessions);
    if (url.pathname.endsWith("/session_participants")) return Response.json(participants);
    const offset = Number(url.searchParams.get("offset"));
    return Response.json(rows.slice(offset, offset + Number(url.searchParams.get("limit"))));
  });
  return supabaseSessionRepository.listUserSessionHistory(id);
}

it("取得上限を超える履歴も局順と参加者順を維持する", async () => {
  const [item] = await history(
    Array.from({ length: 620 }, (_, i) => ({ ...round, round_no: i + 1 })),
  );
  expect(item?.rounds).toHaveLength(620);
  expect(item?.rounds[619]).toEqual({ gameType: "blackjack", deltas: [-100, 100] });
});
it("途中や末尾の局が壊れている場合は最終収支だけを残す", async () => {
  for (const rows of [
    [{ ...round, round_no: 2 }],
    [
      { ...round, round_no: 1 },
      { ...round, round_no: 2, result_json: null },
    ],
  ]) {
    const [item] = await history(rows);
    expect(item?.participants).toHaveLength(2);
    expect(item?.rounds).toEqual([]);
  }
});
it("1台回しは保存した増減を復元し、旧履歴は内訳を推測しない", async () => {
  const replay = [{ gameType: "chinchiro", deltas: [100, -100] }];
  const local = { ...session, mode: "local" };
  const result = await history(
    [],
    [
      { ...local, settings_json: { replay } },
      { ...local, id: other },
    ],
  );
  expect(result.map((item) => item.rounds)).toEqual([replay, []]);
});

it("ページの境界で進行中の対戦に局が増えても、終了済みの最終局を残す", async () => {
  const rows = [id, other].flatMap((session_id) =>
    Array.from({ length: 500 }, (_, i) => ({ ...round, session_id, round_no: i + 1 })),
  );
  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/sessions"))
      return Response.json([
        { ...session, status: "playing" },
        { ...session, id: other },
      ]);
    if (url.pathname.endsWith("/session_participants"))
      return Response.json([
        ...participants,
        ...participants.map((p) => ({ ...p, session_id: other })),
      ]);
    const offset = Number(url.searchParams.get("offset"));
    if (offset === 500 && rows.length === 1000) rows.splice(500, 0, { ...round, round_no: 501 });
    const page = rows.slice(offset, offset + Number(url.searchParams.get("limit")));
    const total = new Headers(init?.headers).get("prefer")?.includes("count=exact")
      ? rows.length
      : "*";
    return Response.json(page, {
      headers: { "Content-Range": `${offset}-${offset + page.length - 1}/${total}` },
    });
  });
  const result = await supabaseSessionRepository.listUserSessionHistory(id);
  expect(result.map((item) => item.rounds.length)).toEqual([501, 500]);
});

it("loadRoomSnapshot は最新局のサマリーと総局数を1クエリで取得する", async () => {
  request.mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/sessions")) {
      return Response.json({ ...session, status: "playing" });
    }
    if (url.pathname.endsWith("/session_participants")) {
      return Response.json(participants);
    }
    if (url.pathname.endsWith("/session_rounds")) {
      return Response.json([{ round_no: 4, cycle_no: 2, parent_participant_id: other }], {
        headers: { "Content-Range": "0-0/4" },
      });
    }
    return Response.json([]);
  });

  const snapshot = await supabaseSessionRepository.loadRoomSnapshot(id);
  expect(snapshot.roundCount).toBe(4);
  expect(snapshot.lastRound).toEqual({
    roundNo: 4,
    cycleNo: 2,
    parentParticipantId: other,
  });

  request.mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/sessions")) {
      return Response.json({ ...session, status: "waiting" });
    }
    if (url.pathname.endsWith("/session_participants")) {
      return Response.json(participants);
    }
    return Response.json([], { headers: { "Content-Range": "*/0" } });
  });

  const emptySnapshot = await supabaseSessionRepository.loadRoomSnapshot(id);
  expect(emptySnapshot.roundCount).toBe(0);
  expect(emptySnapshot.lastRound).toBeNull();
});

function handleCasParticipantRequest(
  url: URL,
  init: RequestInit | undefined,
  dbRows: Record<string, { added_chips: number; current_chips: number }>,
  onBeforePatch?: (targetId: string, row: { added_chips: number; current_chips: number }) => void,
): Response {
  const method = (init?.method ?? "GET").toUpperCase();
  const targetId = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
  const row = dbRows[targetId];
  if (!row) return Response.json([]);

  if (method === "GET") {
    return Response.json({ added_chips: row.added_chips, current_chips: row.current_chips });
  }
  if (method !== "PATCH") return Response.json([]);

  const expectedAdded = Number(url.searchParams.get("added_chips")?.replace(/^eq\./, ""));
  const expectedCurrent = Number(url.searchParams.get("current_chips")?.replace(/^eq\./, ""));
  const body = JSON.parse(String(init?.body ?? "{}")) as {
    added_chips: number;
    current_chips: number;
  };

  onBeforePatch?.(targetId, row);

  if (row.added_chips !== expectedAdded || row.current_chips !== expectedCurrent) {
    return Response.json([]);
  }
  row.added_chips = body.added_chips;
  row.current_chips = body.current_chips;
  return Response.json([{ id: targetId }]);
}

function handleSessionSettingsRequest(
  method: string,
  init: RequestInit | undefined,
  box: { value: Record<string, unknown> },
): Response {
  if (method === "GET") {
    return Response.json({ settings_json: box.value });
  }
  if (method === "PATCH") {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      settings_json?: Record<string, unknown>;
    };
    box.value = body.settings_json ?? {};
  }
  return Response.json([]);
}

it("recordOnlineRound は精算とリバイの同時更新競合をCAS再試行で両方保持する", async () => {
  const dbRows: Record<string, { added_chips: number; current_chips: number }> = {
    [id]: { added_chips: 0, current_chips: 200 },
    [other]: { added_chips: 0, current_chips: 1000 },
  };
  const settingsBox: { value: Record<string, unknown> } = { value: {} };
  let injectedRebuyOnFirstPatch = false;
  let patchAttemptsForId = 0;

  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/sessions")) {
      return handleSessionSettingsRequest(method, init, settingsBox);
    }
    if (url.pathname.endsWith("/session_rounds")) {
      return method === "POST" ? Response.json({}, { status: 201 }) : Response.json([]);
    }
    if (!url.pathname.endsWith("/session_participants")) return Response.json([]);
    return handleCasParticipantRequest(url, init, dbRows, (targetId, row) => {
      if (targetId !== id) return;
      patchAttemptsForId += 1;
      if (injectedRebuyOnFirstPatch) return;
      injectedRebuyOnFirstPatch = true;
      row.added_chips += 500;
      row.current_chips += 500;
    });
  });

  await supabaseSessionRepository.recordOnlineRound({
    sessionId: id,
    gameType: "chinchiro",
    cycleNo: 1,
    roundNo: 1,
    parentParticipantId: other,
    chipDeltas: { [id]: -200, [other]: 200 },
    participants: [
      {
        id,
        sessionId: id,
        userId: id,
        displayName: "A",
        seatOrder: 0,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 200,
      },
      {
        id: other,
        sessionId: id,
        userId: other,
        displayName: "B",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
    ],
  });

  expect(patchAttemptsForId).toBe(2);
  expect(dbRows[id]).toEqual({ added_chips: 500, current_chips: 500 });
  expect(dbRows[other]).toEqual({ added_chips: 0, current_chips: 1200 });
  expect(settingsBox.value.pendingSettlement).toBeNull();
});

it("addChipsToParticipant は精算との同時競合をCAS再試行で両方保持し、上限超過と不正額を拒否する", async () => {
  const row = { added_chips: 0, current_chips: 200 };
  let injectedSettlement = false;
  let patchCount = 0;

  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (!url.pathname.endsWith("/session_participants")) return Response.json([]);

    if (method === "GET") {
      return Response.json({ added_chips: row.added_chips, current_chips: row.current_chips });
    }
    if (method === "PATCH") {
      patchCount += 1;
      const expectedAdded = Number(url.searchParams.get("added_chips")?.replace(/^eq\./, ""));
      const expectedCurrent = Number(url.searchParams.get("current_chips")?.replace(/^eq\./, ""));
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        added_chips: number;
        current_chips: number;
      };
      if (!injectedSettlement) {
        injectedSettlement = true;
        row.current_chips -= 200;
      }
      if (row.added_chips !== expectedAdded || row.current_chips !== expectedCurrent) {
        return Response.json([]);
      }
      row.added_chips = body.added_chips;
      row.current_chips = body.current_chips;
      return Response.json([{ id }]);
    }
    return Response.json([]);
  });

  await supabaseSessionRepository.addChipsToParticipant({
    sessionId: id,
    participantId: id,
    amount: 1000,
  });

  expect(patchCount).toBe(2);
  expect(row).toEqual({ added_chips: 1000, current_chips: 1000 });

  await expect(
    supabaseSessionRepository.addChipsToParticipant({
      sessionId: id,
      participantId: id,
      amount: 0,
    }),
  ).rejects.toThrow();

  request.mockImplementation(async (_input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET") return Response.json({ added_chips: 0, current_chips: 100 });
    return Response.json([]);
  });

  await expect(
    supabaseSessionRepository.addChipsToParticipant({
      sessionId: id,
      participantId: id,
      amount: 500,
    }),
  ).rejects.toThrow("チップ残高の同時更新が競合しました。再試行してください");
});

it("updateSessionActiveLineup と updateSessionGameType が確定メンバーを保存・クリアする", async () => {
  let lastPatchedSettings: unknown = null;

  request.mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { settings_json?: unknown };
    lastPatchedSettings = body.settings_json;
    return Response.json({
      ...session,
      status: "playing",
      settings_json: body.settings_json ?? {},
    });
  });

  const baseSettings = {
    gameType: "chinchiro" as const,
    initialChips: 1000,
    baseBet: 100,
    maxRolls: 3,
    allowVita: false,
    vitaTriggerRate: 0,
    presentationFrequency: "normal" as const,
    chipTheme: "classic" as const,
  };
  const lineup = {
    roundNo: 2,
    cycleNo: 1,
    gameType: "chinchiro" as const,
    parentId: id,
    childIds: [other],
    baseBet: 100,
  };

  const withLineup = await supabaseSessionRepository.updateSessionActiveLineup(
    id,
    baseSettings,
    lineup,
  );
  expect(withLineup.settings.activeRoundLineup).toEqual(lineup);
  expect(lastPatchedSettings).toMatchObject({ activeRoundLineup: lineup });

  const switched = await supabaseSessionRepository.updateSessionGameType(
    id,
    withLineup.settings,
    "blackjack",
  );
  expect(switched.settings.gameType).toBe("blackjack");
  expect(switched.settings.activeRoundLineup).toBeNull();

  const withShortageSpectators = await supabaseSessionRepository.updateSessionShortageSpectators(
    id,
    switched.settings,
    [other],
  );
  expect(withShortageSpectators.settings.gameType).toBe("blackjack");
  expect(withShortageSpectators.settings.shortageSpectatorIds).toEqual([other]);
  expect(lastPatchedSettings).toMatchObject({
    gameType: "blackjack",
    shortageSpectatorIds: [other],
  });

  const clearedShortageSpectators = await supabaseSessionRepository.updateSessionShortageSpectators(
    id,
    withShortageSpectators.settings,
    [],
  );
  expect(clearedShortageSpectators.settings.shortageSpectatorIds).toEqual([]);
});

it("recordOnlineRound は途中失敗後に再実行しても適用済み参加者を二重更新せず完走する", async () => {
  const dbRows: Record<string, { added_chips: number; current_chips: number }> = {
    [id]: { added_chips: 0, current_chips: 1000 },
    [other]: { added_chips: 0, current_chips: 1000 },
  };
  const settingsBox: { value: Record<string, unknown> } = { value: {} };
  let failOtherGetOnce = true;
  let roundInsertCount = 0;
  const patchedIds: string[] = [];

  const handleParticipantStep = (url: URL, method: string, init: RequestInit | undefined) => {
    const targetId = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
    if (method === "GET" && targetId === other && failOtherGetOnce) {
      failOtherGetOnce = false;
      return Response.json({ message: "temporary network error" }, { status: 500 });
    }
    if (method === "PATCH") patchedIds.push(targetId);
    return handleCasParticipantRequest(url, init, dbRows);
  };

  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/sessions")) {
      return handleSessionSettingsRequest(method, init, settingsBox);
    }
    if (url.pathname.endsWith("/session_rounds")) {
      if (method !== "POST") return Response.json([]);
      roundInsertCount += 1;
      return Response.json({}, { status: 201 });
    }
    if (!url.pathname.endsWith("/session_participants")) return Response.json([]);
    return handleParticipantStep(url, method, init);
  });

  const payload = {
    sessionId: id,
    gameType: "chinchiro" as const,
    cycleNo: 1,
    roundNo: 1,
    parentParticipantId: other,
    chipDeltas: { [id]: -200, [other]: 200 },
  };

  await expect(supabaseSessionRepository.recordOnlineRound(payload)).rejects.toThrow(
    "temporary network error",
  );
  expect(roundInsertCount).toBe(0);
  expect(dbRows[id]?.current_chips).toBe(800);
  expect(dbRows[other]?.current_chips).toBe(1000);
  expect(settingsBox.value.pendingSettlement).toMatchObject({
    roundNo: 1,
    appliedParticipantIds: [id],
  });

  await expect(
    supabaseSessionRepository.recordOnlineRound({ ...payload, roundNo: 2 }),
  ).rejects.toThrow("未完了の精算が残っています。先に前回の精算を完了してください");

  await supabaseSessionRepository.recordOnlineRound(payload);
  expect(patchedIds).toEqual([id, other]);
  expect(roundInsertCount).toBe(1);
  expect(dbRows[id]?.current_chips).toBe(800);
  expect(dbRows[other]?.current_chips).toBe(1200);
  expect(settingsBox.value.pendingSettlement).toBeNull();
});

it("recordOnlineRound はsession_rounds挿入済み(23505)かつpendingSettlement未消去のリトライをべき等に完了する", async () => {
  const settingsBox: { value: Record<string, unknown> } = {
    value: {
      pendingSettlement: {
        roundNo: 3,
        cycleNo: 2,
        gameType: "blackjack",
        parentParticipantId: id,
        chipDeltas: { [id]: 150, [other]: -150 },
        appliedParticipantIds: [id, other],
      },
    },
  };
  let participantCalls = 0;

  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/sessions")) {
      return handleSessionSettingsRequest(method, init, settingsBox);
    }
    if (url.pathname.endsWith("/session_participants")) {
      participantCalls += 1;
      return Response.json([]);
    }
    if (url.pathname.endsWith("/session_rounds") && method === "POST") {
      return Response.json(
        { code: "23505", message: "duplicate key value violates unique constraint" },
        { status: 409 },
      );
    }
    return Response.json([]);
  });

  await supabaseSessionRepository.recordOnlineRound({
    sessionId: id,
    gameType: "blackjack",
    cycleNo: 2,
    roundNo: 3,
    parentParticipantId: id,
    chipDeltas: { [id]: 150, [other]: -150 },
  });

  expect(participantCalls).toBe(0);
  expect(settingsBox.value.pendingSettlement).toBeNull();
});

it("createOnlineRoom はactiveRoundLineup=nullで初期化し、startOnlineSessionWithLineup はplayingとlineupを同時に保存する", async () => {
  let createdSettings: unknown = null;
  let startPayload: Record<string, unknown> | null = null;

  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/sessions") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { settings_json?: unknown };
      createdSettings = body.settings_json;
      return Response.json({ ...session, status: "waiting", settings_json: body.settings_json });
    }
    if (url.pathname.endsWith("/session_participants") && method === "POST") {
      return Response.json({}, { status: 201 });
    }
    if (url.pathname.endsWith("/sessions") && method === "PATCH") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      startPayload = body;
      return Response.json({ ...session, ...body });
    }
    return Response.json([]);
  });

  const created = await supabaseSessionRepository.createOnlineRoom({
    hostUser: {
      id,
      authProvider: "anonymous",
      authSubject: id,
      displayName: "ホスト",
      friendCode: "ABC123",
      avatarUrl: null,
      createdAt: "2026-12-14",
    },
    initialChips: 1000,
    baseBet: 100,
    presentationFrequency: "high",
  });
  expect(created.settings.activeRoundLineup).toBeNull();
  expect(created.settings.presentationFrequency).toBe("high");
  expect(createdSettings).toMatchObject({
    activeRoundLineup: null,
    presentationFrequency: "high",
  });

  const lineup = {
    roundNo: 1,
    cycleNo: 1,
    gameType: "chinchiro" as const,
    parentId: id,
    childIds: [other],
    baseBet: 100,
  };
  const started = await supabaseSessionRepository.startOnlineSessionWithLineup(
    id,
    created.settings,
    lineup,
  );
  expect(started.status).toBe("playing");
  expect(started.settings.activeRoundLineup).toEqual(lineup);
  expect(started.settings.presentationFrequency).toBe("high");
  expect(startPayload).toMatchObject({
    status: "playing",
    settings_json: { activeRoundLineup: lineup, presentationFrequency: "high" },
  });
});

it("Supabaseフォールバックでカスタム合言葉の正規化・バリデーション・衝突エラー・終了時NULL解放を行う", async () => {
  const insertedPayloads: Record<string, unknown>[] = [];
  let finishPayload: Record<string, unknown> | null = null;

  request.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/sessions") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      insertedPayloads.push(body);
      if (body.invite_code === "1111") {
        return Response.json(
          { code: "23505", message: "duplicate key value violates unique constraint" },
          { status: 409 },
        );
      }
      return Response.json({
        ...session,
        status: "waiting",
        invite_code: body.invite_code,
        settings_json: body.settings_json,
      });
    }
    if (url.pathname.endsWith("/session_participants") && method === "POST") {
      return Response.json({}, { status: 201 });
    }
    if (url.pathname.endsWith("/sessions") && method === "PATCH") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      finishPayload = body;
      return Response.json({ ...session, ...body });
    }
    return Response.json([]);
  });

  const hostUser = {
    id,
    authProvider: "anonymous" as const,
    authSubject: id,
    displayName: "ホスト",
    friendCode: "ABC123",
    avatarUrl: null,
    createdAt: "2026-12-14",
  };

  const created = await supabaseSessionRepository.createOnlineRoom({
    hostUser,
    initialChips: 1000,
    baseBet: 100,
    inviteCode: "  nomi ",
  });
  expect(created.inviteCode).toBe("NOMI");
  expect(insertedPayloads[0]?.invite_code).toBe("NOMI");

  await expect(
    supabaseSessionRepository.createOnlineRoom({
      hostUser,
      initialChips: 1000,
      baseBet: 100,
      inviteCode: "12",
    }),
  ).rejects.toThrow("合言葉は3〜12文字の半角英数字で入力してください");

  await expect(
    supabaseSessionRepository.createOnlineRoom({
      hostUser,
      initialChips: 1000,
      baseBet: 100,
      inviteCode: "1111",
    }),
  ).rejects.toThrow("その合言葉は現在使用中です。別の合言葉を入力してください");

  const finished = await supabaseSessionRepository.updateSessionStatus(id, "finished");
  expect(finished.status).toBe("finished");
  expect(finished.inviteCode).toBeNull();
  expect(finishPayload).toMatchObject({
    status: "finished",
    invite_code: null,
  });
});
