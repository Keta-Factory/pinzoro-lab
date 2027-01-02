import type { ValidatedWerewolfConfig, WerewolfRole } from "@/domain/games/werewolf/setup";

export type WerewolfWinner = "villager" | "werewolf";

export type WerewolfNightActionKind =
  | "seer_inspect"
  | "werewolf_attack"
  | "werewolf_first_night_dummy"
  | "villager_dummy";

export interface WerewolfPlayer {
  readonly id: string;
  readonly name: string;
  readonly role: WerewolfRole;
  readonly alive: boolean;
}

export interface WerewolfAttackProposal {
  readonly werewolfId: string;
  readonly targetId: string;
}

export type NightSubmittedChoice =
  | { readonly kind: "seer_inspect"; readonly targetId: string; readonly isWerewolf: boolean }
  | { readonly kind: "werewolf_attack"; readonly targetId: string }
  | { readonly kind: "dummy"; readonly targetId: string };

export interface NightSession {
  readonly queuePlayerIds: readonly string[];
  readonly currentIndex: number;
  readonly screen: "handoff" | "action" | "result";
  readonly submittedByPlayerId: Readonly<Record<string, NightSubmittedChoice>>;
  readonly werewolfProposals: readonly WerewolfAttackProposal[];
}

export interface DayLogEntry {
  readonly day: number;
  readonly morningVictimId: string | null;
  readonly executedPlayerId: string | null;
}

export type DiscussionTimerState =
  | {
      readonly status: "paused";
      readonly remainingMs: number;
    }
  | {
      readonly status: "running";
      readonly startedAtMs: number;
      readonly baseRemainingMs: number;
    };

export type WerewolfPhaseState =
  | { readonly phase: "role_handoff"; readonly playerIndex: number }
  | { readonly phase: "role_reveal"; readonly playerIndex: number }
  | { readonly phase: "night"; readonly night: NightSession }
  | {
      readonly phase: "morning";
      readonly morningVictimId: string | null;
      readonly winner: WerewolfWinner | null;
    }
  | {
      readonly phase: "discussion";
      readonly morningVictimId: string | null;
      readonly timer: DiscussionTimerState;
    }
  | {
      readonly phase: "vote";
      readonly morningVictimId: string | null;
      readonly discussionRemainingMs: number;
    }
  | { readonly phase: "finished"; readonly winner: WerewolfWinner };

export interface WerewolfGameState {
  readonly config: ValidatedWerewolfConfig;
  readonly day: number;
  readonly players: readonly WerewolfPlayer[];
  readonly stage: WerewolfPhaseState;
  readonly dayLogs: readonly DayLogEntry[];
}
