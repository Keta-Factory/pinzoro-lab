import { getActiveRoundTurnPlayerId, isActiveRoundSettled } from "@/domain/games/activeRound";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
} from "@/domain/games/chinchiro/gameSettings";
import type { TrackedActiveRound } from "@/domain/games/chinchiro/onlineRollSync";
import { formatChinchiroRollAttemptKey } from "@/domain/games/chinchiro/roundState";
import {
  isValidOnlineLineupForParticipants,
  resolveOnlinePlanCycleNo,
} from "@/domain/session/onlineRoundSync";
import {
  planNextRound,
  pruneShortageSpectatorIds,
  type RoundLineup,
  type RoundPlanResult,
  resolveParticipantTableStatus,
} from "@/domain/session/participation";
import type { GameType } from "@/domain/session/session";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";

export type OnlineRoundBlock = Extract<RoundPlanResult, { readonly status: "blocked" }>;

export function formatBlockMessage(plan: OnlineRoundBlock, context: "start" | "idle"): string {
  if (plan.reason === "insufficient_players") {
    return context === "start"
      ? "チップを持つ参加者が2名以上揃うと開始できます"
      : "参加可能メンバーが2名未満のため待機中（チップ補充で再開できます）";
  }
  return context === "start"
    ? `基本ベット（${plan.requiredBet}）以上のチップを持つメンバーが揃うと開始できます`
    : `基本ベット（${plan.requiredBet}）未満のメンバーがいるため待機中`;
}

export function planSnapshotNextRound(snap: RoomSnapshot): RoundPlanResult {
  return planNextRound({
    participants: snap.participants,
    lastRound: snap.lastRound,
    betMode: "fixed",
    baseBet: snap.session.settings.baseBet,
    acknowledgedShortageSpectatorIds: snap.session.settings.shortageSpectatorIds,
  });
}

export function toSnapshotSyncFields(snap: RoomSnapshot) {
  return {
    sessionStatus: snap.session.status,
    gameType: snap.session.settings.gameType,
    roundCount: snap.roundCount,
    baseBet: snap.session.settings.baseBet,
    maxRolls: snap.session.settings.maxRolls,
    participants: snap.participants,
    lastRound: snap.lastRound,
    persistedLineup: snap.session.settings.activeRoundLineup,
    acknowledgedShortageSpectatorIds: snap.session.settings.shortageSpectatorIds,
  };
}

function resolveRollAttemptKey(
  trackedRound: TrackedActiveRound | null,
  activePlayerId: string | null,
): string | undefined {
  if (
    trackedRound?.round.gameType !== "chinchiro" ||
    trackedRound.round.state.phase === "SETTLED" ||
    activePlayerId === null
  ) {
    return undefined;
  }
  return formatChinchiroRollAttemptKey({
    roundNo: trackedRound.roundNo,
    actorParticipantId: activePlayerId,
    rollIndex: trackedRound.round.state.rollsUsed,
  });
}

function resolveActiveLineupFromView(
  snapshot: RoomSnapshot | null,
  trackedRound: TrackedActiveRound | null,
  isSettled: boolean,
): RoundLineup | null {
  const activeRound = trackedRound?.round ?? null;
  if (activeRound && !isSettled) {
    return {
      parentId: activeRound.state.parentId,
      childIds: activeRound.state.childIds,
      cycleNo: trackedRound?.cycleNo ?? snapshot?.lastRound?.cycleNo ?? 1,
    };
  }
  if (snapshot?.session.status !== "playing") {
    return null;
  }
  const persisted = snapshot.session.settings.activeRoundLineup;
  if (
    persisted &&
    persisted.roundNo === snapshot.roundCount + 1 &&
    persisted.gameType === snapshot.session.settings.gameType &&
    isValidOnlineLineupForParticipants(persisted, snapshot.participants)
  ) {
    return {
      parentId: persisted.parentId,
      childIds: persisted.childIds,
      cycleNo: persisted.cycleNo,
    };
  }
  return null;
}

function resolveProjectedShortageIds(
  snapshot: RoomSnapshot | null,
  activeLineupWithCycle: RoundLineup | null,
  nextRoundPlan: RoundPlanResult | null,
): readonly string[] {
  const projectedPlan =
    snapshot && activeLineupWithCycle
      ? planNextRound({
          participants: snapshot.participants,
          lastRound: {
            parentParticipantId: activeLineupWithCycle.parentId,
            cycleNo: activeLineupWithCycle.cycleNo,
          },
          betMode: "fixed",
          baseBet: snapshot.session.settings.baseBet,
          acknowledgedShortageSpectatorIds: snapshot.session.settings.shortageSpectatorIds,
        })
      : nextRoundPlan;
  return projectedPlan?.status === "blocked" && projectedPlan.reason === "fixed_bet_shortage"
    ? projectedPlan.shortageParticipantIds
    : [];
}

