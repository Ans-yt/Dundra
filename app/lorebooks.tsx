"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, LibraryBig, TriangleAlert, ClipboardPaste, BookOpen, ChevronDown, ChevronRight, Copy, Download, FlaskConical, Image as ImageIcon, Pencil, Plus, Search, Trash2, Undo2, Upload, X } from "lucide-react";
import { blankLoreEntry, lorebookFileLimit, loreEntryLimit, type Lorebook, type LoreEntry, type LoreResult, type LoreScope } from "../lib/lorebook";
import { AppAlert } from "./alerts";
import { readResponse } from "./request";
import { networkProblem, type Problem } from "../lib/diagnostics";
import { LoreEntryFields } from "./lore-entry-fields";
import { SettingsSwitch } from "./setting-help";
import { PresetDialog } from "./preset-dialog";
import { downloadJson } from "./tavern-editors";

import type { ChatPreferences } from "../lib/types";

const api = "/api/lorebooks";
type Links = { books: { id: string; name: string; count: number }[]; direct: string[]; inherited: string[]; character?: string[]; persona?: string[]; memoryBookId?: string | null };
const empty: Links = { books: [], direct: [], inherited: [] };

async function read<T>(query = "", body?: object): Promise<T> {
  const response = await fetch(api + query, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : { cache: "no-store" });
  return readResponse<T>(response);
}

function changed() { window.dispatchEvent(new Event("lorebooks-change")); }

function useBooks(query: string, enabled = true, refreshKey?: string | null) {
  const [data, setData] = useState<Links | null>(null);
  const [error, setError] = useState<Problem | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let revision = 0;
    function refresh() {
      const current = ++revision;
      read<Links>(query).then(result => {
        if (active && revision === current) { setData(result); setError(null); }
      }).catch(cause => { if (active && revision === current) setError(networkProblem(cause, "Load lorebooks")); });
    }
    refresh();
    window.addEventListener("lorebooks-change", refresh);
    return () => { active = false; window.removeEventListener("lorebooks-change", refresh); };
  }, [query, enabled, refreshKey]);
  return { data: data ?? empty, loading: data === null && !error, error, setData };
}

