import { createHash } from "node:crypto";
import { activeLore } from "../../../lib/lore-activation";
import { countTextTokens } from "../../../lib/tokens";
import { planContext } from "../../../lib/plans";
import { chatHistoryText } from "../../../lib/chat-text";
import { workspaceRequest } from "../../../lib/access";
import { fields, field, failure, RequestError } from "../../../lib/http";
import { readImage } from "../../../lib/media";
import { blankLoreEntry, lorebookFileLimit, loreImageBytes, readLorebook, type Lorebook, type LoreEntry, type LoreResult, type LoreScope } from "../../../lib/lorebook";
import { appendMemoryEntry, character, chatOptions, conversation, loreTiming, chatLorebookLinks, deleteLorebook, lorebook, lorebookList, loreLinks, saveLorebook, setLoreLink } from "../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function version(book: Lorebook) {
  return createHash("sha256").update(JSON.stringify(book)).digest("hex");
}

function testKeys(book: Lorebook, body: Record<string, unknown>): LoreResult {
  const sample = planContext(field(body, "sample", 8000));
  const chatId = field(body, "chat", 64);
  const session = chatId ? conversation(chatId, false) : undefined;
  if (chatId && !session) throw new RequestError("Chat not found.", 404);
  const actor = session && character(session.chat.character_id);
  const depth = book.entries.reduce((max, entry) => Math.max(max, entry.scanDepth ?? 0), book.scan_depth);
  const formats = session && chatOptions(chatId).formats;
  const history = session && formats ? session.messages.slice(-depth).map(message => ({
    content: chatHistoryText(message, formats, session.chat.character, session.chat.persona || "you")
  })) : [];
  if (sample) history.push({ content: sample });
  const trace = new Map<LoreEntry, string>();
  const result = activeLore([book], history, {
    character: actor?.name || field(body, "character", 80), characterId: actor?.id, nickname: session?.chat.character,
    tags: actor?.tags.split(",") ?? field(body, "tags", 200).split(","), trigger: "normal",
    seed: chatId || "preview", previous: session ? loreTiming(chatId) : undefined,
    messageCount: (session?.messages.length ?? 0) + Number(!!sample),
  }, trace);
  const selected = new Set(result.matched.map(match => match.id));
  const matches = book.entries.map(entry => ({
    id: entry.id, active: selected.has(entry.id), reason: trace.get(entry) ?? "Waiting for recursion",
    tokens: selected.has(entry.id) ? countTextTokens(entry.content) : 0,
  }));
  return { matches, tokens: matches.reduce((total, match) => total + match.tokens, 0),
    images: result.visualEntries.reduce((total, entry) => total + entry.images.length, 0) };
}

function scope(value: unknown): LoreScope {
  if (value === "chat" || value === "character" || value === "persona") return value;
  throw new RequestError("Choose a valid lorebook link target.");
}

export function GET(request: Request) {
  try {
    workspaceRequest(request);
    const query = new URL(request.url).searchParams;
    const id = query.get("book");
    if (id) {
      const book = lorebook(id);
      if (!book) throw new RequestError("Lorebook not found.", 404);
      return Response.json({ ...book, version: version(book) });
    }
    const kind = query.get("scope");
    const owner = query.get("owner") || "";
    if (kind === "chat") {
      const links = chatLorebookLinks(owner);
      if (!links) throw new RequestError("Chat not found.", 404);
      return Response.json({ books: lorebookList(owner), ...links });
    }
    return Response.json({ books: lorebookList(), direct: kind ? loreLinks(scope(kind), owner) : [], inherited: [] });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    workspaceRequest(request);
    const body = await fields(request, lorebookFileLimit);
    const id = field(body, "id", 64);
    switch (body.action) {
      case "remember": {
        const keys = field(body, "keys", 8000).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        if (!keys.length && !body.constant) throw new RequestError("Add a key or choose Always active.");
        if (keys.length > 100 || keys.some(key => key.length > 200)) throw new RequestError("Use up to 100 keys of 200 characters each.");
        const content = field(body, "content", 20000, true);
        appendMemoryEntry(id, {
          ...blankLoreEntry(), keys, content, name: field(body, "name", 100) || (keys[0] || content).slice(0, 70),
          constant: body.constant === true, position: "after_char", preventRecursion: true,
        });
        return Response.json({ ok: true });
      }
      case "link":
        if (typeof body.enabled !== "boolean") throw new RequestError("Choose whether to link this lorebook.");
        setLoreLink(scope(body.scope), field(body, "owner", 64, true), id, body.enabled);
        return Response.json({ ok: true });
      case "delete":
        deleteLorebook(id);
        return Response.json({ ok: true });
      case "test":
      case "save": {
        let normalized;
        try { normalized = readLorebook(body.book, field(body, "filename", 100) || undefined); }
        catch (error) { throw new RequestError(error instanceof Error ? error.message : "Invalid lorebook."); }
        if (body.action === "test") return Response.json(testKeys({ ...normalized, id }, body));
        for (const entry of normalized.entries) {
          for (const image of entry.images ?? []) {
            if (readImage(image)!.bytes.byteLength > loreImageBytes) throw new RequestError("Choose images up to 1 MB each.", 413);
          }
        }
        const book = { ...normalized, id: id || crypto.randomUUID() };
        const previous = id && lorebook(id);
        if (id && !previous) throw new RequestError("Lorebook not found.", 404);
        if (previous && body.version && body.version !== version(previous)) {
          throw new RequestError("This book changed elsewhere. Export your edits before reopening it so you keep both versions.", 409);
        }
        saveLorebook(book);
        const saved = lorebook(book.id)!;
        return Response.json({ ...saved, version: version(saved) });
      }
      default: throw new RequestError("Unknown lorebook action.");
    }
  } catch (error) { return failure(error); }
}
