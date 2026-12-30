import type { DatabaseSync } from "node:sqlite";
import { unzipSync } from "fflate";
import { getQuickJS, runGuest, type Bundle, type Invocation } from "./extension-engine";
import { RequestError } from "./http";

const maxZip = 5 * 1024 * 1024;

export async function archiveBytes(response: Request | Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new RequestError("Choose a ZIP file.");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > maxZip) throw new RequestError("Choose a ZIP under 5 MiB.");
      parts.push(part.value);
    }
    return Buffer.concat(parts);
  } finally { await reader.cancel(); }
}

export async function githubArchive(url: string) {
  const repo = /^https:\/\/github\.com\/([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100}?)\/?$/i.exec(url);
  const name = repo?.[2].replace(/\.git$/i, "");
  if (!repo || !name || /^\.+$/.test(name)) throw new RequestError("Paste a public GitHub repository URL, like https://github.com/owner/repo.");
  const slug = repo[1] + "/" + name;
  try {
    const response = await fetch("https://codeload.github.com/" + slug + "/zip/HEAD", {
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return { bytes: await archiveBytes(response), source: "https://github.com/" + slug };
    await response.body?.cancel();
  } catch (error) {
    if (error instanceof RequestError) throw error;
  }
  throw new RequestError("Couldn’t download the public repository. Check the link or upload its ZIP.");
}

function unpack(bytes: Uint8Array) {
  const paths = new Set<string>();
  let total = 0;
  const entries = unzipSync(bytes, { filter({ name, originalSize, size }) {
    if (!/\.(?:m?js|json)$/i.test(name) || name.startsWith("__MACOSX/")) return false;
    total += Math.max(size, originalSize);
    if (total > 4_000_000 || paths.size >= 300 || paths.has(name) ||
        name.length > 300 || /[\\:\x00-\x1f]/.test(name) || name.split("/").some(part => !part || part === "." || part === ".."))
      throw new RequestError("The ZIP has unsafe paths, duplicates or too much code (4 MB max).");
    paths.add(name);
    return true;
  }});
  const manifests = [...paths].filter(name => /^([^/]+\/)?manifest\.json$/.test(name));
  if (manifests.length !== 1) throw new RequestError("Choose an extension with one manifest.json at its root.");
  const root = manifests[0].slice(0, -"manifest.json".length);
  const read = (file: string) => new TextDecoder("utf-8", { fatal: true }).decode(entries[file]);
  const manifest = JSON.parse(read(manifests[0]));
  const name = manifest.display_name ?? manifest.name;
  if (typeof name !== "string" || !name.trim() || name.length > 100 || typeof manifest.js !== "string")
    throw new RequestError("The manifest needs a display_name and a JavaScript entry file.");
  if (manifest.requires?.length) throw new RequestError("Extensions that require other services aren’t supported.");
  const entry = manifest.js.replace(/^\.\//, "");
  const files = Object.fromEntries([...paths].filter(path => path.startsWith(root) && /\.m?js$/i.test(path))
    .map(path => [path.slice(root.length), read(path)]));
  if (!Object.hasOwn(files, entry)) throw new RequestError("The script named in manifest.json is missing.");
  return { name: name.trim(), version: String(manifest.version ?? "").slice(0, 40), bundle: { entry, files } };
}

export async function installExtension(db: DatabaseSync, bytes: Uint8Array, source: string) {
  try {
    const { name, version, bundle } = unpack(bytes);
    const { commands } = runGuest(await getQuickJS(), bundle, { chat: [] });
    if (db.prepare("SELECT 1 FROM extensions WHERE name=? COLLATE NOCASE").get(name))
      throw new RequestError("Already installed. Remove the old version before installing this one.");
    if (Number(db.prepare("SELECT count(*) n FROM extensions").get()?.n) >= 24) throw new RequestError("Remove an extension before adding another.");
    db.prepare("INSERT INTO extensions (id,name,version,source,commands,bundle) VALUES (?,?,?,?,?,?)")
      .run(crypto.randomUUID(), name, version, source, JSON.stringify(commands), JSON.stringify(bundle));
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("Couldn’t read this extension. Check the ZIP and its manifest.");
  }
}

export function extensionList(db: DatabaseSync) {
  return db.prepare("SELECT id,name,version,source,commands,enabled FROM extensions ORDER BY rowid").all()
    .map(row => ({ id: String(row.id), name: String(row.name), source: String(row.source),
      version: String(row.version), commands: JSON.parse(String(row.commands)) as string[], enabled: Boolean(row.enabled) }));
}

export function changeExtension(db: DatabaseSync, action: string, id: string) {
  if (action === "remove") {
    db.prepare("DELETE FROM extensions WHERE id=?").run(id);
    return;
  }
  if (action !== "enable" && action !== "disable") throw new RequestError("Unknown extension action.");
  const all = extensionList(db);
  const target = all.find(e => e.id === id);
  if (!target) throw new RequestError("Extension not found.", 404);
  if (action === "enable" && all.some(e => e.enabled && e.id !== id && e.commands.some(c => target.commands.includes(c))))
    throw new RequestError("Another enabled extension already handles this slash command.");
  db.prepare("UPDATE extensions SET enabled=? WHERE id=?").run(Number(action === "enable"), id);
}

export type ExtensionHook = (chat: string, message: number | bigint, event?: Invocation["event"]) => string | undefined;

// Prepare WASM before opening a write transaction. Commit the selected swipe and
// its private extension metadata together with the original message operation.
export async function prepareExtensions(db: DatabaseSync, command?: string): Promise<ExtensionHook | undefined> {
  const enabled = extensionList(db).filter(e => e.enabled && (!command || e.commands.includes(command)));
  if (!enabled.length) return;
  const engine = await getQuickJS();
  return (chat, message, event) => {
    const row = db.prepare(`SELECT m.content, COALESCE(v.ordinal,1) ordinal FROM messages m
      LEFT JOIN message_variants v ON m.id=v.message_id AND v.active=1
      WHERE m.id=? AND m.chat_id=? AND m.role='assistant'`).get(message, chat);
    if (!row) return;
    const ordinal = Number(row.ordinal);
    const lines: Invocation["chat"] = [];
    let size = String(row.content).length;
    for (const prior of db.prepare("SELECT role,content FROM messages WHERE chat_id=? AND id<? ORDER BY id DESC LIMIT 500").iterate(chat, message)) {
      size += String(prior.content).length;
      if (size > 2_500_000) break;
      lines.push({ mes: String(prior.content), is_user: prior.role === "user" });
    }
    lines.reverse();
    let text = String(row.content);
    const start = Date.now();
    for (const ext of enabled) {
      const previous = text;
      try {
        if (Date.now() - start > 1000) throw new RequestError("Extension time limit reached.");
        const saved = db.prepare("SELECT bundle FROM extensions WHERE id=? AND enabled=1").get(ext.id);
        if (!saved) continue;
        const bundle: Bundle = JSON.parse(String(saved.bundle));
        const meta = db.prepare("SELECT data FROM extension_data WHERE extension_id=? AND message_id=? AND ordinal=?").get(ext.id, message, ordinal);
        const extra = meta ? JSON.parse(String(meta.data)) : {};
        const result = runGuest(engine, bundle, { chat: [...lines, { mes: text, is_user: false, extra }], event, command });
        if (typeof result.text !== "string" || (!result.text.trim() && result.text !== previous) || result.text.length > 2_000_000)
          throw new RequestError("Invalid message returned.");
        const data = JSON.stringify(result.extra ?? {});
        if (data.length > 6_000_000) throw new RequestError("Extension metadata is too large.");
        if (data !== (meta?.data ?? "{}")) db.prepare("INSERT OR REPLACE INTO extension_data VALUES (?,?,?,?)").run(ext.id, message, ordinal, data);
        text = result.text;
      } catch (error) {
        const warning = ext.name + " · " + (error instanceof RequestError ? error.message : "Couldn’t process this message.");
        if (command) throw new RequestError(warning);
        return warning;
      }
      if (text !== previous) {
        db.prepare("UPDATE messages SET content=? WHERE id=?").run(text, message);
        db.prepare("UPDATE message_variants SET content=? WHERE message_id=? AND active=1").run(text, message);
      }
    }
  };
}
