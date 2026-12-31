import type { Character, Conversation, Persona, ChatPreferences } from "./types";
import type { ChatOptions } from "./chat-options";
import type { GenerationConfig } from "./generation";
import type { ReplyAction, linkedChatLorebooks } from "./store";
import { presetSettings, promptOrder, type Preset } from "./tavern";
import { activeLore } from "./lore-activation";
import type { CardFields } from "./cards";
import { withEmbeddedLore } from "./lorebook";
import { asFiles, type Media } from "./attachment";
import { arrangePreset, messageCost } from "./preset-prompt";
import { buildPrompt } from "./chat-prompt";
import { chatHistoryText, expandNames, personaText, stripAssistantThoughts } from "./chat-text";
import { effectivePrompt } from "./generation";

type Input = {
  id: string; current: Conversation; item: Character; player?: Persona; chatName: string; identity: string;
  generation: GenerationConfig; options: ChatOptions; preset?: Preset; card: CardFields; promptId: string;
  mode: "preview" | "send" | "alternate" | "continue" | "impersonate"; action?: ReplyAction;
  outgoing?: string; media?: Media; targetIndex?: number; regenerate?: unknown;
  rule: (s: string, placement: number, stage: "save" | "prompt", depth?: number) => string;
  linked: ReturnType<typeof linkedChatLorebooks>; automaticSummary: string;
  timing: (before?: number) => Record<string, number>; resolveChatMedia: (url: string) => string;
  onLore?: (matches: ChatPreferences["loreMatches"]) => void;
};

