import { Pressable, StyleSheet, Text, View } from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import type { SessionState } from "@/domain/session/session";
import type { LocalBetPhase } from "@/features/session/localBetPhase";

type SessionParticipant = SessionState["participants"][number];

function formatBetProgressStatus(confirmedBet: number | undefined, isCurrent: boolean): string {
  if (confirmedBet !== undefined) {
    return `BET ${confirmedBet.toLocaleString("en-US")}`;
  }
  return isCurrent ? "選択中" : "待機";
}

export function BetPhaseProgressBar({
  betPhase,
  participants,
  onSelectConfirmedChild,
}: {
  readonly betPhase: LocalBetPhase;
  readonly participants: readonly SessionParticipant[];
  readonly onSelectConfirmedChild: (childId: string) => void;
}) {
  const nameById = new Map(
    participants.map((participant) => [participant.id, participant.displayName]),
  );
  const hasEditableConfirmedChild = betPhase.childIds.some(
    (childId, index) =>
      index < betPhase.activeChildIndex &&
      Object.hasOwn(betPhase.bets, childId) &&
      betPhase.bets[childId] !== undefined,
  );

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        {betPhase.childIds.map((childId, index) => {
          const confirmedBet = Object.hasOwn(betPhase.bets, childId)
            ? betPhase.bets[childId]
            : undefined;
          const isCurrent = index === betPhase.activeChildIndex;
          const isEditable = confirmedBet !== undefined && index < betPhase.activeChildIndex;
          const childName = nameById.get(childId) ?? "-";
          if (isEditable) {
            return (
              <Pressable
                key={childId}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={`${childName}の確定済みBET ${confirmedBet.toLocaleString("en-US")} を訂正`}
                onPress={() => onSelectConfirmedChild(childId)}
                style={({ pressed }) => [
                  styles.pill,
                  styles.pillDone,
                  styles.pillEditable,
                  pressed && styles.pillPressed,
                ]}
              >
                <Text numberOfLines={1} style={styles.name}>
                  {childName}
                </Text>
                <View style={styles.valueRow}>
                  <Text style={styles.value}>
                    {formatBetProgressStatus(confirmedBet, isCurrent)}
                  </Text>
                  <Text style={styles.editTag}>訂正</Text>
                </View>
              </Pressable>
            );
          }
          return (
            <View
              key={childId}
              style={[
                styles.pill,
                isCurrent && styles.pillActive,
                confirmedBet !== undefined && styles.pillDone,
              ]}
            >
              <Text numberOfLines={1} style={styles.name}>
                {childName}
              </Text>
              <Text style={[styles.value, styles.valueStatic]}>
                {formatBetProgressStatus(confirmedBet, isCurrent)}
              </Text>
            </View>
          );
        })}
      </View>
      {hasEditableConfirmedChild && (
        <Text style={styles.hint}>確定済みの子をタップするとBET額を訂正できます</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 6 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: {
    flexGrow: 1,
    minWidth: 96,
    maxWidth: "100%",
    minHeight: 40,
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 7,
    paddingHorizontal: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 6,
  },
  pillEditable: {
    minHeight: 44,
  },
  pillActive: {
    borderColor: CASINO_THEME.goldPrimary,
    backgroundColor: CASINO_THEME.wineSurface,
  },
  pillDone: {
    borderColor: "rgba(75, 255, 202, 0.45)",
    backgroundColor: "#14241E",
  },
  pillPressed: {
    opacity: 0.78,
  },
  name: {
    flexShrink: 1,
    color: CASINO_THEME.ivoryText,
    fontSize: 12,
    fontWeight: "700",
  },
  valueRow: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 },
  value: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 11,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  valueStatic: {
    flexShrink: 0,
  },
  editTag: {
    backgroundColor: "rgba(246, 211, 149, 0.16)",
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    color: CASINO_THEME.goldWarmText,
    fontSize: 10,
    fontWeight: "800",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    overflow: "hidden",
  },
  hint: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
    fontWeight: "600",
  },
});
