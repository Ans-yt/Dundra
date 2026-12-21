import type { CardFields } from "./cards";
import type { ChatBonus } from "./chat-bonus";
import type { PromptMessage as Entry } from "./chat-prompt";
import type { GenerationSettings } from "./generation";
import type { activeLore } from "./lore-activation";
import { RequestError } from "./http";
import { promptOrder, type Preset, type PresetPrompt } from "./tavern";
import { countTextTokens } from "./tokens";
import { presetExpansion } from "./prompt-macros";

type Injection = Pick<Entry, "role" | "content"> & { depth: number; order: number };
type Options = {
  preset: Preset;
  settings: GenerationSettings;
  card: CardFields;
  character: string;
  player: string;
  persona: string;
  history: Entry[];
  trigger: string;
  lore: ReturnType<typeof activeLore>;
  examples: ChatBonus["examples"];
  memory?: string;
  note?: string;
  noteDepth?: number;
  impersonation?: string;
  continuePrompt?: string;
  continuePrefill?: boolean;
  formatLore?: (text: string) => string;
  reserved?: number;
  preview?: boolean;
};

const system = (content: string): Entry => ({ role: "system", content });
const setting = (value: unknown, fallback: string) => typeof value === "string" ? value : fallback;
const present = (entry: Entry) => Boolean(entry.content || entry.media);

export function messageCost(entry: Entry) {
  return present(entry) ? 4 + countTextTokens(entry.content) + (entry.name ? countTextTokens(entry.name) + 1 : 0) : 0;
}

function exampleBlocks(source: string, player: string, character: string, header: string) {
  const blocks: Entry[][] = [];
  for (const part of source.split(/<START>/i)) {
    if (!part.trim()) continue;
    const block: Entry[] = header ? [{ ...system(header), example: true }] : [];
    let speaker = "";
    let lines: string[] = [];
    function flush() {
      const content = lines.join("\n").trim();
      if (speaker && content) block.push({ ...system(content), name: speaker, example: true });
      lines = [];
    }
    for (const line of part.trim().split(/\r?\n/)) {
      const name = line.startsWith(player + ":") ? "example_user"
        : line.startsWith(character + ":") ? "example_assistant" : "";
      if (name && name !== speaker) {
        flush();
        speaker = name;
        lines.push(line.slice(line.indexOf(":") + 1));
      } else lines.push(line);
    }
    flush();
    if (block.length) blocks.push(block);
  }
  return blocks;
}

// ST injects into a newest-first list and then reverses it. Within a bucket,
// text keeps its original order, with extension text after preset text.
function inject(history: Entry[], injections: Injection[]) {
  const byDepth = new Map<number, Injection[]>();
  for (const item of injections) {
    if (!item.content) continue;
    const items = byDepth.get(item.depth) ?? [];
    items.push(item);
    byDepth.set(item.depth, items);
  }
  const output: Entry[] = [];
  let cursor = 0;
  const rank = { assistant: 0, user: 1, system: 2 };
  for (const [depth, items] of [...byDepth].sort(([a], [b]) => b - a)) {
    const boundary = Math.max(0, history.length - depth);
    while (cursor < boundary) output.push(history[cursor++]);
    items.sort((a, b) => a.order - b.order || rank[a.role] - rank[b.role]);
    for (let i = 0; i < items.length;) {
      const { role, order } = items[i];
      const parts: string[] = [];
      while (items[i]?.role === role && items[i].order === order) parts.push(items[i++].content);
      const content = parts.join("\n").trim();
      if (content) output.push({ role, content });
    }
  }
  return output.concat(history.slice(cursor));
}

function namedMessage(entry: Entry, behavior: unknown, character: string, player: string): Entry {
  const name = entry.name || (entry.role === "user" ? player : character);
  const content = entry.content.replace(/\r/g, "");
  const result: Entry = { role: entry.role, content, history: true, ...(entry.media && { media: entry.media }) };
  if (behavior === 1) result.name = name.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 64);
  if (behavior === 2) result.content = name + ": " + content;
  return result;
}

