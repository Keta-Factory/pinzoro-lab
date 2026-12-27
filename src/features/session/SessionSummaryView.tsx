import { useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ChipStackView } from "@/components/ChipStackView";
import { PinzoroSignatureCrest } from "@/components/casino/CasinoHeroBanner";
import { CASINO_THEME } from "@/components/casino/theme.data";
import type { ReplayRound } from "@/domain/session/replay";
import type { SessionSummaryEntry } from "@/domain/session/session";
import { useAuth } from "@/features/auth/AuthContext";
import { supabaseSessionRepository } from "@/infrastructure/db/sessionRepository";
import { type CaptureViewTarget, saveViewToPhotoLibrary } from "@/infrastructure/device/capture";
import { appLogger } from "@/infrastructure/logger/appLogger";
import { SessionReplay } from "./SessionReplay";

interface SessionSummaryViewProps {
  readonly rounds: readonly ReplayRound[];
  readonly settings: Record<string, unknown>;
  readonly summary: readonly SessionSummaryEntry[];
  readonly onResumeSession?: () => void;
  readonly onFinishAndGoHome: () => void;
}

export function SessionSummaryView({
  rounds,
  settings,
  summary,
  onResumeSession,
  onFinishAndGoHome,
}: SessionSummaryViewProps) {
  const { user, supportsDataApi } = useAuth();
  const cardRef = useRef<CaptureViewTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingHistory, setSavingHistory] = useState(false);
  const [historySaved, setHistorySaved] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{
    readonly ok: boolean;
    readonly text: string;
  } | null>(null);

  const handleSavePhoto = async () => {
    if (saving) return;
    setSaving(true);
    setSaveFeedback(null);
    const result = await saveViewToPhotoLibrary(cardRef);
    setSaving(false);

    if (result.ok) {
      setSaveFeedback({ ok: true, text: "写真フォルダに保存しました！" });
      return;
    }
    if (result.reason === "permission_denied") {
      setSaveFeedback({ ok: false, text: "写真へのアクセス権限が許可されていません" });
      return;
    }
    appLogger.error("結果カードの画像保存に失敗しました", undefined, { reason: result.reason });
    setSaveFeedback({ ok: false, text: "画像の保存に失敗しました" });
  };

  const handleSaveHistory = async () => {
    if (!user || !supportsDataApi || savingHistory || historySaved) return;
    setSavingHistory(true);
    setSaveFeedback(null);
    try {
      await supabaseSessionRepository.saveLocalSessionHistory({
        hostUser: user,
        settings: { ...settings, replay: rounds },
        participants: summary.map((entry, index) => ({
          displayName: entry.displayName,
          seatOrder: index,
          initialChips: entry.initialChips,
          addedChips: entry.addedChips,
          currentChips: entry.currentChips,
        })),
      });
      setHistorySaved(true);
      setSaveFeedback({ ok: true, text: "アカウント履歴に保存しました！" });
    } catch (err: unknown) {
      appLogger.error("ローカル履歴の保存に失敗しました", err);
      setSaveFeedback({ ok: false, text: "履歴の保存に失敗しました" });
    } finally {
      setSavingHistory(false);
    }
  };

  const historyButtonLabel = () => {
    if (historySaved) return "アカウント履歴に保存済み";
    if (savingHistory) return "保存中...";
    return "自分の履歴にも保存";
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View ref={cardRef} collapsable={false} style={styles.captureCard}>
        <PinzoroSignatureCrest />

        <View style={styles.cardHeader}>
          <Text style={styles.badge}>VIP TABLE SETTLEMENT</Text>
          <Text style={styles.title}>Pinzoro Lab — Final Result</Text>
          <Text style={styles.subtitle}>全 {rounds.length} 局の最終収支</Text>
        </View>

        <View style={styles.rankList}>
          {summary.map((entry) => {
            const totalBuyIn = entry.initialChips + entry.addedChips;
            const profitPrefix = entry.netProfit > 0 ? "+" : "";
            return (
              <View
                key={entry.participantId}
                style={[styles.rankRow, entry.rank === 1 && styles.rankRowWinner]}
              >
                <View style={styles.rowTop}>
                  <View style={styles.rankLeft}>
                    <Text style={[styles.rankBadge, entry.rank === 1 && styles.rankBadgeWinner]}>
                      {entry.rank}位
                    </Text>
                    <Text style={styles.playerName}>{entry.displayName}</Text>
                  </View>
                  <Text
                    style={[
                      styles.profitText,
                      entry.netProfit > 0 && styles.profitPlus,
                      entry.netProfit < 0 && styles.profitMinus,
                    ]}
                  >
                    {profitPrefix}
                    {entry.netProfit.toLocaleString("en-US")}
                  </Text>
                </View>

                <Text style={styles.buyInMeta}>
                  投入 {totalBuyIn.toLocaleString("en-US")}（初期{" "}
                  {entry.initialChips.toLocaleString("en-US")} + 追加{" "}
                  {entry.addedChips.toLocaleString("en-US")}）
                </Text>

                <ChipStackView amount={entry.currentChips} compact />
              </View>
            );
          })}
        </View>
        <SessionReplay rounds={rounds} players={summary} />
      </View>

      {saveFeedback && (
        <Text style={[styles.saveMessage, !saveFeedback.ok && styles.saveMessageError]}>
          {saveFeedback.text}
        </Text>
      )}

      <View style={styles.actions}>
        {onResumeSession && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: saving || savingHistory }}
            disabled={saving || savingHistory}
            onPress={onResumeSession}
            style={({ pressed }) => [
              styles.resumeButton,
              (saving || savingHistory || pressed) && styles.buttonPressed,
            ]}
          >
            <Text style={styles.resumeButtonText}>対局に戻る（続きから再開）</Text>
          </Pressable>
        )}

        <Pressable
          disabled={saving}
          onPress={handleSavePhoto}
          style={({ pressed }) => [styles.saveButton, (saving || pressed) && styles.buttonPressed]}
        >
          <Text style={styles.saveButtonText}>
            {saving ? "保存中..." : "VIP結果カードを写真に保存"}
          </Text>
        </Pressable>

        {user && supportsDataApi && (
          <Pressable
            disabled={savingHistory || historySaved}
            onPress={handleSaveHistory}
            style={({ pressed }) => [
              styles.historyButton,
              (savingHistory || historySaved || pressed) && styles.buttonPressed,
            ]}
          >
            <Text style={styles.historyButtonText}>{historyButtonLabel()}</Text>
          </Pressable>
        )}

        <Pressable
          onPress={onFinishAndGoHome}
          style={({ pressed }) => [styles.homeButton, pressed && styles.buttonPressed]}
        >
          <Text style={styles.homeButtonText}>サロンホームへ戻る</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 20,
    gap: 16,
    paddingBottom: 40,
  },
  captureCard: {
    backgroundColor: "#240A15",
    borderRadius: 20,
    borderWidth: 2,
    borderColor: CASINO_THEME.goldPrimary,
    padding: 18,
    gap: 16,
  },
  cardHeader: {
    alignItems: "center",
    gap: 4,
  },
  badge: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 2.2,
  },
  title: {
    color: CASINO_THEME.ivoryText,
    fontSize: 21,
    fontWeight: "900",
    letterSpacing: 0.4,
  },
  subtitle: {
    color: CASINO_THEME.mutedText,
    fontSize: 13,
  },
  rankList: {
    gap: 12,
  },
  rankRow: {
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    padding: 14,
    gap: 8,
  },
  rankRowWinner: {
    borderColor: CASINO_THEME.goldPrimary,
    backgroundColor: "#2A121C",
  },
  rowTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  rankLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  rankBadge: {
    color: CASINO_THEME.mutedText,
    fontSize: 14,
    fontWeight: "900",
  },
  rankBadgeWinner: {
    color: CASINO_THEME.goldPrimary,
  },
  playerName: {
    color: CASINO_THEME.ivoryText,
    fontSize: 16,
    fontWeight: "800",
  },
  profitText: {
    color: CASINO_THEME.mutedText,
    fontSize: 20,
    fontWeight: "900",
    fontVariant: ["tabular-nums"],
  },
  profitPlus: {
    color: CASINO_THEME.emeraldWin,
  },
  profitMinus: {
    color: CASINO_THEME.rubyDanger,
  },
  buyInMeta: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
  },
  saveMessage: {
    color: CASINO_THEME.emeraldWin,
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  saveMessageError: {
    color: CASINO_THEME.rubyDanger,
  },
  actions: {
    gap: 10,
  },
  resumeButton: {
    backgroundColor: CASINO_THEME.wineFelt,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: CASINO_THEME.goldPrimary,
    paddingVertical: 15,
    alignItems: "center",
  },
  resumeButtonText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 16,
    fontWeight: "900",
  },
  saveButton: {
    backgroundColor: CASINO_THEME.goldPrimary,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#FFF1C9",
    paddingVertical: 15,
    alignItems: "center",
  },
  saveButtonText: {
    color: CASINO_THEME.inkOnGold,
    fontSize: 16,
    fontWeight: "900",
  },
  historyButton: {
    backgroundColor: CASINO_THEME.wineSurface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorderStrong,
    paddingVertical: 14,
    alignItems: "center",
  },
  historyButtonText: {
    color: CASINO_THEME.goldWarmText,
    fontSize: 15,
    fontWeight: "800",
  },
  homeButton: {
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 14,
    alignItems: "center",
  },
  homeButtonText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 15,
    fontWeight: "700",
  },
  buttonPressed: {
    opacity: 0.82,
  },
});
