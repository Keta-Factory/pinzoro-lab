import type { ChinchiroRoundState } from "@/domain/games/chinchiro/roundState";
import type { ChinchiroHand } from "@/domain/games/chinchiro/rules";
import type { TurnBannerConfirmedHand } from "@/domain/games/chinchiro/turnBanner";
import { formatHandLabel, getHandAccentColor } from "@/features/games/chinchiro/handLabel";

interface NamedParticipant {
  readonly id: string;
  readonly displayName: string;
}

export function buildChinchiroConfirmedChildHands(input: {
  readonly childIds: readonly string[];
  readonly childHands: Readonly<Record<string, ChinchiroHand>>;
  readonly participants: readonly NamedParticipant[];
}): readonly TurnBannerConfirmedHand[] {
  const nameById = new Map(
    input.participants.map((participant) => [participant.id, participant.displayName] as const),
  );
  const entries: TurnBannerConfirmedHand[] = [];
  for (const childId of input.childIds) {
    const hand = input.childHands[childId];
    if (!hand) continue;
    entries.push({
      playerId: childId,
      displayName: nameById.get(childId) ?? childId,
      handLabel: formatHandLabel(hand),
      accentColor: getHandAccentColor(hand),
    });
  }
  return entries;
}

export function buildChinchiroConfirmedHandsMap(
  state: Pick<ChinchiroRoundState, "parentId" | "parentHand" | "childHands">,
): Readonly<Record<string, ChinchiroHand>> {
  if (state.parentHand === null) {
    return state.childHands;
  }
  return {
    ...state.childHands,
    [state.parentId]: state.parentHand,
  };
}
