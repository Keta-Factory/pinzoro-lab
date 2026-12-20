import { z } from "zod";
import { MAX_CHINCHIRO_ROLLS_PER_TURN } from "@/domain/games/chinchiro/roundState";
import type { ReplayRound } from "@/domain/session/replay";
import type { GameType } from "@/domain/session/session";
import {
  ChinchiroHandRateSettingSchema,
  parseSessionSettings,
  type SessionSettings,
  safeParseSessionSettings,
} from "@/infrastructure/db/sessionSettings.schema";

const UserRowSchema = z.object({
  id: z.string().uuid(),
  auth_provider: z.string().min(1),
  auth_subject: z.string().min(1),
  display_name: z.string().min(1),
  friend_code: z.string().min(1),
  avatar_url: z.string().url().nullable(),
  created_at: z.string(),
});

const SessionRowSchema = z.object({
  id: z.string().uuid(),
  mode: z.enum(["local", "online"]),
  status: z.enum(["waiting", "playing", "finished"]),
  invite_code: z.string().nullable(),
  host_user_id: z.string().uuid(),
  settings_json: z.unknown(),
  created_at: z.string(),
  ended_at: z.string().nullable(),
});

const ParticipantRowSchema = z.object({
  id: z.string().uuid(),
  session_id: z.string().uuid(),
  user_id: z.string().uuid().nullable(),
  display_name: z.string().min(1),
  seat_order: z.number().int().min(0),
  initial_chips: z.number().int().min(0),
  added_chips: z.number().int().min(0),
  current_chips: z.number().int(),
});

const DieValueSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);

const GameTypeSchema = z.enum(["chinchiro", "blackjack"]);

const ReplayRoundSchema = z.object({
  gameType: GameTypeSchema,
  deltas: z.array(z.number().int()),
});

const SettingsReplaySchema = z.object({
  replay: z.array(ReplayRoundSchema),
});

const SessionRoundRowSchema = z.object({
  session_id: z.string().uuid(),
  game_type: GameTypeSchema,
  round_no: z.number().int().min(1),
  result_json: z.object({
    chipDeltas: z.record(z.string(), z.number().int()),
  }),
});

const LastRoundSummarySchema = z.object({
  round_no: z.number().int().min(1),
  cycle_no: z.number().int().min(1),
  parent_participant_id: z.string().uuid(),
});

const CardSuitSchema = z.enum(["spades", "hearts", "diamonds", "clubs"]);

const CardRankSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
  z.literal(8),
  z.literal(9),
  z.literal(10),
  z.literal(11),
  z.literal(12),
  z.literal(13),
]);

const PlayingCardSchema = z.object({
  suit: CardSuitSchema,
  rank: CardRankSchema,
});

const BaseRoomEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("SPIN_STARTED"),
    actorParticipantId: z.string().uuid(),
  }),
  z.object({
    type: z.literal("REEL_STOPPED"),
    actorParticipantId: z.string().uuid(),
    reelIndex: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    value: DieValueSchema,
  }),
  z.object({
    type: z.literal("ROLL_COMPLETED"),
    actorParticipantId: z.string().uuid(),
    dice: z.tuple([DieValueSchema, DieValueSchema, DieValueSchema]),
    roundNo: z.number().int().min(1).optional(),
    rollIndex: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal("BLACKJACK_ROUND_STARTED"),
    roundNo: z.number().int().min(1),
    cycleNo: z.number().int().min(1),
    deck: z.array(PlayingCardSchema).min(4),
    parentId: z.string().uuid().optional(),
    childIds: z.array(z.string().uuid()).min(1).optional(),
    baseBet: z.number().int().positive().optional(),
    dealVersion: z.number().int().min(1).optional(),
  }),
  z.object({
    type: z.literal("BLACKJACK_ACTION"),
    actorParticipantId: z.string().uuid(),
    action: z.enum(["HIT", "STAND"]),
    roundNo: z.number().int().min(1).optional(),
    actionIndex: z.number().int().min(0).optional(),
    dealVersion: z.number().int().min(1).optional(),
  }),
  z.object({
    type: z.literal("GAME_CHANGED"),
    gameType: GameTypeSchema,
  }),
  z.object({
    type: z.literal("ROUND_SETTLED"),
    roundNo: z.number().int().min(1),
    cycleNo: z.number().int().min(1),
    chipDeltas: z.record(z.string(), z.number().int()),
  }),
  z.object({
    type: z.literal("NEXT_ROUND_STARTED"),
    roundNo: z.number().int().min(1),
    cycleNo: z.number().int().min(1),
    parentId: z.string().uuid().optional(),
    childIds: z.array(z.string().uuid()).min(1).optional(),
    baseBet: z.number().int().positive().optional(),
    chinchiroRates: ChinchiroHandRateSettingSchema.optional(),
  }),
  z.object({
    type: z.literal("CHINCHIRO_SETTINGS_UPDATED"),
    chinchiroRates: ChinchiroHandRateSettingSchema,
  }),
  z.object({
    type: z.literal("CHIPS_ADDED"),
    participantId: z.string().uuid(),
    amount: z.number().int().positive(),
  }),
  z.object({
    type: z.literal("TURN_BANNER_ACK"),
    turnKey: z.string().min(1).max(160),
    participantId: z.string().uuid(),
    isReply: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("CHINCHIRO_SYNC_REQUEST"),
    roundNo: z.number().int().min(1),
    requesterParticipantId: z.string().uuid(),
  }),
  z.object({
    type: z.literal("CHINCHIRO_STATE_SYNC"),
    roundNo: z.number().int().min(1),
    parentId: z.string().uuid(),
    childIds: z.array(z.string().uuid()).min(1),
    rolls: z
      .array(
        z.object({
          actorParticipantId: z.string().uuid(),
          rollIndex: z
            .number()
            .int()
            .min(0)
            .max(MAX_CHINCHIRO_ROLLS_PER_TURN - 1),
          dice: z.tuple([DieValueSchema, DieValueSchema, DieValueSchema]),
        }),
      )
      .min(1),
  }),
]);

const RoomEventSchema = BaseRoomEventSchema.superRefine((event, ctx) => {
  if (event.type !== "CHINCHIRO_STATE_SYNC") return;
  const participantIds = new Set<string>([event.parentId]);
  for (const [index, childId] of event.childIds.entries()) {
    if (participantIds.has(childId)) {
      ctx.addIssue({
        code: "custom",
        path: ["childIds", index],
        message: "Duplicate participant ID in lineup",
      });
      return;
    }
    participantIds.add(childId);
  }
  const maxPossibleRolls = participantIds.size * MAX_CHINCHIRO_ROLLS_PER_TURN;
  if (event.rolls.length > maxPossibleRolls) {
    ctx.addIssue({
      code: "custom",
      path: ["rolls"],
      message: `Roll history exceeds lineup capacity (${maxPossibleRolls})`,
    });
    return;
  }
  const seenRollKeys = new Set<string>();
  for (const [index, roll] of event.rolls.entries()) {
    if (!participantIds.has(roll.actorParticipantId)) {
      ctx.addIssue({
        code: "custom",
        path: ["rolls", index, "actorParticipantId"],
        message: "Actor participant ID is not in lineup",
      });
      return;
    }
    const rollKey = `${roll.actorParticipantId}:${roll.rollIndex}`;
    if (seenRollKeys.has(rollKey)) {
      ctx.addIssue({
        code: "custom",
        path: ["rolls", index, "rollIndex"],
        message: "Duplicate roll attempt in sync history",
      });
      return;
    }
    seenRollKeys.add(rollKey);
  }
});

export interface AppUserRecord {
  readonly id: string;
  readonly authProvider: string;
  readonly authSubject: string;
  readonly displayName: string;
  readonly friendCode: string;
  readonly avatarUrl: string | null;
  readonly createdAt: string;
}

export interface SessionRecord {
  readonly id: string;
  readonly mode: "local" | "online";
  readonly status: "waiting" | "playing" | "finished";
  readonly inviteCode: string | null;
  readonly hostUserId: string;
  readonly settings: SessionSettings;
  readonly createdAt: string;
  readonly endedAt: string | null;
}

export interface ParticipantRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly userId: string | null;
  readonly displayName: string;
  readonly seatOrder: number;
  readonly initialChips: number;
  readonly addedChips: number;
  readonly currentChips: number;
}

export interface ParsedSessionHistoryRow {
  readonly session: SessionRecord;
  readonly rawSettingsJson: unknown;
}

