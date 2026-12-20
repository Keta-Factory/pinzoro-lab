import { useMemo } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { SlotRect } from "@/domain/games/chinchiro/slotMotion.data";
import type { SlotSpinConfig } from "@/domain/games/chinchiro/slotSession";
import type { ChinchiroRendererProps } from "@/features/games/chinchiro/renderers/types";

export function useSlotSpinConfig(
  props: ChinchiroRendererProps,
  presentationFrequency: PresentationFrequency,
): SlotSpinConfig {
  const { rollMode, allowVita, vitaTriggerRate } = props;
  const chinchiroRates = rollMode === "authoritative" ? undefined : props.chinchiroRates;
  const vitaFrequency = rollMode === "authoritative" ? undefined : props.vitaFrequency;
  return useMemo<SlotSpinConfig>(() => {
    if (rollMode === "authoritative") {
      return { allowVita: false, vitaTriggerRate: 0, presentationFrequency };
    }
    return { allowVita, vitaTriggerRate, presentationFrequency, chinchiroRates, vitaFrequency };
  }, [allowVita, chinchiroRates, presentationFrequency, rollMode, vitaFrequency, vitaTriggerRate]);
}

export function toScaledRectStyle(rect: SlotRect, scale: number) {
  return {
    left: rect.x * scale,
    top: rect.y * scale,
    width: rect.w * scale,
    height: rect.h * scale,
  };
}

export function announceFinalHandForIos(announcement: string): void {
  if (Platform.OS !== "ios") return;
  try {
    if (typeof AccessibilityInfo.announceForAccessibilityWithOptions === "function") {
      AccessibilityInfo.announceForAccessibilityWithOptions(announcement, { queue: true });
      return;
    }
    if (typeof AccessibilityInfo.announceForAccessibility === "function") {
      AccessibilityInfo.announceForAccessibility(announcement);
    }
  } catch {
    return;
  }
}
