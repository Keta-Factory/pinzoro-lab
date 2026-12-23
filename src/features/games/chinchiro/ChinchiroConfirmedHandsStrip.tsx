import { StyleSheet, Text, View } from "react-native";
import type { TurnBannerConfirmedHand } from "@/domain/games/chinchiro/turnBanner";

interface ChinchiroConfirmedHandsStripProps {
  readonly confirmedHands: readonly TurnBannerConfirmedHand[];
}

export function ChinchiroConfirmedHandsStrip({
  confirmedHands,
}: ChinchiroConfirmedHandsStripProps) {
  if (confirmedHands.length === 0) {
    return null;
  }
  return (
    <View style={styles.container}>
      <Text style={styles.label}>子の役</Text>
      <View style={styles.pills}>
        {confirmedHands.map((entry) => (
          <View key={entry.playerId} style={styles.pill}>
            <Text
              maxFontSizeMultiplier={1.2}
              numberOfLines={1}
              style={[styles.pillText, { color: entry.accentColor ?? "#FFF6E5" }]}
            >
              {entry.displayName}：{entry.handLabel}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: "rgba(14, 7, 11, 0.72)",
    borderWidth: 1,
    borderColor: "rgba(246, 211, 149, 0.32)",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  label: {
    color: "#F6D395",
    fontSize: 11,
    fontWeight: "800",
    flexShrink: 0,
  },
  pills: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  pill: {
    maxWidth: "100%",
    backgroundColor: "rgba(14, 7, 11, 0.88)",
    borderWidth: 1,
    borderColor: "rgba(246, 211, 149, 0.42)",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pillText: {
    fontSize: 11,
    fontWeight: "800",
  },
});
