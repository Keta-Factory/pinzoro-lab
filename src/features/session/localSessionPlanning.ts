import {
  planNextRound,
  pruneShortageSpectatorIds,
  type RoundLineup,
  type RoundPlanResult,
} from "@/domain/session/participation";
import type { GameType, SessionState } from "@/domain/session/session";

export type LocalRoundBlock =
  | {
      readonly reason: "insufficient_players";
      readonly eligibleParticipantIds: readonly string[];
      readonly spectatingParticipantIds: readonly string[];
    }
  | {
      readonly reason: "fixed_bet_shortage";
      readonly continuationLineup: RoundLineup | null;
      readonly shortageParticipantIds: readonly string[];
      readonly requiredBet: number;
      readonly eligibleParticipantIds: readonly string[];
      readonly spectatingParticipantIds: readonly string[];
    };

interface LocalPlanConfig {
  readonly gameType: GameType;
  readonly baseBet: number;
}

export function toRoundBlock(
  plan: Extract<RoundPlanResult, { status: "blocked" }>,
): LocalRoundBlock {
  if (plan.reason === "insufficient_players") {
    return {
      reason: "insufficient_players",
      eligibleParticipantIds: plan.eligibleParticipantIds,
      spectatingParticipantIds: plan.spectatingParticipantIds,
    };
  }
  return {
    reason: "fixed_bet_shortage",
    continuationLineup: plan.continuationLineup,
    shortageParticipantIds: plan.shortageParticipantIds,
    requiredBet: plan.requiredBet,
    eligibleParticipantIds: plan.eligibleParticipantIds,
    spectatingParticipantIds: plan.spectatingParticipantIds,
  };
}

export function syncShortageSpectatorIds(
  session: SessionState,
  config: LocalPlanConfig,
  shortageSpectatorIds: readonly string[],
): readonly string[] {
  if (config.gameType !== "blackjack") {
    return [];
  }
  return pruneShortageSpectatorIds({
    participants: session.participants,
    baseBet: config.baseBet,
    acknowledgedIds: shortageSpectatorIds,
  });
}

export function planSessionRound(
  session: SessionState,
  config: LocalPlanConfig,
  shortageSpectatorIds: readonly string[],
): RoundPlanResult {
  const lastRoundRecord = session.rounds[session.rounds.length - 1] ?? null;
  const betMode = config.gameType === "blackjack" ? "fixed" : "custom";
  return planNextRound({
    participants: session.participants,
    lastRound: lastRoundRecord
      ? {
          parentParticipantId: lastRoundRecord.parentParticipantId,
          cycleNo: lastRoundRecord.cycleNo,
        }
      : null,
    betMode,
    baseBet: config.baseBet,
    acknowledgedShortageSpectatorIds: betMode === "fixed" ? shortageSpectatorIds : [],
  });
}
