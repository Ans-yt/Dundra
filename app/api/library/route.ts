import { workspaceRequest } from "../../../lib/access";
import { applyRules, withScopedRules } from "../../../lib/regex-server";
import { extensionList, prepareExtensions } from "../../../lib/extensions";
import { database, runExtensionCommand, recentSummaries, reviseSummary, beginMemorySummary, exportChatFile, importChatFile, originalFields, connectionAdvanced, chatModelConnection, character, changeChatOptions, chatPreferences, chooseChatPersona, chooseChatProfile, chooseChatThinking, conversation, deleteChat, deleteMessagesFrom, editChatMessage, forkChat, library, memoryStatus, persona, renameChat, saveCharacter, savePersona, selectChatVariant, setWorkspacePersona, startChat, workspacePersonaId } from "../../../lib/store";
import { failure, field, fields, RequestError } from "../../../lib/http";
import { alternateGreetings, GREETING_LIMIT, TEXT_LIMIT } from "../../../lib/cards";
import { readChatOptions } from "../../../lib/chat-options-input";
import { attachmentKinds, mediaRequestLimit, validMedia } from "../../../lib/attachment";
import { readImage } from "../../../lib/media";
import sharp from "sharp";
import { hasUnclosedPlan, unclosedPlanMessage } from "../../../lib/plans";
import { summarizeChat } from "../../../lib/summarize-chat";
import { after } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function positiveInteger(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new RequestError("Invalid message or reply variant.");
  return value;
}

function chatSession(id: string, warning?: string) {
  const result = conversation(id);
  if (!result) throw new RequestError("Chat not found.", 404);
  const cfg = withScopedRules(connectionAdvanced(chatModelConnection(id).connection),originalFields(result.chat.character_id).regex_scripts);
  if (cfg.enabled && cfg.regex) result.messages.forEach((m,i) => {
    if(m.reasoning) m.reasoning=applyRules(cfg,m.reasoning,6,"display",result.messages.length-1-i,m.player?.name || result.chat.persona || "you",result.chat.character);
    m.displayContent = applyRules(cfg,m.content,m.role==="user"?1:2,"display",result.messages.length-1-i,m.player?.name || result.chat.persona || "you",result.chat.character);
  });
  return { ...result, preferences: chatPreferences(id, result), warning,
    commands: extensionList(database()).filter(ext => ext.enabled).flatMap(ext => ext.commands) };
}

