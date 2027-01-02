import type { BlackjackRoundState } from "@/domain/games/blackjack/roundState";
import type { OfflineChinchiroRoundState } from "@/domain/games/chinchiro/diceRules";
import type { ChinchiroRoundState } from "@/domain/games/chinchiro/roundState";

export type ActiveRound =
  | { readonly gameType: "chinchiro"; readonly state: ChinchiroRoundState }
  | { readonly gameType: "blackjack"; readonly state: BlackjackRoundState };

export type LocalActiveRound =
  | { readonly gameType: "chinchiro"; readonly state: OfflineChinchiroRoundState }
  | { readonly gameType: "blackjack"; readonly state: BlackjackRoundState };

export function isActiveRoundSettled(round: ActiveRound | LocalActiveRound): boolean {
  return round.state.phase === "SETTLED";
}

export function getActiveRoundParentId(round: ActiveRound | LocalActiveRound): string {
  return round.state.parentId;
}

export function getActiveRoundTurnPlayerId(round: ActiveRound | LocalActiveRound): string | null {
  if (round.state.phase === "SETTLED") {
    return null;
  }
  if (round.gameType === "chinchiro") {
    if (round.state.phase === "PARENT_TURN") return round.state.parentId;
    return round.state.childIds[round.state.activeChildIndex] ?? null;
  }
  return round.state.childIds[round.state.activeChildIndex] ?? null;
}

export function getActiveRoundChipDeltas(
  round: ActiveRound | LocalActiveRound,
): Readonly<Record<string, number>> {
  return round.state.chipDeltas;
}
