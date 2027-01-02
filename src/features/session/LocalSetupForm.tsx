import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { ChipStackView } from "@/components/ChipStackView";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { GAME_CATALOG, getGameCatalogEntry } from "@/domain/games/catalog.data";
import type { ChinchiroPlayMode } from "@/domain/games/chinchiro/casualRules";
import type {
  ChinchiroRendererMode,
  OfflineChinchiroDiceSettings,
} from "@/domain/games/chinchiro/diceSettings";
import {
  type ChinchiroMatchSettings,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  formatRatePercent,
  getEffectiveHandRatePercents,
  getMaxHandRateWarningLevel,
  resolveVitaFrequency,
} from "@/domain/games/chinchiro/gameSettings";
import {
  CHINCHIRO_RATE_WARNING_META,
  VITA_FREQUENCY_META,
} from "@/domain/games/chinchiro/gameSettings.data";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { GameType } from "@/domain/session/session";
import { PresentationFrequencySelector } from "@/features/games/chinchiro/PresentationFrequencySelector";
import { ChinchiroSettingsEntryButton } from "@/features/session/ChinchiroSettingsEntryButton";
import { ChinchiroSettingsModal } from "@/features/session/ChinchiroSettingsModal";
import { extractLocalDiceSettings } from "@/features/session/localChinchiroSettings";
import type { LocalSessionConfig } from "@/features/session/localSessionReducer";

const INITIAL_CHIP_OPTIONS = [500, 1000, 2000, 5000] as const;
const BASE_BET_OPTIONS = [50, 100, 200, 500] as const;
const MAX_PLAYERS = 8;
const MIN_PLAYERS = 2;

interface PlayerDraft {
  readonly id: string;
  readonly name: string;
}

interface LocalSetupFormProps {
  readonly defaultConfig: LocalSessionConfig;
  readonly onStart: (playerNames: readonly string[], config: LocalSessionConfig) => void;
  readonly onBack: () => void;
}

function ChinchiroPlayModeSection({
  isCasual,
  onChange,
}: {
  readonly isCasual: boolean;
  readonly onChange: (mode: ChinchiroPlayMode) => void;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>チンチロの遊び方</Text>
      <View style={styles.optionRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: !isCasual }}
          onPress={() => onChange("standard")}
          style={[styles.optionPill, !isCasual && styles.optionPillSelected]}
        >
          <Text style={[styles.optionText, !isCasual && styles.optionTextSelected]}>
            通常モード
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: isCasual }}
          onPress={() => onChange("casual")}
          style={[styles.optionPill, isCasual && styles.optionPillSelected]}
        >
          <Text style={[styles.optionText, isCasual && styles.optionTextSelected]}>
            お気軽モード
          </Text>
        </Pressable>
      </View>
      <Text style={styles.helperText}>
        {isCasual
          ? "BET・チップ・親子なし。勝ち抜けと最終対決でサッと決着（履歴保存なし）"
          : "親・子あり。チップを賭けて精算する本格チンチロ"}
      </Text>
    </View>
  );
}

function ChinchiroRendererModeSection({
  rendererMode,
  onChange,
}: {
  readonly rendererMode: ChinchiroRendererMode;
  readonly onChange: (mode: ChinchiroRendererMode) => void;
}) {
  const isDice = rendererMode === "dice";
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>チンチロの画面</Text>
      <View style={styles.optionRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: !isDice }}
          onPress={() => onChange("slot")}
          style={[styles.optionPill, !isDice && styles.optionPillSelected]}
        >
          <Text style={[styles.optionText, !isDice && styles.optionTextSelected]}>スロット</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: isDice }}
          onPress={() => onChange("dice")}
          style={[styles.optionPill, isDice && styles.optionPillSelected]}
        >
          <Text style={[styles.optionText, isDice && styles.optionTextSelected]}>
            サイコロ（丼）
          </Text>
        </Pressable>
      </View>
      <Text style={styles.helperText}>
        {isDice
          ? "3つのサイコロを一度に丼へ振ります（こぼれるとションベンで負け・ビタ押しなし）"
          : "3つのリールを1つずつ止める演出スロット（既定）"}
      </Text>
    </View>
  );
}

