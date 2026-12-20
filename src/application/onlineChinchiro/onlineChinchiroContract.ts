import type { ChinchiroHandRateSetting } from "@/domain/games/chinchiro/gameSettings";
import type { ChinchiroRollHistorySource } from "@/domain/games/chinchiro/onlineRollSync";
import type {
  ChinchiroRollAttemptIdentity,
  ChinchiroRoundState,
} from "@/domain/games/chinchiro/roundState";
import type { ChinchiroHand, DiceRoll } from "@/domain/games/chinchiro/rules";
import type { GameType } from "@/domain/session/session";

export interface TrackedChinchiroRound {
  readonly roundNo: number;
  readonly cycleNo?: number;
  readonly state: ChinchiroRoundState;
  readonly historySource?: ChinchiroRollHistorySource;
}

export interface OnlineChinchiroRoomContext {
  readonly sessionId: string;
  readonly sessionStatus: "waiting" | "playing" | "finished";
  readonly currentGameType: GameType;
  readonly roundCount: number;
  readonly resolvedCycleNo: number;
  readonly isHost: boolean;
  readonly isTransitioning: boolean;
  readonly isTurnBannerReady: boolean;
  readonly activeRound: TrackedChinchiroRound | null;
  readonly participantNames: Readonly<Record<string, string>>;
  readonly activeChinchiroRates?: ChinchiroHandRateSetting;
}

export interface OnlineChinchiroRollRequest {
  readonly sessionId: string;
  readonly roundNo: number;
  readonly actorParticipantId: string;
  readonly rollIndex: number;
  readonly attemptKey: string;
}

export type OnlineChinchiroRollRejectReason =
  | "TRANSITIONING"
  | "NO_ACTIVE_CHINCHIRO"
  | "TURN_BANNER_NOT_READY"
  | "INVALID_ATTEMPT_KEY"
  | "ACTOR_MISMATCH"
  | "ROUND_SETTLED"
  | "ROUND_MISMATCH"
  | "TURN_MISMATCH"
  | "ATTEMPT_MISMATCH";

export interface OnlineChinchiroRollResolution {
  readonly rollId: string;
  readonly sessionId: string;
  readonly attempt: ChinchiroRollAttemptIdentity;
  readonly attemptKey: string;
  readonly dice: DiceRoll;
  readonly hand: ChinchiroHand;
  readonly nextRoundState: ChinchiroRoundState;
  readonly nextTurnPlayerId: string | null;
  readonly settled: boolean;
  readonly chipDeltas: Readonly<Record<string, number>>;
}

export type ExecuteOnlineChinchiroRollResult =
  | {
      readonly accepted: true;
      readonly idempotentReplay: boolean;
      readonly resolution: OnlineChinchiroRollResolution;
    }
  | {
      readonly accepted: false;
      readonly reason: OnlineChinchiroRollRejectReason;
    };

export interface CommitOnlineChinchiroRollRequest {
  readonly sessionId: string;
  readonly actorParticipantId: string;
  readonly attemptKey: string;
  readonly rollId: string;
}

export type CommitOnlineChinchiroRollResult =
  | {
      readonly accepted: true;
      readonly resolution: OnlineChinchiroRollResolution;
      readonly settlementTriggered: boolean;
    }
  | {
      readonly accepted: false;
      readonly reason: OnlineChinchiroRollRejectReason | "NO_PENDING_ROLL" | "ROLL_ID_MISMATCH";
    };

export interface IncomingOnlineChinchiroRollEvent {
  readonly actorParticipantId: string;
  readonly dice: DiceRoll;
  readonly roundNo?: number;
  readonly rollIndex?: number;
}

export type ApplyIncomingOnlineChinchiroRollResult =
  | {
      readonly accepted: true;
      readonly resolution: OnlineChinchiroRollResolution;
      readonly settlementTriggered: boolean;
    }
  | {
      readonly accepted: false;
      readonly reason:
        | "NO_ACTIVE_CHINCHIRO"
        | "ROUND_SETTLED"
        | "ROUND_MISMATCH"
        | "TURN_MISMATCH"
        | "ATTEMPT_MISMATCH";
    };

