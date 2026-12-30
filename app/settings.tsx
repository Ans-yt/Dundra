"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Cable, ChevronRight, Palette, Puzzle, Search, SlidersHorizontal, TextQuote } from "lucide-react";
import { ModelSettingsForm } from "./model-settings";
import { PromptSettings } from "./generation-settings";
import { VisualSettings } from "./visual-settings";
import { LorebookEditor } from "./lorebooks";
import { Extensions } from "./extensions";
import { AdvancedControls } from "./advanced";
import type { Advanced } from "../lib/tavern";

const sections = [
  { id: "model", label: "Model", icon: Cable },
  { id: "visuals", label: "Visuals", icon: Palette },
  { id: "prompts", label: "Prompts", icon: TextQuote },
  { id: "lorebooks", label: "Lorebooks", icon: BookOpen },
  { id: "extensions", label: "Extensions", icon: Puzzle },
  { id: "advanced", label: "Advanced", icon: SlidersHorizontal },
] as const;
type Section = typeof sections[number]["id"];
type Destination = { section: Section; label: string; words: string; target: string };

const destinations: Destination[] = [
  { section: "model", label: "Connection profiles", words: "server provider endpoint url openai", target: ".model-settings" },
  { section: "model", label: "API key", words: "password credentials token provider", target: ".model-key-field" },
  { section: "model", label: "Available models", words: "load name id choose", target: "#available-models" },
  { section: "model", label: "Thinking levels", words: "reasoning effort", target: ".model-thinking" },
  { section: "model", label: "Profile prompt", words: "assign instructions", target: '[aria-label="Profile prompt"]' },
  { section: "visuals", label: "Themes and colors", words: "appearance scheme accent colour plum mint midnight", target: ".appearance-panel" },
  { section: "visuals", label: "Layout and motion", words: "width density library cards animations spacing", target: ".display-panel" },
  { section: "visuals", label: "Fonts and text size", words: "typography chat interface dialogue import overrides", target: ".typography-panel" },
  { section: "visuals", label: "Custom CSS", words: "stylesheet style", target: ".stylesheet-panel" },
  { section: "prompts", label: "Prompt library", words: "create edit instructions", target: ".settings-panel" },
  { section: "prompts", label: "Global prompt", words: "system instructions", target: "#global-prompt" },
  { section: "prompts", label: "Prefill", words: "assistant response", target: "#prompt-prefill" },
  { section: "prompts", label: "Temperature", words: "generation randomness", target: "#temperature" },
  { section: "prompts", label: "Max output tokens", words: "generation length", target: "#maxOutput" },
  { section: "prompts", label: "Context size", words: "history length tokens", target: "#contextSize" },
  { section: "prompts", label: "Sampling and penalties", words: "generation top k top p repetition frequency", target: "#topK" },
  { section: "lorebooks", label: "Lorebooks", words: "lore world info keywords entries matching import json", target: ".lore-library" },
  { section: "extensions", label: "Extensions", words: "install plugins github zip scripts addons", target: ".extension-settings" },
  { section: "advanced", label: "Advanced mode", words: "switch enable", target: ".advanced-controls" },
  { section: "advanced", label: "Chat completion presets", words: "import json blocks prompt manager", target: '[data-option="presets"]' },
  { section: "advanced", label: "Regex scripts", words: "regular expression filter", target: '[data-option="regex"]' },
  { section: "advanced", label: "Audio and video attachments", words: "media upload files", target: '[data-option="audio"]' },
];

