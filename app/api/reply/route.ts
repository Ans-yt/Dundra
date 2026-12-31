import { assemblePrompt } from "../../../lib/assemble-prompt";
import { workspaceRequest } from "../../../lib/access";
import { applyRules, withScopedRules } from "../../../lib/regex-server";
import { hasUnclosedPlan, planContext, planSourceLimit, unclosedPlanMessage } from "../../../lib/plans";
import { promptCard } from "../../../lib/cards";
import { attachmentKinds, mediaRequestLimit, validMedia } from "../../../lib/attachment";
import { prepareExtensions } from "../../../lib/extensions";
import { database, resolveChatMedia, beginMemorySummary, connectionAdvanced, originalFields, loreTiming, character, linkedChatLorebooks, chatModelConnection, chatOptions, conversation, finishReply, generationConfig, memoryStatus, persona, type ReplyAction } from "../../../lib/store";
import { errorDiagnostic, failure, field, fields, RequestError } from "../../../lib/http";
import { generate } from "../../../lib/provider";
import { after } from "next/server";
import { summarizeChat } from "../../../lib/summarize-chat";
import { withPrefill } from "../../../lib/chat-prompt";
import { chatNameInstruction, thinkingSplitter } from "../../../lib/chat-text";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    workspaceRequest(request);
    const body = await fields(request, mediaRequestLimit);
    const id = field(body, "chat", 64, true);
    const current = conversation(id);
    if (!current) throw new RequestError("Chat not found.", 404);
    const { connection, thinkingLevel } = chatModelConnection(id);
    if (!connection.model) throw new RequestError("Choose a model in Settings before sending a message.");
    const item = character(current.chat.character_id);
    if (!item) throw new RequestError("Character not found.", 404);
    const chatName = current.chat.character;
    const identity = chatNameInstruction(item.name, chatName);
    const player = current.chat.persona_id ? persona(current.chat.persona_id) : undefined;
    const mode = body.mode ?? (body.regenerate === true ? "alternate" : "send");
    if (mode !== "send" && mode !== "alternate" && mode !== "continue" && mode !== "impersonate") throw new RequestError("Unknown reply action.");
    const targetId = body.messageId ?? current.messages.at(-1)?.id;
    const targetIndex = current.messages.findIndex((message) => message.id === targetId && message.role === "assistant");
    const target = current.messages[targetIndex];
    if ((mode === "alternate" || mode === "continue") && !target) throw new RequestError("Choose a character reply first.");
    if ((mode === "alternate" || mode === "continue") && target?.opening) throw new RequestError("Choose a written opening, or send a message to begin the chat.");
    const card = promptCard(originalFields(item.id), item.instructions);
    const cfg = withScopedRules(connectionAdvanced(connection),card.regex_scripts);
    const preset = cfg.enabled && cfg.presets ? cfg.library.find(p=>p.name===cfg.selected)?.preset : undefined;
    const files = body.media;
    if (files != null && files !== "" && (mode !== "send" || !validMedia(files, attachmentKinds(cfg.enabled && cfg.audio, cfg.enabled && cfg.video)))) {
      throw new RequestError("Choose up to 8 supported attachments, 8 MiB each and 24 MiB in total.");
    }
    const media = files || undefined;
    const rule = (s:string,p:number,stage:"save"|"prompt",depth=0) => applyRules(cfg,s,p,stage,depth,player?.name || "you",chatName);
    const action: ReplyAction | undefined = mode === "impersonate" ? undefined : mode === "send" ? { mode, media, input: rule(field(body, "message", planSourceLimit, !media),1,"save") } : { mode, messageId: target.id };
    if (action?.mode === "send" && hasUnclosedPlan(action.input)) throw new RequestError(unclosedPlanMessage);
    const outgoing = action?.mode === "send" ? planContext(action.input) : "";
    if (action?.mode === "send" && action.input.length > 8000 && outgoing.length > 8000) {
      throw new RequestError("Keep the message under 8,000 characters after replacing HTML plans with captions.");
    }
    const generation = generationConfig();
    const options = chatOptions(id, preset);
    if (mode === "send" && media && !options.bonus.inlineMedia && action?.mode === "send" && !action.input.trim()) {
      throw new RequestError("Add a message or enable Send inline media in Bonus settings.");
    }
    const { prompt, settings, expand, starts, lore } = assemblePrompt({
      id, current, item, player, chatName, identity, generation, options, preset, card, promptId: connection.promptId,
      mode, action, outgoing, media, targetIndex, regenerate: body.regenerate, rule, linked: linkedChatLorebooks(current.chat),
      automaticSummary: memoryStatus(id).summary, timing: before => loreTiming(id, before), resolveChatMedia,
    });
    const abort = new AbortController();
    const signal = AbortSignal.any([request.signal, abort.signal]);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (event: { requestTokens?: number; reported?: boolean; delta?: string; reasoning?: string; thinkingMs?: number; display?: string; done?: true; draft?: string; automationIds?: string[]; warning?: string; error?: string; details?: string }) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        let publishTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          let reply = "";
          let reasoning = "";
          let answerStarted = false;
          let started: number | undefined;
          let thinkingMs: number | undefined;
          function beginAnswer() {
            answerStarted = true;
            if (started === undefined) return;
            thinkingMs = (thinkingMs ?? 0) + Math.round(performance.now() - started);
            started = undefined;
          }
          const receiveReasoning = (text: string) => {
            if (!text) return;
            const entering = !answerStarted && started === undefined;
            if (entering) started = performance.now();
            signal.throwIfAborted();
            if (reasoning.length + text.length > 2_000_000) throw new Error("The model returned too much reasoning text.");
            reasoning += text;
            if (options.view.streaming) emit({ reasoning: text, ...(entering && { thinkingMs: thinkingMs ?? 0 }) });
          };
          const formatStream = cfg.enabled && cfg.regex && cfg.rules.some(rule => !rule.disabled && rule.markdownOnly && rule.placement.includes(2));
          let published = 0;
          let nextFormat = 0;
          function publish() {
            clearTimeout(publishTimer);
            publishTimer = undefined;
            if (signal.aborted) return;
            const delta = reply.slice(published);
            if (!delta) return;
            let display: string | undefined;
            if (formatStream && reply.length < 100_000) {
              try { display = applyRules(cfg, reply, 2, "display", 0, player?.name || "you", item!.name); }
              catch { /* Chat remains readable when a display script fails. */ }
            }
            emit({ delta, display, thinkingMs });
            published = reply.length;
            nextFormat = Date.now() + 100;
          }
          const samplers:Record<string,number>={};
          if(preset) for(const key of ["presence_penalty","seed","min_p","top_a"]) {
            const value=preset[key]; if(typeof value==="number" && Number.isFinite(value) && (key === "seed" ? value >= 0 : value !== 0)) samplers[key]=value;
          }
          if (options.bonus.seed !== null) {
            if (options.bonus.seed < 0) delete samplers.seed;
            else samplers.seed = options.bonus.seed;
          }
          const raw = generate(prompt, signal, connection, settings, thinkingLevel, options.formats.reasoning ? receiveReasoning : undefined,
            samplers, { onTokens: (requestTokens, reported) => emit({ requestTokens, reported }), settings: options.bonus, character: chatName, player: player?.name || "You" });
          const splitter = thinkingSplitter(options.formats);
          async function* visible() {
            for await (const chunk of raw) for (const part of splitter.split(chunk)) {
              if (part.reasoning) receiveReasoning(part.text);
              else { if (part.text.trim()) beginAnswer(); yield part.text; }
            }
            for (const part of splitter.split("", true)) {
              if (part.reasoning) receiveReasoning(part.text);
              else { if (part.text.trim()) beginAnswer(); yield part.text; }
            }
          }
          const results = withPrefill(visible(), settings.prefill);
          for await (const delta of results) {
            signal.throwIfAborted();
            if (delta.trim() && !answerStarted) beginAnswer();
            reply += delta;
            if (reply.length > 2_000_000) throw new Error("The generated reply exceeded the local storage limit.");
            if (options.view.streaming) {
              const wait = formatStream ? nextFormat - Date.now() : 0;
              if (wait <= 0) publish();
              else if (!publishTimer) publishTimer = setTimeout(publish, wait);
            }
          }
          beginAnswer();
          if (options.view.streaming) publish();
          signal.throwIfAborted();
          if (!action) {
            if (!reply.trim() || reply.length > 8000) throw new RequestError("The generated draft is empty or exceeds 8,000 characters.");
            emit({ done: true, draft: reply });
            return;
          }
          reply = rule(reply,2,"save"); reasoning = rule(reasoning,6,"save");
          if (!reply.trim()) throw new Error("The model returned an empty reply.");
          const content = mode === "continue" ? target.content.trimEnd() + "\n\n" + expand(reply.trimStart())
            : mode === "alternate" ? expand(reply) : reply;
          if (content.length > 2_000_000) throw new Error("The combined reply exceeded the local storage limit.");
          const extensions = await prepareExtensions(database());
          signal.throwIfAborted();
          const saved = finishReply(id, current.revision, action, content, reasoning.trim(), starts, thinkingMs, extensions);
          if (!saved) {
            throw new Error("This chat changed during generation. Reload it and try again.");
          }
          emit({ done: true, automationIds: lore.automationIds, warning: saved.warning });
          if (action.mode === "send") {
            try {
              const job = beginMemorySummary(id);
              if (job) after(() => summarizeChat(id, job));
            } catch (cause) {
              console.error("Could not schedule automatic memory.", cause);
            }
          }
        } catch (error) {
          if (!signal.aborted) emit({
            error: error instanceof Error && !(error instanceof SyntaxError) ? error.message : "The model sent an invalid reply stream.",
            details: errorDiagnostic(error, "Model reply"),
          });
        } finally {
          clearTimeout(publishTimer);
          if (!abort.signal.aborted) controller.close();
        }
      },
      cancel() { abort.abort(); },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}