export function LoreLinks({ scope, id, contextKey, disabled, matches, draft, warning }: { warning?: string; matches?: ChatPreferences['loreMatches']; draft?: string; scope: LoreScope; id: string; contextKey?: string | null; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [manage, setManage] = useState<{ book?: string; entry?: string }>();
  const [search, setSearch] = useState("");
  const [showMatches, setShowMatches] = useState(true);
  const links = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!open || manage) return;
    function closeOutside(event: PointerEvent) {
      if (links.current && !links.current.contains(event.target as Node)) links.current.open = false;
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open, manage]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  const query = "?" + new URLSearchParams({ scope, owner: id });
  const { data, loading, error: loadError, setData } = useBooks(query, scope === "chat" || open, contextKey);
  const active = data.books.filter(book => data.direct.includes(book.id) || data.inherited.includes(book.id));
  const names = new Map(data.books.map(book => [book.id, book.name]));
  const filter = data.books.length > 4 ? search.trim().toLowerCase() : "";
  const visible = filter ? data.books.filter(book => book.name.toLowerCase().includes(filter)) : data.books;
  const isChat = scope === "chat";
  const label = !isChat ? "Linked lorebooks" : active.length === 1 ? active[0].name
    : active.length ? active.length + " lorebooks" : "Lorebooks";
  const matchCount = matches?.length ?? 0;
  const matchLabel = matchCount === 1 ? "1 active entry" : matchCount + " active entries";
  const title = [active.map(book => book.name).join(", ") || label, isChat && matchLabel, warning].filter(Boolean).join(" · ");

  async function toggleBook(bookId: string, linked: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setData({ ...data, direct: linked ? data.direct.filter(key => key !== bookId) : [...data.direct, bookId] });
    try {
      await read("", { action: "link", scope, owner: id, id: bookId, enabled: !linked });
      changed();
    } catch (cause) {
      setData(data);
      setError(networkProblem(cause, "Update lorebook link"));
    } finally { setBusy(false); }
  }

  return <>
    <details ref={links} onKeyDown={event => {
      if (event.key === "Escape" && !manage && links.current?.open) {
        links.current.open = false;
        links.current.querySelector("summary")?.focus();
      }
    }} className={"lore-links lore-links-" + scope} onToggle={event => {
      const expanded = event.currentTarget.open;
      setOpen(expanded);
      if (!expanded) setSearch("");
    }}>
      <summary title={title} className={isChat ? "lore-trigger" : "persona-lore-summary"}
        aria-label={isChat ? (active.length ? "Lorebooks · " : "") + title : undefined} data-linked={active.length > 0}>
        {warning ? <TriangleAlert className="book-warning" size={16} /> : <BookOpen size={16} aria-hidden="true" />}
        <span>{label}</span>
        {matchCount > 0 && <span className="book-activity" title={matchLabel + " in saved chat"}>
          <Bookmark size={12} fill="currentColor" aria-hidden="true" />{matchCount}
        </span>}
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <div className="lore-menu">
        {isChat && <div className="book-menu-heading">
          <h2>Lorebooks</h2>
          <span role="status">{active.length} linked</span>
        </div>}
        {(error || loadError) && <AppAlert {...(error || loadError)!} />}
        {warning && <AppAlert tone="warning" message={warning} />}
        {data.books.length > 4 && <div className="book-filter">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Filter lorebooks" placeholder="Find a lorebook…" value={search}
            onChange={event => setSearch(event.target.value)} />
        </div>}
        <div className="book-options" role="group" aria-label="Link lorebooks" aria-busy={busy || loading}>
          {!visible.length && !loadError && <p role="status">
            {loading ? "Loading lorebooks…" : filter ? "No matching lorebooks" : "No lorebooks yet."}
          </p>}
          {visible.map(book => {
            const linked = data.direct.includes(book.id);
            const inherited = data.inherited.includes(book.id);
            const memory = book.id === data.memoryBookId;
            const origins = [
              data.character?.includes(book.id) && "character",
              data.persona?.includes(book.id) && "persona",
            ].filter(Boolean).join(" and ");
            const source = memory ? (inherited ? "Chat memory" : "Memory paused")
              : origins ? (linked ? "Also from " : "From ") + origins : "";
            return <div key={book.id} className="book-link-row">
              <label className="lore-link-option">
                <input type="checkbox" checked={linked || inherited} disabled={disabled || memory || (inherited && !linked)}
                  aria-disabled={busy || undefined} onChange={() => void toggleBook(book.id, linked)} />
                <span className="book-link-name">{book.name}
                  {source && <small>{source}</small>}
                </span>
                <span className="book-size">{book.count} {book.count === 1 ? "entry" : "entries"}</span>
              </label>
              <button type="button" className="book-edit" title="Edit lorebook" aria-label={"Edit " + book.name}
                onClick={() => setManage({ book: book.id })}><Pencil size={15} aria-hidden="true" /></button>
            </div>;
          })}
        </div>
        {!!matches?.length && <section className="book-matches">
          <button type="button" className="book-matches-toggle" aria-expanded={showMatches}
            onClick={() => setShowMatches(value => !value)}>
            <span>Active in saved chat</span><span className="book-match-count">{matches.length}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          {showMatches && <div className="book-match-list">
            {matches.map(match => {
              const source = match.bookId ? names.get(match.bookId) : "Character card";
              const content = <>
                <Bookmark size={14} aria-hidden="true" />
                <span>{match.name}</span>
                {source && <small title={source}>{source}</small>}
              </>;
              return match.bookId
                ? <button className="book-match" type="button" key={match.bookId + "/" + match.id}
                  onClick={() => setManage({ book: match.bookId, entry: match.id })}>
                  {content}<ChevronRight size={15} aria-hidden="true" />
                </button>
                : <div className="book-match" key={"card/" + match.id}>{content}</div>;
            })}
          </div>}
        </section>}
        <button type="button" className="book-manage" onClick={() => setManage({})}>
          <LibraryBig size={16} aria-hidden="true" />Manage lorebooks
        </button>
      </div>
    </details>
    {manage && <PresetDialog title="Lorebooks" close={() => setManage(undefined)}>
      <LorebookEditor chatId={scope === "chat" ? id : undefined} initialBook={manage.book} initialEntry={manage.entry} sample={draft} />
    </PresetDialog>}
  </>;
}

