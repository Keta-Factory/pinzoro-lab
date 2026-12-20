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
}

export function extractLocalChinchiroSettings(
  config: LocalChinchiroConfigFields,
): ChinchiroMatchSettings {
  return {
    handRates: config.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    vitaFrequency: resolveVitaFrequency(config.allowVita, config.vitaFrequency),
  };
}

export function applyLocalChinchiroSettingsUpdate<T extends LocalChinchiroConfigFields>(
  config: T,
  settings: ChinchiroMatchSettings,
): T | null {
  if (!isValidChinchiroHandRateSetting(settings.handRates)) {
    return null;
  }
  return {
    ...config,
    allowVita: settings.vitaFrequency !== "none",
    chinchiroRates: settings.handRates,
    vitaFrequency: settings.vitaFrequency,
  };
}
