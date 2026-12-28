import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { GAME_CATALOG } from "@/domain/games/catalog.data";
import {
  type ChinchiroHandRateSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  formatRatePercent,
  getEffectiveHandRatePercents,
  getMaxHandRateWarningLevel,
} from "@/domain/games/chinchiro/gameSettings";
import {
  DEFAULT_PRESENTATION_FREQUENCY,
  type PresentationFrequency,
} from "@/domain/games/chinchiro/presentationFrequency.data";
import type { GameType } from "@/domain/session/session";
import { useAuth } from "@/features/auth/AuthContext";
import { PresentationFrequencySelector } from "@/features/games/chinchiro/PresentationFrequencySelector";
import { QrJoinScannerModal } from "@/features/online/QrJoinScannerModal";
import { ChinchiroSettingsEntryButton } from "@/features/session/ChinchiroSettingsEntryButton";
import { ChinchiroSettingsModal } from "@/features/session/ChinchiroSettingsModal";
import { supabaseSessionRepository } from "@/infrastructure/db/sessionRepository";

const INITIAL_CHIP_OPTIONS = [1000, 2000, 5000] as const;
const BASE_BET_OPTIONS = [50, 100, 200] as const;

function formatRateSummary(chinchiroRates: ChinchiroHandRateSetting): string {
  if (chinchiroRates.mode === "default") {
    return "役確率：既定（216通り等確率・ビタ押し無効）";
  }
  const effectiveRates = getEffectiveHandRatePercents(chinchiroRates);
  return `嵐 ${formatRatePercent(effectiveRates.arashi)}% / ピン ${formatRatePercent(effectiveRates.pinzoro)}% / ヒフミ ${formatRatePercent(effectiveRates.hifumi)}% / シゴロ ${formatRatePercent(effectiveRates.shigoro)}%（ビタ押し無効）`;
}

function toErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

interface OnlineLobbyPanelProps {
  readonly onBack: () => void;
  readonly onOpenProfile: () => void;
  readonly onEnterRoom: (sessionId: string) => void;
}

