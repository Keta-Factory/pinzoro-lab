import { Pressable, StyleSheet, Text, View } from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { getPresentationFrequencyOption } from "@/domain/games/chinchiro/presentationFrequency";
import {
  PRESENTATION_FREQUENCY_OPTIONS,
  type PresentationFrequency,
} from "@/domain/games/chinchiro/presentationFrequency.data";

interface PresentationFrequencySelectorProps {
  readonly value: PresentationFrequency;
  readonly onChange: (frequency: PresentationFrequency) => void;
  readonly variant?: "casino" | "online";
  readonly compact?: boolean;
  readonly showDescription?: boolean;
}

const COMPACT_HIT_SLOP = { top: 6, bottom: 6, left: 2, right: 2 } as const;

export function PresentationFrequencySelector({
  value,
  onChange,
  variant = "casino",
  compact = false,
  showDescription = !compact,
}: PresentationFrequencySelectorProps) {
  const selectedOption = getPresentationFrequencyOption(value);
  const isOnline = variant === "online";
  const compactBoxStyle = isOnline ? styles.onlineCompactContainer : styles.compactContainer;
  const compactPillBaseStyle = isOnline ? styles.onlineCompactPill : styles.compactPill;
  const compactPillTextBaseStyle = isOnline ? styles.onlineCompactPillText : styles.compactPillText;
  const selectedPillStyle = isOnline ? styles.onlinePillSelected : styles.casinoPillSelected;
  const selectedTextStyle = isOnline
    ? styles.onlinePillTextSelected
    : styles.casinoPillTextSelected;

  return (
    <View style={compact ? compactBoxStyle : styles.container}>
      {compact ? (
        <View style={styles.compactHeader}>
          <Text style={isOnline ? styles.onlineLabel : styles.compactLabel}>演出頻度</Text>
          <View style={styles.compactRow}>
            {PRESENTATION_FREQUENCY_OPTIONS.map((option) => {
              const selected = option.id === value;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  hitSlop={COMPACT_HIT_SLOP}
                  onPress={() => onChange(option.id)}
                  style={[compactPillBaseStyle, selected && selectedPillStyle]}
                >
                  <Text style={[compactPillTextBaseStyle, selected && selectedTextStyle]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : (
        <>
          <Text style={isOnline ? styles.onlineLabel : styles.casinoTitle}>演出頻度</Text>
          <View style={styles.optionRow}>
            {PRESENTATION_FREQUENCY_OPTIONS.map((option) => {
              const selected = option.id === value;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => onChange(option.id)}
                  style={[
                    isOnline ? styles.onlinePill : styles.casinoPill,
                    selected && selectedPillStyle,
                  ]}
                >
                  <Text
                    style={[
                      isOnline ? styles.onlinePillText : styles.casinoPillText,
                      selected && selectedTextStyle,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}
      {showDescription && (
        <Text style={isOnline ? styles.onlineHelperText : styles.casinoHelperText}>
          {selectedOption.shortDescription}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  compactContainer: {
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 6,
  },
  onlineCompactContainer: {
    backgroundColor: "#1E1E2E",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2E2E42",
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 6,
  },
  compactHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  compactLabel: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 12,
    fontWeight: "700",
  },
  compactRow: {
    flexDirection: "row",
    gap: 6,
    flex: 1,
    justifyContent: "flex-end",
  },
  compactPill: {
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    minHeight: 34,
    paddingVertical: 7,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  onlineCompactPill: {
    backgroundColor: "#14141F",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#2E2E42",
    minHeight: 34,
    paddingVertical: 7,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  compactPillText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 12,
    fontWeight: "700",
  },
  onlineCompactPillText: {
    color: "#D1D5DB",
    fontSize: 12,
    fontWeight: "700",
  },
  casinoTitle: {
    color: CASINO_THEME.ivoryText,
    fontSize: 14,
    fontWeight: "700",
  },
  onlineLabel: {
    color: "#9CA3AF",
    fontSize: 12,
    fontWeight: "700",
  },
  optionRow: {
    flexDirection: "row",
    gap: 8,
  },
  casinoPill: {
    flex: 1,
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 10,
    alignItems: "center",
  },
  casinoPillSelected: {
    backgroundColor: CASINO_THEME.goldPrimary,
    borderColor: "#FFF1C9",
  },
  casinoPillText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 13,
    fontWeight: "700",
  },
  casinoPillTextSelected: {
    color: CASINO_THEME.inkOnGold,
    fontWeight: "800",
  },
  onlinePill: {
    flex: 1,
    backgroundColor: "#14141F",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2E2E42",
    paddingVertical: 10,
    alignItems: "center",
  },
  onlinePillSelected: {
    backgroundColor: "#D4AF37",
    borderColor: "#D4AF37",
  },
  onlinePillText: {
    color: "#D1D5DB",
    fontSize: 13,
    fontWeight: "700",
  },
  onlinePillTextSelected: {
    color: "#111827",
  },
  casinoHelperText: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
  },
  onlineHelperText: {
    color: "#9CA3AF",
    fontSize: 11,
  },
});
