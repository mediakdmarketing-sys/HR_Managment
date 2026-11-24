// Money for payroll (Phase 3A.4, D9/D9a). Money is whole CENTS and time is whole SECONDS, both as BigInt, so no
// binary floating point is used anywhere between a salary and a net pay. A deduction is an exact fraction of the
// salary, rounded HALF UP once.

const DECIMAL = /^(\d{1,12})(?:\.(\d{1,2}))?$/;

/**
 * A decimal amount (a number or plain text, at most two decimals, not negative) as exact cents.
 * The value is read from its decimal TEXT, never multiplied by 100 as a float. Anything else is refused.
 */
export const toCents = (value) => {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim().replaceAll(",", "") : "";
  const match = DECIMAL.exec(text);
  if (!match) throw new RangeError(`Not an amount with at most two decimals: ${String(value)}`);
  return BigInt(match[1]) * 100n + BigInt((match[2] || "").padEnd(2, "0"));
};

/** Cents as plain decimal text: 3846154n -> "38461.54". */
export const fromCents = (cents) => {
  const value = BigInt(cents);
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
};

/** A whole, non-negative count (days, seconds) as BigInt; a fraction is refused, never rounded away. */
export const toCount = (value) => {
  if (typeof value === "bigint" && value >= 0n) return value;
  if (Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  throw new RangeError(`Not a whole, non-negative count: ${String(value)}`);
};

/** numerator / denominator rounded half up, for non-negative BigInts. */
export const divideHalfUp = (numerator, denominator) => {
  if (numerator < 0n || denominator <= 0n) throw new RangeError("divideHalfUp needs a non-negative numerator and a positive denominator");
  return (numerator * 2n + denominator) / (denominator * 2n);
};

/** cents x part / whole, rounded half up once. */
export const shareOfCents = (cents, part, whole) => divideHalfUp(BigInt(cents) * toCount(part), toCount(whole));
