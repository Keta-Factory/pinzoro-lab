import {
  type PositiveIntegerInputErrorCode,
  type PositiveIntegerParseResult,
  parsePositiveIntegerInput,
} from "./positiveIntegerInput";

export const ADD_CHIPS_PRESET_OPTIONS = [500, 1000, 2000, 5000] as const;

export type AddChipsPresetOption = (typeof ADD_CHIPS_PRESET_OPTIONS)[number];

export const DEFAULT_ADD_CHIPS_AMOUNT = 1000;
export const MIN_ADD_CHIPS_AMOUNT = 1;
export const MAX_ADD_CHIPS_AMOUNT = 50_000;

export type AddChipsInputErrorCode = PositiveIntegerInputErrorCode;
export type AddChipsParseResult = PositiveIntegerParseResult;

export interface AddChipsControlState {
  readonly parsed: AddChipsParseResult;
  readonly confirmAmount: number | null;
  readonly selectedPresetAmount: AddChipsPresetOption | null;
  readonly errorMessage: string | null;
}

const MIN_ADD_CHIPS_LABEL = MIN_ADD_CHIPS_AMOUNT.toLocaleString("en-US");
const MAX_ADD_CHIPS_LABEL = MAX_ADD_CHIPS_AMOUNT.toLocaleString("en-US");

export const ADD_CHIPS_RANGE_LABEL = `${MIN_ADD_CHIPS_LABEL}〜${MAX_ADD_CHIPS_LABEL}`;

const ADD_CHIPS_ERROR_MESSAGES: Readonly<Record<AddChipsInputErrorCode, string>> = {
  empty: `追加チップ数を入力してください（${ADD_CHIPS_RANGE_LABEL}）`,
  invalid_format: "半角または全角の正の整数で入力してください",
  out_of_min: `${MIN_ADD_CHIPS_LABEL}以上の整数を入力してください`,
  out_of_max: `${MAX_ADD_CHIPS_LABEL}以下で入力してください`,
};

export function getAddChipsInputErrorMessage(reason: AddChipsInputErrorCode): string {
  return ADD_CHIPS_ERROR_MESSAGES[reason];
}

export function parseAddChipsInput(raw: string): AddChipsParseResult {
  return parsePositiveIntegerInput(raw, {
    min: MIN_ADD_CHIPS_AMOUNT,
    max: MAX_ADD_CHIPS_AMOUNT,
  });
}

export function evaluateAddChipsControlState(rawText: string): AddChipsControlState {
  const parsed = parseAddChipsInput(rawText);
  if (!parsed.ok) {
    return {
      parsed,
      confirmAmount: null,
      selectedPresetAmount: null,
      errorMessage: getAddChipsInputErrorMessage(parsed.reason),
    };
  }

  const selectedPresetAmount =
    ADD_CHIPS_PRESET_OPTIONS.find((option) => option === parsed.amount) ?? null;

  return {
    parsed,
    confirmAmount: parsed.amount,
    selectedPresetAmount,
    errorMessage: null,
  };
}
