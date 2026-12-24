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

const BANGLISH_WORDS = new Set(
  ("ami amar amake apnar apni tumi ta te er ki koto kobe kothay chai chaina korbo korte korben koren din diner taka ferot " +
    "ache nai na hobe hoise hoyeche dibo den pathan ashbe asbe keno bhai apu eta oita chhera noshto bhanga").split(" "),
);

/** A rough guess for when no model is available to tell us. Two Bangla words in Latin letters are enough. */
export function guessLanguage(text: string): "en" | "bn" | "banglish" {
  if (hasBanglaScript(text)) return "bn";
  const hits = normalise(text).split(" ").filter((w) => BANGLISH_WORDS.has(w)).length;
  return hits >= 2 ? "banglish" : "en";
}