export function OnlineLobbyPanel({ onBack, onOpenProfile, onEnterRoom }: OnlineLobbyPanelProps) {
  const { configured, supportsDataApi, user } = useAuth();
  const dataEnabled = configured && supportsDataApi;
  const [gameType, setGameType] = useState<GameType>("chinchiro");
  const [initialChips, setInitialChips] = useState<number>(1000);
  const [baseBet, setBaseBet] = useState<number>(100);
  const [presentationFrequency, setPresentationFrequency] = useState<PresentationFrequency>(
    DEFAULT_PRESENTATION_FREQUENCY,
  );
  const [chinchiroRates, setChinchiroRates] = useState<ChinchiroHandRateSetting>(
    DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  );
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [customInviteCode, setCustomInviteCode] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);

  const settingsWarningLevel = getMaxHandRateWarningLevel(chinchiroRates);
  const rateSummaryText = formatRateSummary(chinchiroRates);
  const joinDisabled = busy || inviteCode.trim().length < 3;

  const handleCreateRoom = async () => {
    if (!user || busy) return;
    setBusy(true);
    setCreateError(null);
    try {
      const normalizedCustomCode = customInviteCode.trim().toUpperCase();
      const session = await supabaseSessionRepository.createOnlineRoom({
        hostUser: user,
        gameType,
        initialChips,
        baseBet,
        presentationFrequency,
        chinchiroRates: gameType === "chinchiro" ? chinchiroRates : undefined,
        inviteCode: normalizedCustomCode || undefined,
      });
      onEnterRoom(session.id);
    } catch (err: unknown) {
      setCreateError(toErrorMessage(err, "ルーム作成に失敗しました"));
    } finally {
      setBusy(false);
    }
  };

  const handleJoinRoom = async (codeOverride?: string) => {
    const codeToJoin = codeOverride ?? inviteCode;
    if (!user || busy) return;
    setBusy(true);
    setJoinError(null);
    try {
      const sessionId = await supabaseSessionRepository.joinRoomByInviteCode(codeToJoin);
      onEnterRoom(sessionId);
    } catch (err: unknown) {
      setJoinError(toErrorMessage(err, "ルーム参加に失敗しました"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.headerRow}>
        <Pressable onPress={onBack} style={styles.backButton}>
          <Text style={styles.backText}>← 戻る</Text>
        </Pressable>
        <Text style={styles.heading}>オンラインルーム</Text>
      </View>

      {!dataEnabled || !user ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>ログインが必要です</Text>
          <Text style={styles.bodyText}>
            オンラインルームの作成・参加には Google アカウントでのログインが必要です。
          </Text>
          <Pressable style={styles.primaryButton} onPress={onOpenProfile}>
            <Text style={styles.primaryText}>アカウント設定を開く</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>ルームを作成する（ホスト）</Text>
            <Text style={styles.subText}>
              セッション途中でゲーム切り替え可能（チンチロはビタ押し無効）
            </Text>

            <Text style={styles.label}>最初のゲーム</Text>
            <View style={styles.optionRow}>
              {GAME_CATALOG.map((game) => (
                <Pressable
                  key={game.id}
                  onPress={() => setGameType(game.id)}
                  style={[styles.pill, gameType === game.id && styles.pillSelected]}
                >
                  <Text style={[styles.pillText, gameType === game.id && styles.pillTextSelected]}>
                    {game.shortLabel}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>初期持ちチップ</Text>
            <View style={styles.optionRow}>
              {INITIAL_CHIP_OPTIONS.map((val) => (
                <Pressable
                  key={val}
                  onPress={() => setInitialChips(val)}
                  style={[styles.pill, initialChips === val && styles.pillSelected]}
                >
                  <Text style={[styles.pillText, initialChips === val && styles.pillTextSelected]}>
                    {val}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>1局の基本ベット</Text>
            <View style={styles.optionRow}>
              {BASE_BET_OPTIONS.map((val) => (
                <Pressable
                  key={val}
                  onPress={() => setBaseBet(val)}
                  style={[styles.pill, baseBet === val && styles.pillSelected]}
                >
                  <Text style={[styles.pillText, baseBet === val && styles.pillTextSelected]}>
                    {val}
                  </Text>
                </Pressable>
              ))}
            </View>

            {gameType === "chinchiro" && (
              <>
                <PresentationFrequencySelector
                  variant="online"
                  value={presentationFrequency}
                  onChange={setPresentationFrequency}
                />
                <View style={styles.settingsRow}>
                  <View style={styles.settingsSummaryCol}>
                    <Text style={styles.label}>チンチロ役確率</Text>
                    <Text style={styles.subText}>{rateSummaryText}</Text>
                  </View>
                  <ChinchiroSettingsEntryButton
                    warningLevel={settingsWarningLevel}
                    label="設定を開く"
                    onPress={() => setSettingsModalOpen(true)}
                  />
                </View>
              </>
            )}

            <Text style={styles.label}>合言葉（任意・3〜12文字の半角英数字）</Text>
            <TextInput
              value={customInviteCode}
              onChangeText={(text) => setCustomInviteCode(text.toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={12}
              placeholder="合言葉（任意・例: 1111 / 空欄なら自動）"
              placeholderTextColor="#6B7280"
              style={[
                styles.codeInput,
                customInviteCode.length === 0 && styles.codeInputPlaceholder,
              ]}
            />

            <Pressable
              disabled={busy}
              onPress={handleCreateRoom}
              style={[styles.primaryButton, busy && styles.disabled]}
            >
              <Text style={styles.primaryText}>{busy ? "作成中..." : "ルームを作る"}</Text>
            </Pressable>

            {createError && <Text style={styles.errorText}>{createError}</Text>}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>招待コードで参加する</Text>
            <TextInput
              value={inviteCode}
              onChangeText={(text) => setInviteCode(text.toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={12}
              placeholder="合言葉・招待コード（例: 1111）"
              placeholderTextColor="#6B7280"
              style={[styles.codeInput, inviteCode.length === 0 && styles.codeInputPlaceholder]}
            />
            <Pressable
              disabled={joinDisabled}
              onPress={() => void handleJoinRoom()}
              style={[styles.secondaryButton, joinDisabled && styles.disabled]}
            >
              <Text style={styles.secondaryText}>コードで参加</Text>
            </Pressable>
            <Pressable
              disabled={busy}
              onPress={() => setScannerOpen(true)}
              style={[styles.qrButton, busy && styles.disabled]}
            >
              <Text style={styles.qrButtonText}>QRコードを読み取って参加</Text>
            </Pressable>

            {joinError && <Text style={styles.errorText}>{joinError}</Text>}
          </View>
        </>
      )}

      <QrJoinScannerModal
        visible={scannerOpen}
        onScannedCode={(code) => {
          setInviteCode(code);
          void handleJoinRoom(code);
        }}
        onClose={() => setScannerOpen(false)}
      />

      <ChinchiroSettingsModal
        visible={settingsModalOpen}
        savedSettings={{ handRates: chinchiroRates, vitaFrequency: "none" }}
        showVitaControl={false}
        timingPhase="before_start"
        applyFromRoundNo={1}
        onSave={(next) => {
          setChinchiroRates(next.handRates);
          return true;
        }}
        onClose={() => setSettingsModalOpen(false)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 20,
    gap: 16,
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
    gap: 12,
  },
  cardTitle: {
    color: "#F9FAFB",
    fontSize: 16,
    fontWeight: "800",
  },
  bodyText: {
    color: "#D1D5DB",
    fontSize: 13,
    lineHeight: 20,
  },
  subText: {
    color: "#9CA3AF",
    fontSize: 11,
  },
  label: {
    color: "#9CA3AF",
    fontSize: 12,
    fontWeight: "700",
  },
  optionRow: {
    flexDirection: "row",
    gap: 8,
  },
  settingsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    backgroundColor: "#14141F",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2E2E42",
    padding: 10,
  },
  settingsSummaryCol: {
    flex: 1,
    gap: 4,
  },
  pill: {
    flex: 1,
    backgroundColor: "#14141F",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2E2E42",
    paddingVertical: 10,
    alignItems: "center",
  },
  pillSelected: {
    backgroundColor: "#D4AF37",
    borderColor: "#D4AF37",
  },
  pillText: {
    color: "#D1D5DB",
    fontSize: 13,
    fontWeight: "700",
  },
  pillTextSelected: {
    color: "#111827",
  },
  codeInput: {
    backgroundColor: "#14141F",
    color: "#FACC15",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2E2E42",
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: 3,
    textAlign: "center",
  },
  codeInputPlaceholder: {
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0,
  },
  primaryButton: {
    backgroundColor: "#D4AF37",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  primaryText: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "800",
  },
  secondaryButton: {
    backgroundColor: "#2E2E42",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  secondaryText: {
    color: "#F9FAFB",
    fontSize: 15,
    fontWeight: "800",
  },
  qrButton: {
    backgroundColor: "#262338",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#D4AF37",
    paddingVertical: 14,
    alignItems: "center",
  },
  qrButtonText: {
    color: "#FACC15",
    fontSize: 15,
    fontWeight: "800",
  },
  errorText: {
    color: "#F87171",
    fontSize: 13,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.5,
  },
});
