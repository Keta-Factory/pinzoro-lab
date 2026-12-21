import { describe, expect, it, vi } from "vitest";
import type {
  ChinchiroRollHistorySource,
  TrackedActiveRound,
} from "@/domain/games/chinchiro/onlineRollSync";
import { createChinchiroRound } from "@/domain/games/chinchiro/roundState";
import {
  type ChinchiroHostSettlementAuthority,
  createOnlineHostSettlementCoordinator,
  isPersistedSettlementSnapshot,
} from "@/features/online/onlineHostSettlement";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { PendingSettlement } from "@/infrastructure/db/sessionSettings.schema";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

function createSettlementSnapshot(overrides?: {
  readonly roundCount?: number;
  readonly status?: RoomSnapshot["session"]["status"];
  readonly pendingSettlement?: PendingSettlement | null;
}): RoomSnapshot {
  return {
    session: {
      id: "session-1",
      mode: "online",
      status: overrides?.status ?? "playing",
      inviteCode: "ABC123",
      hostUserId: "u1",
      createdAt: "2026-12-19T00:00:00Z",
      endedAt: null,
      settings: {
        gameType: "chinchiro",
        initialChips: 1000,
        baseBet: 100,
        maxRolls: 3,
        allowVita: false,
        vitaTriggerRate: 0,
        presentationFrequency: "normal",
        chipTheme: "classic",
        activeRoundLineup: null,
        pendingSettlement: overrides?.pendingSettlement ?? null,
      },
    },
    participants: [],
    roundCount: overrides?.roundCount ?? 0,
    lastRound: null,
  };
}

function createSettledChinchiroRound(options?: {
  readonly roundNo?: number;
  readonly historySource?: ChinchiroRollHistorySource;
}): TrackedActiveRound {
  return {
    roundNo: options?.roundNo ?? 1,
    cycleNo: 1,
    ...(options?.historySource !== undefined
      ? { chinchiroHistorySource: options.historySource }
      : {}),
    round: {
      gameType: "chinchiro",
      state: {
        ...createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
        phase: "SETTLED",
        parentHand: { kind: "PINZORO", rank: 100, multiplier: 5 },
        chipDeltas: { [P1]: 500, [P2]: -500 },
      },
    },
  };
}

function createPendingChinchiroMarker(roundNo = 1): PendingSettlement {
  return {
    roundNo,
    cycleNo: 1,
    gameType: "chinchiro",
    parentParticipantId: P1,
    chipDeltas: { [P1]: 500, [P2]: -500 },
    appliedParticipantIds: [],
  };
}

function createCoordinatorHarness(options?: {
  readonly initialSnapshot?: RoomSnapshot | null;
  readonly initialTracked?: TrackedActiveRound | null;
  readonly refresh?: () => Promise<RoomSnapshot | null>;
  readonly ensureChinchiroSettlementPersisted?: ChinchiroHostSettlementAuthority;
}) {
  const snapshotRef = {
    current:
      options?.initialSnapshot !== undefined ? options.initialSnapshot : createSettlementSnapshot(),
  };
  const trackedRoundRef = {
    current: options?.initialTracked !== undefined ? options.initialTracked : null,
  };
  const settlingRoundNoRef = { current: null as number | null };
  const settlingStates: boolean[] = [];
  const errors: (string | null)[] = [];
  const recordOnlineRound = vi.fn(async () => undefined);
  const refresh = vi.fn(options?.refresh ?? (async () => snapshotRef.current));

  const coordinator = createOnlineHostSettlementCoordinator({
    sessionId: "session-1",
    channelRef: { current: null },
    snapshotRef,
    trackedRoundRef,
    settlingRoundNoRef,
    setIsSettling: (value) => {
      settlingStates.push(value);
    },
    refresh,
    setError: (message) => {
      errors.push(message);
    },
    repository: { recordOnlineRound },
    ensureChinchiroSettlementPersisted: options?.ensureChinchiroSettlementPersisted,
  });

  return {
    coordinator,
    snapshotRef,
    trackedRoundRef,
    settlingRoundNoRef,
    settlingStates,
    errors,
    recordOnlineRound,
    refresh,
  };
}

describe("isPersistedSettlementSnapshot", () => {
  it("対象局の保存がスナップショットへ反映され未完了マーカーも消えた場合のみtrueを返す", () => {
    expect(isPersistedSettlementSnapshot(null, 1)).toBe(false);
    expect(
      isPersistedSettlementSnapshot(
        { roundCount: 0, session: { settings: { pendingSettlement: null } } },
        1,
      ),
    ).toBe(false);
    expect(
      isPersistedSettlementSnapshot(
        {
          roundCount: 1,
          session: { settings: { pendingSettlement: createPendingChinchiroMarker(1) } },
        },
        1,
      ),
    ).toBe(false);
    expect(
      isPersistedSettlementSnapshot(
        { roundCount: 1, session: { settings: { pendingSettlement: null } } },
        1,
      ),
    ).toBe(true);
    expect(
      isPersistedSettlementSnapshot(
        { roundCount: 2, session: { settings: { pendingSettlement: undefined } } },
        1,
      ),
    ).toBe(true);
  });
});

