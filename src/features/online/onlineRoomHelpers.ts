import { getActiveRoundParentId, isActiveRoundSettled } from "@/domain/games/activeRound";
import type { PlayingCard } from "@/domain/games/blackjack/cards";
import type { BlackjackAction } from "@/domain/games/blackjack/roundState";
import {
  hasUnverifiedChinchiroSyncHistory,
  type TrackedActiveRound,
} from "@/domain/games/chinchiro/onlineRollSync";
import { hasChinchiroRoundStarted } from "@/domain/games/chinchiro/roundState";
import { isValidOnlineLineupForParticipants } from "@/domain/session/onlineRoundSync";
import { isFixedBetShortageAmount, type RoundLineup } from "@/domain/session/participation";
import type { GameType } from "@/domain/session/session";
import {
  type OnlineRoundBlock,
  planSnapshotNextRound,
} from "@/features/online/onlineRoomViewState";
import type { ParticipantRecord } from "@/infrastructure/db/mappers";
import type { RoomSnapshot } from "@/infrastructure/db/sessionRepository";
import type { ActiveRoundLineup } from "@/infrastructure/db/sessionSettings.schema";
import type { RoomChannel } from "@/infrastructure/realtime/roomChannel";

export function formatBlackjackActionEventText(
  participants: readonly ParticipantRecord[],
  actorParticipantId: string,
  action: BlackjackAction,
): string {
  const actor = participants.find((participant) => participant.id === actorParticipantId);
  return `${actor?.displayName ?? "プレイヤー"} が ${action === "HIT" ? "ヒット" : "スタンド"}`;
}

export function buildActiveRoundLineup(
  snap: RoomSnapshot,
  gameType: GameType,
  lineup: RoundLineup,
  dealVersion = 1,
): ActiveRoundLineup {
  const customRates =
    gameType === "chinchiro" && snap.session.settings.chinchiroRates?.mode === "custom"
      ? snap.session.settings.chinchiroRates
      : undefined;
  return {
    roundNo: snap.roundCount + 1,
    cycleNo: lineup.cycleNo,
    gameType,
    parentId: lineup.parentId,
    childIds: [...lineup.childIds],
    baseBet: snap.session.settings.baseBet,
    dealVersion,
    ...(customRates !== undefined ? { chinchiroRates: customRates } : {}),
  };
}

export type HostDealLineupResolution =
  | { readonly status: "blocked"; readonly plan: OnlineRoundBlock }
  | { readonly status: "new"; readonly lineup: ActiveRoundLineup }
  | { readonly status: "redeal"; readonly lineup: ActiveRoundLineup };

export function hasInterruptedBlackjackLineup(
  snap: RoomSnapshot,
  gameType: GameType = snap.session.settings.gameType,
): boolean {
  const persisted = snap.session.settings.activeRoundLineup;
  return Boolean(
    gameType === "blackjack" &&
      persisted &&
      persisted.roundNo === snap.roundCount + 1 &&
      persisted.gameType === "blackjack" &&
      isValidOnlineLineupForParticipants(persisted, snap.participants),
  );
}

export function resolveDealLineupForHost(
  snap: RoomSnapshot,
  gameType: GameType,
): HostDealLineupResolution {
  const persisted = snap.session.settings.activeRoundLineup;
  if (hasInterruptedBlackjackLineup(snap, gameType) && persisted) {
    return {
      status: "redeal",
      lineup: {
        ...persisted,
        childIds: [...persisted.childIds],
        dealVersion: (persisted.dealVersion ?? 1) + 1,
      },
    };
  }

  const plan = planSnapshotNextRound(snap);
  if (plan.status === "blocked") {
    return { status: "blocked", plan };
  }

  return {
    status: "new",
    lineup: buildActiveRoundLineup(snap, gameType, plan.lineup, 1),
  };
}

export function shouldPreserveActiveChinchiroRound(
  currentTracked: TrackedActiveRound | null,
  lineup: ActiveRoundLineup,
): boolean {
  if (lineup.gameType !== "chinchiro" || currentTracked?.round.gameType !== "chinchiro") {
    return false;
  }
  const { state } = currentTracked.round;
  if (
    currentTracked.roundNo !== lineup.roundNo ||
    state.parentId !== lineup.parentId ||
    state.childIds.length !== lineup.childIds.length ||
    !state.childIds.every((childId, index) => childId === lineup.childIds[index])
  ) {
    return false;
  }
  return hasChinchiroRoundStarted(state);
}

export function isStillCurrentSettledRound(
  tracked: TrackedActiveRound,
  currentTracked: TrackedActiveRound | null,
  currentSnap: RoomSnapshot,
): boolean {
  return (
    currentSnap.session.status === "playing" &&
    currentSnap.session.settings.gameType === tracked.round.gameType &&
    currentSnap.roundCount < tracked.roundNo &&
    !hasUnverifiedChinchiroSyncHistory(tracked) &&
    currentTracked !== null &&
    !hasUnverifiedChinchiroSyncHistory(currentTracked) &&
    currentTracked.roundNo === tracked.roundNo &&
    currentTracked.round.gameType === tracked.round.gameType &&
    isActiveRoundSettled(currentTracked.round) &&
    getActiveRoundParentId(currentTracked.round) === getActiveRoundParentId(tracked.round)
  );
}

export function needsSettlementFlushBeforeSwitch(
  currentTracked: TrackedActiveRound | null,
  currentSnap: RoomSnapshot,
): {
  readonly hasUnpersistedSettled: boolean;
  readonly hasPendingSettlement: boolean;
} {
  return {
    hasUnpersistedSettled: Boolean(
      currentTracked &&
        isActiveRoundSettled(currentTracked.round) &&
        currentSnap.roundCount < currentTracked.roundNo,
    ),
    hasPendingSettlement: currentSnap.session.settings.pendingSettlement != null,
  };
}

export async function broadcastDealtRound(
  channel: RoomChannel | null,
  lineup: ActiveRoundLineup,
  deck: readonly PlayingCard[] | undefined,
): Promise<void> {
  const lineupPayload = {
    roundNo: lineup.roundNo,
    cycleNo: lineup.cycleNo,
    parentId: lineup.parentId,
    childIds: [...lineup.childIds],
    baseBet: lineup.baseBet,
  };
  if (lineup.gameType === "blackjack" && deck) {
    await channel?.broadcast({
      type: "BLACKJACK_ROUND_STARTED",
      ...lineupPayload,
      ...(lineup.dealVersion !== undefined ? { dealVersion: lineup.dealVersion } : {}),
      deck: [...deck],
    });
    return;
  }
  await channel?.broadcast({
    type: "NEXT_ROUND_STARTED",
    ...lineupPayload,
    ...(lineup.chinchiroRates !== undefined ? { chinchiroRates: lineup.chinchiroRates } : {}),
  });
}

export function needsShortageSpectatorsSyncOnStart(
  currentSnap: RoomSnapshot | null,
  trackedRound: TrackedActiveRound,
): boolean {
  if (!currentSnap) return false;
  const { parentId, childIds } = trackedRound.round.state;
  const lineupIds = new Set([parentId, ...childIds]);
  const acknowledgedSet = new Set(currentSnap.session.settings.shortageSpectatorIds ?? []);
  const { baseBet } = currentSnap.session.settings;
  return currentSnap.participants.some(
    (participant) =>
      !lineupIds.has(participant.id) &&
      isFixedBetShortageAmount(participant.currentChips, baseBet) &&
      !acknowledgedSet.has(participant.id),
  );
}
