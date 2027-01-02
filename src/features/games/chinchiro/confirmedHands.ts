import type {
  OfflineChinchiroHand,
  OfflineChinchiroRoundState,
} from "@/domain/games/chinchiro/diceRules";
import type { TurnBannerConfirmedHand } from "@/domain/games/chinchiro/turnBanner";
import { formatHandLabel, getHandAccentColor } from "@/features/games/chinchiro/handLabel";

interface NamedParticipant {
  readonly id: string;
  readonly displayName: string;
}

export function buildChinchiroConfirmedChildHands(input: {
  readonly childIds: readonly string[];
  readonly childHands: Readonly<Record<string, OfflineChinchiroHand>>;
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

export function buildChinchiroConfirmedHandsMap<THand extends OfflineChinchiroHand>(
  state: Pick<OfflineChinchiroRoundState, "parentId"> & {
    readonly parentHand: THand | null;
    readonly childHands: Readonly<Record<string, THand>>;
  },
): Readonly<Record<string, THand>> {
  if (state.parentHand === null) {
    return state.childHands;
  }
  return {
    ...state.childHands,
    [state.parentId]: state.parentHand,
  };
}
