import { describe, expect, it } from "vitest";
import {
  ADD_CHIPS_RANGE_LABEL,
  type AddChipsInputErrorCode,
  type AddChipsPresetOption,
  DEFAULT_ADD_CHIPS_AMOUNT,
  evaluateAddChipsControlState,
  getAddChipsInputErrorMessage,
  MAX_ADD_CHIPS_AMOUNT,
  MIN_ADD_CHIPS_AMOUNT,
  parseAddChipsInput,
} from "@/domain/chips/addChipsInput";

describe("addChipsInput", () => {
  it("有効な追加チップ入力（境界値・固定額・全角数字・カンマ区切り・先頭ゼロ）を正しくパースする", () => {
    const validCases: readonly (readonly [string, number])[] = [
      ["1", MIN_ADD_CHIPS_AMOUNT],
      ["500", 500],
      ["1000", DEFAULT_ADD_CHIPS_AMOUNT],
      ["1234", 1234],
      ["5000", 5000],
      ["50000", MAX_ADD_CHIPS_AMOUNT],
      ["１２３４", 1234],
      ["５０，０００", MAX_ADD_CHIPS_AMOUNT],
      ["\u3000５００\u3000", 500],
      ["1,234", 1234],
      ["50,000", MAX_ADD_CHIPS_AMOUNT],
      ["１,０００", 1000],
      ["0075", 75],
    ];

    for (const [raw, expected] of validCases) {
      expect(parseAddChipsInput(raw)).toEqual({ ok: true, amount: expected });
    }
  });

  it("空欄・0・小数・負数・文字・不正書式・上限超えをそれぞれ適切なエラーコードで弾く", () => {
    const invalidCases: readonly (readonly [string, AddChipsInputErrorCode])[] = [
      ["", "empty"],
      ["   ", "empty"],
      ["\u3000", "empty"],
      ["0", "out_of_min"],
      ["000", "out_of_min"],
      ["０", "out_of_min"],
      ["100.5", "invalid_format"],
      ["0.5", "invalid_format"],
      ["-100", "invalid_format"],
      ["-1", "invalid_format"],
      ["abc", "invalid_format"],
      ["12abc", "invalid_format"],
      ["+100", "invalid_format"],
      ["1e3", "invalid_format"],
      ["1,2,3", "invalid_format"],
      ["10,00", "invalid_format"],
      ["100,", "invalid_format"],
      [",100", "invalid_format"],
      ["10 0", "invalid_format"],
      ["50001", "out_of_max"],
      ["50,001", "out_of_max"],
      ["５０，００１", "out_of_max"],
      ["100000", "out_of_max"],
      ["999999999999999999999", "out_of_max"],
    ];

    for (const [raw, reason] of invalidCases) {
      expect(parseAddChipsInput(raw)).toEqual({ ok: false, reason });
    }
  });

  it("全てのエラーコードに対して空でなくBETを含まない案内メッセージを返す", () => {
    expect(ADD_CHIPS_RANGE_LABEL).toBe("1〜50,000");
    expect(getAddChipsInputErrorMessage("empty")).toContain("1〜50,000");
    expect(getAddChipsInputErrorMessage("out_of_max")).toContain("50,000");

    const reasons: readonly AddChipsInputErrorCode[] = [
      "empty",
      "invalid_format",
      "out_of_min",
      "out_of_max",
    ];
    for (const reason of reasons) {
      const message = getAddChipsInputErrorMessage(reason);
      expect(message.trim().length).toBeGreaterThan(0);
      expect(message).not.toContain("BET");
    }
  });

  it("任意額・固定額一致・不正値に応じて確定額とプリセット選択状態とエラーを正しく評価する", () => {
    const customState = evaluateAddChipsControlState("1234");
    expect(customState).toEqual({
      parsed: { ok: true, amount: 1234 },
      confirmAmount: 1234,
      selectedPresetAmount: null,
      errorMessage: null,
    });

    const maxState = evaluateAddChipsControlState("50,000");
    expect(maxState).toEqual({
      parsed: { ok: true, amount: 50_000 },
      confirmAmount: 50_000,
      selectedPresetAmount: null,
      errorMessage: null,
    });

    const presetCases: readonly (readonly [string, AddChipsPresetOption])[] = [
      ["500", 500],
      ["1,000", 1000],
      ["２０００", 2000],
      ["5000", 5000],
    ];
    for (const [raw, expected] of presetCases) {
      expect(evaluateAddChipsControlState(raw)).toEqual({
        parsed: { ok: true, amount: expected },
        confirmAmount: expected,
        selectedPresetAmount: expected,
        errorMessage: null,
      });
    }

    const invalidInputs = ["", "0", "100.5", "-100", "abc", "50001"];
    for (const invalid of invalidInputs) {
      const state = evaluateAddChipsControlState(invalid);
      expect(state.confirmAmount).toBeNull();
      expect(state.selectedPresetAmount).toBeNull();
      expect(state.errorMessage).not.toBeNull();
    }
  });
});
