"use client";

import { AppAlert } from "./alerts";
import type { Problem } from "../lib/diagnostics";
import { useState, type FormEvent } from "react";
import { SummaryStatus } from "./summary-status";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { defaultAutoMemory, type Summarize, memoryLimits, usesMemoryLimits, type AutoMemory } from "../lib/auto-memory";
import type { ChatPreferences } from "../lib/types";
import { PresetDialog } from "./preset-dialog";
import { SettingHelp, SettingsSwitch } from "./setting-help";

const tokenFields = [
  { key: "input", label: "Max input", help: "Caps the summary request, including the instructions and previous summary. Older chat text is trimmed to fit." },
  { key: "previous", label: "Previous summary", help: "Maximum tokens carried forward from the previous summary. Use 0 to skip it." },
  { key: "output", label: "Max output", help: "Hard limit on the model’s reply, including the lorebook memory entry if enabled." },
  { key: "suggested", label: "Suggested output", help: "Asks the model to aim for this length. Use 0 for no suggestion." },
] as const;

export function AdvancedMemory({ chatId, preferences, locked, error, close, save, summarize, openBook }: {
  chatId: string; preferences: ChatPreferences; locked: boolean; error: Problem | null; close: () => void;
  save: (value: AutoMemory) => Promise<boolean>; summarize: Summarize; openBook: (id: string) => void;
}) {
  const [draft, setDraft] = useState(preferences.options.autoMemory);
  const limited = usesMemoryLimits(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(preferences.options.autoMemory);
  const [saveError, setSaveError] = useState("");
  const template = draft.templates.find(item => item.id === draft.templateId)!;
  const original = defaultAutoMemory.templates.find(item => item.id === template.id);
  const profiles = preferences.profiles;
  const change = (patch: Partial<AutoMemory>) => { setDraft(current => ({ ...current, ...patch })); setSaveError(""); };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (limited && draft.suggested > draft.output) {
      setSaveError("Suggested output must be within the max output limit.");
      return;
    }
    if (await save(draft)) close();
  }

  return <PresetDialog title="Advanced memory" close={close}>
    <form className="memory-form" data-unsaved={changed} onSubmit={submit}>
      <div className="memory-form-body">
        <section className="memory-settings-section">
          <SummaryStatus {...{ chatId, preferences, locked, changed, error, summarize, openBook }} />
        </section>
        <section className="memory-settings-section">
          <SettingsSwitch label="Automatic summaries" checked={draft.enabled} disabled={locked} onChange={enabled => change({ enabled })} />
          <div className="memory-cadence">
            <label htmlFor="memory-every">Every</label>
            <input id="memory-every" type="number" required {...memoryLimits.every} value={draft.every || ""} disabled={locked}
              onChange={event => change({ every: event.target.valueAsNumber })} />
            <span>new messages</span>
          </div>
          <div className="chat-number-grid">
            <label>Summary profile<select value={draft.profileId} disabled={locked} onChange={event => change({ profileId: event.target.value })}>
              <option value="">Current chat profile</option>
              {draft.profileId && !profiles.some(item => item.id === draft.profileId) && <option value={draft.profileId}>Unavailable profile</option>}
              {profiles.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select></label>
            <label>Custom model ID<input value={draft.model} maxLength={200} placeholder="Use profile model" disabled={locked} onChange={event => change({ model: event.target.value })} /></label>
          </div>
        </section>
        <section className="memory-settings-section">
          <div className="chat-settings-section-title"><h3>Summary prompt</h3>
            <div className="transfer-actions">
            {original ? <button type="button" className="quiet" disabled={locked || (original.name === template.name && original.prompt === template.prompt)}
              onClick={() => change({ templates: draft.templates.map(item => item.id === template.id ? original : item) })}><RotateCcw size={14}/> Reset</button>
              : <button type="button" className="quiet danger" disabled={locked || draft.templates.length < 2}
                onClick={() => {
                  const templates = draft.templates.filter(item => item.id !== template.id);
                  change({ templateId: templates[0].id, templates });
                }}><Trash2 size={14}/> Remove</button>}
            <button type="button" className="secondary" disabled={locked || draft.templates.length >= 24} onClick={() => {
              const id = crypto.randomUUID();
              change({ templateId: id, templates: [...draft.templates, { id, name: "New prompt", prompt: template.prompt }] });
            }}><Plus size={15} /> New</button></div>
          </div>
          <div className="chat-number-grid">
            <label>Template<select value={template.id} disabled={locked} onChange={event => change({ templateId: event.target.value })}>
              {draft.templates.map(item => <option key={item.id} value={item.id}>{item.name || "Untitled prompt"}</option>)}
            </select></label>
            <label>Template name<input required maxLength={80} value={template.name} disabled={locked} onChange={event =>
              change({ templates: draft.templates.map(item => item.id === template.id ? { ...item, name: event.target.value } : item) })} /></label>
          </div>
          <label>Instructions<textarea required rows={4} value={template.prompt} disabled={locked} onChange={event =>
            change({ templates: draft.templates.map(item => item.id === template.id ? { ...item, prompt: event.target.value } : item) })} /></label>
        </section>
        <section className="memory-settings-section">
          <SettingsSwitch label="Custom token limits" checked={limited} disabled={locked}
            onChange={customLimits => change({ customLimits })}
            help="Off uses the available context and lets the model decide the summary length." />
          {limited && <div className="chat-number-grid">
            {tokenFields.map(({ key, label, help }) => <div className="memory-number" key={key}>
              <div><label htmlFor={"memory-" + key}>{label}</label><SettingHelp label={label}>{help}</SettingHelp></div>
              <input id={"memory-" + key} type="number" required {...memoryLimits[key]} value={Number.isFinite(draft[key]) ? draft[key] : ""}
                disabled={locked} onChange={event => change({ [key]: event.target.valueAsNumber })} />
            </div>)}
          </div>}
        </section>
        <section className="memory-settings-section">
          <SettingsSwitch label="Lorebook memory" checked={draft.book} disabled={locked} onChange={book => change({ book })}
            help="Saves key events as lorebook entries. Matching entries can return in later replies within this chat." />
        </section>
      </div>
      <footer className="preset-dialog-actions">
        {saveError ? <AppAlert tone="warning" message={saveError} /> : error && <AppAlert {...error} />}
        <button type="button" className="quiet" onClick={close}>Cancel</button>
        <button className="primary" disabled={locked}>Save memory</button>
      </footer>
    </form>
  </PresetDialog>;
}
