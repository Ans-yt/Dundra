"use client";

import { useEffect, useState } from "react";
import { BookOpen, History, RefreshCw } from "lucide-react";
import { chatMemoryLimit } from "../lib/chat-options";
import type { SummaryCheckpoint, Summarize } from "../lib/auto-memory";
import type { ChatPreferences } from "../lib/types";
import { networkProblem, type Problem } from "../lib/diagnostics";
import { readResponse } from "./request";
import { AppAlert } from "./alerts";
import { PresetDialog } from "./preset-dialog";

type Props = {
  chatId: string; preferences: ChatPreferences; locked: boolean; changed?: boolean;
  error: Problem | null; summarize: Summarize; openBook: (id: string) => void;
};

export function SummaryStatus(props: Props) {
  const { preferences, summarize, openBook, locked, changed } = props;
  const [history, setHistory] = useState(false);
  const { running, pending, summary, bookId, entries, total, error, details } = preferences.memoryStatus;
  const { enabled, every, book } = preferences.options.autoMemory;
  const remaining = Math.max(0, every - pending);
  const progress = enabled ? every : total || 1;
  return <div className="summary-status">
    <div className="summary-line"><strong>{changed !== undefined ? "Summary status" : enabled ? "Automatic summaries" : "Manual summaries"}</strong>
      <small>{pending} {pending === 1 ? "message" : "messages"} pending</small>
    </div>
    {enabled && <progress aria-label="Progress toward next summary" max={progress} value={Math.min(progress, pending)} />}
    <small role="status">{running ? "Writing a summary…" : changed ? "Save changes before summarizing." :
      enabled ? remaining ? "Next summary in " + remaining + (remaining === 1 ? " message." : " messages.") : "Ready after the next reply." :
      summary ? "Summary covers the first " + (total - pending) + ((total - pending) === 1 ? " message." : " messages.") :
      "Summarize on demand or set a schedule in Advanced."}</small>
    {!running && error && <AppAlert message={error} details={details} />}
    {summary && <details className="memory-summary-preview"><summary>Latest summary</summary><p>{summary}</p></details>}
    <div className="transfer-actions summary-buttons">
      <button type="button" className="secondary" disabled={locked || changed || running || !total || (!pending && !!summary)}
        onClick={() => void summarize()}><RefreshCw size={15} /> Summarize now</button>
      {summary && <button type="button" className="secondary" disabled={running} onClick={() => setHistory(true)}>
        <History size={15} /> Review</button>}
      {bookId && <button type="button" className="quiet" onClick={() => openBook(bookId)}>
        <BookOpen size={15} /> Memories · {entries}{!book && " (paused)"}</button>}
    </div>
    {history && <SummaryHistory {...props} close={() => setHistory(false)}/>}
  </div>;
}

function SummaryHistory({ chatId, preferences, error, locked, summarize, close }: Props & { close: () => void }) {
  const [current] = useState(preferences.memoryStatus);
  const [draft, setDraft] = useState(current.summary);
  const [history, setHistory] = useState<SummaryCheckpoint[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/library?history=1&memory=" + encodeURIComponent(chatId), { signal: controller.signal, cache: "no-store" })
      .then(readResponse<SummaryCheckpoint[]>).then(setHistory).catch(cause => {
        if (!controller.signal.aborted) setProblem(networkProblem(cause, "Read history"));
      });
    return () => controller.abort();
  }, [chatId]);
  async function save() {
    setSaving(true);
    if (await summarize({ covered: current.covered, previous: current.summary, summary: draft.trim() })) close();
    else setSaving(false);
  }
  return <PresetDialog title="Review summary" close={close} className="summary-history">
    <div className="memory-settings-section" data-unsaved={draft !== current.summary}>
      {history.length > 1 && <label>Summary history
        <select value={index} onChange={event => setIndex(Number(event.target.value))}>
          {history.map((item, i) => <option key={item.through} value={i}>{i === 0 ? "Latest · " : ""}Through message {item.through}</option>)}
        </select></label>}
      {index > 0 && <><p>{history[index].summary}</p>
        <button type="button" className="secondary" onClick={() => { setDraft(history[index].summary); setIndex(0); }}>Use as draft</button></>}
      {!index && <label>Current summary
        <textarea rows={9} maxLength={chatMemoryLimit} value={draft} onChange={e => setDraft(e.target.value)} />
        <small>Changes apply to future replies and summaries. Your messages and lorebook entries stay as written.</small>
      </label>}
      {(problem || error) && <AppAlert {...(problem || error)!} />}
    </div>
    <footer className="preset-dialog-actions">
      <button type="button" className="quiet" onClick={() => setDraft(current.summary)} disabled={draft === current.summary || !!index}>Reset</button>
      <button type="button" className="primary" disabled={locked || !!index || saving || !draft.trim() || draft.trim() === current.summary}
        onClick={() => void save()}>Save summary</button>
    </footer>
  </PresetDialog>;
}