export interface SessionRoundRecord {
  readonly sessionId: string;
  readonly gameType: GameType;
  readonly roundNo: number;
  readonly chipDeltas: Readonly<Record<string, number>>;
}

export interface LastRoundSummary {
  readonly roundNo: number;
  readonly cycleNo: number;
  readonly parentParticipantId: string;
}

export type RoomEvent = z.infer<typeof RoomEventSchema>;

export function parseUserRow(raw: unknown): AppUserRecord {
  const row = UserRowSchema.parse(raw);
  return {
    id: row.id,
    authProvider: row.auth_provider,
    authSubject: row.auth_subject,
    displayName: row.display_name,
    friendCode: row.friend_code,
    avatarUrl: row.avatar_url,
    createdAt: row.created_at,
  };
}

export function parseSessionRow(raw: unknown): SessionRecord {
  const row = SessionRowSchema.parse(raw);
  return mapSession(row, parseSessionSettings(row.settings_json ?? {}));
}

function mapSession(
  row: z.infer<typeof SessionRowSchema>,
  settings: SessionSettings,
): SessionRecord {
  return {
    id: row.id,
    mode: row.mode,
    status: row.status,
    inviteCode: row.invite_code,
    hostUserId: row.host_user_id,
    settings,
    createdAt: row.created_at,
    endedAt: row.ended_at,
  };
}

export function parseParticipantRow(raw: unknown): ParticipantRecord {
  return mapParticipant(ParticipantRowSchema.parse(raw));
}

function mapParticipant(row: z.infer<typeof ParticipantRowSchema>): ParticipantRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    userId: row.user_id,
    displayName: row.display_name,
    seatOrder: row.seat_order,
    initialChips: row.initial_chips,
    addedChips: row.added_chips,
    currentChips: row.current_chips,
  };
}

export function parseRoomEvent(raw: unknown): RoomEvent {
  return RoomEventSchema.parse(raw);
}

export function safeParseSessionHistoryRow(raw: unknown): ParsedSessionHistoryRow | null {
  const parsedRow = SessionRowSchema.safeParse(raw);
  if (!parsedRow.success) return null;
  const row = parsedRow.data;
  return {
    session: mapSession(row, safeParseSessionSettings(row.settings_json)),
    rawSettingsJson: row.settings_json,
  };
}

export function safeParseParticipantRow(raw: unknown): ParticipantRecord | null {
  const parsed = ParticipantRowSchema.safeParse(raw);
  return parsed.success ? mapParticipant(parsed.data) : null;
}

export function parseSettingsReplay(
  rawSettingsJson: unknown,
  participantCount: number,
): readonly ReplayRound[] {
  const parsed = SettingsReplaySchema.safeParse(rawSettingsJson);
  if (!parsed.success) return [];
  const rounds = parsed.data.replay;
  if (participantCount <= 0 || rounds.some((round) => round.deltas.length !== participantCount)) {
    return [];
  }
  return rounds;
}

export function safeParseSessionRoundRow(raw: unknown): SessionRoundRecord | null {
  const parsed = SessionRoundRowSchema.safeParse(raw);
  if (!parsed.success) return null;
  const row = parsed.data;
  return {
    sessionId: row.session_id,
    gameType: row.game_type,
    roundNo: row.round_no,
    chipDeltas: row.result_json.chipDeltas,
  };
}

export function safeParseLastRoundSummary(raw: unknown): LastRoundSummary | null {
  const parsed = LastRoundSummarySchema.safeParse(raw);
  if (!parsed.success) return null;
  return {
    roundNo: parsed.data.round_no,
    cycleNo: parsed.data.cycle_no,
    parentParticipantId: parsed.data.parent_participant_id,
  };
}

export function toOnlineReplayRounds(
  rounds: readonly SessionRoundRecord[],
  participants: readonly ParticipantRecord[],
): readonly ReplayRound[] {
  if (participants.length === 0 || rounds.length === 0) return [];
  const ordered = [...rounds].sort((a, b) => a.roundNo - b.roundNo);
  if (ordered.some((round, i) => round.roundNo !== i + 1)) return [];
  return ordered.map((round) => ({
    gameType: round.gameType,
    deltas: participants.map((participant) => round.chipDeltas[participant.id] ?? 0),
  }));
}
