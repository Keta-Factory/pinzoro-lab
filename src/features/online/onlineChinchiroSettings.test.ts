import { describe, expect, it, vi } from "vitest";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import {
  createInitialOnlineTurnBannerGateState,
  recordOnlineTurnBannerAck,
  syncOnlineTurnBannerGate,
} from "@/domain/games/chinchiro/onlineTurnBannerGate";
import { applyRollToRound, createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import { evaluateHand } from "@/domain/games/chinchiro/rules";
import { buildChinchiroTurnKey } from "@/domain/games/chinchiro/turnBanner";
import {
  reconcileTrackedRoundWithSnapshot,
  resolveOnlineChinchiroRoundFromEvent,
} from "@/domain/session/onlineRoundSync";
import { createOnlineChinchiroRoomBridge } from "@/features/online/onlineChinchiroRoomAdapter";
import {
  createOnlineHostActionCore,
  type OnlineHostRepository,
} from "@/features/online/onlineHostActionCore";
import { deriveRoomViewState, toSnapshotSyncFields } from "@/features/online/onlineRoomViewState";
import { parseRoomEvent, type RoomEvent } from "@/infrastructure/db/mappers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import {
  parseChinchiroHandRateSetting,
  parseSessionSettings,
} from "@/infrastructure/db/sessionSettings.schema";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

const PINZORO_100: ChinchiroHandRateSetting = {
  mode: "custom",
  rates: { arashi: 0, pinzoro: 100, hifumi: 0, shigoro: 0 },
};

const ARASHI_100: ChinchiroHandRateSetting = {
  mode: "custom",
  rates: { arashi: 100, pinzoro: 0, hifumi: 0, shigoro: 0 },
};

