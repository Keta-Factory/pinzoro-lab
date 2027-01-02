import { createContext, type ReactNode, useContext, useMemo, useReducer } from "react";
import type { BlackjackAction } from "@/domain/games/blackjack/roundState";
import type { OfflineChinchiroRollOutcome } from "@/domain/games/chinchiro/diceRules";
import type { OfflineChinchiroDiceSettings } from "@/domain/games/chinchiro/diceSettings";
import type { ChinchiroMatchSettings } from "@/domain/games/chinchiro/gameSettings";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import type { GameType } from "@/domain/session/session";
import {
  INITIAL_LOCAL_SESSION_STATE,
  type LocalSessionConfig,
  type LocalSessionStoreState,
  localSessionReducer,
} from "@/features/session/localSessionReducer";

interface LocalSessionContextValue {
  readonly state: LocalSessionStoreState;
  startSession(playerNames: readonly string[], config: LocalSessionConfig): void;
  confirmChildBet(childId: string, roundIndex: number, amount: number): void;
  updateConfirmedChildBet(childId: string, roundIndex: number, amount: number): void;
  skipBetPhaseWithDefault(): void;
  applyRoll(dice: DiceRoll | OfflineChinchiroRollOutcome): void;
  restartCasualMatch(): void;
  applyBlackjackAction(action: BlackjackAction): void;
  switchGame(gameType: GameType): void;
  setPresentationFrequency(presentationFrequency: PresentationFrequency): void;
  updateChinchiroSettings(
    settings: ChinchiroMatchSettings,
    diceSettings?: OfflineChinchiroDiceSettings,
  ): void;
  nextRound(): void;
  continueWithShortageSpectators(): void;
  addChips(participantId: string, amount: number): void;
  finishSession(): void;
  resumeSession(): void;
  resetSession(): void;
}

const LocalSessionContext = createContext<LocalSessionContextValue | null>(null);

export function LocalSessionProvider({ children }: { readonly children: ReactNode }) {
  const [state, dispatch] = useReducer(localSessionReducer, INITIAL_LOCAL_SESSION_STATE);

  const value = useMemo<LocalSessionContextValue>(
    () => ({
      state,
      startSession: (playerNames, config) =>
        dispatch({ type: "START_SESSION", playerNames, config }),
      confirmChildBet: (childId, roundIndex, amount) =>
        dispatch({ type: "CONFIRM_CHILD_BET", childId, roundIndex, amount }),
      updateConfirmedChildBet: (childId, roundIndex, amount) =>
        dispatch({ type: "UPDATE_CONFIRMED_CHILD_BET", childId, roundIndex, amount }),
      skipBetPhaseWithDefault: () => dispatch({ type: "SKIP_BET_PHASE_WITH_DEFAULT" }),
      applyRoll: (dice) => dispatch({ type: "APPLY_ROLL", dice }),
      restartCasualMatch: () => dispatch({ type: "RESTART_CASUAL_MATCH" }),
      applyBlackjackAction: (action) => dispatch({ type: "APPLY_BLACKJACK_ACTION", action }),
      switchGame: (gameType) => dispatch({ type: "SWITCH_GAME", gameType }),
      setPresentationFrequency: (presentationFrequency) =>
        dispatch({ type: "SET_PRESENTATION_FREQUENCY", presentationFrequency }),
      updateChinchiroSettings: (settings, diceSettings) =>
        dispatch({ type: "UPDATE_CHINCHIRO_SETTINGS", settings, diceSettings }),
      nextRound: () => dispatch({ type: "NEXT_ROUND" }),
      continueWithShortageSpectators: () => dispatch({ type: "CONTINUE_WITH_SHORTAGE_SPECTATORS" }),
      addChips: (participantId, amount) => dispatch({ type: "ADD_CHIPS", participantId, amount }),
      finishSession: () => dispatch({ type: "FINISH_SESSION" }),
      resumeSession: () => dispatch({ type: "RESUME_SESSION" }),
      resetSession: () => dispatch({ type: "RESET" }),
    }),
    [state],
  );

  return <LocalSessionContext.Provider value={value}>{children}</LocalSessionContext.Provider>;
}

export function useLocalSession(): LocalSessionContextValue {
  const context = useContext(LocalSessionContext);
  if (!context) {
    throw new Error("useLocalSession は LocalSessionProvider 配下で使用してください");
  }
  return context;
}
