import { BET_AMOUNTS, type BetAmountOption } from "./betMotion.data";
import { parsePositiveIntegerInput } from "./positiveIntegerInput";

export const MIN_CUSTOM_BET_AMOUNT = 1;
export const MAX_CUSTOM_BET_AMOUNT = 1_000_000;

export type CustomBetInputErrorCode =
  | "empty"
  | "invalid_format"
  | "out_of_min"
  | "out_of_max"
  | "exceeds_balance";

export type CustomBetParseResult =
  | { readonly ok: true; readonly amount: number }
  | { readonly ok: false; readonly reason: CustomBetInputErrorCode };

export interface CustomBetControlState {
  readonly parsed: CustomBetParseResult;
  readonly confirmAmount: number | null;
  readonly effectiveAmount: number;
  readonly selectedPresetAmount: BetAmountOption | null;
  readonly canApplyToStage: boolean;
  readonly errorMessage: string | null;
}

const MIN_CUSTOM_BET_LABEL = MIN_CUSTOM_BET_AMOUNT.toLocaleString("en-US");
const MAX_CUSTOM_BET_LABEL = MAX_CUSTOM_BET_AMOUNT.toLocaleString("en-US");

export const CUSTOM_BET_RANGE_LABEL = `${MIN_CUSTOM_BET_LABEL}〜${MAX_CUSTOM_BET_LABEL}`;

const CUSTOM_BET_ERROR_MESSAGES: Readonly<Record<CustomBetInputErrorCode, string>> = {
  empty: `BET額を入力してください（${CUSTOM_BET_RANGE_LABEL}）`,
  invalid_format: "半角または全角の整数で入力してください",
  out_of_min: `${MIN_CUSTOM_BET_LABEL}以上の整数を入力してください`,
  out_of_max: `${MAX_CUSTOM_BET_LABEL}以下で入力してください`,
  exceeds_balance: "所持チップを超えたBETはできません",
};

export function getCustomBetInputErrorMessage(reason: CustomBetInputErrorCode): string {
  return CUSTOM_BET_ERROR_MESSAGES[reason];
}

export function parseCustomBetInput(raw: string): CustomBetParseResult {
  return parsePositiveIntegerInput(raw, {
    min: MIN_CUSTOM_BET_AMOUNT,
    max: MAX_CUSTOM_BET_AMOUNT,
  });
}

export function evaluateCustomBetControlState(
  rawText: string,
  stageAmount: number,
  maxBalance?: number,
): CustomBetControlState {
  const parsed = parseCustomBetInput(rawText);
  if (!parsed.ok) {
    return {
      parsed,
      confirmAmount: null,
      effectiveAmount: stageAmount,
      selectedPresetAmount: null,
      canApplyToStage: false,
      errorMessage: getCustomBetInputErrorMessage(parsed.reason),
    };
  }

  const selectedPresetAmount = BET_AMOUNTS.find((option) => option === parsed.amount) ?? null;

  if (maxBalance !== undefined && (maxBalance <= 0 || parsed.amount > maxBalance)) {
    return {
      parsed: { ok: false, reason: "exceeds_balance" },
      confirmAmount: null,
      effectiveAmount: parsed.amount,
      selectedPresetAmount,
      canApplyToStage: false,
      errorMessage:
        maxBalance > 0
          ? `所持チップ（${maxBalance.toLocaleString("en-US")}）以下で入力してください`
          : "所持チップがないためBETできません",
    };
  }

  return {
    parsed,
    confirmAmount: parsed.amount,
    effectiveAmount: parsed.amount,
    selectedPresetAmount,
    canApplyToStage: parsed.amount !== stageAmount,
    errorMessage: null,
  };
}