// A preview uses the saved turns without fabricating a new user message or loading attachment bytes.
export function assemblePrompt({ id, current, item, player, chatName, identity, generation, options, preset, card,
  promptId, mode, action, outgoing = "", media, targetIndex = -1, regenerate, rule, linked, automaticSummary,
  timing, resolveChatMedia, onLore }: Input) {
  const target = current.messages[targetIndex];
  const saved = { ...generation.current, ...(preset && presetSettings(preset)), ...options.generation };
  const expand = (text: string) => expandNames(text, chatName, player?.name || "you");
  const settings = { ...saved, globalPrompt: expand(effectivePrompt(generation, promptId)), prefill: mode === "continue" || mode === "impersonate" ? "" : expand(saved.prefill) };
  const exampleSection = card.mes_example && "Example dialogue:\n" + card.mes_example;
  const hasEmbeddedExamples = Boolean(exampleSection && item.instructions.includes(exampleSection));
  const instructions = hasEmbeddedExamples ? item.instructions.replace(exampleSection!, "") : item.instructions;
  const summary = [options.memory, automaticSummary].filter(Boolean).join("\n\n");
  const system = [expand(instructions), player && "Player persona: " + personaText({ name: player.name, description: expand(player.description) }),
    summary && "Chat summary:\n" + expand(summary)].filter(Boolean).join("\n\n");
  const history = (mode === "preview" || mode === "send" || mode === "impersonate" ? current.messages : current.messages.slice(0, targetIndex + Number(mode === "continue")))
    .map((message,i,list) => ({ ...message, content: rule(chatHistoryText(message, options.formats, chatName, player?.name || "you"),message.role==="user"?1:2,"prompt",list.length-i-1) }));
  const continuePrompt = options.actionPrompts.continue || (typeof preset?.continue_nudge_prompt === "string" && preset.continue_nudge_prompt) || "**continue this scene.**";
  const input = mode === "preview" ? (history.length ? null : "") : action?.mode === "send" ? rule(expand(outgoing),1,"prompt") : mode === "impersonate" ? (history.length ? null : "") : mode === "continue" && options.bonus.continuePrefill ? null : mode === "continue" ? expand(continuePrompt)
    : history.at(-1)?.role === "user" ? null : "Begin the scene with an opening message.";
  const ordered = preset && promptOrder(preset).length > 0;
  const trigger = mode === "preview" || mode === "send" ? "normal" : mode === "alternate" ? regenerate === true ? "regenerate" : "swipe" : mode;
  const books = withEmbeddedLore(card.character_book, linked);
  const scan = mode === "send" ? [...history, { content: input || "" }] : history;
  const timed = books.some(book => book.entries.some(entry => entry.sticky || entry.cooldown));
  const context = { character: item.name, nickname: chatName, characterId: item.id, tags: item.tags.split(","), seed: id, messageCount: scan.length,
    previous: timed ? timing(mode === "preview" || mode === "send" || mode === "impersonate" ? undefined : target.id + Number(mode === "continue")) : undefined, trigger };
  const lore = activeLore(books, scan, context);
  onLore?.(lore.matched);
  const images = new Set<string>();
  let availableImageBytes = Math.ceil(8 * 1024 * 1024 / 3) * 4;
  const imageLabels: string[] = [];
  if (options.bonus.inlineMedia) for (const entry of lore.visualEntries) {
    const first = images.size + 1;
    for (const image of entry.images) {
      if (!images.has(image) && image.length <= availableImageBytes) {
        images.add(image);
        availableImageBytes -= image.length;
      }
    }
    if (images.size >= first) imageLabels.push(`${first === images.size ? first : first + "–" + images.size}. ${entry.name}`);
  }
  const imageNotes = imageLabels.length ? "Lorebook visual references in order:\n" + imageLabels.join("\n") : "";
  const starts = Object.fromEntries(lore.activations.map(key => [key, scan.length]));
  const formatLore = (text: string) => rule(rule(text, 5, "save"), 5, "prompt");
  const systemWithLore = ordered ? "" : [...lore.before_char.map(text => formatLore(expand(text))), system,
    ...lore.after_char.map(text => formatLore(expand(text)))].filter(Boolean).join("\n\n");
  const depthEntries = ordered ? [] : lore.at_depth.map(entry => ({ ...entry, content: formatLore(expand(entry.content)) }));
  if (!ordered && options.authorNote) depthEntries.push({ role: "system", content: expand(options.authorNote), depth: options.noteDepth });
  const impersonation = mode === "impersonate" ? expand(options.actionPrompts.impersonate || (typeof preset?.impersonation_prompt === "string" && preset.impersonation_prompt) || "Write only the next message as {{user}}, in their voice. Leave {{char}}’s response to the next turn.") : "";
  const profilePrompt = ordered && promptId && generation.prompts.some(item => item.id === promptId) ? settings.globalPrompt : "";
  const continuePrefillPrompt = mode === "continue" && options.bonus.continuePrefill ? expand(options.actionPrompts.continue) : "";
  const reserved = [ordered ? "" : impersonation, profilePrompt, imageNotes, identity]
    .reduce((sum, content) => sum + messageCost({ role: "system", content }), 0);
  let prompt;
  if (ordered && preset) {
    // The preset owns the history budget. Pre-trimming here changes injection depths.
    const turns = history.map(message => ({ role: message.role, content: message.content, media: message.media,
      name: message.role === "user" ? message.player?.name : undefined }));
    prompt = arrangePreset({
      preset, settings, card, character: chatName, player: player?.name || "you", persona: player?.description ?? "",
      history: mode === "send" ? [...turns, { role: "user", content: input || "", media }] : turns,
      trigger, lore, examples: options.bonus.examples, memory: summary, note: options.authorNote,
      noteDepth: options.noteDepth, impersonation, continuePrompt: options.actionPrompts.continue,
      continuePrefill: options.bonus.continuePrefill, formatLore, reserved,
    });
  } else {
    const extras = depthEntries.reduce((sum, entry) => sum + messageCost(entry), 0);
    const contextSize = settings.contextSize - reserved - extras - messageCost({ role: "system", content: continuePrefillPrompt });
    prompt = buildPrompt(systemWithLore, history, input, { ...settings, contextSize }, media,
      hasEmbeddedExamples ? { text: expand(card.mes_example!), behavior: options.bonus.examples } : undefined);
    const historyEnd = prompt.length - Number(Boolean(settings.prefill));
    for (const entry of depthEntries.reverse().sort((a,b) => a.depth - b.depth)) {
      prompt.splice(Math.max(1, historyEnd - entry.depth), 0, { role: entry.role, content: entry.content });
    }
  }
  if (profilePrompt) prompt.unshift({ role: "system", content: profilePrompt });
  if (identity) {
    if (prompt[0]?.role === "system") prompt[0].content = identity + "\n\n" + prompt[0].content;
    else prompt.unshift({ role: "system", content: identity });
  }
  if (!ordered && mode === "continue" && options.bonus.continuePrefill) {
    const tail = history.at(-1)!;
    const index = prompt.findLastIndex(message => message.role === "assistant" && message.content === tail.content);
    if (index >= 0) prompt.splice(index, 1);
    if (continuePrefillPrompt) prompt.push({ role: "system", content: continuePrefillPrompt });
    prompt.push({ role: "assistant", content: tail.content });
  }
  if (!ordered) prompt = prompt.map(message => message.role === "assistant"
    ? { ...message, content: stripAssistantThoughts(message.content, options.formats) } : message)
    .filter(message => message.role !== "assistant" || message.media || message.content.trim());
  // Only read the bytes of media retained in this request, after context trimming.
  const { inlineMedia, mediaHistory } = options.bonus;
  let sentGroups = 0;
  for (let i = prompt.length - 1; i >= 0; i--) {
    const message = prompt[i];
    if (!message.media) continue;
    if (inlineMedia && (!mediaHistory || sentGroups < mediaHistory)) {
      message.media = mode === "preview" ? message.media : asFiles(message.media).map(resolveChatMedia);
      sentGroups++;
    } else {
      message.media = undefined;
      if (!message.content.trim()) message.content = "[Attachment omitted]";
    }
  }
  if (imageNotes) {
    const user = prompt.findLast(message => message.role === "user" && (!ordered || message.history));
    if (user) {
      const media = asFiles(user.media);
      user.content = [user.content, imageNotes].filter(Boolean).join("\n\n");
      user.media = [...images, ...media];
    } else {
      const tail = prompt.at(-1)?.role === "assistant" ? prompt.length - 1 : prompt.length;
      prompt.splice(tail, 0, { role: "user", content: imageNotes, media: [...images] });
    }
  }
  if (!ordered && impersonation) prompt.push({ role: "system", content: impersonation });
  return { prompt, settings, expand, starts, lore };
}
