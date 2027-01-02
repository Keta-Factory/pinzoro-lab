import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { CASINO_THEME } from "@/components/casino/theme.data";
import {
  type ChinchiroRateDraft,
  formatRatePercent,
  getHandRateWarningLevel,
  getMaxDraftWarningLevel,
  stepRateDraftField,
  updateRateDraftField,
  validateRateDraft,
} from "@/domain/games/chinchiro/gameSettings";
import {
  CHINCHIRO_RATE_KEYS,
  CHINCHIRO_RATE_META,
  CHINCHIRO_RATE_WARNING_META,
  type ChinchiroRateKey,
  VITA_FREQUENCY_META,
  VITA_FREQUENCY_PRESETS,
  type VitaFrequencyPreset,
} from "@/domain/games/chinchiro/gameSettings.data";
import { ChinchiroDangerBanner } from "@/features/session/ChinchiroDangerBanner";
import { ChinchiroRateSlider } from "@/features/session/ChinchiroRateSlider";
import {
  OfflineChinchiroDiceControls,
  type OfflineDiceControlsProps,
} from "@/features/session/OfflineChinchiroDiceControls";

interface ChinchiroSettingsEditorProps {
  readonly rateDraft: ChinchiroRateDraft;
  readonly vitaFrequency: VitaFrequencyPreset;
  readonly showVitaControl: boolean;
  readonly offlineDiceControls?: Omit<OfflineDiceControlsProps, "readOnly">;
  readonly readOnly?: boolean;
  readonly timingMessage?: string;
  readonly activeRoundSummary?: string | null;
  readonly onChangeRateDraft: (next: ChinchiroRateDraft) => void;
  readonly onChangeVitaFrequency: (next: VitaFrequencyPreset) => void;
  readonly onResetDefault: () => void;
}