export function RememberMessage({ chatId, content, close }: { chatId: string; content: string; close: () => void }) {
  const [name, setName] = useState("");
  const [text, setText] = useState(content.slice(0, 20000));
  const [keys, setKeys] = useState("");
  const [constant, setConstant] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = Boolean(name || keys || constant || text !== content.slice(0, 20000));
  const valid = text.trim() && (constant || keys.trim());
  return <PresetDialog title="Save to lorebook memory" close={() => { if (!saving) close(); }}>
    <form className="memory-form" data-unsaved={dirty} onSubmit={async event => {
      event.preventDefault();
      if (!valid || saving) return;
      setSaving(true);
      try {
        await read("", { action: "remember", id: chatId, name, content: text, keys, constant });
        changed(); close();
      } catch (cause) {
        setError(networkProblem(cause, "Save memory"));
        setSaving(false);
      }
    }}>
      <div className="memory-form-body">
        <section className="memory-settings-section">
          <small>Saved only in this chat. This memory stays when you edit a message or switch replies.</small>
          <label>Entry name<input placeholder="Optional" maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
          <label>Memory<textarea required maxLength={20000} rows={6} value={text} onChange={event => setText(event.target.value)}/></label>
          {content.length > 20000 && <small>The excerpt starts with the first 20,000 characters.</small>}
          <SettingsSwitch label="Always active" checked={constant} onChange={setConstant}
            help="Include this memory without waiting for a keyword, within the book’s token budget."/>
          {!constant && <label>Activation keys<textarea rows={2} placeholder="One word or phrase per line" required maxLength={8000} value={keys} onChange={event => setKeys(event.target.value)}/></label>}
          {error && <AppAlert {...error}/>}
        </section>
      </div>
      <footer className="preset-dialog-actions">
        <button type="button" className="quiet" disabled={saving} onClick={close}>Cancel</button>
        <button className="primary" disabled={!valid || saving}>{saving ? "Saving…" : "Save memory"}</button>
      </footer>
    </form>
  </PresetDialog>;
}

