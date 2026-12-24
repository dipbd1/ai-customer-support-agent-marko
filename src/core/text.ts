const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";

/** ২০০১ -> 2001, so order IDs and phones typed in Bangla still match. */
export function toWesternDigits(text: string): string {
  return text.replace(/[০-৯]/g, (d) => String(BANGLA_DIGITS.indexOf(d)));
}

export function hasBanglaScript(text: string): boolean {
  return /[\u0980-\u09FF]/.test(text);
}

/** Every order ID the customer actually typed, in the form used by the export. */
export function orderIdsIn(text: string): string[] {
  const found = toWesternDigits(text).matchAll(/\bORD\s*[-–—_#:]?\s*(\d{1,10})\b/gi);
  return [...new Set([...found].map((m) => `ORD-${m[1]}`))];
}

/** Lower case, single spaces, no punctuation: for comparing what was typed. */
export function normalise(text: string): string {
  return toWesternDigits(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}
