import { useRef, useState } from "react";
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
import {
  ADD_CHIPS_PRESET_OPTIONS,
  ADD_CHIPS_RANGE_LABEL,
  DEFAULT_ADD_CHIPS_AMOUNT,
  evaluateAddChipsControlState,
} from "@/domain/chips/addChipsInput";

interface AddChipsParticipant {
  readonly id: string;
  readonly displayName: string;
  readonly currentChips: number;
  readonly addedChips: number;
}

interface AddChipsModalProps {
  readonly visible: boolean;
  readonly participants: readonly AddChipsParticipant[];
  readonly preferredTargetId?: string | null;
  readonly onAddChips: (participantId: string, amount: number) => void;
  readonly onClose: () => void;
}

export function AddChipsModal({
  visible,
  participants,
  preferredTargetId,
  onAddChips,
  onClose,
}: AddChipsModalProps) {
  const defaultTargetId =
    participants.find((p) => p.id === preferredTargetId)?.id ??
    participants.find((p) => p.currentChips <= 0)?.id ??
    participants[0]?.id ??
    "";
  const [prevVisible, setPrevVisible] = useState(visible);
  const [openSessionId, setOpenSessionId] = useState(0);
  const [selectedId, setSelectedId] = useState<string>("");
  const [inputText, setInputText] = useState<string>(() => String(DEFAULT_ADD_CHIPS_AMOUNT));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittedSessionIdRef = useRef<number | null>(null);

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setOpenSessionId((current) => current + 1);
      setSelectedId("");
      setInputText(String(DEFAULT_ADD_CHIPS_AMOUNT));
      setIsSubmitting(false);
    }
  }

  const activeId = participants.some((p) => p.id === selectedId) ? selectedId : defaultTargetId;
  const controlState = evaluateAddChipsControlState(inputText);
  const isLocked = !visible || isSubmitting;
  const confirmDisabled = isLocked || !activeId || controlState.confirmAmount === null;
  const confirmLabel =
    controlState.confirmAmount !== null
      ? `+${controlState.confirmAmount.toLocaleString("en-US")} 追加`
      : "チップを追加";

  const isSessionSubmitted = () => submittedSessionIdRef.current === openSessionId;

  const handleSelectPlayer = (participantId: string) => {
    if (isLocked || isSessionSubmitted()) return;
    setSelectedId(participantId);
  };

  const handleSelectPreset = (amount: number) => {
    if (isLocked || isSessionSubmitted()) return;
    setInputText(String(amount));
    Keyboard.dismiss();
  };

  const handleClose = () => {
    if (isLocked || isSessionSubmitted()) return;
    submittedSessionIdRef.current = openSessionId;
    setIsSubmitting(true);
    Keyboard.dismiss();
    try {
      onClose();
    } catch (error) {
      submittedSessionIdRef.current = null;
      setIsSubmitting(false);
      throw error;
    }
  };

  const handleConfirm = () => {
    if (confirmDisabled || isSessionSubmitted() || controlState.confirmAmount === null) {
      return;
    }
    submittedSessionIdRef.current = openSessionId;
    setIsSubmitting(true);
    Keyboard.dismiss();
    try {
      onAddChips(activeId, controlState.confirmAmount);
    } catch (error) {
      submittedSessionIdRef.current = null;
      setIsSubmitting(false);
      throw error;
    }
    onClose();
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
            <Text style={styles.title}>チップを追加（リバイ）</Text>

            <View style={styles.section}>
              <Text style={styles.label}>対象プレイヤー</Text>
              <View style={styles.playerList}>
                {participants.map((p) => {
                  const selected = p.id === activeId;
                  const isSpectating = p.currentChips <= 0;
                  return (
                    <Pressable
                      key={p.id}
                      disabled={isLocked}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: isLocked }}
                      onPress={() => handleSelectPlayer(p.id)}
                      style={({ pressed }) => [
                        styles.playerChip,
                        selected && styles.playerChipSelected,
                        pressed && !isLocked && styles.pressed,
                      ]}
                    >
                      <View style={styles.playerNameRow}>
                        <Text style={[styles.playerName, selected && styles.playerNameSelected]}>
                          {p.displayName}
                        </Text>
                        {isSpectating && <Text style={styles.spectatorTag}>観戦中</Text>}
                      </View>
                      <Text style={[styles.playerMeta, selected && styles.playerMetaSelected]}>
                        所持 {p.currentChips} / 追加済 {p.addedChips}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.section}>
              <Text style={styles.label}>追加チップ数</Text>
              <View style={styles.amountRow}>
                {ADD_CHIPS_PRESET_OPTIONS.map((amount) => {
                  const selected = controlState.selectedPresetAmount === amount;
                  return (
                    <Pressable
                      key={amount}
                      disabled={isLocked}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: isLocked }}
                      onPress={() => handleSelectPreset(amount)}
                      style={({ pressed }) => [
                        styles.amountPill,
                        selected && styles.amountPillSelected,
                        pressed && !isLocked && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.amountText, selected && styles.amountTextSelected]}>
                        +{amount}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.section}>
              <View style={styles.inputHeader}>
                <Text style={styles.label}>自由入力</Text>
                <Text style={styles.rangeHint}>{ADD_CHIPS_RANGE_LABEL}</Text>
              </View>
              <TextInput
                value={inputText}
                editable={!isLocked}
                onChangeText={setInputText}
                onSubmitEditing={() => Keyboard.dismiss()}
                keyboardType="number-pad"
                returnKeyType="done"
                maxLength={12}
                placeholder="金額を入力"
                placeholderTextColor={CASINO_THEME.dimText}
                accessibilityLabel="追加するチップ数を入力"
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
                disabled={isLocked}
                accessibilityRole="button"
                accessibilityState={{ disabled: isLocked }}
                style={({ pressed }) => [
                  styles.cancelButton,
                  pressed && !isLocked && styles.pressed,
                ]}
                onPress={handleClose}
              >
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.cancelText}>
                  キャンセル
                </Text>
              </Pressable>
              <Pressable
                disabled={confirmDisabled}
                accessibilityRole="button"
                accessibilityLabel="チップを追加"
                accessibilityHint={confirmLabel}
                accessibilityState={{ disabled: confirmDisabled }}
                style={({ pressed }) => [
                  styles.confirmButton,
                  confirmDisabled && styles.confirmButtonDisabled,
                  pressed && !confirmDisabled && styles.pressed,
                ]}
                onPress={handleConfirm}
              >
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.confirmText}>
                  {confirmLabel}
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
    backgroundColor: "#1E0F16",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(246, 211, 149, 0.45)",
    maxHeight: "90%",
    overflow: "hidden",
  },
  scrollContent: {
    padding: 18,
    gap: 14,
  },
  section: {
    gap: 8,
  },
  title: {
    color: "#FFF6E4",
    fontSize: 18,
    fontWeight: "800",
  },
  label: {
    color: "#C7B8B2",
    fontSize: 12,
    fontWeight: "700",
  },
  playerList: {
    gap: 8,
  },
  playerChip: {
    backgroundColor: "#14090E",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(247, 222, 198, 0.14)",
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  playerChipSelected: {
    borderColor: "#F6D395",
    backgroundColor: "#381120",
  },
  playerNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  spectatorTag: {
    backgroundColor: "rgba(156, 163, 175, 0.2)",
    color: "#D1D5DB",
    fontSize: 10,
    fontWeight: "800",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  playerName: {
    color: "#FFF6E4",
    fontSize: 14,
    fontWeight: "700",
  },
  playerNameSelected: {
    color: "#FFE6AE",
  },
  playerMeta: {
    color: "#C7B8B2",
    fontSize: 11,
  },
  playerMetaSelected: {
    color: "#FFF6E4",
  },
  amountRow: {
    flexDirection: "row",
    gap: 8,
  },
  amountPill: {
    flex: 1,
    backgroundColor: "#14090E",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(247, 222, 198, 0.14)",
    paddingVertical: 10,
    alignItems: "center",
  },
  amountPillSelected: {
    backgroundColor: "#F6D395",
    borderColor: "#FFF1C9",
  },
  amountText: {
    color: "#FFF6E4",
    fontSize: 13,
    fontWeight: "800",
  },
  amountTextSelected: {
    color: "#1D1206",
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
    backgroundColor: "#28141D",
    borderWidth: 1,
    borderColor: "rgba(247, 222, 198, 0.16)",
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelText: {
    color: "#C7B8B2",
    fontSize: 14,
    fontWeight: "700",
  },
  confirmButton: {
    flex: 1,
    backgroundColor: "#F6D395",
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmButtonDisabled: {
    opacity: 0.45,
  },
  confirmText: {
    color: "#1D1206",
    fontSize: 14,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  pressed: {
    opacity: 0.82,
  },
});
