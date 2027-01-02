import {
  type ChinchiroRendererMode,
  isValidChinchiroRendererMode,
  isValidShonbenRatePercent,
  normalizeOfflineChinchiroDiceSettings,
  type OfflineChinchiroDiceSettings,
} from "@/domain/games/chinchiro/diceSettings";
import {
  type ChinchiroHandRateSetting,
  type ChinchiroMatchSettings,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  isValidChinchiroHandRateSetting,
  resolveVitaFrequency,
} from "@/domain/games/chinchiro/gameSettings";
import type { VitaFrequencyPreset } from "@/domain/games/chinchiro/gameSettings.data";

interface LocalChinchiroConfigFields {
  readonly allowVita: boolean;
  readonly chinchiroRates?: ChinchiroHandRateSetting;
  readonly vitaFrequency?: VitaFrequencyPreset;
  readonly chinchiroRendererMode?: ChinchiroRendererMode;
  readonly shonbenRatePercent?: number;
}

export function extractLocalChinchiroSettings(
  config: LocalChinchiroConfigFields,
): ChinchiroMatchSettings {
  return {
    handRates: config.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    vitaFrequency: resolveVitaFrequency(config.allowVita, config.vitaFrequency),
  };
}

export function extractLocalDiceSettings(
  config: Pick<LocalChinchiroConfigFields, "chinchiroRendererMode" | "shonbenRatePercent">,
): OfflineChinchiroDiceSettings {
  return normalizeOfflineChinchiroDiceSettings({
    rendererMode: config.chinchiroRendererMode,
    shonbenRatePercent: config.shonbenRatePercent,
  });
}

export function applyLocalChinchiroSettingsUpdate<T extends LocalChinchiroConfigFields>(
  config: T,
  settings: ChinchiroMatchSettings,
  diceSettings?: OfflineChinchiroDiceSettings,
): T | null {
  if (!isValidChinchiroHandRateSetting(settings.handRates)) {
    return null;
  }
  if (diceSettings !== undefined) {
    if (
      !isValidChinchiroRendererMode(diceSettings.rendererMode) ||
      !isValidShonbenRatePercent(diceSettings.shonbenRatePercent)
    ) {
      return null;
    }
  }
  return {
    ...config,
    allowVita: settings.vitaFrequency !== "none",
    chinchiroRates: settings.handRates,
    vitaFrequency: settings.vitaFrequency,
    ...(diceSettings !== undefined
      ? {
          chinchiroRendererMode: diceSettings.rendererMode,
          shonbenRatePercent: diceSettings.shonbenRatePercent,
        }
      : {}),
  };
}
