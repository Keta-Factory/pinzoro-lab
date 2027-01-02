import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CASINO_THEME } from "@/components/casino/theme.data";
import {
  type CasualChinchiroState,
  type CasualPlayer,
  getCasualActivePlayerIds,
  getCasualTurnPlayerId,
} from "@/domain/games/chinchiro/casualRules";
import type { OfflineChinchiroRollOutcome } from "@/domain/games/chinchiro/diceRules";
import type { OfflineChinchiroDiceSettings } from "@/domain/games/chinchiro/diceSettings";
import {
  type ChinchiroMatchSettings,
  getMaxHandRateWarningLevel,
} from "@/domain/games/chinchiro/gameSettings";
import type { PresentationFrequency } from "@/domain/games/chinchiro/presentationFrequency.data";
import type { DiceRoll } from "@/domain/games/chinchiro/rules";
import { createCasualChinchiroTurnBannerDescriptor } from "@/domain/games/chinchiro/turnBanner";
import { formatCasualHandLabel, getHandAccentColor } from "@/features/games/chinchiro/handLabel";
import { PresentationFrequencySelector } from "@/features/games/chinchiro/PresentationFrequencySelector";
import { DiceBowlRenderer } from "@/features/games/chinchiro/renderers/dice/DiceBowlRenderer";
import { SlotMachineRenderer } from "@/features/games/chinchiro/renderers/slot/SlotMachineRenderer";
import { ChinchiroSettingsEntryButton } from "@/features/session/ChinchiroSettingsEntryButton";
import { ChinchiroSettingsModal } from "@/features/session/ChinchiroSettingsModal";
import { confirmFinishCasualSession } from "@/features/session/confirmFinishSession";
import { CasualMemberRoster } from "@/features/session/LocalCasualRoster";
import { LocalCasualStatusSection } from "@/features/session/LocalCasualStatusSection";
import {
  extractLocalChinchiroSettings,
  extractLocalDiceSettings,
} from "@/features/session/localChinchiroSettings";
import type { LocalSessionConfig } from "@/features/session/localSessionReducer";

interface LocalCasualPlayViewProps {
  readonly casualMatch: CasualChinchiroState;
  readonly config: LocalSessionConfig;
  readonly onApplyRoll: (dice: DiceRoll | OfflineChinchiroRollOutcome) => void;
  readonly onRestartMatch: () => void;
  readonly onChangePresentationFrequency: (frequency: PresentationFrequency) => void;
  readonly onUpdateChinchiroSettings: (
    settings: ChinchiroMatchSettings,
    diceSettings?: OfflineChinchiroDiceSettings,
  ) => void;
  readonly onFinishToHome: () => void;
}

function findPlayerName(players: readonly CasualPlayer[], playerId: string): string {
  return players.find((player) => player.id === playerId)?.displayName ?? playerId;
}

function resolveCasualHeaderCopy(
  casualMatch: CasualChinchiroState,
  activePlayer: CasualPlayer | undefined,
): { readonly meta: string; readonly headline: string; readonly roleLabel: string } {
  const { stage, players } = casualMatch;
  if (stage.phase === "FINISHED") {
    return {
      meta: `お気軽チンチロ ・ 決着（第${stage.duelRoundNo}巡）`,
      headline: `最終勝者：${findPlayerName(players, stage.finalWinnerId)}`,
      roleLabel: "決着",
    };
  }
  if (stage.phase === "FINAL_DUEL") {
    if (stage.firstRoll !== null) {
      return {
        meta: `お気軽チンチロ ・ 最終対決 第${stage.duelRoundNo}巡（返し待ち）`,
        headline: `後手：${activePlayer?.displayName ?? ""} の返し待ち`,
        roleLabel: "後手",
      };
    }
    return {
      meta: `お気軽チンチロ ・ 最終対決 第${stage.duelRoundNo}巡`,
      headline: `先手：${activePlayer?.displayName ?? ""} の番`,
      roleLabel: "先手",
    };
  }
  const remainingCount = getCasualActivePlayerIds(casualMatch).length;
  return {
    meta: `お気軽チンチロ ・ 勝ち抜け戦（残り${remainingCount}名）`,
    headline: `${activePlayer?.displayName ?? ""} の番（1投勝負）`,
    roleLabel: "勝ち抜け",
  };
}

