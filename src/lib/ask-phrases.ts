/**
 * Closed list of short forms, Roman Hinglish, and written misspellings.
 * Whole tokens only. Edit distance is not used: rain/train and far/for are one edit apart.
 * Unlisted slang is left as written so it falls through to the limit sentence.
 */

const ALIASES: Record<string, string> = {
  bfast: "breakfast",
  brekfast: "breakfast",
  breakfst: "breakfast",
  nashta: "breakfast",
  नाश्ता: "breakfast",
  wifi: "wi-fi",
  ac: "air conditioning",
  wx: "weather",
  wether: "weather",
  weater: "weather",
  mausam: "weather",
  मौसम: "weather",
  ପାଗ: "weather",
  barish: "rain",
  बारिश: "rain",
  ବର୍ଷା: "rain",
  dist: "distance",
  mins: "minutes",
  tmrw: "tomorrow",
  tmr: "tomorrow",
  tomo: "tomorrow",
  tommorow: "tomorrow",
  tommorrow: "tomorrow",
  kal: "tomorrow",
  कल: "tomorrow",
  rn: "now",
  pls: "please",
  plz: "please",
  wyd: "what should we do",
  wya: "where am i staying",
  mandir: "temple",
  temle: "temple",
  मंदिर: "temple",
  ମନ୍ଦିର: "temple",
  dur: "far",
  दूर: "far",
  kitna: "how",
  कितना: "how",
  milega: "refund",
  refud: "refund",
  रिफंड: "refund",
  gadi: "car",
  jaganath: "jagannath",
  konrak: "konark",
  konarak: "konark",
  beech: "beach",
  समुद्र: "beach",
  ସମୁଦ୍ର: "beach",
  evisa: "visa",
};

const SHORT_QUESTIONS = new Set(["ac", "wx"]);

/** Lowercase, collapse 3+ repeated letters, strip hyphens, then replace whole tokens. */
export function normalizeAsk(raw: string): string {
  const folded = raw
    .toLowerCase()
    .normalize("NFC")
    .replace(/['’]/g, "")
    .replace(/-/g, "")
    .replace(/(\p{L})\1{2,}/gu, "$1");
  const tokens = folded.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return tokens.map((token) => ALIASES[token] ?? token).join(" ");
}

/** Booking fields. A catalog question, including an airport-car fact, stays public. */
export function askNeedsSignIn(question: string): boolean {
  const q = normalizeAsk(question);
  return /\b(refund|cancel|cancellation|voucher|desk|confirmed|confirmation|my booking)\b/.test(q);
}

/** "ac" and "wx" are real questions. Anything shorter is not. */
export function questionLongEnough(question: string): boolean {
  const trimmed = question.trim();
  if (trimmed.length >= 3) return true;
  return SHORT_QUESTIONS.has(trimmed.toLowerCase());
}
