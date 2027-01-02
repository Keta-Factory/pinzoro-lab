import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import {
  areOfflineChinchiroDiceSettingsEqual,
  type ChinchiroRendererMode,
  createShonbenRateText,
  DEFAULT_SHONBEN_RATE_PERCENT,
  type OfflineChinchiroDiceSettings,
  stepShonbenRateText,
  validateShonbenRateText,
} from "@/domain/games/chinchiro/diceSettings";
import {
  areChinchiroMatchSettingsEqual,
  type ChinchiroMatchSettings,
  createRateDraftFromSetting,
  DEFAULT_CHINCHIRO_HAND_RATE_SETTING,
  formatChinchiroApplyTimingText,
  formatRatePercent,
  getEffectiveHandRatePercents,
  validateRateDraft,
} from "@/domain/games/chinchiro/gameSettings";
import {
  VITA_FREQUENCY_META,
  type VitaFrequencyPreset,
} from "@/domain/games/chinchiro/gameSettings.data";
import { ChinchiroSettingsEditor } from "@/features/session/ChinchiroSettingsEditor";

interface ChinchiroSettingsModalProps {
  readonly visible: boolean;
  readonly savedSettings: ChinchiroMatchSettings;
  readonly savedDiceSettings?: OfflineChinchiroDiceSettings;
  readonly activeRoundSettings?: ChinchiroMatchSettings | null;
  readonly activeRoundDiceSettings?: OfflineChinchiroDiceSettings | null;
  readonly showVitaControl: boolean;
  readonly readOnly?: boolean;
  readonly busy?: boolean;
  readonly timingPhase:
    | "before_start"
    | "casual_before_start"
    | "in_round"
    | "between_rounds"
    | "other_game"
    | "casual_next_roll";
  readonly applyFromRoundNo: number;
  readonly currentRoundNo?: number | null;
  readonly onSave: (
    settings: ChinchiroMatchSettings,
    diceSettings?: OfflineChinchiroDiceSettings,
  ) => Promise<boolean> | boolean;
  readonly onClose: () => void;
}

function formatActiveRoundSummary(
  activeRoundSettings: ChinchiroMatchSettings | null | undefined,
  activeRoundDiceSettings: OfflineChinchiroDiceSettings | null | undefined,
  currentRoundNo: number | null | undefined,
  showVitaControl: boolean,
): string | null {
  if (!activeRoundSettings || currentRoundNo == null) return null;
  const eff = getEffectiveHandRatePercents(activeRoundSettings.handRates);
  const ratePart =
    activeRoundSettings.handRates.mode === "default"
      ? "役確率: 既定(216通り等確率)"
      : `嵐${formatRatePercent(eff.arashi)}% / ピン${formatRatePercent(eff.pinzoro)}% / ヒフミ${formatRatePercent(eff.hifumi)}% / シゴロ${formatRatePercent(eff.shigoro)}%`;
  if (activeRoundDiceSettings?.rendererMode === "dice") {
    return `進行中の第${currentRoundNo}局の適用値：サイコロ ・ ションベン${formatRatePercent(activeRoundDiceSettings.shonbenRatePercent)}% ・ ${ratePart}`;
  }
  const vitaPart = showVitaControl
    ? ` ・ ビタ:${VITA_FREQUENCY_META[activeRoundSettings.vitaFrequency].label}`
    : "";
  return `進行中の第${currentRoundNo}局の適用値：${ratePart}${vitaPart}`;
}

