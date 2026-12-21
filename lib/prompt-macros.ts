import { randomInt } from "node:crypto";
import { RequestError } from "./http";
import type { CardFields } from "./cards";
import type { GenerationSettings } from "./generation";
import type { PromptMessage } from "./chat-prompt";
import { expandNames } from "./chat-text";

function roll(formula: string) {
  const match = /^(?:(\d*)d)?(\d+)([+-]\d+)?$/i.exec(formula.trim());
  if (!match) return "";
  const count = Number(match[1] || 1);
  const sides = Number(match[2]);
  if (count < 1 || count > 100 || sides < 1 || sides > 1_000_000) return "";
  let sum = Number(match[3] || 0);
  for (let i = 0; i < count; i++) sum += randomInt(1, sides + 1);
  return String(sum);
}

// SillyTavern trims adjacent line breaks before it removes comments.
function trimLines(text: string) {
  if (!/\{\{trim\}\}/i.test(text)) return text;
  return text.split(/\{\{trim\}\}/i).map((part, i, parts) => {
    if (i) part = part.replace(/^[\r\n]+/, "");
    if (i < parts.length - 1) part = part.replace(/[\r\n]+$/, "");
    return part;
  }).join("");
}

// Variables belong to a single assembly. Neither a preview nor a different chat
// can reset another request's variables. Replacements never execute scripts.
export function presetExpansion(card: CardFields, character: string, player: string, persona: string,
  history: PromptMessage[], settings: GenerationSettings, trigger: string) {
  const last = history.at(-1)?.content ?? "";
  const fields: Record<string, string> = {
    char: character, user: player, group: character, charifnotgroup: character,
    description: card.description ?? "", personality: card.personality ?? "", scenario: card.scenario ?? "",
    persona, mesexamples: card.mes_example ?? "", mesexamplesraw: card.mes_example ?? "",
    charprompt: card.system_prompt ?? "", charjailbreak: card.post_history_instructions ?? "",
    lastmessage: last, lastchatmessage: last, lastmessageid: String(history.length - 1),
    lastusermessage: history.findLast(m => m.role === "user")?.content ?? "",
    lastcharmessage: history.findLast(m => m.role === "assistant")?.content ?? "",
    lastgenerationtype: trigger, newline: "\n", noop: "",
  };
  for (const [key, limit] of Object.entries({ maxcontext: settings.contextSize, maxresponse: settings.maxOutput,
    maxprompt: Math.max(0, settings.contextSize - settings.maxOutput) })) {
    fields[key] = fields[key + "tokens"] = String(limit);
  }
  const variables = new Map<string, string>();
  let allowance = 2_000_000;
  function bounded(text: string) {
    allowance -= text.length;
    if (allowance < 0) throw new RequestError("The preset expands to too much text. Check repeated macros.");
    return text;
  }
  return (source: string, original = "") => {
    if (!source.includes("{{") && !source.includes("<")) return source;
    const text = source
      .replace(/<(user|bot|char|group|charifnotgroup)>/gi, (_, key) => bounded(key.toLowerCase() === "user" ? player : character))
      .replace(/\{\{roll(?:::|:|\s+)([^{}]+)\}\}/gi, (_, formula) => roll(formula))
      .replace(/\{\{setvar::([^:{}]+)::([^{}]*)\}\}/gi, (_, key, value) => {
        variables.set(key.trim(), value);
        return "";
      })
      .replace(/\{\{getvar::([^{}]+)\}\}/gi, (_, key) => bounded(variables.get(key.trim()) ?? ""))
      .replace(/\{\{newline\}\}/gi, "\n");
    const expanded = trimLines(text)
      .replace(/\{\{\s*(\w+)\s*\}\}/g, (literal, key: string) => {
        const name = key.toLowerCase();
        if (name === "original") return bounded(original);
        return Object.hasOwn(fields, name) ? bounded(fields[name]) : literal;
      });
    return expandNames(expanded.replace(/\{\{\/\/[\s\S]*?\}\}/g, ""), character, player);
  };
}