function resolveShortageSpectatorIds(snapshot: RoomSnapshot | null): readonly string[] {
  if (!snapshot) return [];
  return pruneShortageSpectatorIds({
    participants: snapshot.participants,
    baseBet: snapshot.session.settings.baseBet,
    acknowledgedIds: snapshot.session.settings.shortageSpectatorIds ?? [],
  });
}

export function resolveOnlineNextApplyRoundNo(input: {
  readonly status: "waiting" | "playing" | "finished";
  readonly roundCount: number;
  readonly activeRoundNo?: number;
}): number {
  if (input.status === "waiting") {
    return 1;
  }
  const latestRoundNo =
    input.status === "playing" && input.activeRoundNo !== undefined
      ? Math.max(input.roundCount, input.activeRoundNo)
      : input.roundCount;
  return latestRoundNo + 1;
}

function resolveActiveChinchiroRates(
  snapshot: RoomSnapshot | null,
  trackedRound: TrackedActiveRound | null,
): ChinchiroHandRateSetting | null {
  if (trackedRound?.round.gameType !== "chinchiro") {
    return null;
  }
  const persistedLineup = snapshot?.session.settings.activeRoundLineup;
  if (
    persistedLineup &&
    persistedLineup.roundNo === trackedRound.roundNo &&
    persistedLineup.gameType === "chinchiro"
  ) {
    return persistedLineup.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
  }
  if (persistedLineup === null) {
    return DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
  }
  return trackedRound.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING;
}

export function deriveRoomViewState(
  snapshot: RoomSnapshot | null,
  trackedRound: TrackedActiveRound | null,
  userId: string | undefined,
) {
  const activeRound = trackedRound?.round ?? null;
  const isSettled = activeRound ? isActiveRoundSettled(activeRound) : false;
  const activePlayerId = activeRound ? getActiveRoundTurnPlayerId(activeRound) : null;
  const selfParticipant = userId
    ? snapshot?.participants.find((p) => p.userId === userId)
    : undefined;
  const shortageSpectatorIds = resolveShortageSpectatorIds(snapshot);
  const nextRoundPlan = snapshot ? planSnapshotNextRound(snapshot) : null;
  const roundBlock = nextRoundPlan?.status === "blocked" ? nextRoundPlan : null;
  const shortageParticipantIds: readonly string[] =
    roundBlock?.reason === "fixed_bet_shortage" ? roundBlock.shortageParticipantIds : [];
  const activeLineupWithCycle = resolveActiveLineupFromView(snapshot, trackedRound, isSettled);
  const activeLineup: Pick<RoundLineup, "parentId" | "childIds"> | null = activeLineupWithCycle
    ? { parentId: activeLineupWithCycle.parentId, childIds: activeLineupWithCycle.childIds }
    : null;
  const projectedShortageParticipantIds = resolveProjectedShortageIds(
    snapshot,
    activeLineupWithCycle,
    nextRoundPlan,
  );
  const activeChinchiroRates = resolveActiveChinchiroRates(snapshot, trackedRound);

  return {
    activeRound,
    activeRoundNo: trackedRound?.roundNo,
    activeChinchiroRates,
    currentGameType: (activeRound?.gameType ??
      snapshot?.session.settings.gameType ??
      "chinchiro") as GameType,
    selfParticipant,
    isSettled,
    activePlayerId,
    isMyTurn: Boolean(
      activeRound && !isSettled && selfParticipant && activePlayerId === selfParticipant.id,
    ),
    activePlayer: snapshot?.participants.find((p) => p.id === activePlayerId),
    rollAttemptKey: resolveRollAttemptKey(trackedRound, activePlayerId),
    roundBlock,
    shortageParticipantIds,
    shortageSpectatorIds,
    selfNextRoundBetShortage: Boolean(
      selfParticipant && projectedShortageParticipantIds.includes(selfParticipant.id),
    ),
    activeLineup,
    selfTableStatus: selfParticipant
      ? resolveParticipantTableStatus({
          participant: selfParticipant,
          activeLineup,
          fixedBetShortageIds: shortageParticipantIds,
          acknowledgedShortageSpectatorIds: shortageSpectatorIds,
          betMode: "fixed",
          baseBet: snapshot?.session.settings.baseBet,
        })
      : null,
    cycleNo:
      trackedRound?.cycleNo ??
      activeLineupWithCycle?.cycleNo ??
      resolveOnlinePlanCycleNo(nextRoundPlan, snapshot?.lastRound?.cycleNo ?? 1),
  };
}