function createRoomSnapshot(overrides?: {
  readonly status?: "waiting" | "playing" | "finished";
  readonly sessionRates?: ChinchiroHandRateSetting;
  readonly lineupRates?: ChinchiroHandRateSetting;
  readonly roundCount?: number;
}): RoomSnapshot {
  const status = overrides?.status ?? "playing";
  const roundCount = overrides?.roundCount ?? 0;
  return {
    session: {
      id: "session-1",
      mode: "online",
      status,
      inviteCode: "ABC123",
      hostUserId: "u1",
      createdAt: "2026-12-20T00:00:00Z",
      endedAt: null,
      settings: {
        gameType: "chinchiro",
        initialChips: 1000,
        baseBet: 100,
        maxRolls: 3,
        allowVita: false,
        vitaTriggerRate: 0,
        presentationFrequency: "normal",
        ...(overrides?.sessionRates ? { chinchiroRates: overrides.sessionRates } : {}),
        chipTheme: "classic",
        activeRoundLineup:
          status === "playing"
            ? {
                roundNo: roundCount + 1,
                cycleNo: 1,
                gameType: "chinchiro",
                parentId: P1,
                childIds: [P2],
                baseBet: 100,
                dealVersion: 1,
                ...(overrides?.lineupRates ? { chinchiroRates: overrides.lineupRates } : {}),
              }
            : null,
        pendingSettlement: null,
      },
    },
    participants: [
      {
        id: P1,
        sessionId: "session-1",
        userId: "u1",
        displayName: "ホスト親",
        seatOrder: 0,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
      {
        id: P2,
        sessionId: "session-1",
        userId: "u2",
        displayName: "ゲスト子",
        seatOrder: 1,
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
      },
    ],
    roundCount,
    lastRound: null,
  };
}

describe("online chinchiro settings schema, host authority, and next-round isolation", () => {
  it("スキーマとブロードキャストイベントの正当値・異常値・既存セッション互換を検証する", () => {
    expect(parseChinchiroHandRateSetting({ mode: "default" })).toEqual({ mode: "default" });
    expect(parseChinchiroHandRateSetting(PINZORO_100)).toEqual(PINZORO_100);
    expect(() =>
      parseChinchiroHandRateSetting({
        mode: "custom",
        rates: { arashi: 60, pinzoro: 50, hifumi: 0, shigoro: 0 },
      }),
    ).toThrow();

    const parsedCorrupt = parseSessionSettings({
      baseBet: 200,
      chinchiroRates: { mode: "custom", rates: { arashi: 80, pinzoro: 50, hifumi: 0, shigoro: 0 } },
      vitaFrequency: "invalid",
    });
    expect(parsedCorrupt.baseBet).toBe(200);
    expect(parsedCorrupt.chinchiroRates).toBeUndefined();
    expect(parsedCorrupt.vitaFrequency).toBeUndefined();

    expect(
      parseRoomEvent({ type: "CHINCHIRO_SETTINGS_UPDATED", chinchiroRates: PINZORO_100 }),
    ).toEqual({ type: "CHINCHIRO_SETTINGS_UPDATED", chinchiroRates: PINZORO_100 });
    expect(() =>
      parseRoomEvent({
        type: "CHINCHIRO_SETTINGS_UPDATED",
        chinchiroRates: {
          mode: "custom",
          rates: { arashi: 60, pinzoro: 60, hifumi: 0, shigoro: 0 },
        },
      }),
    ).toThrow();
  });

  it("対局中にホストが役確率を変更しても現在局の再投・復帰・精算には影響せず次局から全員に適用される", async () => {
    let currentSnap = createRoomSnapshot({
      status: "playing",
      sessionRates: PINZORO_100,
      lineupRates: PINZORO_100,
    });
    const snapshotRef = { current: currentSnap as RoomSnapshot | null };
    const trackedRoundRef = {
      current: reconcileTrackedRoundWithSnapshot(null, toSnapshotSyncFields(currentSnap)),
    };
    const broadcasted: RoomEvent[] = [];
    const channel: RoomChannel = {
      broadcast: vi.fn(async (event: RoomEvent) => {
        broadcasted.push(event);
      }),
      unsubscribe: vi.fn(),
    };
    const updateSessionChinchiroRates = vi.fn(
      async (_sessionId, currentSettings, chinchiroRates: ChinchiroHandRateSetting) => ({
        ...currentSnap.session,
        settings: { ...currentSettings, chinchiroRates },
      }),
    );
    const updateSessionActiveLineup = vi.fn(
      async (_sessionId, currentSettings, activeRoundLineup) => ({
        ...currentSnap.session,
        settings: { ...currentSettings, activeRoundLineup },
      }),
    );
    const repository: OnlineHostRepository = {
      recordOnlineRound: vi.fn(async () => undefined),
      updateSessionActiveLineup,
      updateSessionShortageSpectators: vi.fn(async () => currentSnap.session),
      startOnlineSessionWithLineup: vi.fn(async () => currentSnap.session),
      updateSessionGameType: vi.fn(async () => currentSnap.session),
      updateSessionChinchiroRates,
      addChipsToParticipant: vi.fn(async () => undefined),
      updateSessionStatus: vi.fn(async () => currentSnap.session),
    };

    const hostCore = createOnlineHostActionCore({
      sessionId: "session-1",
      isHostRef: { current: true },
      channelRef: { current: channel },
      snapshotRef,
      trackedRoundRef,
      pendingStartRef: { current: null },
      pendingBlackjackActionsRef: { current: [] },
      isTransitioningRef: { current: false },
      settlingRoundNoRef: { current: null },
      setIsSettling: vi.fn(),
      enqueueHostMutation: (task) => task(),
      runHostMutation: async (task) => {
        await task();
      },
      refresh: async () => snapshotRef.current,
      updateSnapshot: (next) => {
        snapshotRef.current = next;
        if (next) currentSnap = next;
      },
      updateTrackedRound: (next) => {
        trackedRoundRef.current = next;
      },
      setLastEventText: vi.fn(),
      setError: vi.fn(),
      repository,
    });

    await hostCore.updateChinchiroRates(ARASHI_100);
    expect(updateSessionChinchiroRates).toHaveBeenCalledTimes(1);
    expect(snapshotRef.current?.session.settings.chinchiroRates).toEqual(ARASHI_100);
    expect(snapshotRef.current?.session.settings.activeRoundLineup?.chinchiroRates).toEqual(
      PINZORO_100,
    );
    expect(broadcasted.some((e) => e.type === "CHINCHIRO_SETTINGS_UPDATED")).toBe(true);

    const reconnectedTracked = reconcileTrackedRoundWithSnapshot(
      null,
      toSnapshotSyncFields(currentSnap),
    );
    expect(reconnectedTracked?.chinchiroRates).toEqual(PINZORO_100);
    expect(deriveRoomViewState(currentSnap, reconnectedTracked, "u2").activeChinchiroRates).toEqual(
      PINZORO_100,
    );

    const turnKey = buildChinchiroTurnKey({ roundNo: 1, phase: "PARENT_TURN", activePlayerId: P1 });
    let gate = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), turnKey, [
      P1,
      P2,
    ]);
    gate = recordOnlineTurnBannerAck(gate, {
      turnKey,
      participantId: P1,
      requiredParticipantIds: [P1, P2],
    });
    gate = recordOnlineTurnBannerAck(gate, {
      turnKey,
      participantId: P2,
      requiredParticipantIds: [P1, P2],
    });

    if (trackedRoundRef.current?.round.gameType === "chinchiro") {
      trackedRoundRef.current = {
        ...trackedRoundRef.current,
        round: {
          gameType: "chinchiro",
          state: applyRollToRound(trackedRoundRef.current.round.state, [2, 2, 4]),
        },
        chinchiroRolls: [{ actorParticipantId: P2, rollIndex: 0, dice: [2, 2, 4] }],
      };
    }

    const bridge = createOnlineChinchiroRoomBridge({
      sessionId: "session-1",
      isHostRef: { current: true },
      isTransitioningRef: { current: false },
      selfParticipantIdRef: { current: P1 },
      channelRef: { current: channel },
      snapshotRef,
      trackedRoundRef,
      turnBannerGateRef: { current: gate },
      requestStateSync: vi.fn(),
      updateTrackedRound: (next) => {
        trackedRoundRef.current = next;
      },
      setLastEventText: vi.fn(),
      setError: vi.fn(),
      repository,
      runSerializedSettlement: async (_roundNo, task) => {
        await task();
      },
      refreshUntilSettledSynced: async () => snapshotRef.current,
    });

    const round1Roll = await bridge.requestMyRoll(`1:${P1}:0`);
    expect(round1Roll?.dice).toEqual([1, 1, 1]);

    const committed = await bridge.commitMyRoll(`1:${P1}:0`, round1Roll?.rollId ?? "");
    expect(committed).toBe(true);
    expect(trackedRoundRef.current?.round.state.phase).toBe("SETTLED");

    currentSnap = { ...currentSnap, roundCount: 1 };
    snapshotRef.current = currentSnap;
    await hostCore.nextRound();

    expect(snapshotRef.current?.session.settings.activeRoundLineup?.chinchiroRates).toEqual(
      ARASHI_100,
    );
    expect(trackedRoundRef.current?.chinchiroRates).toEqual(ARASHI_100);
    const nextStartEvent = broadcasted.find((e) => e.type === "NEXT_ROUND_STARTED");
    expect(nextStartEvent).toMatchObject({
      type: "NEXT_ROUND_STARTED",
      roundNo: 2,
      chinchiroRates: ARASHI_100,
    });
  });

  it("非ホストによるupdateChinchiroRatesは実行されず個別操作で有利にできない", async () => {
    const snap = createRoomSnapshot({ status: "playing" });
    const updateSessionChinchiroRates = vi.fn();
    const hostCore = createOnlineHostActionCore({
      sessionId: "session-1",
      isHostRef: { current: false },
      channelRef: { current: null },
      snapshotRef: { current: snap },
      trackedRoundRef: {
        current: {
          roundNo: 1,
          cycleNo: 1,
          round: {
            gameType: "chinchiro",
            state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
          },
        } as TrackedActiveRound,
      },
      pendingStartRef: { current: null },
      pendingBlackjackActionsRef: { current: [] },
      isTransitioningRef: { current: false },
      settlingRoundNoRef: { current: null },
      setIsSettling: vi.fn(),
      enqueueHostMutation: (task) => task(),
      runHostMutation: async (task) => {
        await task();
      },
      refresh: async () => snap,
      updateSnapshot: vi.fn(),
      updateTrackedRound: vi.fn(),
      setLastEventText: vi.fn(),
      setError: vi.fn(),
      repository: {
        recordOnlineRound: vi.fn(async () => undefined),
        updateSessionActiveLineup: vi.fn(async () => snap.session),
        updateSessionShortageSpectators: vi.fn(async () => snap.session),
        startOnlineSessionWithLineup: vi.fn(async () => snap.session),
        updateSessionGameType: vi.fn(async () => snap.session),
        updateSessionChinchiroRates,
        addChipsToParticipant: vi.fn(async () => undefined),
        updateSessionStatus: vi.fn(async () => snap.session),
      },
    });

    await hostCore.updateChinchiroRates(PINZORO_100);
    expect(updateSessionChinchiroRates).not.toHaveBeenCalled();
  });

  it("非ホストの改ざんNEXT_ROUND_STARTEDはDB正本で無効化されrefreshでも自己修復される", () => {
    const defaultDbSnap = createRoomSnapshot({
      status: "playing",
      sessionRates: DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
      lineupRates: undefined,
      roundCount: 0,
    });
    const resolvedFromEvent = resolveOnlineChinchiroRoundFromEvent({
      sessionStatus: "playing",
      gameType: "chinchiro",
      roundCount: 0,
      baseBet: 100,
      maxRolls: 3,
      participants: defaultDbSnap.participants,
      lastRound: null,
      persistedLineup: defaultDbSnap.session.settings.activeRoundLineup,
      event: {
        roundNo: 1,
        parentId: P1,
        childIds: [P2],
        baseBet: 100,
        cycleNo: 1,
        chinchiroRates: PINZORO_100,
      },
    });
    expect(resolvedFromEvent?.chinchiroRates).toEqual(DEFAULT_CHINCHIRO_HAND_RATE_SETTING);

    const forgedTracked: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      chinchiroRates: PINZORO_100,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      },
    };
    expect(deriveRoomViewState(defaultDbSnap, forgedTracked, "u2").activeChinchiroRates).toEqual(
      DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    );

    const healed = reconcileTrackedRoundWithSnapshot(
      forgedTracked,
      toSnapshotSyncFields(defaultDbSnap),
    );
    expect(healed?.chinchiroRates).toEqual(DEFAULT_CHINCHIRO_HAND_RATE_SETTING);
  });

  it("既存セッションJSON互換と目なし再投後の現在局隔離・次局適用ロールを検証する", async () => {
    const legacyParsed = parseSessionSettings({
      gameType: "chinchiro",
      initialChips: 1000,
      baseBet: 100,
      maxRolls: 3,
    });
    expect(legacyParsed.chinchiroRates).toBeUndefined();
    expect(legacyParsed.vitaFrequency).toBeUndefined();

    const ZERO_ALL: ChinchiroHandRateSetting = {
      mode: "custom",
      rates: { arashi: 0, pinzoro: 0, hifumi: 0, shigoro: 0 },
    };
    const snap = createRoomSnapshot({
      status: "playing",
      sessionRates: ARASHI_100,
      lineupRates: ZERO_ALL,
      roundCount: 0,
    });
    const tracked: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      chinchiroRates: ZERO_ALL,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      },
    };
    const snapshotRef = { current: snap as RoomSnapshot | null };
    const trackedRoundRef = { current: tracked as TrackedActiveRound | null };
    const turnKey = buildChinchiroTurnKey({ roundNo: 1, phase: "CHILD_TURNS", activePlayerId: P2 });
    let gate = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), turnKey, [
      P1,
      P2,
    ]);
    gate = recordOnlineTurnBannerAck(gate, {
      turnKey,
      participantId: P1,
      requiredParticipantIds: [P1, P2],
    });
    gate = recordOnlineTurnBannerAck(gate, {
      turnKey,
      participantId: P2,
      requiredParticipantIds: [P1, P2],
    });
    const channel: RoomChannel = {
      broadcast: vi.fn(async () => undefined),
      unsubscribe: vi.fn(),
    };
    const bridge = createOnlineChinchiroRoomBridge({
      sessionId: "session-1",
      isHostRef: { current: false },
      isTransitioningRef: { current: false },
      selfParticipantIdRef: { current: P2 },
      channelRef: { current: channel },
      snapshotRef,
      trackedRoundRef,
      turnBannerGateRef: { current: gate },
      requestStateSync: vi.fn(),
      updateTrackedRound: (next) => {
        trackedRoundRef.current = next;
      },
      setLastEventText: vi.fn(),
      setError: vi.fn(),
      repository: {
        recordOnlineRound: vi.fn(async () => undefined),
      },
      runSerializedSettlement: async (_roundNo, task) => {
        await task();
      },
      refreshUntilSettledSynced: async () => snapshotRef.current,
    });

    const firstRoll = await bridge.requestMyRoll(`1:${P2}:0`);
    expect(firstRoll).not.toBeNull();
    const firstKind = evaluateHand(firstRoll?.dice ?? [1, 1, 1]).kind;
    expect(firstKind === "POINT" || firstKind === "MENASHI").toBe(true);
    const committedFirst = await bridge.commitMyRoll(`1:${P2}:0`, firstRoll?.rollId ?? "");
    expect(committedFirst).toBe(true);
    expect(trackedRoundRef.current?.chinchiroRates).toEqual(ZERO_ALL);

    const afterMenashiState = applyRollToRound(
      createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      [1, 3, 5],
    );
    trackedRoundRef.current = {
      roundNo: 1,
      cycleNo: 1,
      chinchiroRates: ZERO_ALL,
      round: {
        gameType: "chinchiro",
        state: afterMenashiState,
      },
    };
    const rerollBridge = createOnlineChinchiroRoomBridge({
      sessionId: "session-1",
      isHostRef: { current: false },
      isTransitioningRef: { current: false },
      selfParticipantIdRef: { current: P2 },
      channelRef: { current: channel },
      snapshotRef,
      trackedRoundRef,
      turnBannerGateRef: { current: gate },
      requestStateSync: vi.fn(),
      updateTrackedRound: (next) => {
        trackedRoundRef.current = next;
      },
      setLastEventText: vi.fn(),
      setError: vi.fn(),
      repository: {
        recordOnlineRound: vi.fn(async () => undefined),
      },
      runSerializedSettlement: async (_roundNo, task) => {
        await task();
      },
      refreshUntilSettledSynced: async () => snapshotRef.current,
    });
    const reroll = await rerollBridge.requestMyRoll(`1:${P2}:1`);
    expect(reroll).not.toBeNull();
    const rerollKind = evaluateHand(reroll?.dice ?? [1, 1, 1]).kind;
    expect(rerollKind === "POINT" || rerollKind === "MENASHI").toBe(true);

    const round2Snap = createRoomSnapshot({
      status: "playing",
      sessionRates: ARASHI_100,
      lineupRates: ARASHI_100,
      roundCount: 1,
    });
    snapshotRef.current = round2Snap;
    trackedRoundRef.current = {
      roundNo: 2,
      cycleNo: 1,
      chinchiroRates: ARASHI_100,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      },
    };
    const turnKey2 = buildChinchiroTurnKey({
      roundNo: 2,
      phase: "CHILD_TURNS",
      activePlayerId: P2,
    });
    let gate2 = syncOnlineTurnBannerGate(createInitialOnlineTurnBannerGateState(), turnKey2, [
      P1,
      P2,
    ]);
    gate2 = recordOnlineTurnBannerAck(gate2, {
      turnKey: turnKey2,
      participantId: P1,
      requiredParticipantIds: [P1, P2],
    });
    gate2 = recordOnlineTurnBannerAck(gate2, {
      turnKey: turnKey2,
      participantId: P2,
      requiredParticipantIds: [P1, P2],
    });
    const round2Bridge = createOnlineChinchiroRoomBridge({
      sessionId: "session-1",
      isHostRef: { current: false },
      isTransitioningRef: { current: false },
      selfParticipantIdRef: { current: P2 },
      channelRef: { current: channel },
      snapshotRef,
      trackedRoundRef,
      turnBannerGateRef: { current: gate2 },
      requestStateSync: vi.fn(),
      updateTrackedRound: (next) => {
        trackedRoundRef.current = next;
      },
      setLastEventText: vi.fn(),
      setError: vi.fn(),
      repository: {
        recordOnlineRound: vi.fn(async () => undefined),
      },
      runSerializedSettlement: async (_roundNo, task) => {
        await task();
      },
      refreshUntilSettledSynced: async () => snapshotRef.current,
    });

    const round2Roll = await round2Bridge.requestMyRoll(`2:${P2}:0`);
    expect(round2Roll).not.toBeNull();
    expect(evaluateHand(round2Roll?.dice ?? [1, 2, 3]).kind).toBe("ARASHI");
  });
});
