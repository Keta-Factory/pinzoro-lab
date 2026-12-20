import { z } from "zod";
import {
  type ChinchiroHandRateSetting,
  validateChinchiroCustomHandRates,
} from "@/domain/games/chinchiro/gameSettings";
import { VITA_FREQUENCY_PRESETS } from "@/domain/games/chinchiro/gameSettings.data";
import {
  DEFAULT_PRESENTATION_FREQUENCY,
  PRESENTATION_FREQUENCY_VALUES,
} from "@/domain/games/chinchiro/presentationFrequency.data";
import { MAX_CHINCHIRO_ROLLS_PER_TURN } from "@/domain/games/chinchiro/roundState";

const ChinchiroCustomHandRatesSchema = z
  .object({
    arashi: z.number().finite().min(0).max(100),
    pinzoro: z.number().finite().min(0).max(100),
    hifumi: z.number().finite().min(0).max(100),
    shigoro: z.number().finite().min(0).max(100),
  })
  .refine((rates) => validateChinchiroCustomHandRates(rates).valid, {
    message: "役確率の合計は100%以下である必要があります",
  });

export const ChinchiroHandRateSettingSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("default") }),
  z.object({ mode: z.literal("custom"), rates: ChinchiroCustomHandRatesSchema }),
]);

const VitaFrequencyPresetSchema = z.enum(VITA_FREQUENCY_PRESETS);

export function parseChinchiroHandRateSetting(raw: unknown): ChinchiroHandRateSetting {
  return ChinchiroHandRateSettingSchema.parse(raw);
}

const ActiveRoundLineupSchema = z.object({
  roundNo: z.number().int().min(1),
  cycleNo: z.number().int().min(1),
  gameType: z.enum(["chinchiro", "blackjack"]),
  parentId: z.string().min(1),
  childIds: z.array(z.string().min(1)).min(1),
  baseBet: z.number().int().positive(),
  dealVersion: z.number().int().min(1).optional(),
  chinchiroRates: ChinchiroHandRateSettingSchema.optional().catch(undefined),
});

export type ActiveRoundLineup = z.infer<typeof ActiveRoundLineupSchema>;

const PendingSettlementSchema = z.object({
  roundNo: z.number().int().min(1),
  cycleNo: z.number().int().min(1),
  gameType: z.enum(["chinchiro", "blackjack"]),
  parentParticipantId: z.string().min(1),
  chipDeltas: z.record(z.string(), z.number().int()),
  appliedParticipantIds: z.array(z.string().min(1)),
  targetBaseChips: z.record(z.string().min(1), z.number().int()).optional(),
});

export type PendingSettlement = z.infer<typeof PendingSettlementSchema>;

const SessionSettingsSchema = z.object({
  gameType: z.enum(["chinchiro", "blackjack"]).default("chinchiro"),
  initialChips: z.number().int().positive().default(1000),
  baseBet: z.number().int().positive().default(100),
  maxRolls: z.number().int().min(1).max(MAX_CHINCHIRO_ROLLS_PER_TURN).default(3),
  allowVita: z.boolean().default(false),
  vitaTriggerRate: z.number().min(0).max(1).default(0.15),
  vitaFrequency: VitaFrequencyPresetSchema.optional().catch(undefined),
  chinchiroRates: ChinchiroHandRateSettingSchema.optional().catch(undefined),
  presentationFrequency: z
    .enum(PRESENTATION_FREQUENCY_VALUES)
    .catch(DEFAULT_PRESENTATION_FREQUENCY),
  chipTheme: z.enum(["classic"]).default("classic"),
  activeRoundLineup: ActiveRoundLineupSchema.nullable().optional(),
  pendingSettlement: PendingSettlementSchema.nullable().optional(),
  shortageSpectatorIds: z.array(z.string().min(1)).optional(),
});

export type SessionSettings = z.infer<typeof SessionSettingsSchema>;

export function parseSessionSettings(raw: unknown): SessionSettings {
  return SessionSettingsSchema.parse(raw);
}

export function safeParseSessionSettings(raw: unknown): SessionSettings {
  const parsed = SessionSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : SessionSettingsSchema.parse({});
}