export interface OnlineChinchiroEventSummary {
  readonly rollIndex: number;
  readonly actorParticipantId: string;
  readonly actorDisplayName: string;
  readonly dice: DiceRoll;
  readonly hand: ChinchiroHand;
}

export interface OnlineChinchiroRollCompletedMessage {
  readonly actorParticipantId: string;
  readonly roundNo: number;
  readonly rollIndex: number;
  readonly dice: DiceRoll;
}

export interface OnlineChinchiroRoundSettledMessage {
  readonly roundNo: number;
  readonly cycleNo: number;
  readonly chipDeltas: Readonly<Record<string, number>>;
}

export interface OnlineChinchiroSettlementRecord {
  readonly sessionId: string;
  readonly gameType: "chinchiro";
  readonly cycleNo: number;
  readonly roundNo: number;
  readonly parentParticipantId: string;
  readonly chipDeltas: Readonly<Record<string, number>>;
}

export type OnlineChinchiroDiceRoller = (
  handRates?: ChinchiroHandRateSetting,
) => DiceRoll | Promise<DiceRoll>;

export interface OnlineChinchiroRoomStatePort {
  readState(): OnlineChinchiroRoomContext;
  applyRoundState(
    nextRound: TrackedChinchiroRound,
    eventSummary: OnlineChinchiroEventSummary,
  ): void;
}

export interface OnlineChinchiroBroadcastPort {
  publishRollCompleted(message: OnlineChinchiroRollCompletedMessage): Promise<void>;
  publishRoundSettled(message: OnlineChinchiroRoundSettledMessage): Promise<void>;
}

export interface OnlineChinchiroSettlementPort {
  runSerializedSettlement?: (roundNo: number, task: () => Promise<void>) => Promise<void>;
  persistSettlement(record: OnlineChinchiroSettlementRecord): Promise<void>;
  refreshAfterSettlement(targetRoundNo: number): Promise<void>;
}

export interface OnlineChinchiroErrorPort {
  onBroadcastError(message: string, cause: unknown): void;
  onSettlementError(message: string, cause: unknown): void;
}

export interface OnlineChinchiroPendingSettlementInput {
  readonly sessionId: string;
  readonly roundNo: number;
  readonly cycleNo: number;
  readonly parentParticipantId: string;
  readonly chipDeltas: Readonly<Record<string, number>>;
}

export interface EnsureOnlineChinchiroSettlementRequest {
  readonly sessionId: string;
  readonly targetRoundNo: number;
  readonly pendingSettlement?: OnlineChinchiroPendingSettlementInput | null;
}

export type EnsureOnlineChinchiroSettlementResult =
  | { readonly persisted: true }
  | {
      readonly persisted: false;
      readonly reason:
        | "NOT_HOST"
        | "SESSION_MISMATCH"
        | "SETTLEMENT_UNSUPPORTED"
        | "UNVERIFIED_HISTORY"
        | "PERSIST_FAILED";
      readonly message?: string;
    };

export interface OnlineChinchiroService {
  requestRoll(input: OnlineChinchiroRollRequest): Promise<ExecuteOnlineChinchiroRollResult>;
  commitRoll(input: CommitOnlineChinchiroRollRequest): Promise<CommitOnlineChinchiroRollResult>;
  applyRemoteRoll(
    input: IncomingOnlineChinchiroRollEvent,
  ): Promise<ApplyIncomingOnlineChinchiroRollResult>;
  settleCurrentRound?(): boolean;
  ensureSettlementPersisted?(
    input: EnsureOnlineChinchiroSettlementRequest,
  ): Promise<EnsureOnlineChinchiroSettlementResult>;
  resetPending(): void;
}
