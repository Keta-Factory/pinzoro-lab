import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import { BET_AMOUNTS } from "@/domain/chips/betMotion.data";
import {
  CUSTOM_BET_RANGE_LABEL,
  evaluateCustomBetControlState,
} from "@/domain/chips/customBetInput";

interface EditConfirmedBetModalProps {
  readonly visible: boolean;
  readonly targetKey: string | null;
  readonly childName: string;
  readonly currentBet: number;
  readonly currentChips: number;
  readonly onSave: (amount: number) => void;
  readonly onClose: () => void;
}

interface ModalDisplaySnapshot {
  readonly childName: string;
  readonly currentBet: number;
  readonly currentChips: number;
}

function isSameModalSnapshot(a: ModalDisplaySnapshot, b: ModalDisplaySnapshot): boolean {
  return (
    a.childName === b.childName &&
    a.currentBet === b.currentBet &&
    a.currentChips === b.currentChips
  );
}

function PresetAmountGrid({
  effectiveChips,
  selectedPresetAmount,
  isSubmitting,
  onSelectPreset,
}: {
  readonly effectiveChips: number;
  readonly selectedPresetAmount: number | null;
  readonly isSubmitting: boolean;
  readonly onSelectPreset: (value: number) => void;
}) {
  return (
    <View style={styles.presetGrid}>
      {BET_AMOUNTS.map((value) => {
        const disabled = isSubmitting || effectiveChips <= 0 || value > effectiveChips;
        const selected = !disabled && selectedPresetAmount === value;
        return (
          <Pressable
            key={value}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            onPress={() => onSelectPreset(value)}
            style={({ pressed }) => [
              styles.presetButton,
              selected && styles.presetButtonSelected,
              disabled && styles.presetButtonDisabled,
              pressed && !disabled && styles.pressed,
            ]}
          >
            <Text
              style={[
                styles.presetButtonText,
                selected && styles.presetButtonTextSelected,
                disabled && styles.presetButtonTextDisabled,
              ]}
            >
              {value.toLocaleString("en-US")}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function EditConfirmedBetModal({
  visible,
  targetKey,
  childName,
  currentBet,
  currentChips,
  onSave,
  onClose,
}: EditConfirmedBetModalProps) {
  const [prevSessionKey, setPrevSessionKey] = useState<string | null>(() =>
    visible ? targetKey : null,
  );
  const [displaySnapshot, setDisplaySnapshot] = useState<ModalDisplaySnapshot>(() => ({
    childName,
    currentBet,
    currentChips,
  }));
  const [inputText, setInputText] = useState<string>(() => String(currentBet));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittedSessionKeyRef = useRef<string | null>(null);

  const activeSessionKey = visible ? targetKey : null;
  const incomingSnapshot: ModalDisplaySnapshot = { childName, currentBet, currentChips };
  if (activeSessionKey !== prevSessionKey) {
    setPrevSessionKey(activeSessionKey);
    if (visible && targetKey !== null) {
      setDisplaySnapshot(incomingSnapshot);
      setInputText(String(currentBet));
      setIsSubmitting(false);
    }
  } else if (visible && !isSameModalSnapshot(displaySnapshot, incomingSnapshot)) {
    setDisplaySnapshot(incomingSnapshot);
  }

  useEffect(() => {
    if (submittedSessionKeyRef.current !== activeSessionKey) {
      submittedSessionKeyRef.current = null;
    }
  }, [activeSessionKey]);

  const effective = visible ? incomingSnapshot : displaySnapshot;
  const controlState = evaluateCustomBetControlState(
    inputText,
    effective.currentBet,
    effective.currentChips,
  );
  const isLocked = !visible || activeSessionKey === null || isSubmitting;
  const saveDisabled =
    isLocked ||
    controlState.confirmAmount === null ||
    controlState.confirmAmount === effective.currentBet;
  const saveLabel =
    controlState.confirmAmount !== null
      ? `${controlState.confirmAmount.toLocaleString("en-US")} に訂正`
      : "BETを訂正";

  const handleClose = () => {
    if (activeSessionKey === null || submittedSessionKeyRef.current === activeSessionKey) return;
    submittedSessionKeyRef.current = activeSessionKey;
    setIsSubmitting(true);
    Keyboard.dismiss();
    onClose();
  };

  const handleSelectPreset = (value: number) => {
    if (
      isLocked ||
      submittedSessionKeyRef.current === activeSessionKey ||
      effective.currentChips <= 0 ||
      value > effective.currentChips
    ) {
      return;
    }
    setInputText(String(value));
    Keyboard.dismiss();
  };

  const handleSave = () => {
    if (
      saveDisabled ||
      submittedSessionKeyRef.current === activeSessionKey ||
      controlState.confirmAmount === null
    ) {
      return;
    }
    submittedSessionKeyRef.current = activeSessionKey;
    setIsSubmitting(true);
    Keyboard.dismiss();
    onSave(controlState.confirmAmount);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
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
            <View style={styles.header}>
              <Text style={styles.title}>確定済みBETを訂正</Text>
              <View style={styles.playerInfoCard}>
                <Text style={styles.playerInfoText}>
                  {effective.childName} ・ 所持 {effective.currentChips.toLocaleString("en-US")}{" "}
                  CHIPS ・ 現在 BET {effective.currentBet.toLocaleString("en-US")}
                </Text>
              </View>
              <Text style={styles.reassuranceText}>
                他の子のBET・現在の手番・残高は変わりません
              </Text>
            </View>

            <View style={styles.section}>
              <Text style={styles.label}>プリセット金額</Text>
              <PresetAmountGrid
                effectiveChips={effective.currentChips}
                selectedPresetAmount={controlState.selectedPresetAmount}
                isSubmitting={isSubmitting}
                onSelectPreset={handleSelectPreset}
              />
            </View>

            <View style={styles.section}>
              <View style={styles.inputHeader}>
                <Text style={styles.label}>自由入力 BET</Text>
                <Text style={styles.rangeHint}>{CUSTOM_BET_RANGE_LABEL}</Text>
              </View>
              <TextInput
                value={inputText}
                editable={!isSubmitting}
                onChangeText={setInputText}
                onSubmitEditing={() => Keyboard.dismiss()}
                keyboardType="number-pad"
                returnKeyType="done"
                maxLength={12}
                placeholder="金額を入力"
                placeholderTextColor={CASINO_THEME.dimText}
                accessibilityLabel="訂正後のBET額を入力"
                style={[styles.input, controlState.errorMessage !== null && styles.inputError]}
              />
              {controlState.errorMessage !== null && (
                <Text
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                  style={styles.errorText}
                >
                  {controlState.errorMessage}
                </Text>
              )}
            </View>

            <View style={styles.actions}>
              <Pressable
                disabled={isSubmitting}
                accessibilityRole="button"
                accessibilityState={{ disabled: isSubmitting }}
                onPress={handleClose}
                style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}
              >
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.cancelText}>
                  キャンセル
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="確定済みBETを訂正保存"
                accessibilityHint={saveLabel}
                accessibilityState={{ disabled: saveDisabled }}
                disabled={saveDisabled}
                onPress={handleSave}
                style={({ pressed }) => [
                  styles.saveButton,
                  saveDisabled && styles.saveButtonDisabled,
                  pressed && !saveDisabled && styles.pressed,
                ]}
              >
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.saveText}>
                  {saveLabel}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(6, 2, 5, 0.78)",
    justifyContent: "center",
    padding: 20,
  },
  sheet: {
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    maxHeight: "90%",
    overflow: "hidden",
  },
  scrollContent: {
    padding: 18,
    gap: 14,
  },
  header: {
    gap: 8,
  },
  title: {
    color: CASINO_THEME.ivoryText,
    fontSize: 18,
    fontWeight: "800",
  },
  playerInfoCard: {
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  playerInfoText: {
    color: CASINO_THEME.goldWarmText,
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  reassuranceText: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
    fontWeight: "600",
  },
  section: {
    gap: 8,
  },
  label: {
    color: CASINO_THEME.mutedText,
    fontSize: 12,
    fontWeight: "700",
  },
  presetGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  presetButton: {
    minWidth: 68,
    flexGrow: 1,
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 10,
    paddingHorizontal: 10,
    alignItems: "center",
  },
  presetButtonSelected: {
    backgroundColor: CASINO_THEME.goldPrimary,
    borderColor: CASINO_THEME.goldWarmText,
  },
  presetButtonDisabled: {
    opacity: 0.35,
  },
  presetButtonText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 13,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  presetButtonTextSelected: {
    color: CASINO_THEME.inkOnGold,
  },
  presetButtonTextDisabled: {
    color: CASINO_THEME.dimText,
  },
  inputHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  rangeHint: {
    color: CASINO_THEME.dimText,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  input: {
    minHeight: 44,
    backgroundColor: CASINO_THEME.cardDeepBg,
    color: CASINO_THEME.ivoryText,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  inputError: {
    borderColor: CASINO_THEME.rubyDanger,
  },
  errorText: {
    color: CASINO_THEME.rubyDanger,
    fontSize: 11,
    fontWeight: "600",
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  cancelButton: {
    flex: 1,
    backgroundColor: CASINO_THEME.cardElevatedBg,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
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
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  saveButtonDisabled: {
    opacity: 0.45,
  },
  saveText: {
    color: CASINO_THEME.inkOnGold,
    fontSize: 14,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  pressed: {
    opacity: 0.82,
  },
});