function ChinchiroSetupOptionsSection({
  chinchiroSettings,
  diceSettings,
  presentationFrequency,
  rateSummaryText,
  settingsWarningLevel,
  warningBorderColor,
  onChangePresentationFrequency,
  onOpenSettings,
}: {
  readonly chinchiroSettings: ChinchiroMatchSettings;
  readonly diceSettings: OfflineChinchiroDiceSettings;
  readonly presentationFrequency: PresentationFrequency;
  readonly rateSummaryText: string;
  readonly settingsWarningLevel: ReturnType<typeof getMaxHandRateWarningLevel>;
  readonly warningBorderColor: string;
  readonly onChangePresentationFrequency: (frequency: PresentationFrequency) => void;
  readonly onOpenSettings: () => void;
}) {
  const isDiceRenderer = diceSettings.rendererMode === "dice";
  return (
    <>
      {!isDiceRenderer && (
        <View style={styles.section}>
          <PresentationFrequencySelector
            value={presentationFrequency}
            onChange={onChangePresentationFrequency}
          />
        </View>
      )}

      <View
        style={[
          styles.section,
          settingsWarningLevel !== "normal" && { borderColor: warningBorderColor },
        ]}
      >
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>
            {isDiceRenderer ? "役確率・サイコロ設定" : "役確率・ビタ押し設定"}
          </Text>
          <ChinchiroSettingsEntryButton
            warningLevel={settingsWarningLevel}
            label="設定を開く"
            onPress={onOpenSettings}
          />
        </View>
        <Text style={styles.helperText}>{rateSummaryText}</Text>
        {isDiceRenderer ? (
          <Text style={styles.helperText}>
            ションベン：{formatRatePercent(diceSettings.shonbenRatePercent)}%（ビタ押しなし）
          </Text>
        ) : (
          <Text style={styles.helperText}>
            ビタ押し：{VITA_FREQUENCY_META[chinchiroSettings.vitaFrequency].label}（
            {VITA_FREQUENCY_META[chinchiroSettings.vitaFrequency].description}）
          </Text>
        )}
      </View>
    </>
  );
}