export function SettingsView({ advanced, onSaved, onDirty }: {
  advanced: Advanced; onSaved: (model: string | null) => void; onDirty: (dirty: boolean) => void;
}) {
  const [active, setActive] = useState<Section>("model");
  const [dirtyBook, setDirtyBook] = useState(false);
  const [query, setQuery] = useState("");
  const [destination, setDestination] = useState<Destination>();
  const content = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const terms = query.toLowerCase().trim().split(/\s+/);
  const results = destinations.filter(item => terms.every(word =>
    [item.section, item.label, item.words].join(" ").toLowerCase().includes(word)));
  useEffect(() => onDirty(dirtyBook), [dirtyBook, onDirty]);
  useEffect(() => {
    function find(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        input.current?.select();
      }
    }
    document.addEventListener("keydown", find);
    return () => document.removeEventListener("keydown", find);
  }, []);
  useEffect(() => {
    const root = content.current;
    if (!destination || !root) return;
    function jump() {
      const match = root!.querySelector<HTMLElement>(destination!.target);
      if (!match) return false;
      const node = match.closest<HTMLElement>("details, .generation-control") || match;
      if (node instanceof HTMLDetailsElement) node.open = true;
      if (!node.matches("input,select,textarea,button,summary")) { node.tabIndex = -1; node.dataset.jump = "true"; }
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: "center" });
      node.classList.add("found-setting");
      setTimeout(() => node.classList.remove("found-setting"), 1500);
      return true;
    }
    if (jump()) return;
    const pending = new MutationObserver(() => { if (jump()) pending.disconnect(); });
    pending.observe(root, { subtree: true, childList: true });
    const timer = setTimeout(() => pending.disconnect(), 5000);
    return () => { clearTimeout(timer); pending.disconnect(); };
  }, [destination]);
  function visit(section: Section, item?: Destination) {
    setQuery("");
    setActive(section);
    setDestination(item ? { ...item, target: section === "advanced" && !advanced.enabled ? ".advanced-controls" : item.target } : undefined);
    if (!item) window.scrollTo({ top: 0, behavior: "instant" });
  }
  return <section className="section settings-layout">
    <header className="section-head settings-head">
      <h1>Settings</h1>
      <div className="settings-find" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setQuery("");
      }} onKeyDown={event => {
        if (event.key === "Escape") { setQuery(""); input.current?.focus(); }
        if (!query.trim()) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (event.key === "Enter" && index < 0) buttons[0]?.click();
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const next = index + (event.key === "ArrowDown" ? 1 : -1);
        (buttons[next] || input.current)?.focus();
      }}>
        <Search size={16} />
        <input ref={input} type="search" aria-label="Find a setting" placeholder="Find a setting" value={query} onChange={event => setQuery(event.target.value)} />
        {!query && <kbd>Ctrl K</kbd>}
        {query.trim() && <div className="settings-results">
          {!results.length && <small role="status">No settings found</small>}
          {results.map(item => <button key={item.label} onClick={() => visit(item.section, item)}>
            <span>{item.label}</span><small>{sections.find(s => s.id === item.section)?.label}</small><ChevronRight size={14} />
          </button>)}
        </div>}
      </div>
    </header>
    <aside className="settings-sidebar">
      <select className="settings-section-picker" aria-label="Settings section" value={active}
        onChange={event => visit(event.target.value as Section)}>
        {sections.map(section => <option key={section.id} value={section.id}>{section.label}</option>)}
      </select>
      <nav aria-label="Settings sections">{sections.map(({ id, label, icon: Icon }) =>
        <button key={id} type="button" aria-current={active === id ? "page" : undefined} onClick={() => visit(id)}>
          <Icon size={17} />{label}{id === "lorebooks" && dirtyBook && <i title="Unsaved edits" aria-hidden="true" />}
        </button>)}</nav>
    </aside>
    <div className="settings-content" ref={content}>
      {active === "extensions" && <Extensions />}
      {active === "advanced" && <AdvancedControls config={advanced} />}
      {active === "model" && <ModelSettingsForm onSaved={onSaved} />}
      {(active === "lorebooks" || dirtyBook) && <div hidden={active !== "lorebooks"} className="book-host"><LorebookEditor onDirty={setDirtyBook} /></div>}
      {active === "visuals" && <VisualSettings />}
      {active === "prompts" && <PromptSettings presets={advanced.enabled && advanced.presets} />}
    </div>
  </section>;
}
