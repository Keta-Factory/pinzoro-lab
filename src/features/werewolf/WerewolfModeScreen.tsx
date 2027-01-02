import * as Crypto from "expo-crypto";
import { usePreventRemove } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState } from "react-native";
import {
  acknowledgeCurrentRole,
  completeNightTurn,
  concealSecretScreen,
  confirmVote,
  createWerewolfGame,
  extendDiscussionTimer,
  openNightTurn,
  openVotePhase,
  pauseDiscussionTimer,
  proceedFromMorning,
  restartWerewolfGame,
  returnToDiscussion,
  revealCurrentRole,
  startDiscussionTimer,
  submitNightAction,
  syncDiscussionTimer,
} from "@/domain/games/werewolf/gameState";
import {
  clampWerewolfCount,
  type RandomSource,
  validateWerewolfSetup,
  WEREWOLF_DEFAULT_DISCUSSION_MINUTES,
  WEREWOLF_DEFAULT_PLAYERS,
  WEREWOLF_DEFAULT_WEREWOLVES,
  WEREWOLF_MAX_DISCUSSION_MINUTES,
  WEREWOLF_MAX_PLAYERS,
  WEREWOLF_MIN_DISCUSSION_MINUTES,
  WEREWOLF_MIN_PLAYERS,
} from "@/domain/games/werewolf/setup";
import type { WerewolfGameState } from "@/domain/games/werewolf/types";
import { WerewolfDayPhaseView } from "@/features/werewolf/WerewolfDayPhaseView";
import { WerewolfFinishedView } from "@/features/werewolf/WerewolfFinishedView";
import { WerewolfNightPhaseView } from "@/features/werewolf/WerewolfNightPhaseView";
import { WerewolfRolePhaseView } from "@/features/werewolf/WerewolfRolePhaseView";
import {
  type WerewolfSeatDraft,
  type WerewolfSetupDraft,
  WerewolfSetupView,
} from "@/features/werewolf/WerewolfSetupView";

interface WerewolfModeScreenProps {
  readonly onExitToHome: () => void;
}

function createInitialDraft(): WerewolfSetupDraft {
  return {
    seats: Array.from({ length: WEREWOLF_DEFAULT_PLAYERS }, (_, index) => ({
      id: `seat-${index + 1}`,
      name: "",
    })),
    werewolfCount: WEREWOLF_DEFAULT_WEREWOLVES,
    discussionMinutes: WEREWOLF_DEFAULT_DISCUSSION_MINUTES,
  };
}

function createCryptoRandomSource(): RandomSource {
  return () => {
    const buffer = new Uint32Array(1);
    Crypto.getRandomValues(buffer);
    const value = buffer[0] ?? 0;
    return value / 0x100000000;
  };
}

function resizeSeats(
  currentSeats: readonly WerewolfSeatDraft[],
  nextCount: number,
): readonly WerewolfSeatDraft[] {
  const clampedCount = Math.min(Math.max(nextCount, WEREWOLF_MIN_PLAYERS), WEREWOLF_MAX_PLAYERS);
  if (clampedCount <= currentSeats.length) {
    return currentSeats.slice(0, clampedCount);
  }
  const additions = Array.from({ length: clampedCount - currentSeats.length }, (_, offset) => ({
    id: `seat-${currentSeats.length + offset + 1}`,
    name: "",
  }));
  return [...currentSeats, ...additions];
}

