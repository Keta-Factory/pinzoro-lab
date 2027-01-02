import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import {
  type ChinchiroRendererMode,
  validateShonbenRateText,
} from "@/domain/games/chinchiro/diceSettings";
import { formatRatePercent, getHandRateWarningLevel } from "@/domain/games/chinchiro/gameSettings";
import { CHINCHIRO_RATE_WARNING_META } from "@/domain/games/chinchiro/gameSettings.data";
import { ChinchiroRateSlider } from "@/features/session/ChinchiroRateSlider";

export interface OfflineDiceControlsProps {
  readonly rendererMode: ChinchiroRendererMode;
  readonly shonbenText: string;
  readonly readOnly?: boolean;
  readonly onChangeRendererMode: (mode: ChinchiroRendererMode) => void;
  readonly onChangeShonbenText: (text: string) => void;
  readonly onStepShonben: (delta: number) => void;
}

function RendererModePicker({
  rendererMode,
  readOnly,
  onChangeRendererMode,
}: {
  readonly rendererMode: ChinchiroRendererMode;
  readonly readOnly: boolean;
  readonly onChangeRendererMode: (mode: ChinchiroRendererMode) => void;
}) {
  const isDice = rendererMode === "dice";
  return (
    <View style={styles.block}>
      <Text style={styles.blockHeading}>チンチロの画面（オフライン専用）</Text>
      <View style={styles.modeRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: !isDice }}
          disabled={readOnly}
          onPress={() => onChangeRendererMode("slot")}
          style={[styles.modePill, !isDice && styles.modePillSelected, readOnly && styles.disabled]}
          testID="chinchiro-renderer-slot"
        >
          <Text style={[styles.modePillText, !isDice && styles.modePillTextSelected]}>
            スロット
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: isDice }}
          disabled={readOnly}
          onPress={() => onChangeRendererMode("dice")}
          style={[styles.modePill, isDice && styles.modePillSelected, readOnly && styles.disabled]}
          testID="chinchiro-renderer-dice"
        >
          <Text style={[styles.modePillText, isDice && styles.modePillTextSelected]}>
            サイコロ（丼）
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function ShonbenWarningBadge({
  shortLabel,
  accentColor,
  isDanger,
}: {
  readonly shortLabel: string | null;
  readonly accentColor: string;
  readonly isDanger: boolean;
}) {
  if (shortLabel === null) return null;
  return (
    <View
      style={[
        styles.warningPill,
        {
          backgroundColor: isDanger ? "#FF2A3C" : "rgba(14, 7, 11, 0.72)",
          borderColor: accentColor,
        },
      ]}
    >
      <Text style={[styles.warningPillText, { color: isDanger ? "#140305" : accentColor }]}>
        {shortLabel}
      </Text>
    </View>
  );
}

function ShonbenRateCard({
  shonbenText,
  readOnly,
  onChangeShonbenText,
  onStepShonben,
}: {
  readonly shonbenText: string;
  readonly readOnly: boolean;
  readonly onChangeShonbenText: (text: string) => void;
  readonly onStepShonben: (delta: number) => void;
}) {
  const shonbenValidation = validateShonbenRateText(shonbenText);
  const numericValue = shonbenValidation.valid ? shonbenValidation.value : null;
  const level = numericValue !== null ? getHandRateWarningLevel(numericValue) : "normal";
  const warning = CHINCHIRO_RATE_WARNING_META[level];
  const cardBorderColor = shonbenValidation.valid ? warning.borderColor : CASINO_THEME.rubyDanger;

  return (
    <View style={styles.block}>
      <Text style={styles.blockHeading}>ションベン確率（役確率の合計とは独立・0〜100%）</Text>
      <View
        style={[
          styles.rateCard,
          { backgroundColor: warning.surfaceBg, borderColor: cardBorderColor },
          warning.redGlow && styles.rowRedGlow,
        ]}
        testID="chinchiro-shonben-row"
      >
        <View style={styles.rateHeader}>
          <View style={styles.labelGroup}>
            <Text style={[styles.rateTitle, level !== "normal" && { color: warning.accentColor }]}>
              ションベン（丼からこぼれ）
            </Text>
            <Text style={styles.defaultHint}>
              既定 0% ・ こぼれなかった場合のみ上の役確率で抽選
            </Text>
          </View>
          <ShonbenWarningBadge
            accentColor={warning.accentColor}
            isDanger={warning.showDangerBanner}
            shortLabel={warning.shortLabel}
          />
        </View>

        <View style={styles.controlRow}>
          <View style={styles.sliderWrap}>
            <ChinchiroRateSlider
              accessibilityLabel="ションベンの発生確率"
              accentColor={warning.accentColor}
              disabled={readOnly}
              onChange={(value) => onChangeShonbenText(formatRatePercent(value))}
              redGlow={warning.redGlow}
              value={numericValue ?? 0}
            />
          </View>
          <View style={styles.numericGroup}>
            <Pressable
              accessibilityLabel="ションベンを1%下げる"
              disabled={readOnly}
              onPress={() => onStepShonben(-1)}
              style={[styles.stepButton, readOnly && styles.disabled]}
            >
              <Text style={styles.stepButtonText}>−</Text>
            </Pressable>
            <TextInput
              accessibilityLabel="ションベンの確率数値"
              editable={!readOnly}
              keyboardType="decimal-pad"
              maxLength={6}
              onChangeText={onChangeShonbenText}
              style={[
                styles.numericInput,
                !shonbenValidation.valid && styles.numericInputError,
                level !== "normal" && {
                  borderColor: warning.accentColor,
                  color: warning.accentColor,
                },
              ]}
              testID="chinchiro-shonben-input"
              value={shonbenText}
            />
            <Text style={styles.percentSuffix}>%</Text>
            <Pressable
              accessibilityLabel="ションベンを1%上げる"
              disabled={readOnly}
              onPress={() => onStepShonben(1)}
              style={[styles.stepButton, readOnly && styles.disabled]}
            >
              <Text style={styles.stepButtonText}>＋</Text>
            </Pressable>
          </View>
        </View>

        {!shonbenValidation.valid ? (
          <Text style={styles.errorText} testID="chinchiro-shonben-error">
            0〜100の数値（小数第2位まで）で入力してください。
          </Text>
        ) : null}
      </View>
      <Text style={styles.noteText}>
        サイコロ画面ではビタ押しは使わず、3つ同時に丼へ振ります（ションベンは即確定・1倍負け）。
      </Text>
    </View>
  );
}

