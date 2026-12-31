import { countTokens, decode, encode } from "gpt-tokenizer/encoding/cl100k_base";

const plainText = { disallowedSpecial: new Set<string>() };

// Reuse unchanged turns across budgeting, request measurement and the saved preview.
const counts = new Map<string, number>();
let cachedChars = 0;

export function countTextTokens(text: string) {
  if (!text) return 0;
  if (text.length > 100_000) return countTokens(text, plainText);
  const hit = counts.get(text);
  if (hit !== undefined) return hit;
  const value = countTokens(text, plainText);
  while (counts.size >= 2048 || cachedChars + text.length > 1_000_000) {
    const oldest = counts.keys().next().value;
    if (oldest === undefined) break;
    counts.delete(oldest);
    cachedChars -= oldest.length;
  }
  counts.set(text, value);
  cachedChars += text.length;
  return value;
}

export function limitTextTokens(text: string, max: number, keepEnd = false) {
  if (!text || max <= 0) return "";
  const tokens = encode(text, plainText);
  if (tokens.length <= max) return text;
  return decode(keepEnd ? tokens.slice(-max) : tokens.slice(0, max));
}
