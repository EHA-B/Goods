import type { ChangeEvent } from "react";

export type NumberLike = number | string | null | undefined;

/**
 * Formats numeric values for display using Western digits and thousands separators.
 * Keep identifiers, invoice numbers, barcodes, phone numbers and editable input values unformatted.
 */
export function formatNumber(
  value: NumberLike,
  options: Intl.NumberFormatOptions = {},
): string {
  if (value === null || value === undefined || value === "") return "0";

  const numeric =
    typeof value === "number"
      ? value
      : Number(String(value).replace(/,/g, "").trim());

  if (!Number.isFinite(numeric)) return String(value);

  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 10,
    ...options,
  }).format(numeric);
}

export function formatAmount(value: NumberLike): string {
  return formatNumber(value, { maximumFractionDigits: 2 });
}

export function formatFixedAmount(value: NumberLike): string {
  return formatNumber(value, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatPercent(value: NumberLike): string {
  return `${formatNumber(value, { maximumFractionDigits: 2 })}%`;
}

const ARABIC_DIGIT_MAP: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
  "٫": ".",
};

export function normalizeArabicDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹٫]/g, (ch) => ARABIC_DIGIT_MAP[ch] ?? ch);
}

/**
 * Strips thousands commas and invalid characters from a numeric input string,
 * preserving at most one leading '-' (when allowed) and one decimal point '.'.
 */
export function sanitizeNumericInput(
  raw: string,
  allowNegative = true,
): string {
  const normalized = normalizeArabicDigits(raw).replace(/,/g, "");
  let result = "";
  let hasDot = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch >= "0" && ch <= "9") {
      result += ch;
    } else if (ch === "." && !hasDot) {
      hasDot = true;
      result += ch;
    } else if (ch === "-" && allowNegative && result.length === 0) {
      result += ch;
    }
  }

  return result;
}

/**
 * Formats a raw numeric string with comma thousands separators ("123,123,123")
 * while preserving in-progress typing states like "-", ".", "1234.", and "1234.50".
 */
export function formatNumericInputDisplay(
  value: string | number | readonly string[] | undefined | null,
): string {
  if (value === null || value === undefined || value === "") return "";

  const str = normalizeArabicDigits(String(value)).replace(/,/g, "").trim();
  if (!str) return "";
  if (str === "-" || str === "." || str === "-.") return str;

  const isNegative = str.startsWith("-");
  const unsigned = isNegative ? str.slice(1) : str;

  const dotIndex = unsigned.indexOf(".");
  const rawInt = dotIndex >= 0 ? unsigned.slice(0, dotIndex) : unsigned;
  const rawDec = dotIndex >= 0 ? unsigned.slice(dotIndex + 1) : null;

  // Keep only digits in integer/decimal parts; if non-numeric, return as-is.
  if (!/^\d*$/.test(rawInt) || (rawDec !== null && !/^\d*$/.test(rawDec))) {
    return str;
  }

  const formattedInt = rawInt.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = isNegative ? "-" : "";

  return rawDec !== null ? `${sign}${formattedInt}.${rawDec}` : `${sign}${formattedInt}`;
}

export function countNonCommaCharsBefore(str: string, cursorPos: number): number {
  let count = 0;
  const limit = Math.min(cursorPos, str.length);
  for (let i = 0; i < limit; i += 1) {
    if (str[i] !== ",") count += 1;
  }
  return count;
}

export function findCursorPosAfterNonCommaChars(
  formatted: string,
  targetCount: number,
): number {
  if (targetCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    if (formatted[i] !== ",") {
      seen += 1;
      if (seen === targetCount) {
        return i + 1;
      }
    }
  }
  return formatted.length;
}

export function isSameNumericValue(
  rawText: string,
  propValue: string | number | readonly string[] | undefined | null,
): boolean {
  if (propValue === undefined || propValue === null || propValue === "") {
    return rawText === "";
  }
  const propStr = String(propValue).replace(/,/g, "").trim();
  if (rawText === propStr) return true;
  if (rawText === "" || rawText === "-" || rawText === "." || rawText === "-.") {
    return propStr === "0" || propStr === "";
  }
  const rawNum = Number(rawText);
  const propNum = Number(propStr);
  return Number.isFinite(rawNum) && Number.isFinite(propNum) && rawNum === propNum;
}

export function createNumericChangeEvent<T extends HTMLInputElement>(
  event: ChangeEvent<T>,
  rawValue: string,
): ChangeEvent<T> {
  const wrapTarget = (el: T): T =>
    new Proxy(el, {
      get(target, prop) {
        if (prop === "value") return rawValue;
        if (prop === "valueAsNumber") {
          return rawValue === "" ? Number.NaN : Number(rawValue);
        }
        const val = Reflect.get(target, prop, target);
        return typeof val === "function" ? val.bind(target) : val;
      },
    });

  const proxiedTarget = wrapTarget(event.target);
  const proxiedCurrentTarget =
    event.currentTarget === event.target
      ? proxiedTarget
      : wrapTarget(event.currentTarget);

  return new Proxy(event, {
    get(target, prop) {
      if (prop === "target") return proxiedTarget;
      if (prop === "currentTarget") return proxiedCurrentTarget;
      const val = Reflect.get(target, prop, target);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
}