export function OfflineChinchiroDiceControls({
  rendererMode,
  shonbenText,
  readOnly = false,
  onChangeRendererMode,
  onChangeShonbenText,
  onStepShonben,
}: OfflineDiceControlsProps) {
  return (
    <View style={styles.wrapper}>
      <RendererModePicker
        onChangeRendererMode={onChangeRendererMode}
        readOnly={readOnly}
        rendererMode={rendererMode}
      />
      {rendererMode === "dice" ? (
        <ShonbenRateCard
          onChangeShonbenText={onChangeShonbenText}
          onStepShonben={onStepShonben}
          readOnly={readOnly}
          shonbenText={shonbenText}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 12 },
  block: { gap: 8 },
  blockHeading: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 12,
    fontWeight: "800",
  },
  modeRow: {
    flexDirection: "row",
    gap: 8,
  },
  modePill: {
    flex: 1,
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 9,
    alignItems: "center",
  },
  modePillSelected: {
    backgroundColor: CASINO_THEME.goldPrimary,
    borderColor: "#FFF1C9",
  },
  modePillText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 12,
    fontWeight: "700",
  },
  modePillTextSelected: {
    color: CASINO_THEME.inkOnGold,
    fontWeight: "900",
  },
  rateCard: {
    borderRadius: 12,
    borderWidth: 1.5,
    padding: 10,
    gap: 6,
  },
  rowRedGlow: {
    shadowColor: "#FF172B",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.52,
    shadowRadius: 8,
    elevation: 4,
  },
  rateHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  labelGroup: { flex: 1, gap: 2 },
  rateTitle: {
    color: CASINO_THEME.ivoryText,
    fontSize: 13,
    fontWeight: "800",
  },
  defaultHint: {
    color: CASINO_THEME.mutedText,
    fontSize: 10,
  },
  warningPill: {
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  warningPillText: {
    fontSize: 10,
    fontWeight: "900",
  },
  controlRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sliderWrap: { flex: 1 },
  numericGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  stepButton: {
    width: 26,
    height: 28,
    borderRadius: 7,
    backgroundColor: CASINO_THEME.cardElevatedBg,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  stepButtonText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 14,
    fontWeight: "800",
  },
  numericInput: {
    width: 56,
    height: 28,
    backgroundColor: CASINO_THEME.cardDeepBg,
    color: CASINO_THEME.ivoryText,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingHorizontal: 6,
    paddingVertical: 2,
    textAlign: "right",
    fontSize: 13,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  numericInputError: {
    borderColor: CASINO_THEME.rubyDanger,
    color: CASINO_THEME.rubyDanger,
  },
  percentSuffix: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
    fontWeight: "700",
  },
  errorText: {
    color: CASINO_THEME.rubyDanger,
    fontSize: 11,
    fontWeight: "800",
  },
  noteText: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
    lineHeight: 16,
  },
  disabled: { opacity: 0.5 },
});