describe("onlineHostSettlement decisions", () => {
  it("精算がスナップショットへ同期できるまで次局に進まずエラーを通知する", async () => {
    const authority = vi.fn(async () => ({ persisted: true as const }));
    const initialSnap = createSettlementSnapshot({ roundCount: 0 });
    const settled = createSettledChinchiroRound({ roundNo: 1 });
    const h = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: authority,
    });

    const result = await h.coordinator.ensureSettledPersistedAsHost(settled, initialSnap);

    expect(result).toBeNull();
    expect(authority).toHaveBeenCalledWith({ targetRoundNo: 1 });
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.errors).toEqual(["未完了の精算を確定できませんでした。再試行してください"]);
    expect(h.settlingRoundNoRef.current).toBeNull();
    expect(h.settlingStates).toEqual([true, false]);
  });

  it("精算後にスナップショット同期が確認できれば次局へ進める", async () => {
    const initialSnap = createSettlementSnapshot({ roundCount: 0 });
    const syncedSnap = createSettlementSnapshot({ roundCount: 1 });
    const settled = createSettledChinchiroRound({ roundNo: 1 });
    let refreshCount = 0;

    const h = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      refresh: async () => {
        refreshCount += 1;
        return refreshCount >= 2 ? syncedSnap : initialSnap;
      },
      ensureChinchiroSettlementPersisted: async () => ({ persisted: true as const }),
    });

    const result = await h.coordinator.ensureSettledPersistedAsHost(settled, initialSnap);

    expect(result).toBe(syncedSnap);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.errors).toEqual([]);
  });

  it("精算直後に最新snapshotRefが既に同期済みなら再取得せず次局へ進める", async () => {
    const initialSnap = createSettlementSnapshot({ roundCount: 0 });
    const syncedSnap = createSettlementSnapshot({ roundCount: 1 });
    const settled = createSettledChinchiroRound({ roundNo: 1 });

    const h = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: async () => {
        h.snapshotRef.current = syncedSnap;
        return { persisted: true as const };
      },
    });

    const result = await h.coordinator.ensureSettledPersistedAsHost(settled, initialSnap);

    expect(result).toBe(syncedSnap);
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.errors).toEqual([]);
  });

  it("精算主体が失敗を返した場合は旧保存経路へ落とさず返却メッセージまたは汎用メッセージを通知して止める", async () => {
    const initialSnap = createSettlementSnapshot({ roundCount: 0 });
    const settled = createSettledChinchiroRound({ roundNo: 1 });
    const withMessage = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: async () => ({
        persisted: false as const,
        message: "保存先が未対応のため遮断しました",
      }),
    });

    expect(
      await withMessage.coordinator.ensureSettledPersistedAsHost(settled, initialSnap),
    ).toBeNull();
    expect(withMessage.recordOnlineRound).not.toHaveBeenCalled();
    expect(withMessage.errors).toEqual(["保存先が未対応のため遮断しました"]);
    expect(withMessage.settlingRoundNoRef.current).toBeNull();
    expect(withMessage.settlingStates).toEqual([true, false]);

    const withoutMessage = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: async () => ({ persisted: false as const }),
    });

    expect(
      await withoutMessage.coordinator.ensureSettledPersistedAsHost(settled, initialSnap),
    ).toBeNull();
    expect(withoutMessage.recordOnlineRound).not.toHaveBeenCalled();
    expect(withoutMessage.errors).toEqual([
      "未完了の精算を確定できませんでした。再試行してください",
    ]);
  });

  it("未検証同期履歴を含む終局は精算主体も旧保存経路も呼ばず遮断する", async () => {
    const authority = vi.fn(async () => ({ persisted: true as const }));
    const initialSnap = createSettlementSnapshot({ roundCount: 0 });
    const unverified = createSettledChinchiroRound({
      roundNo: 1,
      historySource: "state_sync",
    });
    const h = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: unverified,
      ensureChinchiroSettlementPersisted: authority,
    });

    const result = await h.coordinator.ensureSettledPersistedAsHost(unverified, initialSnap);

    expect(result).toBeNull();
    expect(authority).not.toHaveBeenCalled();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
    expect(h.errors).toEqual(["未検証の同期履歴を含む局は自動精算できません"]);
  });

  it("未完了マーカー復旧で未同期なら止まり、同期後は同局を再精算せず次局の未保存終局のみ精算する", async () => {
    const pending = createPendingChinchiroMarker(1);
    const pendingSnap = createSettlementSnapshot({ roundCount: 0, pendingSettlement: pending });
    const expectedPendingInput = {
      targetRoundNo: 1,
      pendingSettlement: {
        sessionId: "session-1",
        roundNo: 1,
        cycleNo: 1,
        parentParticipantId: P1,
        chipDeltas: { [P1]: 500, [P2]: -500 },
      },
    };
    const authority = vi.fn(async () => ({ persisted: true as const }));

    const blocked = createCoordinatorHarness({
      initialSnapshot: pendingSnap,
      ensureChinchiroSettlementPersisted: authority,
    });
    expect(await blocked.coordinator.ensureSettledPersistedAsHost(null, pendingSnap)).toBeNull();
    expect(authority).toHaveBeenCalledWith(expectedPendingInput);
    expect(blocked.errors).toEqual(["未完了の精算を確定できませんでした。再試行してください"]);
    expect(blocked.recordOnlineRound).not.toHaveBeenCalled();

    const syncedRound1 = createSettlementSnapshot({ roundCount: 1, pendingSettlement: null });
    const round1Settled = createSettledChinchiroRound({ roundNo: 1 });
    const sameRoundAuthority = vi.fn(async () => {
      sameRoundRecovered.snapshotRef.current = syncedRound1;
      return { persisted: true as const };
    });
    const sameRoundRecovered = createCoordinatorHarness({
      initialSnapshot: pendingSnap,
      initialTracked: round1Settled,
      ensureChinchiroSettlementPersisted: sameRoundAuthority,
    });

    expect(
      await sameRoundRecovered.coordinator.ensureSettledPersistedAsHost(round1Settled, pendingSnap),
    ).toBe(syncedRound1);
    expect(sameRoundAuthority).toHaveBeenCalledTimes(1);
    expect(sameRoundRecovered.recordOnlineRound).not.toHaveBeenCalled();

    const syncedRound2 = createSettlementSnapshot({ roundCount: 2, pendingSettlement: null });
    const round2Settled = createSettledChinchiroRound({ roundNo: 2 });
    const seqAuthority = vi.fn(async (input: { readonly targetRoundNo: number }) => {
      recovered.snapshotRef.current = input.targetRoundNo === 1 ? syncedRound1 : syncedRound2;
      return { persisted: true as const };
    });
    const recovered = createCoordinatorHarness({
      initialSnapshot: pendingSnap,
      initialTracked: round2Settled,
      ensureChinchiroSettlementPersisted: seqAuthority,
    });

    expect(
      await recovered.coordinator.ensureSettledPersistedAsHost(round2Settled, pendingSnap),
    ).toBe(syncedRound2);
    expect(seqAuthority).toHaveBeenNthCalledWith(1, expectedPendingInput);
    expect(seqAuthority).toHaveBeenNthCalledWith(2, { targetRoundNo: 2 });
  });

  it("既に保存・同期済みの局では精算処理を呼ばずスナップショットをそのまま返す", async () => {
    const authority = vi.fn(async () => ({ persisted: true as const }));
    const syncedSnap = createSettlementSnapshot({ roundCount: 1, pendingSettlement: null });
    const settled = createSettledChinchiroRound({ roundNo: 1 });
    const h = createCoordinatorHarness({
      initialSnapshot: syncedSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: authority,
    });

    expect(await h.coordinator.ensureSettledPersistedAsHost(settled, syncedSnap)).toBe(syncedSnap);
    expect(await h.coordinator.flushSettlementBeforeTransition(syncedSnap)).toBe(syncedSnap);
    expect(authority).not.toHaveBeenCalled();
    expect(h.recordOnlineRound).not.toHaveBeenCalled();
  });

  it("flushSettlementBeforeTransitionは同期成功で遷移を許可し、finished・失敗・未報告エラー時の停止と通知を区別する", async () => {
    const initialSnap = createSettlementSnapshot({ roundCount: 0 });
    const syncedSnap = createSettlementSnapshot({ roundCount: 1 });
    const settled = createSettledChinchiroRound({ roundNo: 1 });

    const allowed = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: async () => {
        allowed.snapshotRef.current = syncedSnap;
        return { persisted: true as const };
      },
    });
    expect(await allowed.coordinator.flushSettlementBeforeTransition(initialSnap)).toBe(syncedSnap);
    expect(allowed.recordOnlineRound).not.toHaveBeenCalled();
    expect(allowed.errors).toEqual([]);

    const finishedAfterSettle = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: async () => {
        finishedAfterSettle.snapshotRef.current = createSettlementSnapshot({
          roundCount: 1,
          status: "finished",
        });
        return { persisted: true as const };
      },
    });
    expect(
      await finishedAfterSettle.coordinator.flushSettlementBeforeTransition(initialSnap),
    ).toBeNull();
    expect(finishedAfterSettle.errors).toEqual([]);

    const specificError = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: async () => ({
        persisted: false as const,
        message: "固有の遮断理由",
      }),
    });
    expect(await specificError.coordinator.flushSettlementBeforeTransition(initialSnap)).toBeNull();
    expect(specificError.errors).toEqual(["固有の遮断理由"]);

    const legacyStale = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
    });
    expect(await legacyStale.coordinator.flushSettlementBeforeTransition(initialSnap)).toBeNull();
    expect(legacyStale.errors).toEqual(["未完了の精算を確定できませんでした。再試行してください"]);
  });

  it("persistSettledDuringTransitionIfNeededは不要時スキップ・未検証や失敗/未同期で例外送出し、同期成功時のみ完了する", async () => {
    const initialSnap = createSettlementSnapshot({ roundCount: 0 });
    const syncedSnap = createSettlementSnapshot({ roundCount: 1 });

    const unsettledRound: TrackedActiveRound = {
      roundNo: 1,
      cycleNo: 1,
      round: {
        gameType: "chinchiro",
        state: createChinchiroRound({ parentId: P1, childIds: [P2], baseBet: 100 }),
      },
    };
    const skipAuthority = vi.fn(async () => ({ persisted: true as const }));
    const skipUnsettled = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: unsettledRound,
      ensureChinchiroSettlementPersisted: skipAuthority,
    });
    await expect(
      skipUnsettled.coordinator.persistSettledDuringTransitionIfNeeded(initialSnap),
    ).resolves.toBeUndefined();

    const skipPersisted = createCoordinatorHarness({
      initialSnapshot: syncedSnap,
      initialTracked: createSettledChinchiroRound({ roundNo: 1 }),
      ensureChinchiroSettlementPersisted: skipAuthority,
    });
    await expect(
      skipPersisted.coordinator.persistSettledDuringTransitionIfNeeded(syncedSnap),
    ).resolves.toBeUndefined();
    expect(skipAuthority).not.toHaveBeenCalled();
    expect(skipUnsettled.recordOnlineRound).not.toHaveBeenCalled();
    expect(skipPersisted.recordOnlineRound).not.toHaveBeenCalled();

    const unverifiedHarness = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: createSettledChinchiroRound({
        roundNo: 1,
        historySource: "state_sync",
      }),
      ensureChinchiroSettlementPersisted: async () => ({ persisted: true as const }),
    });
    await expect(
      unverifiedHarness.coordinator.persistSettledDuringTransitionIfNeeded(initialSnap),
    ).rejects.toThrow("未検証の同期履歴を含む局は自動精算できません");

    const rejectedHarness = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: createSettledChinchiroRound({ roundNo: 1 }),
      ensureChinchiroSettlementPersisted: async () => ({
        persisted: false as const,
        message: "遷移中の固有遮断理由",
      }),
    });
    await expect(
      rejectedHarness.coordinator.persistSettledDuringTransitionIfNeeded(initialSnap),
    ).rejects.toThrow("遷移中の固有遮断理由");
    expect(rejectedHarness.recordOnlineRound).not.toHaveBeenCalled();

    const staleHarness = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: createSettledChinchiroRound({ roundNo: 1 }),
      ensureChinchiroSettlementPersisted: async () => ({ persisted: true as const }),
    });
    await expect(
      staleHarness.coordinator.persistSettledDuringTransitionIfNeeded(initialSnap),
    ).rejects.toThrow("未完了の精算を確定できませんでした。再試行してください");
    expect(staleHarness.recordOnlineRound).not.toHaveBeenCalled();

    const syncedHarness = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: createSettledChinchiroRound({ roundNo: 1 }),
      ensureChinchiroSettlementPersisted: async () => {
        syncedHarness.snapshotRef.current = syncedSnap;
        return { persisted: true as const };
      },
    });
    await expect(
      syncedHarness.coordinator.persistSettledDuringTransitionIfNeeded(initialSnap),
    ).resolves.toBeUndefined();
    expect(syncedHarness.recordOnlineRound).not.toHaveBeenCalled();
  });

  it("精算主体が例外を送出しても精算中ロックと状態フラグを確実に解放する", async () => {
    const initialSnap = createSettlementSnapshot({ roundCount: 0 });
    const settled = createSettledChinchiroRound({ roundNo: 1 });
    const h = createCoordinatorHarness({
      initialSnapshot: initialSnap,
      initialTracked: settled,
      ensureChinchiroSettlementPersisted: async () => {
        throw new Error("network failure");
      },
    });

    await expect(h.coordinator.ensureSettledPersistedAsHost(settled, initialSnap)).rejects.toThrow(
      "network failure",
    );
    expect(h.settlingRoundNoRef.current).toBeNull();
    expect(h.settlingStates).toEqual([true, false]);
  });
});
