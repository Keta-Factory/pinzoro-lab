import {
  applyRollToCasualMatch,
  type CasualChinchiroState,
  type ChinchiroPlayMode,
  createCasualChinchiroMatch,
  restartCasualChinchiroMatch,
} from "@/domain/games/chinchiro/casualRules";
import type { OfflineChinchiroRollOutcome } from "@/domain/games/chinchiro/diceRules";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import type { GameType } from "@/domain/session/session";

interface CasualConfigCheck {
  readonly gameType: GameType;
  readonly chinchiroPlayMode?: ChinchiroPlayMode;
}

export function isCasualChinchiroConfig(config: CasualConfigCheck): boolean {
  return config.gameType === "chinchiro" && config.chinchiroPlayMode === "casual";
}

export function createCasualMatchFromNames(playerNames: readonly string[]): CasualChinchiroState {
  const players = playerNames.map((name, index) => ({
    id: `local-${index + 1}`,
    displayName: name.trim() || `PLAYER ${index + 1}`,
    seatOrder: index,
  }));
  return createCasualChinchiroMatch(players);
}

export function reduceCasualRoll(
  casualMatch: CasualChinchiroState,
  dice: DiceRoll | OfflineChinchiroRollOutcome,
): CasualChinchiroState {
  if (casualMatch.stage.phase === "FINISHED") {
    return casualMatch;
  }
  return applyRollToCasualMatch(casualMatch, dice);
}

export function reduceCasualRestart(casualMatch: CasualChinchiroState): CasualChinchiroState {
  return restartCasualChinchiroMatch(casualMatch);
}