export function arrangePreset(options: Options): Entry[] {
  const { preset, card, character, player, persona, settings, trigger, lore, examples } = options;
  const expand = presetExpansion(card, character, player, persona, options.history, settings, trigger);
  const formatLore = options.formatLore ?? (text => text);
  const world = (entries: string[]) => {
    const content = entries.map(text => formatLore(expand(text))).filter(Boolean).join("\n");
    const format = setting(preset.wi_format, "");
    return content && format.trim() ? format.replaceAll("{0}", () => content) : content;
  };
  const markers = new Map([
    ["worldInfoBefore", world(lore.before_char)],
    ["worldInfoAfter", world(lore.after_char)],
    ["charDescription", expand(card.description || "")],
    ["charPersonality", card.personality ? expand(setting(preset.personality_format, "") || card.personality) : ""],
    ["scenario", card.scenario ? expand(setting(preset.scenario_format, "") || card.scenario) : ""],
    ["personaDescription", expand(persona)],
  ]);
  const order = promptOrder(preset);
  const definitions = new Map<string, PresetPrompt>();
  for (const prompt of preset.prompts ?? []) {
    if (!definitions.has(prompt.identifier)) definitions.set(prompt.identifier, prompt);
  }
  const fixed: Entry[] = [];
  const injections: Injection[] = [];
  let historyAt = -1;
  let examplesAt = -1;
  for (const { identifier, enabled } of order) {
    const block = definitions.get(identifier);
    if (!enabled || (block?.injection_trigger?.length && !block.injection_trigger.includes(trigger))) continue;
    if (identifier === "chatHistory") {
      const header = expand(setting(preset.new_chat_prompt, "[Start a new Chat]"));
      if (header) fixed.push({ ...system(header), separator: true });
      historyAt = fixed.length;
      fixed.push(system(""));
      continue;
    }
    if (identifier === "dialogueExamples") {
      examplesAt = fixed.length;
      fixed.push(system(""));
      continue;
    }
    const override = identifier === "main" ? card.system_prompt : identifier === "jailbreak" ? card.post_history_instructions : "";
    const original = expand(block?.content || "");
    const content = markers.get(identifier) ?? (override && !block?.forbid_overrides ? expand(override, original) : original);
    if (!content) continue;
    const role = block?.role === "user" || block?.role === "assistant" ? block.role : "system";
    if (block?.injection_position === 1) {
      injections.push({ role, content, depth: block.injection_depth ?? 4, order: block.injection_order ?? 100 });
    } else fixed.push({ role, content });
  }
  // Missing dynamic markers are appended. Explicitly disabled markers stay disabled.
  for (const [identifier, content] of markers) {
    if (content && !order.some(row => row.identifier === identifier)) fixed.push(system(content));
  }

  const history = options.history.map(m => namedMessage({ ...m, content: expand(m.content) }, preset.names_behavior, character, player));
  const controls: Entry[] = [];
  if (trigger === "continue" && options.continuePrefill && history.length) {
    if (options.continuePrompt) controls.push(system(expand(options.continuePrompt)));
    controls.push(history.pop()!);
  }
  if (options.note) injections.push({ role: "system", order: 100, content: expand(options.note).trim(), depth: options.noteDepth ?? 4 });
  const depthPrompt = card.extensions?.depth_prompt;
  if (depthPrompt && typeof depthPrompt === "object" && "prompt" in depthPrompt && typeof depthPrompt.prompt === "string") {
    const role = "role" in depthPrompt ? depthPrompt.role : "system";
    const depth = "depth" in depthPrompt ? depthPrompt.depth : 4;
    injections.push({ role: role === "assistant" || role === "user" ? role : "system", order: 100,
      depth: typeof depth === "number" && depth >= 0 ? depth : 4, content: expand(depthPrompt.prompt).trim() });
  }
  for (const entry of lore.at_depth) {
    injections.push({ role: entry.role ?? "system", order: 100, depth: entry.depth, content: formatLore(expand(entry.content)).trim() });
  }
  const timeline = historyAt < 0 ? [] : inject(history, injections);
  if (trigger === "continue" && !options.continuePrefill && historyAt >= 0) {
    const last = timeline.findLastIndex(m => m.history);
    if (last >= 0) {
      const [continued] = timeline.splice(last, 1);
      controls.push({ ...continued, name: undefined });
    }
    const nudge = expand(options.continuePrompt || setting(preset.continue_nudge_prompt,
      "[Continue your last message without repeating its original content.]"));
    if (nudge) controls.push(system(nudge));
  }
  if (timeline.at(-1)?.role === "assistant" && typeof preset.send_if_empty === "string" && preset.send_if_empty) {
    timeline.push({ role: "user", content: expand(preset.send_if_empty) });
  }
  if (trigger === "impersonate" && options.impersonation) controls.push(system(expand(options.impersonation)));
  if (settings.prefill) controls.push({ role: "assistant", content: expand(settings.prefill) });
  const prefix = options.memory ? [system("Chat summary:\n" + expand(options.memory))] : [];
  const blocks = examplesAt < 0 || examples === "strip" ? [] : exampleBlocks(
    expand(card.mes_example ?? ""), player, character, expand(setting(preset.new_example_chat_prompt, "[Example Chat]")));

  // Reserve the fixed prompt and requested response once. Keep the newest
  // contiguous history and fit whole example dialogues in the remaining room.
  let remaining = options.preview ? Infinity : settings.contextSize - settings.maxOutput - 3 - (options.reserved ?? 0);
  for (const entry of [...prefix, ...fixed, ...controls]) remaining -= messageCost(entry);
  const keptExamples: Entry[] = [];
  function fitExamples() {
    for (const block of blocks) {
      const cost = block.reduce((sum, entry) => sum + messageCost(entry), 0);
      if (cost > remaining) break;
      remaining -= cost;
      keptExamples.push(...block);
    }
  }
  if (examples === "keep") fitExamples();
  let start = timeline.length;
  while (start && remaining >= 0) {
    const cost = messageCost(timeline[start - 1]);
    if (remaining < cost) break;
    remaining -= cost;
    start--;
  }
  const latest = timeline.findLastIndex(m => m.history);
  if (remaining < 0 || (trigger === "normal" && latest >= 0 && start > latest)) {
    throw new RequestError("The preset, latest message and reply allowance exceed the context size. Reduce max output or increase context size.");
  }
  if (examples === "normal") fitExamples();
  const result: Entry[] = [...prefix];
  for (let index = 0; index <= fixed.length; index++) {
    if (index === examplesAt) result.push(...keptExamples);
    if (index === historyAt) result.push(...timeline.slice(start));
    if (fixed[index]) result.push(fixed[index]);
  }
  return result.concat(controls).filter(present);
}
