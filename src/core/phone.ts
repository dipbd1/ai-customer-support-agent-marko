import { toWesternDigits } from "./text.ts";

/**
 * Bangladeshi mobile numbers arrive as +8801XXXXXXXXX, 8801XXXXXXXXX,
 * 01XXXXXXXXX and 01XXX-XXXXXX. Returns +8801XXXXXXXXX, or null.
 */
export function normalisePhone(raw: string): string | null {
  const digits = toWesternDigits(raw).replace(/[\s()+-]/g, "");
  const match = /^(?:880|0)(1[3-9]\d{8})$/.exec(digits);
  return match ? `+880${match[1]}` : null;
}