export function LocalCasualPlayView({
  casualMatch,
  config,
  onApplyRoll,
  onRestartMatch,
  onChangePresentationFrequency,
  onUpdateChinchiroSettings,
  onFinishToHome,
}: LocalCasualPlayViewProps) {
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const activePlayerId = getCasualTurnPlayerId(casualMatch);
  const activePlayer = casualMatch.players.find((player) => player.id === activePlayerId);
  const isFinished = casualMatch.stage.phase === "FINISHED";
  const savedChinchiroSettings = extractLocalChinchiroSettings(config);
  const savedDiceSettings = extractLocalDiceSettings(config);
  const isDiceRenderer = savedDiceSettings.rendererMode === "dice";
  const settingsWarningLevel = getMaxHandRateWarningLevel(savedChinchiroSettings.handRates);
  const { meta, headline, roleLabel } = resolveCasualHeaderCopy(casualMatch, activePlayer);

  const firstRollForBanner =
    casualMatch.stage.phase === "FINAL_DUEL" ? casualMatch.stage.firstRoll : null;
  const firstRollBannerLabel =
    firstRollForBanner !== null
      ? `${findPlayerName(casualMatch.players, firstRollForBanner.playerId)} ${formatCasualHandLabel(firstRollForBanner.hand)}（返し待ち）`
      : undefined;

  const turnBanner = createCasualChinchiroTurnBannerDescriptor({
    matchNumber: casualMatch.matchNumber,
    turnSequence: casualMatch.turnSequence,
    activePlayer,
    roleLabel,
    immediate: casualMatch.turnSequence === 0,
    firstRollLabel: firstRollBannerLabel,
    firstRollAccentColor: firstRollForBanner
      ? getHandAccentColor(firstRollForBanner.hand)
      : undefined,
  });

  const rollAttemptKey =
    !isFinished && activePlayer
      ? `casual:${casualMatch.matchNumber}:${casualMatch.turnSequence}:${activePlayer.id}`
      : undefined;

  const handlePressTopEnd = () => {
    if (isFinished) {
      onFinishToHome();
      return;
    }
    confirmFinishCasualSession(onFinishToHome);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.topBar}>
          <View style={styles.topInfo}>
            <Text style={styles.meta}>{meta}</Text>
            <Text style={styles.headline}>{headline}</Text>
          </View>
          <View style={styles.topActions}>
            <ChinchiroSettingsEntryButton
              warningLevel={settingsWarningLevel}
              onPress={() => setSettingsModalOpen(true)}
            />
            <Pressable
              accessibilityLabel="ゲームを終了"
              accessibilityRole="button"
              style={styles.endButton}
              onPress={handlePressTopEnd}
            >
              <Text style={styles.endButtonText}>終了</Text>
            </Pressable>
          </View>
        </View>

        <LocalCasualStatusSection
          casualMatch={casualMatch}
          activePlayer={activePlayer}
          roleLabel={roleLabel}
          onRestartMatch={onRestartMatch}
          onFinishToHome={onFinishToHome}
        />

        <View style={styles.slotStageExpand}>
          {isDiceRenderer ? (
            <DiceBowlRenderer
              disabled={isFinished}
              hideMultipliers
              chinchiroRates={savedChinchiroSettings.handRates}
              shonbenRatePercent={savedDiceSettings.shonbenRatePercent}
              rollAttemptKey={rollAttemptKey}
              playerName={activePlayer?.displayName}
              turnBanner={turnBanner}
              onRollComplete={onApplyRoll}
            />
          ) : (
            <SlotMachineRenderer
              disabled={isFinished}
              hideMultipliers
              allowVita={savedChinchiroSettings.vitaFrequency !== "none"}
              vitaTriggerRate={config.vitaTriggerRate}
              chinchiroRates={savedChinchiroSettings.handRates}
              vitaFrequency={savedChinchiroSettings.vitaFrequency}
              presentationFrequency={config.presentationFrequency}
              rollAttemptKey={rollAttemptKey}
              playerName={activePlayer?.displayName}
              turnBanner={turnBanner}
              onRollComplete={onApplyRoll}
            />
          )}
        </View>

        {!isDiceRenderer && (
          <PresentationFrequencySelector
            compact
            value={config.presentationFrequency}
            onChange={onChangePresentationFrequency}
          />
        )}

        <CasualMemberRoster casualMatch={casualMatch} activePlayerId={activePlayerId} />
      </ScrollView>

      <ChinchiroSettingsModal
        visible={settingsModalOpen}
        savedSettings={savedChinchiroSettings}
        savedDiceSettings={savedDiceSettings}
        showVitaControl
        timingPhase="casual_next_roll"
        applyFromRoundNo={casualMatch.turnSequence + 1}
        onSave={(next, nextDice) => {
          onUpdateChinchiroSettings(next, nextDice);
          return true;
        }}
        onClose={() => setSettingsModalOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: CASINO_THEME.lacquerBg },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  topInfo: { flex: 1 },
  meta: { color: CASINO_THEME.goldPrimary, fontSize: 12, fontWeight: "700" },
  headline: { color: CASINO_THEME.ivoryText, fontSize: 16, fontWeight: "800" },
  topActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  endButton: {
    backgroundColor: "#33121A",
    borderWidth: 1,
    borderColor: "rgba(255, 98, 117, 0.45)",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  endButtonText: { color: CASINO_THEME.rubyDanger, fontSize: 12, fontWeight: "700" },
  slotStageExpand: { marginHorizontal: -8 },
});