export async function GET(request: Request) {
  try {
    workspaceRequest(request);
    const query = new URL(request.url).searchParams;
    const memory = query.get("memory");
    if (memory) return Response.json(query.has("history") ? recentSummaries(memory) : memoryStatus(memory));
    const id = query.get("chat");
    if (!id) return Response.json(library());
    if (new URL(request.url).searchParams.get("format") === "jsonl") return new Response(exportChatFile(id), { headers: { "Content-Type": "application/x-ndjson", "Content-Disposition": 'attachment; filename="chat-' + encodeURIComponent(id) + '.jsonl"' } });
    return Response.json(chatSession(id));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    workspaceRequest(request);
    const body = await fields(request, new URL(request.url).searchParams.get("format") === "jsonl" ? 24_000_000 : mediaRequestLimit);
    const id = field(body, "id", 64);
    switch (body.action) {
      case "chat-options":
        return Response.json(changeChatOptions(id, readChatOptions(body), readImage(body.background),
          body.profileId === undefined ? undefined : body.profileId === null ? null : field(body, "profileId", 64) || null, body.rememberGeneration === true));
      case "revise-summary":
        reviseSummary(id, positiveInteger(body.covered), field(body, "previous", null, true), field(body, "summary", null, true));
        return Response.json(chatPreferences(id));
      case "summarize-chat": {
        const job = beginMemorySummary(id, true);
        if (job) after(() => summarizeChat(id, job));
        return Response.json(chatPreferences(id));
      }
      case "chat-persona":
        chooseChatPersona(id, field(body, "personaId", 64) || null);
        return Response.json(chatSession(id));
      case "extension-command": {
        const match = /^\/([a-z][a-z0-9_-]*)(?:\s+(\d{1,8}))?$/.exec(field(body, "command", 128, true));
        if (!match) throw new RequestError("Use a command followed by an optional message number.");
        const hook = await prepareExtensions(database(), match[1]);
        if (!hook) throw new RequestError("Enable this extension in Settings first.");
        runExtensionCommand(id, hook, match[2] === undefined ? undefined : Number(match[2]));
        return Response.json(chatSession(id));
      }
      case "edit-message": {
        const hook = await prepareExtensions(database());
        const content = body.content;
        if (typeof content !== "string" || content.length > 2_000_000) throw new RequestError("Enter a message under 2,000,000 characters.");
        const current = conversation(id);
        const index = current?.messages.findIndex(m => m.id === body.messageId) ?? -1;
        const edited = current && index >= 0 ? applyRules(withScopedRules(connectionAdvanced(chatModelConnection(id).connection),originalFields(current.chat.character_id).regex_scripts),content,current.messages[index].role==="user"?1:2,"save",current.messages.length-1-index,current.chat.persona || "you",current.chat.character,true) : content;
        const media = body.media;
        const message = current?.messages[index];
        if (message?.role === "user" && hasUnclosedPlan(edited)) throw new RequestError(unclosedPlanMessage);
        if (media != null) {
          const cfg = connectionAdvanced(chatModelConnection(id).connection);
          const user = message?.role === "user";
          if (!validMedia(media, attachmentKinds(user && cfg.enabled && cfg.audio, user && cfg.enabled && cfg.video), message?.media)) {
            throw new RequestError("Choose up to 8 supported attachments, 8 MiB each and 24 MiB in total.");
          }
        }
        if (!edited.trim() && !(media === undefined ? current?.messages[index]?.media : media)) {
          throw new RequestError("Add text or an attachment before saving.");
        }
        const warning = editChatMessage(id, positiveInteger(body.messageId), edited, media, hook);
        return Response.json(chatSession(id, warning));
      }
      case "delete-messages": {
        const revision = body.revision;
        if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new RequestError("Invalid chat revision.");
        deleteMessagesFrom(id, positiveInteger(body.messageId), revision);
        return Response.json(chatSession(id));
      }
      case "select-variant": {
        const warning = selectChatVariant(id, positiveInteger(body.messageId), positiveInteger(body.variant), await prepareExtensions(database()));
        return Response.json(chatSession(id, warning));
      }
      case "fork-chat":
        return Response.json({ id: forkChat(id, positiveInteger(body.messageId)) });
      case "chat-profile": {
        chooseChatProfile(id, field(body, "profileId", 64) || null);
        return Response.json(body.includeMessages === true ? chatSession(id) : chatPreferences(id));
      }
      case "chat-thinking":
        return Response.json(chooseChatThinking(id, field(body, "profileId", 64, true), field(body, "level", 32)));
      case "save-character": {
        if (id && !character(id)) throw new RequestError("Character not found.", 404);
        const item = {
          id: id || crypto.randomUUID(),
          name: field(body, "name", 80, true),
          nickname: body.nickname === undefined ? undefined : field(body, "nickname", 80),
          description: field(body, "description", 600),
          instructions: field(body, "instructions", TEXT_LIMIT, true),
          greeting: field(body, "greeting", GREETING_LIMIT),
          alternateGreetings: body.alternateGreetings === undefined ? undefined : alternateGreetings(body.alternateGreetings),
          tags: field(body, "tags", 5_000),
        };
        const links = body.lorebookIds;
        if (links !== undefined && (!Array.isArray(links) ||
            links.some(id => typeof id !== "string" || !id || id.length > 64) || new Set(links).size !== links.length)) {
          throw new RequestError("Choose a valid list of lorebooks.");
        }
        const image = readImage(body.portrait);
        let portrait: Buffer | null | undefined = image == null ? image : undefined;
        if (image) {
          try {
            portrait = await sharp(image.bytes, { limitInputPixels: 32_000_000 })
              .rotate().resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).png().toBuffer();
          } catch { throw new RequestError("Dundra could not decode that portrait. Choose a different image."); }
        }
        saveCharacter(item, { portrait, lorebookIds: links });
        break;
      }
      case "save-persona":
        if (id && !persona(id)) throw new RequestError("Persona not found.", 404);
        savePersona({ id: id || crypto.randomUUID(), name: field(body, "name", 80, true), description: field(body, "description", null) }, readImage(body.portrait));
        break;
      case "default-persona":
        setWorkspacePersona(field(body, "personaId", 64) || null);
        break;
      case "import-chat": {
        const item = character(field(body, "character", 64, true));
        if (!item) throw new RequestError("Choose a character for this chat.");
        const imported = importChatFile(item, field(body, "text", 12_500_000, true), field(body, "title", 100));
        return Response.json(body.open === true ? chatSession(imported) : library());
      }
      case "start-chat": {
        const item = character(field(body, "character", 64, true));
        const playerId = body.persona === undefined ? (item?.defaultPersonaId ?? workspacePersonaId()) : field(body, "persona", 64);
        const player = playerId ? persona(playerId) : undefined;
        if (!item || (playerId && !player)) throw new RequestError("Character or persona not found.", 404);
        const openings = [item.greeting, ...(item.alternateGreetings || [])].filter(Boolean);
        const opening = body.opening ?? 0;
        if (typeof opening !== "number" || !Number.isInteger(opening) || opening < 0 || opening >= Math.max(1, openings.length)) {
          throw new RequestError("This opening message is no longer available.");
        }
        return Response.json({ id: startChat(item, player, opening, body.rememberPersona === true) });
      }
      case "rename-chat":
        if (!renameChat(id, field(body, "title", 100, true))) throw new RequestError("Chat not found.", 404);
        break;
      case "delete-chat":
        if (!deleteChat(id)) throw new RequestError("Chat not found.", 404);
        break;
      default:
        throw new RequestError("Unknown action.");
    }
    return Response.json(library());
  } catch (error) {
    return failure(error);
  }
}
