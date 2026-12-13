"use client";

import { AppAlert } from "./alerts";
import { readResponse } from "./request";
import { networkProblem, type Problem } from "../lib/diagnostics";
import { chatImportBody } from "./chat-transfer";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Download, Link2, LoaderCircle, Upload } from "lucide-react";
import type { Library } from "../lib/types";

type Preview = { token: string; name: string; creator?: string; tags: string[]; openings: number };

function json(data: object) {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
}

export function CardsView({ library, onImport }: { library: Library; onImport: (value: Library) => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<Problem | null>(null);
  const [message, setMessage] = useState("");
  const [version, setVersion] = useState("2");
  const [chatId, setChatId] = useState("");
  const [chatCharacter, setChatCharacter] = useState("");
  const [exportId, setExportId] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const current = library.characters.find((item) => item.id === exportId) || library.characters[0];

  useEffect(() => {
    if (preview && !dialog.current?.open) dialog.current?.showModal();
    if (!preview && dialog.current?.open) dialog.current.close();
  }, [preview]);

  async function inspect(action: string, request: RequestInit, label: string) {
    if (status) return;
    setStatus(label);
    setError(null);
    setMessage("");
    try {
      const draft = await readResponse<Preview>(await fetch("/api/cards?action=" + action, request));
      setTags(draft.tags);
      setPreview(draft);
    } catch (cause) {
      setError(networkProblem(cause, "Open character card"));
    } finally { setStatus(""); }
  }

  function inspectFile(file?: File) {
    if (!file) return;
    setDragging(false);
    if (!/\.(png|json)$/i.test(file.name)) {
      setError({ message: "Choose a PNG character card or a JSON file." });
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setError({ message: "Choose a file up to 12 MiB." });
      return;
    }
    void inspect("preview-file", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file }, "Reading character card…");
  }

  function inspectLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void inspect("preview-link", json({ url: new FormData(event.currentTarget).get("url") }), "Loading character from link…");
  }

  async function commit(picked: string[]) {
    if (!preview || status) return;
    setStatus("Saving character…");
    setError(null);
    try {
      const result = await readResponse<Library>(await fetch("/api/cards?action=import", json({ token: preview.token, tags: picked })));
      onImport(result);
      setMessage("Imported " + preview.name + " into your library.");
      setPreview(null);
    } catch (cause) {
      setError(networkProblem(cause, "Import character card"));
    } finally { setStatus(""); }
  }

  return <section className="section transfer">
    <header className="section-head"><h1>Import &amp; export</h1></header>
    {status && !preview && <div className="notice transfer-status" role="status"><LoaderCircle size={18} />{status}</div>}
    {error && !preview && <AppAlert {...error} dismiss={() => setError(null)} />}
    {message && <AppAlert tone="success" message={message} dismiss={() => setMessage("")} />}
    <div className="transfer-grid">
      <section className="transfer-panel">
        <h2>Import a character</h2>
        <label className="card-drop" data-dragging={dragging} onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)} onDrop={(event) => {
            event.preventDefault();
            inspectFile(event.dataTransfer.files[0]);
          }}>
          <Upload size={23} /><strong>Drop a character card or browse</strong><span>PNG character cards or JSON · up to 12 MiB</span>
          <input type="file" aria-label="Choose character card" accept=".json,.png,application/json,image/png" disabled={!!status}
            onChange={(event) => { inspectFile(event.target.files?.[0]); event.target.value = ""; }} />
        </label>
        <form className="form" onSubmit={inspectLink}>
          <label>Character link<input type="url" name="url" required maxLength={650} placeholder="https://chub.ai/characters/author/character" aria-describedby="card-sites" /></label>
          <p id="card-sites">Chub, PygmalionAI, or RisuRealm.</p>
          <button className="secondary" disabled={!!status}><Link2 size={16} /> Load from link</button>
        </form>
      </section>
      {current && <section className="transfer-panel">
        <h2>Export a character</h2>
        <div className="form">
          <label>Character<select value={current.id} onChange={(event) => setExportId(event.target.value)}>
            {library.characters.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select></label>
          <label>Card format<select value={version} onChange={event => setVersion(event.target.value)}><option value="2">Character Card V2</option><option value="3">Character Card V3</option></select></label>
          <div className="transfer-actions">
            <a className="primary" href={"/api/cards?version=" + version + "&id=" + encodeURIComponent(current.id)} download><Download size={16} /> Export JSON</a>
            <a className="secondary" href={"/api/cards?format=png&version=" + version + "&id=" + encodeURIComponent(current.id)} download><Download size={16} /> Export PNG</a>
          </div>
        </div>
      </section>}
    </div>
    {(library.characters.length > 0 || library.chats.length > 0) &&
      <section className="transfer-panel transfer-history">
        <h2>Chat history</h2>
        <div className="history-columns">
          {library.characters.length > 0 && <div className="form"><label>Import chat for<select value={chatCharacter || library.characters[0].id} disabled={!!status} onChange={event => setChatCharacter(event.target.value)}>
            {library.characters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="secondary advanced-upload chat-file-upload"><Upload size={16} aria-hidden="true" /> Choose chat file
              <input type="file" aria-label="Choose SillyTavern chat file" accept=".jsonl,application/x-ndjson" disabled={!!status} onChange={async event => {
              const file = event.target.files?.[0]; event.target.value = "";
              if (!file) return;
              setError(null); setMessage(""); setStatus("Importing chat…");
              try {
                const body = await chatImportBody(file, chatCharacter || library.characters[0].id);
                const result = await readResponse<Library>(await fetch("/api/library?format=jsonl", json(body)));
                onImport(result); setMessage("Chat imported. Open it from Chats.");
              } catch (cause) { setError(networkProblem(cause, "Import chat")); }
              finally { setStatus(""); }
            }} /></label></div>}
          {library.chats.length > 0 && <div className="form"><label>Export conversation<select value={chatId || library.chats[0].id} onChange={event => setChatId(event.target.value)}>{library.chats.map(chat => <option key={chat.id} value={chat.id}>{chat.title}{chat.title !== chat.character && " · " + chat.character} · {new Date(chat.updated).toLocaleDateString()}</option>)}</select></label>
            <a className="secondary" href={"/api/library?format=jsonl&chat=" + encodeURIComponent(chatId || library.chats[0].id)} download><Download size={16}/> Export JSONL</a></div>}
        </div>
      </section>}
    <dialog className="tag-dialog" ref={dialog} aria-labelledby="tag-title" onCancel={(event) => {
      if (status) event.preventDefault(); else setPreview(null);
    }}>
      {preview && <>
        <h2 id="tag-title">Import {preview.name}</h2>
        <p>{preview.creator && "By " + preview.creator + " · "}{preview.openings} {preview.openings === 1 ? "opening message" : "opening messages"}</p>
        {preview.tags.length > 0 ? <>
          <p>Choose which tags to keep.</p>
          <div className="pick-tags">{preview.tags.map((tag) =>
            <button type="button" key={tag} className="pick-tag" aria-pressed={tags.includes(tag)} disabled={!!status}
              onClick={() => setTags((values) => values.includes(tag) ? values.filter((value) => value !== tag) : [...values, tag])}>{tag}</button>)}</div>
        </> : <p>This card has no tags.</p>}
        {error && <AppAlert {...error} />}
        {status && <div className="transfer-status" role="status"><LoaderCircle size={18} />{status}</div>}
        <div className="transfer-actions">
          <button className="primary" disabled={!!status || (!!preview.tags.length && !tags.length)} onClick={() => void commit(tags)}>{preview.tags.length ? "Import selected tags" : "Import character"}</button>
          {preview.tags.length > 0 && <button className="secondary" disabled={!!status} onClick={() => void commit([])}>Import without tags</button>}
          <button className="quiet" disabled={!!status} onClick={() => { setPreview(null); setError(null); }}>Cancel</button>
        </div>
      </>}
    </dialog>
  </section>;
}