function HandRateControlRow({
  rateKey,
  textValue,
  numericValue,
  isInvalid,
  isDefault,
  readOnly,
  onChangeText,
  onSliderChange,
  onStep,
}: {
  readonly rateKey: ChinchiroRateKey;
  readonly textValue: string;
  readonly numericValue: number | null;
  readonly isInvalid: boolean;
  readonly isDefault: boolean;
  readonly readOnly: boolean;
  readonly onChangeText: (text: string) => void;
  readonly onSliderChange: (value: number) => void;
  readonly onStep: (delta: number) => void;
}) {
  const meta = CHINCHIRO_RATE_META[rateKey];
  const level = numericValue !== null ? getHandRateWarningLevel(numericValue) : "normal";
  const warning = CHINCHIRO_RATE_WARNING_META[level];
  const isDangerRow = warning.showDangerBanner;

  return (
    <View
      testID={`chinchiro-rate-row-${rateKey}`}
      style={[
        styles.rateRowCard,
        {
          backgroundColor: warning.surfaceBg,
          borderColor: isInvalid ? CASINO_THEME.rubyDanger : warning.borderColor,
        },
        warning.redGlow && styles.rowRedGlow,
      ]}
    >
      <View style={styles.rateRowHeader}>
        <View style={styles.rateLabelGroup}>
          <Text style={[styles.rateTitle, level !== "normal" && { color: warning.accentColor }]}>
            {meta.label}
          </Text>
          <Text style={styles.rateDefaultHint}>
            {isDefault
              ? `既定 ${meta.defaultFractionLabel}（約${meta.defaultDisplayPercent}%）`
              : `既定 ${meta.defaultFractionLabel}`}
          </Text>
        </View>
        {warning.shortLabel !== null && (
          <View
            style={[
              styles.rowWarningPill,
              {
                backgroundColor: isDangerRow ? "#FF2A3C" : "rgba(14, 7, 11, 0.72)",
                borderColor: warning.accentColor,
              },
            ]}
          >
            <Text
              style={[
                styles.rowWarningPillText,
                { color: isDangerRow ? "#140305" : warning.accentColor },
              ]}
            >
              {warning.shortLabel}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.controlRow}>
        <View style={styles.sliderWrap}>
          <ChinchiroRateSlider
            value={numericValue ?? 0}
            accentColor={warning.accentColor}
            redGlow={warning.redGlow}
            disabled={readOnly}
            accessibilityLabel={`${meta.label} の出現確率`}
            onChange={onSliderChange}
          />
        </View>
        <View style={styles.numericGroup}>
          <Pressable
            disabled={readOnly}
            accessibilityLabel={`${meta.shortLabel} を1%下げる`}
            onPress={() => onStep(-1)}
            style={[styles.stepButton, readOnly && styles.disabled]}
          >
            <Text style={styles.stepButtonText}>−</Text>
          </Pressable>
          <TextInput
            testID={`chinchiro-rate-input-${rateKey}`}
            editable={!readOnly}
            value={textValue}
            onChangeText={onChangeText}
            keyboardType="decimal-pad"
            maxLength={6}
            accessibilityLabel={`${meta.shortLabel} の確率数値`}
            style={[
              styles.numericInput,
              isInvalid && styles.numericInputError,
              level !== "normal" && {
                borderColor: warning.accentColor,
                color: warning.accentColor,
              },
            ]}
          />
          <Text style={styles.percentSuffix}>%</Text>
          <Pressable
            disabled={readOnly}
            accessibilityLabel={`${meta.shortLabel} を1%上げる`}
            onPress={() => onStep(1)}
            style={[styles.stepButton, readOnly && styles.disabled]}
          >
            <Text style={styles.stepButtonText}>＋</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function SettingsHeader({
  maxWarning,
  readOnly,
  onResetDefault,
}: {
  readonly maxWarning: (typeof CHINCHIRO_RATE_WARNING_META)[keyof typeof CHINCHIRO_RATE_WARNING_META];
  readonly readOnly: boolean;
  readonly onResetDefault: () => void;
}) {
  return (
    <View style={styles.headerRow}>
      <View style={styles.headerTitleGroup}>
        <Text style={styles.title}>チンチロ対局設定</Text>
        {maxWarning.shortLabel !== null && (
          <View
            style={[
              styles.headerBadge,
              {
                backgroundColor: maxWarning.showDangerBanner ? "#FF2A3C" : "rgba(14, 7, 11, 0.78)",
                borderColor: maxWarning.accentColor,
              },
            ]}
          >
            <Text
              style={[
                styles.headerBadgeText,
                { color: maxWarning.showDangerBanner ? "#140305" : maxWarning.accentColor },
              ]}
            >
              {maxWarning.shortLabel}
            </Text>
          </View>
        )}
      </View>
      {!readOnly && (
        <Pressable
          testID="chinchiro-settings-reset"
          onPress={onResetDefault}
          style={styles.resetButton}
        >
          <Text style={styles.resetButtonText}>デフォルトに戻す</Text>
        </Pressable>
      )}
    </View>
  );
}

function RateDistributionSummary({
  validation,
  isDefault,
}: {
  readonly validation: ReturnType<typeof validateRateDraft>;
  readonly isDefault: boolean;
}) {
  const errorMessage =
    !validation.valid && validation.reason === "TOTAL_EXCEEDS_100"
      ? `合計が100%を超えています（現在 ${formatRatePercent(validation.totalPercent)}%）。合計100%以下になるよう調整してください。`
      : "0〜100の数値（小数第2位まで）で入力してください。";

  return (
    <View style={[styles.summaryBox, !validation.valid && styles.summaryBoxError]}>
      <View style={styles.summaryTopRow}>
        <Text style={styles.summaryLabel}>特別4役 合計</Text>
        <Text
          testID="chinchiro-rate-total"
          style={[styles.summaryValue, !validation.valid && styles.summaryValueError]}
        >
          {formatRatePercent(validation.totalPercent)}% / 100%
        </Text>
      </View>
      {validation.valid ? (
        <Text style={styles.summarySubText}>
          {isDefault
            ? "既定（216通り等確率・丸めなし） ／ 通常役 90/216 ・ 目なし 108/216"
            : `残り ${formatRatePercent(validation.remainingPercent)}% → 通常役 ${formatRatePercent(validation.pointPercent)}% ・ 目なし ${formatRatePercent(validation.menashiPercent)}%（90:108配分）`}
        </Text>
      ) : (
        <Text testID="chinchiro-rate-error" style={styles.errorText}>
          {errorMessage}
        </Text>
      )}
    </View>
  );
}

function VitaFrequencySection({
  vitaFrequency,
  showVitaControl,
  readOnly,
  onChangeVitaFrequency,
}: {
  readonly vitaFrequency: VitaFrequencyPreset;
  readonly showVitaControl: boolean;
  readonly readOnly: boolean;
  readonly onChangeVitaFrequency: (preset: VitaFrequencyPreset) => void;
}) {
  const vitaMeta = VITA_FREQUENCY_META[vitaFrequency];
  return (
    <View style={styles.block}>
      <Text style={styles.blockHeading}>ビタ押し頻度</Text>
      {showVitaControl ? (
        <>
          <View style={styles.vitaRow}>
            {VITA_FREQUENCY_PRESETS.map((preset) => {
              const selected = vitaFrequency === preset;
              return (
                <Pressable
                  key={preset}
                  testID={`chinchiro-vita-${preset}`}
                  disabled={readOnly}
                  onPress={() => onChangeVitaFrequency(preset)}
                  style={[
                    styles.vitaPill,
                    selected && styles.vitaPillSelected,
                    readOnly && styles.disabled,
                  ]}
                >
                  <Text style={[styles.vitaPillText, selected && styles.vitaPillTextSelected]}>
                    {VITA_FREQUENCY_META[preset].label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.vitaDescription}>{vitaMeta.description}</Text>
        </>
      ) : (
        <View style={styles.onlineVitaBox}>
          <Text style={styles.onlineVitaText}>
            オンライン対局では公平性のためビタ押しは常に無効（0%）です
          </Text>
        </View>
      )}
    </View>
  );
}

export function ChinchiroSettingsEditor({
  rateDraft,
  vitaFrequency,
  showVitaControl,
  offlineDiceControls,
  readOnly = false,
  timingMessage,
  activeRoundSummary,
  onChangeRateDraft,
  onChangeVitaFrequency,
  onResetDefault,
}: ChinchiroSettingsEditorProps) {
  const validation = validateRateDraft(rateDraft);
  const maxWarningLevel = getMaxDraftWarningLevel(validation.numericValues);
  const maxWarning = CHINCHIRO_RATE_WARNING_META[maxWarningLevel];
  const invalidKeySet = new Set(validation.valid ? [] : validation.invalidKeys);
  const isDiceRenderer = offlineDiceControls?.rendererMode === "dice";

  return (
    <View
      style={[
        styles.container,
        maxWarningLevel !== "normal" && {
          borderColor: maxWarning.borderColor,
        },
        maxWarning.redGlow && styles.containerRedGlow,
      ]}
    >
      <SettingsHeader maxWarning={maxWarning} readOnly={readOnly} onResetDefault={onResetDefault} />

      {maxWarning.showDangerBanner && <ChinchiroDangerBanner />}

      {timingMessage && (
        <View style={styles.timingBox}>
          <Text style={styles.timingText}>{timingMessage}</Text>
        </View>
      )}

      {activeRoundSummary && (
        <View style={styles.activeSummaryBox}>
          <Text style={styles.activeSummaryText}>{activeRoundSummary}</Text>
        </View>
      )}

      {readOnly && (
        <View style={styles.readOnlyBox}>
          <Text style={styles.readOnlyText}>
            閲覧専用：オンラインルームの役確率はホストのみ変更できます
          </Text>
        </View>
      )}

      <View style={styles.block}>
        <Text style={styles.blockHeading}>
          {isDiceRenderer
            ? "丼内に収まった時の特別役確率（各0〜100%）"
            : "1投ごとの特別役確率（ビタ前・各0〜100%）"}
        </Text>
        <View style={styles.rowsList}>
          {CHINCHIRO_RATE_KEYS.map((key) => (
            <HandRateControlRow
              key={key}
              rateKey={key}
              textValue={rateDraft.texts[key]}
              numericValue={validation.numericValues[key]}
              isInvalid={invalidKeySet.has(key)}
              isDefault={rateDraft.isDefault}
              readOnly={readOnly}
              onChangeText={(text) => onChangeRateDraft(updateRateDraftField(rateDraft, key, text))}
              onSliderChange={(value) =>
                onChangeRateDraft(updateRateDraftField(rateDraft, key, formatRatePercent(value)))
              }
              onStep={(delta) => onChangeRateDraft(stepRateDraftField(rateDraft, key, delta))}
            />
          ))}
        </View>

        <RateDistributionSummary validation={validation} isDefault={rateDraft.isDefault} />
      </View>

      {offlineDiceControls && (
        <OfflineChinchiroDiceControls {...offlineDiceControls} readOnly={readOnly} />
      )}

      {!isDiceRenderer && (
        <VitaFrequencySection
          vitaFrequency={vitaFrequency}
          showVitaControl={showVitaControl}
          readOnly={readOnly}
          onChangeVitaFrequency={onChangeVitaFrequency}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: CASINO_THEME.cardBg,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: CASINO_THEME.goldBorder,
    padding: 14,
    gap: 12,
  },
  containerRedGlow: {
    shadowColor: "#FF172B",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.55,
    shadowRadius: 12,
    elevation: 6,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  headerTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    flex: 1,
  },
  title: {
    color: CASINO_THEME.ivoryText,
    fontSize: 15,
    fontWeight: "800",
  },
  headerBadge: {
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  headerBadgeText: {
    fontSize: 10,
    fontWeight: "900",
  },
  resetButton: {
    backgroundColor: CASINO_THEME.wineSurface,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  resetButtonText: {
    color: CASINO_THEME.goldWarmText,
    fontSize: 11,
    fontWeight: "800",
  },
  timingBox: {
    backgroundColor: "rgba(246, 211, 149, 0.10)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.goldBorder,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  timingText: {
    color: CASINO_THEME.goldWarmText,
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 16,
  },
  activeSummaryBox: {
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  activeSummaryText: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
    lineHeight: 16,
  },
  readOnlyBox: {
    backgroundColor: "#1F2937",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#4B5563",
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  readOnlyText: {
    color: "#E5E7EB",
    fontSize: 11,
    fontWeight: "700",
  },
  block: {
    gap: 8,
  },
  blockHeading: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 12,
    fontWeight: "800",
  },
  rowsList: {
    gap: 8,
  },
  rateRowCard: {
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
  rateRowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rateLabelGroup: {
    flex: 1,
    gap: 2,
  },
  rateTitle: {
    color: CASINO_THEME.ivoryText,
    fontSize: 13,
    fontWeight: "800",
  },
  rateDefaultHint: {
    color: CASINO_THEME.mutedText,
    fontSize: 10,
  },
  rowWarningPill: {
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  rowWarningPillText: {
    fontSize: 10,
    fontWeight: "900",
  },
  controlRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sliderWrap: {
    flex: 1,
  },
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
  summaryBox: {
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    padding: 10,
    gap: 4,
  },
  summaryBoxError: {
    borderColor: CASINO_THEME.rubyDanger,
    backgroundColor: "rgba(255, 98, 117, 0.12)",
  },
  summaryTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  summaryLabel: {
    color: CASINO_THEME.ivoryText,
    fontSize: 12,
    fontWeight: "700",
  },
  summaryValue: {
    color: CASINO_THEME.goldPrimary,
    fontSize: 13,
    fontWeight: "900",
    fontVariant: ["tabular-nums"],
  },
  summaryValueError: {
    color: CASINO_THEME.rubyDanger,
  },
  summarySubText: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
    lineHeight: 16,
  },
  errorText: {
    color: CASINO_THEME.rubyDanger,
    fontSize: 11,
    fontWeight: "800",
    lineHeight: 16,
  },
  vitaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  vitaPill: {
    flexGrow: 1,
    minWidth: 58,
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 8,
    paddingHorizontal: 8,
    alignItems: "center",
  },
  vitaPillSelected: {
    backgroundColor: CASINO_THEME.goldPrimary,
    borderColor: "#FFF1C9",
  },
  vitaPillText: {
    color: CASINO_THEME.ivoryText,
    fontSize: 12,
    fontWeight: "700",
  },
  vitaPillTextSelected: {
    color: CASINO_THEME.inkOnGold,
    fontWeight: "900",
  },
  vitaDescription: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
    lineHeight: 16,
  },
  onlineVitaBox: {
    backgroundColor: CASINO_THEME.cardDeepBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CASINO_THEME.subtleBorder,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  onlineVitaText: {
    color: CASINO_THEME.mutedText,
    fontSize: 11,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.5,
  },
});