export function LocalSetupForm({ defaultConfig, onStart, onBack }: LocalSetupFormProps) {
  const [nextId, setNextId] = useState(4);
  const [players, setPlayers] = useState<PlayerDraft[]>([
    { id: "draft-1", name: "PLAYER 1" },
    { id: "draft-2", name: "PLAYER 2" },
    { id: "draft-3", name: "PLAYER 3" },
  ]);
  const [gameType, setGameType] = useState<GameType>(defaultConfig.gameType);
  const [chinchiroPlayMode, setChinchiroPlayMode] = useState<ChinchiroPlayMode>(
    defaultConfig.gameType === "chinchiro"
      ? (defaultConfig.chinchiroPlayMode ?? "standard")
      : "standard",
  );
  const [initialChips, setInitialChips] = useState<number>(defaultConfig.initialChips);
  const [baseBet, setBaseBet] = useState<number>(defaultConfig.baseBet);
  const [presentationFrequency, setPresentationFrequency] = useState<PresentationFrequency>(
    defaultConfig.presentationFrequency,
  );
  const [chinchiroSettings, setChinchiroSettings] = useState<ChinchiroMatchSettings>(() => ({
    handRates: defaultConfig.chinchiroRates ?? DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
    vitaFrequency: resolveVitaFrequency(defaultConfig.allowVita, defaultConfig.vitaFrequency),
  }));
  const [diceSettings, setDiceSettings] = useState<OfflineChinchiroDiceSettings>(() =>
    extractLocalDiceSettings(defaultConfig),
  );
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);

  const isCasualChinchiro = gameType === "chinchiro" && chinchiroPlayMode === "casual";
  const settingsWarningLevel = getMaxHandRateWarningLevel(chinchiroSettings.handRates);
  const settingsWarningMeta = CHINCHIRO_RATE_WARNING_META[settingsWarningLevel];
  const effectiveRates = getEffectiveHandRatePercents(chinchiroSettings.handRates);

  const updatePlayerName = (id: string, value: string) => {
    setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, name: value } : p)));
  };

  const addPlayer = () => {
    if (players.length >= MAX_PLAYERS) return;
    setPlayers((prev) => [...prev, { id: `draft-${nextId}`, name: `PLAYER ${nextId}` }]);
    setNextId((prev) => prev + 1);
  };

  const removePlayer = (id: string) => {
    setPlayers((prev) => (prev.length <= MIN_PLAYERS ? prev : prev.filter((p) => p.id !== id)));
  };

  const handleStart = () => {
    onStart(
      players.map((p) => p.name),
      {
        gameType,
        chinchiroPlayMode: gameType === "chinchiro" ? chinchiroPlayMode : "standard",
        initialChips,
        baseBet,
        maxRolls: defaultConfig.maxRolls,
        allowVita: chinchiroSettings.vitaFrequency !== "none",
        vitaTriggerRate: defaultConfig.vitaTriggerRate,
        presentationFrequency,
        chinchiroRates: chinchiroSettings.handRates,
        vitaFrequency: chinchiroSettings.vitaFrequency,
        chinchiroRendererMode: diceSettings.rendererMode,
        shonbenRatePercent: diceSettings.shonbenRatePercent,
      },
    );
  };

  const selectedGame = getGameCatalogEntry(gameType);
  const rateSummaryText =
    chinchiroSettings.handRates.mode === "default"
      ? "役確率：既定（216通り等確率・丸めなし）"
      : `嵐 ${formatRatePercent(effectiveRates.arashi)}% ・ ピンゾロ ${formatRatePercent(effectiveRates.pinzoro)}% ・ ヒフミ ${formatRatePercent(effectiveRates.hifumi)}% ・ シゴロ ${formatRatePercent(effectiveRates.shigoro)}%`;

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.headerRow}>
        <Pressable onPress={onBack} style={styles.backButton}>
          <Text style={styles.backText}>← 戻る</Text>
        </Pressable>
        <View>
          <Text style={styles.eyebrow}>PINZORO LAB</Text>
          <Text style={styles.heading}>テーブルセットアップ</Text>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>
          {isCasualChinchiro ? "ゲーム選択" : "最初のゲーム（途中切替OK）"}
        </Text>
        <View style={styles.optionRow}>
          {GAME_CATALOG.map((game) => (
            <Pressable
              key={game.id}
              onPress={() => setGameType(game.id)}
              style={[styles.optionPill, gameType === game.id && styles.optionPillSelected]}
            >
              <Text style={[styles.optionText, gameType === game.id && styles.optionTextSelected]}>
                {game.shortLabel}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.helperText}>
          {isCasualChinchiro
            ? "6×6×6のサイコロ抽選。勝ち抜け＆最終対決の1投勝負（チップ・倍率なし）。"
            : selectedGame.description}
        </Text>
      </View>

      {gameType === "chinchiro" && (
        <>
          <ChinchiroPlayModeSection isCasual={isCasualChinchiro} onChange={setChinchiroPlayMode} />
          <ChinchiroRendererModeSection
            rendererMode={diceSettings.rendererMode}
            onChange={(mode) => setDiceSettings((prev) => ({ ...prev, rendererMode: mode }))}
          />
        </>
      )}

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>参加メンバー（{players.length}名）</Text>
          {players.length < MAX_PLAYERS && (
            <Pressable onPress={addPlayer} style={styles.addChipButton}>
              <Text style={styles.addChipText}>＋ 追加</Text>
            </Pressable>
          )}
        </View>
        {players.map((player, index) => (
          <View key={player.id} style={styles.playerRow}>
            <Text style={styles.seatNumber}>{index + 1}</Text>
            <TextInput
              value={player.name}
              onChangeText={(text) => updatePlayerName(player.id, text)}
              placeholder={`PLAYER ${index + 1}`}
              placeholderTextColor={CASINO_THEME.dimText}
              style={styles.input}
            />
            {players.length > MIN_PLAYERS && (
              <Pressable
                accessibilityLabel={`${player.name || `PLAYER ${index + 1}`}を削除`}
                accessibilityRole="button"
                onPress={() => removePlayer(player.id)}
                style={styles.removeButton}
              >
                <Text style={styles.removeText}>✕</Text>
              </Pressable>
            )}
          </View>
        ))}
      </View>

      {!isCasualChinchiro && (
        <>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>初期持ちチップ</Text>
            <View style={styles.optionRow}>
              {INITIAL_CHIP_OPTIONS.map((amount) => (
                <Pressable
                  key={amount}
                  onPress={() => setInitialChips(amount)}
                  style={[styles.optionPill, initialChips === amount && styles.optionPillSelected]}
                >
                  <Text
                    style={[
                      styles.optionText,
                      initialChips === amount && styles.optionTextSelected,
                    ]}
                  >
                    {amount.toLocaleString("en-US")}
                  </Text>
                </Pressable>
              ))}
            </View>
            <ChipStackView amount={initialChips} compact />
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>1局のデフォルトBET</Text>
            <View style={styles.optionRow}>
              {BASE_BET_OPTIONS.map((bet) => (
                <Pressable
                  key={bet}
                  onPress={() => setBaseBet(bet)}
                  style={[styles.optionPill, baseBet === bet && styles.optionPillSelected]}
                >
                  <Text style={[styles.optionText, baseBet === bet && styles.optionTextSelected]}>
                    {bet}
                  </Text>
                </Pressable>
              ))}
            </View>
            {gameType === "chinchiro" && (
              <Text style={styles.helperText}>
                各局ごとにプリセットや自由入力で個別BETを調整できます
              </Text>
            )}
          </View>
        </>
      )}

      {gameType === "chinchiro" && (
        <ChinchiroSetupOptionsSection
          chinchiroSettings={chinchiroSettings}
          diceSettings={diceSettings}
          presentationFrequency={presentationFrequency}
          rateSummaryText={rateSummaryText}
          settingsWarningLevel={settingsWarningLevel}
          warningBorderColor={settingsWarningMeta.borderColor}
          onChangePresentationFrequency={setPresentationFrequency}
          onOpenSettings={() => setSettingsModalOpen(true)}
        />
      )}

      <Pressable
        onPress={handleStart}
        style={({ pressed }) => [styles.startButton, pressed && styles.startButtonPressed]}
      >
        <Text style={styles.startButtonText}>
          {isCasualChinchiro
            ? "テーブルを開く（お気軽チンチロ）"
            : `テーブルを開く（${selectedGame.shortLabel}）`}
        </Text>
      </Pressable>

      <ChinchiroSettingsModal
        visible={settingsModalOpen}
        savedSettings={chinchiroSettings}
        savedDiceSettings={diceSettings}
        showVitaControl
        timingPhase={isCasualChinchiro ? "casual_before_start" : "before_start"}
        applyFromRoundNo={1}
        onSave={(next, nextDice) => {
          setChinchiroSettings(next);
          if (nextDice !== undefined) {
            setDiceSettings(nextDice);
          }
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
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: CASINO_THEME.cardBg,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
  },
  backText: {
    color: CASINO_THEME.goldWarmText,
    fontSize: 13,
    fontWeight: "700",
  },
  eyebrow: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 2,
  },
  heading: {
    color: CASINO_THEME.ivoryText,
    fontSize: 20,
    fontWeight: "800",
  },
  section: {
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    padding: 16,
    gap: 12,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    color: CASINO_THEME.ivoryText,
    fontSize: 14,
    fontWeight: "700",
  },
  helperText: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
  },
  addChipButton: {
    backgroundColor: CASINO_THEME.wineSurface,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  addChipText: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 12,
    fontWeight: "700",
  },
  playerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  seatNumber: {
    width: 22,
    color: CASINO_THEME.goldPrimary,
    fontSize: 14,
    fontWeight: "800",
    textAlign: "center",
  },
  input: {
    flex: 1,
    backgroundColor: CASINO_THEME.cardDeepBg,
    color: CASINO_THEME.ivoryText,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  removeButton: {
    padding: 8,
  },
  removeText: {
    color: CASINO_THEME.mutedText,
    fontSize: 14,
    fontWeight: "700",
  },
  optionRow: {
    flexDirection: "row",
    gap: 8,
  },
  optionPill: {
    flex: 1,
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 10,
    alignItems: "center",
  },
  optionPillSelected: {
    backgroundColor: CASINO_THEME.goldPrimary,
    borderColor: "#FFF1C9",
  },
  optionText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  optionTextSelected: {
    color: CASINO_THEME.inkOnGold,
    fontWeight: "800",
  },
  startButton: {
    backgroundColor: CASINO_THEME.goldPrimary,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#FFF1C9",
    paddingVertical: 16,
    alignItems: "center",
  },
  startButtonPressed: {
    opacity: 0.85,
  },
  startButtonText: {
    color: CASINO_THEME.inkOnGold,
    fontSize: 17,
    fontWeight: "900",
  },
});