export function WerewolfModeScreen({ onExitToHome }: WerewolfModeScreenProps) {
  const [draft, setDraft] = useState<WerewolfSetupDraft>(createInitialDraft);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [game, setGame] = useState<WerewolfGameState | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const [timerNowMs, setTimerNowMs] = useState(() => Date.now());

  const confirmOpenRef = useRef(false);

  const isGameInProgress = game !== null && game.stage.phase !== "finished";
  const shouldPreventLeave = isGameInProgress && !isLeaving;
  const isDiscussionTimerRunning =
    game?.stage.phase === "discussion" && game.stage.timer.status === "running";

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      if (nextAppState !== "active") {
        setGame((current) => (current ? concealSecretScreen(current) : current));
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!isDiscussionTimerRunning) {
      return;
    }
    const syncNow = () => {
      const now = Date.now();
      setTimerNowMs(now);
      setGame((current) => (current ? syncDiscussionTimer(current, now) : current));
    };
    syncNow();
    const timerId = setInterval(syncNow, 250);
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      if (nextAppState === "active") {
        syncNow();
      }
    });
    return () => {
      clearInterval(timerId);
      subscription.remove();
    };
  }, [isDiscussionTimerRunning]);

  const showLeaveConfirmation = useCallback((onConfirmed: () => void) => {
    if (confirmOpenRef.current) {
      return;
    }
    confirmOpenRef.current = true;
    Alert.alert(
      "人狼を中断しますか？",
      "現在の進行は失われ、ホーム画面に戻ります。",
      [
        {
          text: "キャンセル",
          style: "cancel",
          onPress: () => {
            confirmOpenRef.current = false;
          },
        },
        {
          text: "中断して戻る",
          style: "destructive",
          onPress: () => {
            setIsLeaving(true);
            confirmOpenRef.current = false;
            onConfirmed();
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          confirmOpenRef.current = false;
        },
      },
    );
  }, []);

  const disablePrevention = usePreventRemove(shouldPreventLeave, ({ repeat }) => {
    showLeaveConfirmation(() => {
      repeat();
    });
  });

  const handleRequestExit = useCallback(() => {
    if (!isGameInProgress) {
      onExitToHome();
      return;
    }
    showLeaveConfirmation(() => {
      disablePrevention();
      onExitToHome();
    });
  }, [disablePrevention, isGameInProgress, onExitToHome, showLeaveConfirmation]);

  const handleChangePlayerCount = (nextCount: number) => {
    setSetupError(null);
    setDraft((prev) => {
      const nextSeats = resizeSeats(prev.seats, nextCount);
      return {
        ...prev,
        seats: nextSeats,
        werewolfCount: clampWerewolfCount(nextSeats.length, prev.werewolfCount),
      };
    });
  };

  const handleChangeWerewolfCount = (nextCount: number) => {
    setSetupError(null);
    setDraft((prev) => ({
      ...prev,
      werewolfCount: clampWerewolfCount(prev.seats.length, nextCount),
    }));
  };

  const handleChangeDiscussionMinutes = (nextMinutes: number) => {
    setSetupError(null);
    const clamped = Math.min(
      Math.max(nextMinutes, WEREWOLF_MIN_DISCUSSION_MINUTES),
      WEREWOLF_MAX_DISCUSSION_MINUTES,
    );
    setDraft((prev) => ({ ...prev, discussionMinutes: clamped }));
  };

  const handleChangePlayerName = (seatId: string, nextName: string) => {
    setSetupError(null);
    setDraft((prev) => ({
      ...prev,
      seats: prev.seats.map((seat) => (seat.id === seatId ? { ...seat, name: nextName } : seat)),
    }));
  };

  const handleStartGame = () => {
    const setupInput = {
      playerNames: draft.seats.map((seat) => seat.name),
      werewolfCount: draft.werewolfCount,
      discussionMinutes: draft.discussionMinutes,
    };
    const validation = validateWerewolfSetup(setupInput);
    if (!validation.ok) {
      setSetupError(validation.message);
      return;
    }
    setSetupError(null);
    setIsLeaving(false);
    setGame(createWerewolfGame(setupInput, createCryptoRandomSource()));
  };

  if (game === null) {
    return (
      <WerewolfSetupView
        draft={draft}
        errorMessage={setupError}
        onBack={onExitToHome}
        onChangeDiscussionMinutes={handleChangeDiscussionMinutes}
        onChangePlayerCount={handleChangePlayerCount}
        onChangePlayerName={handleChangePlayerName}
        onChangeWerewolfCount={handleChangeWerewolfCount}
        onStart={handleStartGame}
      />
    );
  }

  if (game.stage.phase === "role_handoff" || game.stage.phase === "role_reveal") {
    return (
      <WerewolfRolePhaseView
        onAcknowledge={() =>
          setGame((current) => (current ? acknowledgeCurrentRole(current) : current))
        }
        onRequestExit={handleRequestExit}
        onReveal={() => setGame((current) => (current ? revealCurrentRole(current) : current))}
        state={game}
      />
    );
  }

  if (game.stage.phase === "night") {
    return (
      <WerewolfNightPhaseView
        onCompleteTurn={() =>
          setGame((current) => (current ? completeNightTurn(current) : current))
        }
        onOpenTurn={() => setGame((current) => (current ? openNightTurn(current) : current))}
        onRequestExit={handleRequestExit}
        onSubmitTarget={(targetPlayerId) =>
          setGame((current) => (current ? submitNightAction(current, targetPlayerId) : current))
        }
        state={game}
      />
    );
  }

  if (game.stage.phase === "finished") {
    return (
      <WerewolfFinishedView
        onBackToSetup={() => setGame(null)}
        onExitToHome={onExitToHome}
        onPlayAgain={() =>
          setGame((current) =>
            current ? restartWerewolfGame(current, createCryptoRandomSource()) : current,
          )
        }
        state={game}
      />
    );
  }

  return (
    <WerewolfDayPhaseView
      nowMs={timerNowMs}
      onConfirmVote={(targetPlayerId) =>
        setGame((current) => (current ? confirmVote(current, targetPlayerId) : current))
      }
      onExtendTimer={() => {
        const now = Date.now();
        setTimerNowMs(now);
        setGame((current) => (current ? extendDiscussionTimer(current, 60, now) : current));
      }}
      onOpenVote={() => {
        const now = Date.now();
        setTimerNowMs(now);
        setGame((current) => (current ? openVotePhase(current, now) : current));
      }}
      onPauseTimer={() => {
        const now = Date.now();
        setTimerNowMs(now);
        setGame((current) => (current ? pauseDiscussionTimer(current, now) : current));
      }}
      onProceedFromMorning={() =>
        setGame((current) => (current ? proceedFromMorning(current) : current))
      }
      onRequestExit={handleRequestExit}
      onReturnToDiscussion={() =>
        setGame((current) => (current ? returnToDiscussion(current) : current))
      }
      onStartTimer={() => {
        const now = Date.now();
        setTimerNowMs(now);
        setGame((current) => (current ? startDiscussionTimer(current, now) : current));
      }}
      state={game}
    />
  );
}
