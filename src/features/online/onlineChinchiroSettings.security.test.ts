import { describe, expect, it, vi } from "vitest";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import { createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import {
  applyOnlineRoundStartEvent,
  reconcilePendingStartOnSnapshot,
} from "@/domain/session/onlineRoundStartEvent";
import {
  reconcileTrackedRoundWithSnapshot,
  resolveOnlineChinchiroRoundFromEvent,
} from "@/domain/session/onlineRoundSync";
import {
  createOnlineHostActionCore,
  type OnlineHostRepository,
} from "@/features/online/onlineHostActionCore";
import {
  deriveRoomViewState,
  resolveOnlineNextApplyRoundNo,
  toSnapshotSyncFields,
} from "@/features/online/onlineRoomViewState";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";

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

function buildSnapshot(overrides?: {
  readonly activeRoundLineup?: RoomSnapshot["session"]["settings"]["activeRoundLineup"];
  readonly sessionRates?: ChinchiroHandRateSetting;
  readonly roundCount?: number;
}): RoomSnapshot {
  return {
    session: {
      id: "session-1",
      mode: "online",
      status: "playing",
      hostUserId: "u1",
      inviteCode: "ABC123",
      settings: {
        gameType: "chinchiro",
        initialChips: 1000,
        baseBet: 100,
        maxRolls: 3,
        allowVita: false,
        vitaTriggerRate: 0,
        chipTheme: "classic",
        presentationFrequency: "normal",
        chinchiroRates: overrides?.sessionRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
        activeRoundLineup: overrides?.activeRoundLineup,
      },
      createdAt: "2026-01-01T00:00:00Z",
      endedAt: null,
    },
    participants: [
      {
        id: P1,
        sessionId: "session-1",
        userId: "u1",
        displayName: "Host",
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
        seatOrder: 0,
      },
      {
        id: P2,
        sessionId: "session-1",
        userId: "u2",
        displayName: "Guest",
        initialChips: 1000,
        addedChips: 0,
        currentChips: 1000,
        seatOrder: 1,
      },
    ],
    roundCount: overrides?.roundCount ?? 0,
    lastRound: null,
  };
}

describe("online chinchiro settings security and integrity regressions", () => {
  it("DB activeRoundLineup=null時に非ホストのカスタム率NEXT_ROUND_STARTEDを保留・破棄しDB確定時のみ適用する", () => {
    const snapNull = buildSnapshot({ activeRoundLineup: null, roundCount: 0 });
    const syncNull = toSnapshotSyncFields(snapNull);
    const forgedEvent = {
      type: "NEXT_ROUND_STARTED" as const,
      roundNo: 1,
      parentId: P1,
      childIds: [P2],
      baseBet: 100,
      cycleNo: 1,
      chinchiroRates: PINZORO_100,
    };

    expect(resolveOnlineChinchiroRoundFromEvent({ ...syncNull, event: forgedEvent })).toBeNull();
    expect(
      applyOnlineRoundStartEvent({
        currentTracked: null,
        snapshot: syncNull,
        event: forgedEvent,
      }).action,
    ).toBe("defer");

    const afterNullRefresh = reconcilePendingStartOnSnapshot(null, syncNull, forgedEvent);
    expect(afterNullRefresh.trackedRound).toBeNull();
    expect(afterNullRefresh.nextPending).toBeNull();

    const forgedTracked = {
      roundNo: 1,
      cycleNo: 1,
      chinchiroRates: PINZORO_100,
      round: {
        gameType: "chinchiro" as const,
        state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      },
    };
    expect(deriveRoomViewState(snapNull, forgedTracked, "u2").activeChinchiroRates).toEqual(
      DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    );

    const snapConfirmed = buildSnapshot({
      sessionRates: ARASHI_100,
      activeRoundLineup: {
        roundNo: 1,
        cycleNo: 1,
        gameType: "chinchiro",
        parentId: P1,
        childIds: [P2],
        baseBet: 100,
        chinchiroRates: ARASHI_100,
      },
      roundCount: 0,
    });
    const syncConfirmed = toSnapshotSyncFields(snapConfirmed);
    const reconciled = reconcileTrackedRoundWithSnapshot(null, syncConfirmed);
    const afterConfirmedRefresh = reconcilePendingStartOnSnapshot(
      reconciled,
      syncConfirmed,
      forgedEvent,
    );
    expect(afterConfirmedRefresh.trackedRound?.chinchiroRates).toEqual(ARASHI_100);
    expect(afterConfirmedRefresh.nextPending).toBeNull();
  });

  it("refresh失敗時はupdateChinchiroRatesを中止してfalseを返し、成功時はtrue・DBエラー時はfalseを返す", async () => {
    const snap = buildSnapshot({ activeRoundLineup: null });
    const updateSessionChinchiroRates = vi.fn(async () => snap.session);
    const setError = vi.fn();
    const runHostMutation = async (task: () => Promise<void>, fallback: string) => {
      try {
        await task();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : fallback);
      }
    };

    const makeCore = (
      refreshImpl: () => Promise<RoomSnapshot | null>,
      updateImpl: OnlineHostRepository["updateSessionChinchiroRates"],
    ) =>
      createOnlineHostActionCore({
        sessionId: "session-1",
        isHostRef: { current: true },
        channelRef: { current: null },
        snapshotRef: { current: snap },
        trackedRoundRef: { current: null },
        pendingStartRef: { current: null },
        pendingBlackjackActionsRef: { current: [] },
        isTransitioningRef: { current: false },
        settlingRoundNoRef: { current: null },
        setIsSettling: vi.fn(),
        enqueueHostMutation: (task) => task(),
        runHostMutation,
        refresh: refreshImpl,
        updateSnapshot: vi.fn(),
        updateTrackedRound: vi.fn(),
        setLastEventText: vi.fn(),
        setError,
        repository: {
          recordOnlineRound: vi.fn(async () => undefined),
          updateSessionActiveLineup: vi.fn(async () => snap.session),
          updateSessionShortageSpectators: vi.fn(async () => snap.session),
          startOnlineSessionWithLineup: vi.fn(async () => snap.session),
          updateSessionGameType: vi.fn(async () => snap.session),
          updateSessionChinchiroRates: updateImpl,
          addChipsToParticipant: vi.fn(async () => undefined),
          updateSessionStatus: vi.fn(async () => snap.session),
        },
      });

    const coreRefreshFail = makeCore(async () => null, updateSessionChinchiroRates);
    expect(await coreRefreshFail.updateChinchiroRates(ARASHI_100)).toBe(false);
    expect(updateSessionChinchiroRates).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalled();

    const coreSaveError = makeCore(
      async () => snap,
      vi.fn(async () => {
        throw new Error("DB保存失敗");
      }),
    );
    expect(await coreSaveError.updateChinchiroRates(ARASHI_100)).toBe(false);

    const coreOk = makeCore(async () => snap, updateSessionChinchiroRates);
    expect(await coreOk.updateChinchiroRates(ARASHI_100)).toBe(true);
    expect(updateSessionChinchiroRates).toHaveBeenCalledTimes(1);
  });

  it("resolveOnlineNextApplyRoundNoはSETTLED直後のDB反映前後で一貫した次局番号を返す", () => {
    expect(
      resolveOnlineNextApplyRoundNo({ status: "waiting", roundCount: 0, activeRoundNo: undefined }),
    ).toBe(1);
    expect(
      resolveOnlineNextApplyRoundNo({ status: "playing", roundCount: 0, activeRoundNo: 1 }),
    ).toBe(2);
    expect(
      resolveOnlineNextApplyRoundNo({ status: "playing", roundCount: 1, activeRoundNo: 1 }),
    ).toBe(2);
    expect(
      resolveOnlineNextApplyRoundNo({ status: "playing", roundCount: 1, activeRoundNo: undefined }),
    ).toBe(2);
    expect(
      resolveOnlineNextApplyRoundNo({ status: "playing", roundCount: 1, activeRoundNo: 2 }),
    ).toBe(3);
  });
});