export function ChinchiroSettingsModal({
  visible,
  savedSettings,
  savedDiceSettings,
  activeRoundSettings,
  activeRoundDiceSettings,
  showVitaControl,
  readOnly = false,
  busy = false,
  timingPhase,
  applyFromRoundNo,
  currentRoundNo,
  onSave,
  onClose,
}: ChinchiroSettingsModalProps) {
  const hasOfflineDiceControls = savedDiceSettings !== undefined;
  const [rateDraft, setRateDraft] = useState(() =>
    createRateDraftFromSetting(savedSettings.handRates),
  );
  const [vitaFrequency, setVitaFrequency] = useState<VitaFrequencyPreset>(
    savedSettings.vitaFrequency,
  );
  const [rendererMode, setRendererMode] = useState<ChinchiroRendererMode>(
    savedDiceSettings?.rendererMode ?? "slot",
  );
  const [shonbenText, setShonbenText] = useState(() =>
    createShonbenRateText(savedDiceSettings?.shonbenRatePercent ?? DEFAULT_SHONBEN_RATE_PERCENT),
  );
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const isMountedRef = useRef(true);
  const wasVisibleRef = useRef(false);
  const lastSyncedRef = useRef<ChinchiroMatchSettings>(savedSettings);
  const lastSyncedDiceRef = useRef<OfflineChinchiroDiceSettings | undefined>(savedDiceSettings);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible) return;
    const syncedChanged =
      !areChinchiroMatchSettingsEqual(lastSyncedRef.current, savedSettings) ||
      !areOfflineChinchiroDiceSettingsEqual(lastSyncedDiceRef.current, savedDiceSettings);
    if (justOpened || (readOnly && syncedChanged)) {
      lastSyncedRef.current = savedSettings;
      lastSyncedDiceRef.current = savedDiceSettings;
      setRateDraft(createRateDraftFromSetting(savedSettings.handRates));
      setVitaFrequency(savedSettings.vitaFrequency);
      setRendererMode(savedDiceSettings?.rendererMode ?? "slot");
      setShonbenText(
        createShonbenRateText(
          savedDiceSettings?.shonbenRatePercent ?? DEFAULT_SHONBEN_RATE_PERCENT,
        ),
      );
    }
  }, [readOnly, savedDiceSettings, savedSettings, visible]);

  const validation = validateRateDraft(rateDraft);
  const shonbenValidation = validateShonbenRateText(shonbenText);
  const isShonbenValid =
    !hasOfflineDiceControls || rendererMode !== "dice" || shonbenValidation.valid;
  const isFormValid = validation.valid && isShonbenValid;
  const isSubmitting = busy || isSaving;
  const timingMessage = formatChinchiroApplyTimingText({
    phase: timingPhase,
    applyFromRoundNo,
    currentRoundNo,
  });
  const activeSummary = formatActiveRoundSummary(
    activeRoundSettings,
    activeRoundDiceSettings,
    currentRoundNo,
    showVitaControl,
  );

  const handleResetDefault = () => {
    if (isSubmitting) return;
    setRateDraft(createRateDraftFromSetting(DEFAULT_CHINCHIRO_HAND_RATE_SETTING));
    if (!(hasOfflineDiceControls && rendererMode === "dice")) {
      setVitaFrequency(showVitaControl ? "normal" : "none");
    }
    if (hasOfflineDiceControls) {
      setShonbenText(createShonbenRateText(DEFAULT_SHONBEN_RATE_PERCENT));
    }
  };

  const buildNextDiceSettings = (): OfflineChinchiroDiceSettings | undefined => {
    if (!hasOfflineDiceControls) return undefined;
    const fallbackShonben = savedDiceSettings?.shonbenRatePercent ?? DEFAULT_SHONBEN_RATE_PERCENT;
    return {
      rendererMode,
      shonbenRatePercent:
        rendererMode === "dice" && shonbenValidation.valid
          ? shonbenValidation.value
          : fallbackShonben,
    };
  };

  const handleSave = async () => {
    if (readOnly || busy || isSavingRef.current || !validation.valid || !isShonbenValid) return;
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const saved = await onSave(
        {
          handRates: validation.setting,
          vitaFrequency: showVitaControl ? vitaFrequency : "none",
        },
        buildNextDiceSettings(),
      );
      if (saved && isMountedRef.current) {
        onClose();
      }
    } catch {
      return;
    } finally {
      isSavingRef.current = false;
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={styles.sheet}>
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            showsVerticalScrollIndicator={false}
          >
            <ChinchiroSettingsEditor
              rateDraft={rateDraft}
              vitaFrequency={vitaFrequency}
              showVitaControl={showVitaControl}
              offlineDiceControls={
                hasOfflineDiceControls
                  ? {
                      rendererMode,
                      shonbenText,
                      onChangeRendererMode: setRendererMode,
                      onChangeShonbenText: setShonbenText,
                      onStepShonben: (delta) =>
                        setShonbenText((prev) => stepShonbenRateText(prev, delta)),
                    }
                  : undefined
              }
              readOnly={readOnly}
              timingMessage={timingMessage}
              activeRoundSummary={activeSummary}
              onChangeRateDraft={setRateDraft}
              onChangeVitaFrequency={setVitaFrequency}
              onResetDefault={handleResetDefault}
            />
          </ScrollView>

          <View style={styles.actions}>
            <Pressable
              testID="chinchiro-settings-cancel"
              disabled={isSubmitting}
              style={[styles.cancelButton, isSubmitting && styles.disabled]}
              onPress={onClose}
            >
              <Text style={styles.cancelText}>{readOnly ? "閉じる" : "キャンセル"}</Text>
            </Pressable>
            {!readOnly && (
              <Pressable
                testID="chinchiro-settings-save"
                disabled={isSubmitting || !isFormValid}
                style={[styles.saveButton, (isSubmitting || !isFormValid) && styles.disabled]}
                onPress={() => void handleSave()}
              >
                <Text style={styles.saveText}>{isSubmitting ? "保存中..." : "保存する"}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(6, 2, 5, 0.82)",
    justifyContent: "center",
    padding: 16,
  },
  sheet: {
    maxHeight: "90%",
    backgroundColor: CASINO_THEME.salonBg,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    padding: 14,
    gap: 12,
  },
  scrollContent: {
    paddingBottom: 4,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
  },
  cancelButton: {
    flex: 1,
    backgroundColor: CASINO_THEME.cardElevatedBg,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  cancelText: {
    color: CASINO_THEME.mutedText,
    fontSize: 14,
    fontWeight: "700",
  },
  saveButton: {
    flex: 1,
    backgroundColor: CASINO_THEME.goldPrimary,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  saveText: {
    color: CASINO_THEME.inkOnGold,
    fontSize: 14,
    fontWeight: "900",
  },
  disabled: {
    opacity: 0.45,
  },
});
