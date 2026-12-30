"use client";

import { useEffect, useRef, useState } from "react";
import { Github, Plus, Puzzle, Trash2, Upload } from "lucide-react";
import { readResponse } from "./request";
import { AppAlert } from "./alerts";
import { networkProblem, type Problem } from "../lib/diagnostics";
import type { extensionList } from "../lib/extensions";

type Installed = ReturnType<typeof extensionList>;

export function Extensions() {
  const [list, setList] = useState<Installed>([]);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<Problem | null>(null);
  const [notice, setNotice] = useState("");
  const [remove, setRemove] = useState("");
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/extensions", { cache: "no-store", signal: controller.signal })
      .then(readResponse<Installed>).then(setList)
      .catch(e => { if (!controller.signal.aborted) setError(networkProblem(e, "Load extensions")); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, []);

  async function change(action: string, id?: string, archive?: File) {
    setError(null);
    setNotice("");
    setBusy(true);
    try {
      if (archive && archive.size > 5 * 1024 * 1024) throw Error("Choose a ZIP under 5 MiB.");
      const response = await fetch("/api/extensions", {
        method: "POST", headers: { "Content-Type": archive ? "application/zip" : "application/json" },
        body: archive ?? JSON.stringify({ action, id, url }),
      });
      setList(await readResponse<Installed>(response));
      setRemove("");
      if (action === "install") {
        if (!archive) setUrl("");
        setNotice("Installed. Turn it on below when you’re ready.");
      }
    } catch (e) { setError(networkProblem(e, "Manage extensions")); }
    finally { setBusy(false); }
  }

  return <div className="settings-stack extension-settings">
    <section className="settings-panel">
      <h2>Install an extension</h2>
      <p>Paste a public GitHub repository link or choose a ZIP with a manifest.json file.</p>
      <form className="extension-install" onSubmit={e => { e.preventDefault(); void change("install"); }}>
        <label><Github size={16} /><input type="url" required aria-label="GitHub repository" placeholder="https://github.com/owner/repo"
          value={url} onChange={e => setUrl(e.target.value)} disabled={busy} /></label>
        <button className="primary" disabled={!url.trim() || busy}><Plus size={16} /> Install</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => file.current?.click()}><Upload size={15} /> Upload ZIP</button>
        <input hidden ref={file} type="file" accept=".zip,application/zip" onChange={e => {
          const zip = e.target.files?.[0];
          e.target.value = "";
          if (zip) void change("install", undefined, zip);
        }} />
      </form>
      <small>Supports SillyTavern message hooks and local commands. Extensions can read recent chat text and rewrite assistant replies. Browser panels, network calls and server plugins aren’t supported.</small>
      {error && <AppAlert {...error} />}
      <small role="status">{busy ? "Working…" : notice}</small>
    </section>
    <section className="settings-panel">
      <header className="settings-panel-heading"><h2>Installed</h2><small>{list.filter(e => e.enabled).length} active</small></header>
      {!list.length && !busy && <p>No extensions installed yet.</p>}
      {list.map(ext => <article key={ext.id} className="extension-entry">
        <div className="extension-line">
          <Puzzle size={18} />
          <div><strong>{ext.name}</strong>
            <small>{[ext.version && "v" + ext.version, ext.source ? ext.source.replace("https://github.com/", "") : "Local ZIP"].filter(Boolean).join(" · ")}</small>
          </div>
          <input type="checkbox" className="preset-switch" role="switch" aria-label={ext.name} disabled={busy}
            checked={ext.enabled} onChange={e => void change(e.target.checked ? "enable" : "disable", ext.id)} />
          <button type="button" className="quiet danger" aria-label={"Remove " + ext.name} disabled={busy} onClick={() => setRemove(ext.id)}><Trash2 size={16} /></button>
        </div>
        {!!ext.commands.length && <div className="extension-commands">{ext.commands.map(command => <code key={command}>/{command}</code>)}</div>}
        {remove === ext.id && <div className="extension-confirm">
          <small>Remove this extension and its recovery data? Saved messages stay as they are.</small>
          <button className="quiet" disabled={busy} onClick={() => setRemove("")}>Cancel</button>
          <button className="secondary danger" disabled={busy} onClick={() => void change("remove", ext.id)}>Remove</button>
        </div>}
      </article>)}
    </section>
  </div>;
}
