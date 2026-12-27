import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { calculateNetProfit } from "@/domain/chips/calculator";
import { useAuth } from "@/features/auth/AuthContext";
import { SessionReplay } from "@/features/session/SessionReplay";
import {
  type SessionHistoryItem,
  supabaseSessionRepository,
} from "@/infrastructure/db/sessionRepository";

interface SessionHistoryViewProps {
  readonly onBack: () => void;
  readonly onOpenProfile: () => void;
}

export function SessionHistoryView({ onBack, onOpenProfile }: SessionHistoryViewProps) {
  const { configured, supportsDataApi, user } = useAuth();
  const dataEnabled = configured && supportsDataApi;
  const [items, setItems] = useState<SessionHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dataEnabled || !user) return;
    let active = true;
    setLoading(true);
    void supabaseSessionRepository
      .listUserSessionHistory(user.id)
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "履歴の取得に失敗しました");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dataEnabled, user]);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Pressable onPress={onBack} style={styles.backButton}>
          <Text style={styles.backText}>← 戻る</Text>
        </Pressable>
        <Text style={styles.heading}>対戦履歴</Text>
      </View>

      {(() => {
        if (!dataEnabled || !user) {
          return (
            <View style={styles.card}>
              <Text style={styles.emptyText}>
                ログインすると参加した飲み会セッションの履歴が見れます。
              </Text>
              <Pressable style={styles.primaryButton} onPress={onOpenProfile}>
                <Text style={styles.primaryText}>アカウント設定を開く</Text>
              </Pressable>
            </View>
          );
        }
        if (loading) {
          return <Text style={styles.emptyText}>読み込み中...</Text>;
        }
        if (items.length === 0) {
          return (
            <View style={styles.card}>
              <Text style={styles.emptyText}>まだ参加履歴がありません。</Text>
            </View>
          );
        }
        return items.map(({ session, participants, rounds }, index) => {
          const dateLabel = new Date(session.createdAt).toLocaleDateString("ja-JP");
          return (
            <View key={session.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.dateText}>{dateLabel}</Text>
                <Text style={styles.statusBadge}>
                  {session.mode === "online" ? "オンライン" : "1台回し"} ・ {session.status}
                </Text>
              </View>
              {participants.map((p) => {
                const net = calculateNetProfit(p.initialChips, p.addedChips, p.currentChips);
                return (
                  <View key={p.id} style={styles.row}>
                    <Text style={styles.name}>{p.displayName}</Text>
                    <Text
                      style={[
                        styles.profit,
                        net > 0 && styles.profitPlus,
                        net < 0 && styles.profitMinus,
                      ]}
                    >
                      {net > 0 ? `+${net}` : net}
                    </Text>
                  </View>
                );
              })}
              {rounds.length > 0 && (
                <HistoryReplay item={{ session, participants, rounds }} initialOpen={index === 0} />
              )}
            </View>
          );
        });
      })()}

      {error && <Text style={styles.errorText}>{error}</Text>}
    </ScrollView>
  );
}

function HistoryReplay({ item, initialOpen }: { item: SessionHistoryItem; initialOpen: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.replayToggle}
        onPress={() => setOpen(!open)}
      >
        <Text style={styles.backText}>全{item.rounds.length}局を振り返る</Text>
        <Text style={styles.dateText}>{open ? "閉じる" : "開く"}</Text>
      </Pressable>
      {open && <SessionReplay interactive rounds={item.rounds} players={item.participants} />}
    </>
  );
}

const styles = StyleSheet.create({
  replayToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    borderTopWidth: 1,
    borderColor: "#39394D",
  },
  content: {
    padding: 20,
    gap: 14,
    paddingBottom: 40,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  backButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: "#1E1E2E",
  },
  backText: {
    color: "#D1D5DB",
    fontSize: 13,
    fontWeight: "600",
  },
  heading: {
    color: "#F9FAFB",
    fontSize: 20,
    fontWeight: "800",
  },
  card: {
    backgroundColor: "#1E1E2E",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#2E2E42",
    padding: 16,
    gap: 10,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  dateText: {
    color: "#D4AF37",
    fontSize: 12,
    fontWeight: "700",
  },
  statusBadge: {
    color: "#9CA3AF",
    fontSize: 11,
    fontWeight: "700",
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  name: {
    color: "#F9FAFB",
    fontSize: 14,
    fontWeight: "600",
  },
  profit: {
    color: "#9CA3AF",
    fontSize: 15,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  profitPlus: {
    color: "#34D399",
  },
  profitMinus: {
    color: "#F87171",
  },
  emptyText: {
    color: "#9CA3AF",
    fontSize: 13,
  },
  primaryButton: {
    backgroundColor: "#D4AF37",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  primaryText: {
    color: "#111827",
    fontSize: 14,
    fontWeight: "800",
  },
  errorText: {
    color: "#F87171",
    fontSize: 13,
  },
});
