export type PositiveIntegerInputErrorCode =
  | "empty"
  | "invalid_format"
  | "out_of_min"
  | "out_of_max";

export type PositiveIntegerParseResult =
  | { readonly ok: true; readonly amount: number }
  | { readonly ok: false; readonly reason: PositiveIntegerInputErrorCode };

export interface PositiveIntegerBounds {
  readonly min: number;
  readonly max: number;
}

export function parsePositiveIntegerInput(
  raw: string,
  bounds: PositiveIntegerBounds,
): PositiveIntegerParseResult {
  const trimmed = raw.replace(/^[\s\u3000]+|[\s\u3000]+$/g, "");
  if (trimmed.length === 0) {
    return { ok: false, reason: "empty" };
  }

  const normalized = trimmed
    .replace(/[\uFF10-\uFF19]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\uFF0C/g, ",");

  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(normalized)) {
    return { ok: false, reason: "invalid_format" };
  }

  const digitsOnly = normalized.replace(/,/g, "");
  const trimmedDigits = digitsOnly.replace(/^0+/, "");
  if (trimmedDigits.length === 0) {
    return { ok: false, reason: "out_of_min" };
  }

  const maxDigits = String(bounds.max).length;
  if (trimmedDigits.length > maxDigits) {
    return { ok: false, reason: "out_of_max" };
  }

  const amount = Number(trimmedDigits);
  if (!Number.isSafeInteger(amount) || amount > bounds.max) {
    return { ok: false, reason: "out_of_max" };
  }
  if (amount < bounds.min) {
    return { ok: false, reason: "out_of_min" };
  }

  return { ok: true, amount };
}