export function LorebookEditor({ chatId, initialBook, initialEntry, sample = "", create, onSaved, onDirty, memoryOnly }: {
  memoryOnly?: boolean;
  initialEntry?: string; sample?: string; onDirty?: (value: boolean) => void;
  chatId?: string; initialBook?: string; create?: boolean; onSaved?: (book: Lorebook) => void;
} = {}) {
  const { data, error: loadError } = useBooks(chatId ? "?" + new URLSearchParams({ scope: "chat", owner: chatId }) : "");
  const [book, setBook] = useState<Lorebook | undefined>(() => create ? { id: "", name: "", scan_depth: 4, entries: [] } : undefined);
  const [original, setOriginal] = useState(book);
  const dirty = original !== book;
  useEffect(() => { onDirty?.(dirty); }, [onDirty, dirty]);
  const [opening, setOpening] = useState(Boolean(initialBook));
  useEffect(() => {
    if (!initialBook) return;
    let active = true;
    read<Lorebook>("?book=" + encodeURIComponent(initialBook)).then(item => {
      if (active) {
        selectBook(item, initialEntry);
        if (initialEntry) requestAnimationFrame(() => entries.current?.querySelector("details[open]")?.scrollIntoView({ block: "nearest" }));
      }
    }).catch(cause => { if (active) setError(networkProblem(cause, "Open lorebook")); }).finally(() => { if (active) setOpening(false); });
    return () => { active = false; };
  }, [initialBook, initialEntry]);
  const [saving, setSaving] = useState(false);
  const [readingImages, setReadingImages] = useState(false);
  const busy = saving || readingImages || opening;
  const [status, setStatus] = useState("");
  const [error, setError] = useState<Problem | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [query, setQuery] = useState("");
  const [openEntry, setOpenEntry] = useState<string>();
  const entries = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(60);
  const [mode, setMode] = useState("all");
  const [order, setOrder] = useState("book");
  const [undo, setUndo] = useState<{ entry: LoreEntry; index: number }>();
  const [testOpen, setTestOpen] = useState(false);
  const [test, setTest] = useState(sample);
  const [actor, setActor] = useState("");
  const [tags, setTags] = useState("");
  const [result, setResult] = useState<LoreResult>();
  const [discard, setDiscard] = useState<() => void>();

  function guard(next: () => void) {
    if (dirty) setDiscard(() => next);
    else next();
  }

  const [paste, setPaste] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<Problem | null>(null);

  async function importBook(text: string, filename?: string) {
    if (new Blob([text]).size >= lorebookFileLimit) throw Error("Choose a lorebook under 12 MB.");
    const raw = text.trim();
    if (!raw) throw Error("Paste some text or a lorebook export.");
    const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(raw);
    const content = fence ? fence[1].trim() : raw;
    let source: unknown;
    if (filename !== undefined || fence || /^(?:\{|\[\s*(?:\{|\]|$))/.test(content)) {
      try { source = JSON.parse(content); }
      catch { throw Error("Invalid JSON. Check the quotes, commas and closing brackets."); }
    } else {
      if (content.length > 20_000) throw Error("Plain text is limited to 20,000 characters per entry. Split the text or paste a JSON lorebook.");
      const name = content.split(/\r?\n/, 1)[0].replace(/^#+\s*/, "").slice(0, 80) || "Pasted lore";
      source = { name, entries: [{ ...blankLoreEntry(), name, content, constant: true }] };
    }
    const imported = await read<Lorebook>("", { action: "save", book: source, filename: filename ?? "Pasted lorebook" });
    selectBook(imported);
    changed();
    onSaved?.(imported);
    setStatus("Lorebook imported.");
  }

  function importPaste(text: string) {
    guard(() => void perform(async () => {
      setPasteError(null);
      try { await importBook(text); }
      catch (cause) { setPasteError(networkProblem(cause, "Paste lorebook")); }
    }));
  }

  function selectBook(item?: Lorebook, entry?: string) {
    setPaste(null); setPasteError(null);
    setBook(item); setOriginal(item); setOpenEntry(entry); setQuery(""); setMode("all");
    setLimit(Math.max(60, (item?.entries.findIndex(row => row.id === entry) ?? -1) + 1));
    setTestOpen(false); setResult(undefined); setOrder("book"); setUndo(undefined);
    setDeletePending(false); setError(null); setStatus("");
  }

  function openBook(id: string) {
    guard(() => void perform(async () => selectBook(id ? await read<Lorebook>("?book=" + encodeURIComponent(id)) : undefined)));
  }

  function edit(next: Lorebook) {
    setBook(next);
    setResult(undefined);
    if (mode === "matched") setMode("all");
    setStatus("");
  }

  function focusEntry(id: string) {
    setQuery(""); setMode("all"); setOrder("book"); setLimit(Math.max(60, (book?.entries.findIndex(entry => entry.id === id) ?? 0) + 1)); setOpenEntry(id);
    requestAnimationFrame(() => entries.current?.querySelector<HTMLInputElement>(".lore-entry[open] .lore-entry-body input:not([type=checkbox])")?.focus());
  }

  function addEntry(source?: LoreEntry) {
    if (!book || book.entries.length >= loreEntryLimit) return;
    const entry = blankLoreEntry();
    if (source) Object.assign(entry, source, { id: entry.id, name: ((source.name || "Entry") + " copy").slice(0, 100) });
    edit({ ...book, entries: [entry, ...book.entries] });
    focusEntry(entry.id);
  }

  async function saveBook() {
    if (!book || busy || !book.name.trim() || book.scan_depth < 1 || book.scan_depth > 100) return;
    await perform(async () => {
      const saved = await read<Lorebook>("", { action: "save", id: book.id, version: book.version, book });
      setBook(saved); setOriginal(saved); setUndo(undefined);
      changed(); setStatus("Lorebook saved."); onSaved?.(saved);
    });
  }

  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 3000);
    return () => clearTimeout(timer);
  }, [status]);

  async function perform(run: () => Promise<void>) {
    setSaving(true);
    setError(null);
    setStatus("");
    try { await run(); }
    catch (cause) { setError(networkProblem(cause, "Lorebook editor")); }
    finally { setSaving(false); }
  }

  function patchEntry(id: string, update: Partial<LoreEntry>) {
    if (book) edit({ ...book, entries: book.entries.map(entry => entry.id === id ? { ...entry, ...update } : entry) });
  }

  const filter = query.trim().toLowerCase();
  const matches = new Map(result?.matches.map(hit => [hit.id, hit]));
  const matched = result ? book?.entries.filter(entry => matches.get(entry.id)?.active) ?? [] : [];
  const visibleEntries = book?.entries.filter(entry => {
    if (openEntry === entry.id && mode !== "matched") return true;
    if (filter && ![entry.name, ...entry.keys, ...entry.secondary_keys, ...(entry.tags ?? []), ...(entry.characterTags ?? []), entry.content, entry.group, entry.automationId].some(text => text?.toLowerCase().includes(filter))) return false;
    switch (mode) {
      case "matched": return matches.get(entry.id)?.active;
      case "disabled": return !entry.enabled;
      case "constant": return entry.constant;
      case "missing": return entry.enabled && ((!entry.keys.length && !entry.constant) || (!entry.content.trim() && !(book.image_attachments && entry.images?.length)));
      default: return true;
    }
  }) ?? [];
  if (order === "name") visibleEntries.sort((a,b) => a.name.localeCompare(b.name));
  if (order === "priority") visibleEntries.sort((a,b) => b.insertion_order - a.insertion_order);
  if (order === "reverse") visibleEntries.reverse();
  const memory = book?.id && data.memoryBookId === book.id;
  return <div className="lore-editor settings-stack" data-unsaved={dirty} onKeyDown={event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveBook();
    }
  }}>
    {discard && <PresetDialog compact title="Discard lorebook edits?" close={() => setDiscard(undefined)}>
      <p className="dialog-message">Changes to this book haven’t been saved.</p>
      <footer className="preset-dialog-actions"><button type="button" className="secondary" onClick={() => setDiscard(undefined)}>Keep editing</button>
        <button type="button" className="quiet danger" onClick={() => { setDiscard(undefined); discard(); }}>Discard</button>
      </footer>
    </PresetDialog>}
    {memoryOnly && book ? null : <section className="settings-panel lore-library">
      <h2>Lorebooks</h2>
      <div className="lore-library-controls">
      <label>Saved lorebook<select value={book?.id || ""} disabled={busy || !data.books.length} onChange={event => openBook(event.target.value)}>
        <option value="">{opening ? "Opening lorebook…" : book && !book.id ? "New lorebook" : data.books.length ? "Choose a lorebook" : "No saved lorebooks"}</option>
        {data.books.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <div className="transfer-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => guard(() =>
          selectBook({ id: "", name: "", scan_depth: 4, entries: [] }))}><Plus size={16} /> New lorebook</button>
        <label className="secondary advanced-upload"><Upload size={16} /> <span>Import JSON</span>
          <input type="file" accept=".json,application/json" aria-label="Import lorebook JSON" disabled={busy} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            guard(() => void perform(async () => {
              if (file.size >= lorebookFileLimit) throw Error("Choose a JSON file under 12 MB.");
              await importBook(await file.text(), file.name.replace(/\.json$/i, "").slice(0, 100));
            }));
          }} />
        </label>
        <button type="button" className="secondary" disabled={busy} aria-expanded={paste !== null}
          onClick={() => { setPasteError(null); setPaste(paste === null ? "" : null); }}>
          <ClipboardPaste size={16}/> Paste
        </button>
      </div>
      </div>
      {paste !== null && <div className="lore-paste">
        <label>Paste a lorebook
          <small>Paste to import immediately. JSON keeps its entries. Plain text creates one always-active entry.</small>
          <textarea autoFocus rows={4} spellCheck={false} aria-label="Paste a lorebook" disabled={busy}
            placeholder="Paste JSON or text here…" value={paste}
            onChange={event => { setPaste(event.target.value); setPasteError(null); }}
            onPaste={event => {
              if (paste.trim() || busy) return;
              const text = event.clipboardData.getData("text/plain");
              if (!text.trim()) return;
              event.preventDefault();
              setPaste(text);
              importPaste(text);
            }}/>
        </label>
        {pasteError && <AppAlert {...pasteError}/>}
        <div className="transfer-actions">
          <button type="button" className="quiet" disabled={busy} onClick={() => setPaste(null)}>Cancel</button>
          <button type="button" className="primary" disabled={busy || !paste.trim()} onClick={() => importPaste(paste)}>Import</button>
        </div>
      </div>}
      {!book && !opening && (data.books.length > 0 ? <div className="book-directory">
        {data.books.map(item => <button key={item.id} type="button" disabled={busy} onClick={() => openBook(item.id)}>
          <BookOpen size={18}/><span>{item.name}</span><small>{item.count} {item.count === 1 ? "entry" : "entries"}</small><ChevronRight size={16}/>
        </button>)}
      </div> : <p className="book-intro">Keep details about people, places and events here. Link a book to a character, a persona or an individual chat.</p>)}
      {(loadError || (!book && error)) && <AppAlert {...(loadError || error)!} />}
      {!book && status && <AppAlert tone="success" message={status} dismiss={() => setStatus("")} />}
    </section>}

    {book && <section className="settings-panel lore-book-form">
      <div className="book-title">
        {memoryOnly ? <small>Only in this chat</small> : <h2>{book.name.trim() || "New lorebook"}</h2>}
        {memory && !memoryOnly && <small>Only in this chat</small>}
        <button className="secondary" type="button" disabled={busy} aria-expanded={testOpen} onClick={() => setTestOpen(!testOpen)}>
          <FlaskConical size={15}/> Test keys
        </button>
      </div>
      {testOpen && <div className="lore-test">
        <label>{chatId ? "Try a message with this chat’s recent history" : "Try a message"}
          <textarea maxLength={8000} rows={2} placeholder="What would you say?" value={test} onChange={e => { setTest(e.target.value); setResult(undefined); setMode("all"); }}/>
        </label>
        {!chatId && <div className="lore-fields">
          <label>Character<input value={actor} placeholder="Optional" maxLength={80} onChange={e => { setActor(e.target.value); setResult(undefined); setMode("all"); }}/></label>
          <label>Tags<input value={tags} placeholder="Comma-separated" maxLength={200} onChange={e => { setTags(e.target.value); setResult(undefined); setMode("all"); }}/></label>
        </div>}
        <div className="transfer-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => void perform(async () => {
            const report = await read<LoreResult>("", { action: "test", id: book.id, chat: chatId, book, sample: test, character: actor, tags });
            setResult(report); setMode("all"); setQuery("");
          })}>Check matches</button>
          <small>Plain keys ignore capitalization unless Case-sensitive is on. This test stays local.</small>
        </div>
        {result && <div role="status" className="lore-report"><strong>{matched.length} matched</strong> · ~{result.tokens} tokens · {result.images} images
          <button type="button" onClick={() => { setResult(undefined); setMode("all"); }}>Clear results</button>
          {matched.length > 0 && <div className="lore-hits">
            {matched.slice(0, 5).map(entry => <button key={entry.id} type="button" onClick={() => focusEntry(entry.id)}>
              <span>{entry.name || entry.keys[0] || "Untitled entry"}</span>
              <small>{matches.get(entry.id)?.reason}</small><ChevronRight size={14} />
            </button>)}
            {matched.length > 5 && <button type="button" onClick={() => {
              setMode("matched"); setQuery(""); setLimit(60);
              entries.current?.scrollIntoView({ block: "nearest" });
            }}>Show all {matched.length} matches</button>}
          </div>}
        </div>}
      </div>}
      <details className="book-options" open={!memoryOnly}>
      <summary>Book settings</summary>
      <div className="lore-fields lore-book-fields">
        <label>Lorebook name<input value={book.name} maxLength={100} disabled={busy} onChange={event => edit({ ...book, name: event.target.value })}/></label>
        <label>Scan depth<input title="Number of recent messages to check for keywords" type="number" min={1} max={100} value={book.scan_depth || ""} disabled={busy}
          onChange={event => edit({ ...book, scan_depth: Number(event.target.value) })}/></label>
        <label>Token budget<input type="number" min={0} max={1000000} placeholder="Unlimited" disabled={busy} value={book.token_budget || ""} onChange={event => edit({ ...book, token_budget: Math.min(1000000, Math.max(0, Number(event.target.value))) })}/></label>
      </div>
      <div className="lore-image-setting">
        <SettingsSwitch label="Recursive scanning" checked={book.recursive_scanning ?? false} disabled={busy}
          onChange={enabled => edit({ ...book, recursive_scanning: enabled })} />
        <small>Let matched entries trigger other entries. Set a token budget to limit long chains.</small>
      </div>
      <div className="lore-image-setting">
        <SettingsSwitch label="Lorebook images (experimental)" checked={book.image_attachments ?? false} disabled={busy}
          onChange={enabled => edit({ ...book, image_attachments: enabled })} />
        <small>Attach up to three images per entry. Matching entries send images to your model when Send inline media is on.</small>
      </div>
      </details>
      <div className="lore-index-head">
        <h3>{memoryOnly ? "Memories" : "Entries"} <small>{visibleEntries.length === book.entries.length ? book.entries.length : visibleEntries.length + " of " + book.entries.length}</small></h3>
        <button type="button" className="secondary lore-add-entry" disabled={busy || book.entries.length >= loreEntryLimit} onClick={() => addEntry()}><Plus size={16}/> Add entry</button>
      </div>
      {book.entries.length > 0 && <div className="entry-tools">
        <label><Search size={16}/><input type="search" aria-label="Find entries" placeholder="Search names, tags, keys or text" value={query} onChange={event => { setQuery(event.target.value); setLimit(60); setOpenEntry(undefined); }}/></label>
        <select aria-label="Filter entries" value={mode} onChange={e => { setMode(e.target.value); setLimit(60); setOpenEntry(undefined); }}>
          <option value="all">All entries</option>
          {result && <option value="matched">Matched ({matched.length})</option>}
          <option value="constant">Always active</option>
          <option value="disabled">Disabled</option>
          <option value="missing">Incomplete</option>
        </select>
        <select aria-label="Sort entries" value={order} onChange={e => { setOrder(e.target.value); setLimit(60); setOpenEntry(undefined); }}>
          <option value="book">Book order</option><option value="reverse">Reverse order</option><option value="name">Name A–Z</option><option value="priority">Highest priority</option>
        </select>
      </div>}
      {!book.entries.length && <p className="lore-empty">Add an entry for a person, place or event. Give it a keyword or set it to always active.</p>}
      {!!book.entries.length && !visibleEntries.length && <p role="status">No entries match this filter.</p>}
      {undo && <div className="undo-entry" role="status"><span>Entry removed</span>
        <button type="button" disabled={busy || book.entries.length >= loreEntryLimit} onClick={() => {
          const restored = [...book.entries]; restored.splice(undo.index, 0, undo.entry);
          edit({ ...book, entries: restored }); setUndo(undefined); focusEntry(undo.entry.id);
        }}><Undo2 size={14}/> Undo</button>
        <button type="button" aria-label="Dismiss undo" onClick={() => setUndo(undefined)}><X size={14}/></button>
      </div>}
      <div ref={entries} className="lore-entry-list">{visibleEntries.slice(0, limit).map(entry => {
        const match = matches.get(entry.id);
        const title = entry.name.trim() || entry.keys[0] || "Untitled entry";
        return <details className="lore-entry" key={entry.id} data-enabled={entry.enabled} open={openEntry === entry.id}>
          <summary onClick={event => {
            event.preventDefault();
            if (!busy) setOpenEntry(openEntry === entry.id ? undefined : entry.id);
          }}>
            <ChevronDown size={15}/><span><strong>{title}</strong>
              <small>{entry.enabled || match ? (entry.constant ? "Always active" : entry.keys.join(" · ") || "No activation keys") : "Disabled"}</small>
              {match && <small className="match-reason" data-selected={match.active}>{match.reason}{match.active ? " · ~" + match.tokens + " tokens" : ""}</small>}
            </span>
            <small className="entry-meta">{!!entry.images?.length && <ImageIcon size={14}/>}{entry.position === "at_depth" ? "Depth " + entry.depth : entry.position === "after_char" ? "After" : "Before"}</small>
            <input type="checkbox" className="preset-switch" role="switch" checked={entry.enabled} aria-label={"Enable " + title} disabled={busy}
              onClick={e => e.stopPropagation()} onChange={e => patchEntry(entry.id, { enabled: e.target.checked })}/>
          </summary>
          {openEntry === entry.id && <fieldset disabled={busy} className="lore-entry-body">
            <LoreEntryFields entry={entry} depth={book.scan_depth} imagesEnabled={book.image_attachments}
              onReading={setReadingImages} change={update => patchEntry(entry.id, update)} />
            <div className="entry-actions">
              <button type="button" className="secondary" disabled={book.entries.length >= loreEntryLimit} onClick={() => addEntry(entry)}><Copy size={14}/> Duplicate</button>
              <button type="button" className="quiet danger" onClick={() => {
                setUndo({ entry, index: book.entries.indexOf(entry) });
                edit({ ...book, entries: book.entries.filter(item => item.id !== entry.id) }); setOpenEntry(undefined);
              }}><Trash2 size={14}/> Remove</button>
            </div>
          </fieldset>}
        </details>;
      })}</div>
      {visibleEntries.length > limit && <button type="button" className="secondary" onClick={() => setLimit(limit + 60)}>Show more · {visibleEntries.length - limit} left</button>}
      <div className="transfer-actions lore-save-actions">
        {error && <AppAlert {...error} dismiss={() => setError(null)} />}
        {status && <AppAlert tone="success" message={status} dismiss={() => setStatus("")} />}
        <button type="button" className="primary" disabled={busy || !book.name.trim() || book.scan_depth < 1 || book.scan_depth > 100} onClick={() => void saveBook()}>{saving ? "Saving…" : "Save lorebook"}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => downloadJson(book.name || "lorebook", {
          name: book.name, scan_depth: book.scan_depth, token_budget: book.token_budget ?? 0,
          recursive_scanning: book.recursive_scanning ?? false, image_attachments: book.image_attachments ?? false, entries: book.entries,
        })}><Download size={15} /> Export<span className="lore-file-type">JSON</span></button>
        <small className="book-state">{dirty ? "Unsaved edits" : ""}</small>
        {book.id && <button type="button" className="quiet danger" title="Delete lorebook" aria-label="Delete lorebook" disabled={busy} onClick={() => { setDeletePending(true); requestAnimationFrame(() => entries.current?.parentElement?.querySelector(".lore-delete")?.scrollIntoView({ block: "nearest" })); }}><Trash2 size={16} /></button>}
      </div>
      {deletePending && <div className="lore-delete"><p>Delete this lorebook and remove its links?</p>
        <div className="transfer-actions"><button type="button" className="secondary" onClick={() => setDeletePending(false)}>Cancel</button>
          <button type="button" className="quiet danger" disabled={busy} onClick={() => void perform(async () => {
            await read("", { action: "delete", id: book.id }); selectBook(); changed(); setStatus("Lorebook deleted.");
          })}>Delete lorebook</button></div>
      </div>}
    </section>}
  </div>;
}
