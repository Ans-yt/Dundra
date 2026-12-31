"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AppAlert } from "./alerts";
import type { Problem } from "../lib/diagnostics";
import { ArrowDown, ArrowLeft, ArrowUp, Cpu, Settings2, Square } from "lucide-react";
import type { ChatSession, Persona } from "../lib/types";
import { expandNames } from "../lib/chat-text";
import { RememberMessage, LoreLinks } from "./lorebooks";
import { ThinkingPicker } from "./thinking-picker";
import { ChatSettings, chatTextStyle, type ChatSettingsChange, type ChatViewPreview } from "./chat-settings";
import { attachmentKinds, type Media } from "../lib/attachment";
import type { Advanced } from "../lib/tavern";
import { useChatAttachment, type DraftFile } from "./chat-attachment";
import { Pencil, UserPen } from "lucide-react";
import { hasUnclosedPlan, planContext, planSourceLimit } from "../lib/plans";
import { PlanControl } from "./plan-control";
import { ChatMessage } from "./chat-message";
import { mediaUrl } from "./media";
import { ChatPersonaPicker, type PersonaDraft } from "./chat-persona-picker";
import { TokenCount, useTokenCounter } from "./token-count";
import { PresetDialog } from "./preset-dialog";
import { ChatTransfer } from "./chat-transfer";

export type ReplyMode = "impersonate" | "send" | "continue" | "alternate";
export type ReplyPhase = "waiting" | "thinking" | "answering";
export type ReplyPreview = { requestTokens?: number; reported?: boolean; baseCount: number; phase: ReplyPhase; thinkingMs?: number; thinkingSince?: number; text: string; reasoning: string; mode: ReplyMode; input: string; messageId?: number; media?: Media; display?: string };

type ChatWorkspaceProps = {
  session: ChatSession;
  advanced: Advanced;
  personas: Persona[];
  draft: string;
  mediaDrafts: Map<string, DraftFile[]>;
  preview: ReplyPreview | null;
  locked: boolean;
  error: Problem | null;
  onDismissError: () => void;
  onBack: () => void;
  onImport: (file: File) => void;
  onRename: (title: string) => Promise<boolean>;
  onDelete: () => void;
  onDeleteFrom: (messageId: number) => Promise<boolean>;
  onPersona: (id: string) => void;
  onSavePersona: (draft: PersonaDraft) => Promise<boolean>;
  onModelsChanged: (model: string | null) => Promise<boolean>;
  onThinking: (level: string) => void;
  onSettings: (changes: ChatSettingsChange) => Promise<boolean>;
  onSummarize: import("../lib/auto-memory").Summarize;
  onEdit: (id: number, content: string, media?: Media | null) => Promise<boolean>;
  onVariant: (id: number, variant: number) => void;
  onFork: (id: number) => void;
  onDraft: (value: string) => void;
  onReply: (mode: ReplyMode, messageId?: number, media?: Media) => Promise<boolean | undefined>;
  onStop: () => void;
};

export function ChatWorkspace({ session, advanced, personas, draft, mediaDrafts, preview, locked, error, onDismissError, onBack, onImport, onRename, onDelete, onDeleteFrom,
  onPersona, onSavePersona, onModelsChanged, onThinking, onSettings, onSummarize, onEdit, onVariant, onFork, onDraft, onReply, onStop }: ChatWorkspaceProps) {
  const { chat, messages, preferences } = session;
  const { provider } = preferences;
  const [discard, setDiscard] = useState<"settings" | "chat" | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [drawerWidth, setDrawerWidth] = useState(440);
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);
  const [loadedEarlier, setLoadedEarlier] = useState(0);
  const historyAnchor = useRef<{ top: number; height: number } | null>(null);
  const bonus = preferences.options.bonus;
  const pendingSend = preview?.mode === "send" && preview.baseCount === messages.length;
  const rows = pendingSend ? [...messages,
    { id: -1, role: "user" as const, content: preview.input, media: preview.media },
    { id: -2, role: "assistant" as const, content: preview.text, reasoning: preview.reasoning, thinkingMs: preview.thinkingMs, displayContent: preview.display },
  ] as typeof messages : messages;
  const deleteIndex = messages.findIndex(message => message.id === deleteTarget);
  const firstShown = bonus.messageLimit > 0 ? Math.max(0, messages.length - bonus.messageLimit - loadedEarlier) : 0;
  const [visual, setVisual] = useState<ChatViewPreview | null>(null);
  const view = visual?.view ?? preferences.options.view;
  const background = visual?.background !== undefined ? visual.background
    : preferences.background ? mediaUrl("background", chat.id, preferences.background) : undefined;
  const player = chat.persona || "You";
  const countTokens = useTokenCounter();
  const [rename, setRename] = useState<string | null>(null);
  const [jumpState, setJumpState] = useState<"hidden" | "visible" | "idle">("hidden");
  const [showTokens, setShowTokens] = useState(false);
  const [lastInput, setLastInput] = useState<{ tokens: number; reported: boolean } | null>(null);
  const requestTokens = preview?.requestTokens;
  const reported = preview?.reported;
  useEffect(() => {
    if (requestTokens !== undefined) setLastInput({ tokens: requestTokens, reported: !!reported });
  }, [requestTokens, reported]);
  const historyTokens = preferences.tokens.history;
  const totalTokens = preview?.requestTokens ?? preferences.tokens.total;
  const breakdown = preview?.requestTokens != null ? [] : [
    { label: "Instructions, lore & other context", value: Math.max(0, (totalTokens ?? 0) - historyTokens) },
    { label: "Retained history", value: historyTokens },
  ];
  const subtitle = [chat.title !== chat.character ? chat.character : "", chat.persona ? "as " + chat.persona : ""].filter(Boolean).join(" · ");
  const allowed = useMemo(() => attachmentKinds(advanced.enabled && advanced.audio, advanced.enabled && advanced.video),
    [advanced.enabled, advanced.audio, advanced.video]);
  const attachment = useChatAttachment(allowed, locked, undefined, { key: chat.id, values: mediaDrafts });
  const promptDraft = useMemo(() => planContext(draft), [draft]);
  const incompletePlan = useMemo(() => hasUnclosedPlan(draft), [draft]);
  const localCommand = session.commands?.includes(draft.trim().split(/\s+/)[0].slice(1)) && draft.trim().startsWith("/");
  const canSend = Boolean(!incompletePlan && promptDraft.trim().length <= 8000 && (localCommand ? !attachment.urls : provider.model) && !locked && !attachment.reading && (draft.trim() || (bonus.inlineMedia && attachment.urls)));
  async function send() {
    if (canSend && await onReply("send", undefined, attachment.urls)) attachment.reset();
  }
  const transcript = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(messages.length > 1);
  const wasGenerating = useRef(false);
  const mounted = useRef(false);
  const menu = useRef<HTMLDetailsElement>(null);
  // Keep old rows memoized while drafts and streaming deltas update the workspace.
  const [memoryText, setMemoryText] = useState("");
  const memoryBook = preferences.options.autoMemory.book ? preferences.memoryStatus.bookId : null;
  const handlers = useRef({ onEdit, onVariant, onFork, onReply });
  useLayoutEffect(() => { handlers.current = { onEdit, onVariant, onFork, onReply }; });
  const actions = useMemo(() => ({
    edit: (...args: Parameters<typeof onEdit>) => handlers.current.onEdit(...args),
    select: (...args: Parameters<typeof onVariant>) => handlers.current.onVariant(...args),
    fork: (id: number) => handlers.current.onFork(id),
    delete: setDeleteTarget,
    remember: memoryBook ? setMemoryText : undefined,
    generate: (id: number, mode: "continue" | "alternate") => handlers.current.onReply(mode, id),
  }), [memoryBook]);
  const shared = { allowed, character: chat.character, player, formats: preferences.options.formats, hasModel: Boolean(provider.model),
    locked, colorfulEditing: view.colorfulEditing, imageSwipe: bonus.imageSwipe };
  const characterAvatar = { speaker: chat.character, portraitId: chat.character_id, hasPortrait: chat.hasPortrait };
  const playerAvatar = { speaker: player, portrait: chat.persona_id && chat.personaPortrait ? mediaUrl("persona", chat.persona_id, chat.personaPortrait) : undefined };

  function closeSettings(leave = false, force = false) {
    if (!menu.current) return;
    if (!force && menu.current.querySelector('.chat-settings-drawer[data-unsaved="true"]')) {
      setDiscard(leave ? "chat" : "settings");
      return;
    }
    setDiscard(null);
    if (leave) { onBack(); return; }
    menu.current.open = false;
    menu.current.querySelector("summary")?.focus();
  }

  function fitComposer() {
    const field = input.current;
    if (!field) return;
    const position = field.scrollTop;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
    field.scrollTop = position;
  }

  useLayoutEffect(fitComposer, [draft]);

  useLayoutEffect(() => {
    const pane = transcript.current;
    const anchor = historyAnchor.current;
    if (pane && anchor) pane.scrollTop = anchor.top + pane.scrollHeight - anchor.height;
    historyAnchor.current = null;
  }, [loadedEarlier]);

  useEffect(() => {
    const form = composer.current;
    if (!form) return;
    let width = form.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === form.clientWidth) return;
      width = form.clientWidth;
      fitComposer();
    });
    observer.observe(form);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (preview && !wasGenerating.current) {
      const latest = preview.mode === "send" || preview.messageId === messages.at(-1)?.id;
      if (latest && view.autoscroll) follow.current = true;
      else if (preview.mode === "alternate") document.getElementById("message-" + preview.messageId)?.scrollIntoView({ block: "nearest" });
    }
    wasGenerating.current = Boolean(preview);
    const pane = transcript.current;
    if (pane && follow.current && (!mounted.current || view.autoscroll)) pane.scrollTop = pane.scrollHeight;
    mounted.current = true;
  }, [messages, preview, view.autoscroll]);

  useEffect(() => {
    const pane = transcript.current;
    if (!pane) return;
    let timer: ReturnType<typeof setTimeout>;
    let shown = false;
    function updateJump(remaining: number, scrolled = false) {
      if (!scrolled && shown === (remaining > 180)) return;
      shown = remaining > 180;
      clearTimeout(timer);
      if (!shown) {
        setJumpState("hidden");
        return;
      }
      setJumpState("visible");
      timer = setTimeout(() => setJumpState("idle"), 3000);
    }
    const distance = () => pane.scrollHeight - pane.scrollTop - pane.clientHeight;
    const onScroll = () => {
      const remaining = distance();
      follow.current = remaining < 64;
      updateJump(remaining, true);
    };
    const observer = new ResizeObserver(() => {
      if (follow.current && view.autoscroll) pane.scrollTop = pane.scrollHeight;
      // Streaming text changes the document height without any user interaction.
      updateJump(distance());
    });
    updateJump(distance());
    pane.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(pane);
    if (pane.firstElementChild) observer.observe(pane.firstElementChild);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      pane.removeEventListener("scroll", onScroll);
    };
  }, [view.autoscroll]);

  useEffect(() => {
    if (!panelOpen) return;
    const closeOutside = (event: PointerEvent) => {
      const settings = menu.current?.querySelector(".chat-settings-drawer");
      if (settings?.hasAttribute("data-dock") || settings?.getAttribute("data-unsaved") === "true") return;
      if (menu.current && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [panelOpen]);

  const workspaceStyle = { ...chatTextStyle(view), "--chat-drawer-width": drawerWidth + "px" } as CSSProperties;
  return <main className="chat-workspace" style={workspaceStyle} data-fixed-avatars={bonus.fixedAvatars} data-stream-fade={bonus.streamFade}>
    {background && <div className="chat-backdrop" aria-hidden="true"><img src={background} alt=""
      style={{ opacity: view.opacity / 100, filter: `blur(${view.blur / 3}px)` }} /></div>}
    <header className="chat-topbar">
      <div className="chat-topbar-inner">
        <button type="button" className="quiet chat-back" disabled={locked} onClick={() => closeSettings(true)} aria-label="Back to chats">
          <ArrowLeft size={17} aria-hidden="true" /> <span>Chats</span>
        </button>
        <div className="chat-heading">
          <h1><button type="button" disabled={locked} aria-label="Manage chat" title={chat.title} onClick={() => setRename(chat.title)}>
            <span>{chat.title}</span><Pencil size={14} aria-hidden="true" />
          </button></h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className="chat-provider">
          <LoreLinks scope="chat" warning={preferences.loreWarning} draft={promptDraft} matches={preferences.loreMatches} id={chat.id} contextKey={JSON.stringify([chat.persona_id, preferences.options.autoMemory.book, preferences.memoryStatus.bookId])} disabled={locked} />
          {provider.model && <span className="chat-provider-name" title={provider.name + " · " + provider.model}><Cpu size={14} aria-hidden="true" /><span>{provider.name}</span></span>}
          <details className="chat-provider-menu" ref={menu} onToggle={(event) => {
            setPanelOpen(event.currentTarget.open);
            if (!event.currentTarget.open) setVisual(null);
          }} onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.open) {
              closeSettings();
            }
          }}>
            <summary className="quiet" onClick={event => {
              if (menu.current?.open) { event.preventDefault(); closeSettings(); }
            }} aria-label="Chat settings" title="Chat settings"><Settings2 size={20} aria-hidden="true" /></summary>
            {panelOpen && <ChatSettings preferences={preferences} advanced={advanced} chatId={chat.id} locked={locked} error={error} onClose={() => closeSettings()}
              onModelsChanged={onModelsChanged} onSave={onSettings} onSummarize={onSummarize} onPreview={setVisual} width={drawerWidth} onWidth={setDrawerWidth} />}
          </details>
          <button className="chat-total-count" type="button" onClick={() => setShowTokens(true)} title="View token breakdown">
            <span>Total </span><TokenCount value={totalTokens} label="Total" title="View estimated text tokens" />
          </button>
        </div>
      </div>
    </header>

    <div className="chat-reading-pane" role="region" aria-label="Conversation" tabIndex={0} ref={transcript}>
      <div className="chat-transcript">
        {!messages.length && !preview && <p className="chat-empty">Write a message to start the conversation.</p>}
        {firstShown > 0 && <button type="button" className="secondary chat-load-earlier" disabled={locked} onClick={() => {
          const pane = transcript.current;
          if (pane) historyAnchor.current = { top: pane.scrollTop, height: pane.scrollHeight };
          setLoadedEarlier(value => value + bonus.messageLimit);
        }}>Load earlier messages</button>}
        {rows.slice(firstShown).map((message, index) => {
          const active = preview?.messageId === message.id ? preview : null;
          const messagePlayer = message.player ? message.player.name || "You" : player;
          const avatar = message.player ? { speaker: messagePlayer, portrait: message.player.id && message.player.portrait
            ? mediaUrl("persona", message.player.id, message.player.portrait) : undefined } : playerAvatar;
          const shown = active ? { ...message,
            media: active.mode === "alternate" ? undefined : message.media,
            thinkingMs: active.mode === "continue" && message.thinkingMs !== undefined ? message.thinkingMs + (active.thinkingMs ?? 0) : active.thinkingMs,
            edited: active.mode === "continue" && message.edited,
            displayContent: active.mode === "continue"
              ? [message.displayContent ?? message.content, active.display ?? active.text].filter(Boolean).join("\n\n")
              : active.display,
            variant: active.mode === "alternate" ? (message.variantCount ?? 1) + 1 : message.variant,
            variantCount: active.mode === "alternate" ? (message.variantCount ?? 1) + 1 : message.variantCount,
            content: active.mode === "continue"
              ? [message.content, expandNames(active.text, chat.character, player)].filter(Boolean).join("\n\n")
              : expandNames(active.text, chat.character, player),
            reasoning: active.mode === "continue" ? [message.reasoning, active.reasoning].filter(Boolean).join("\n\n") : active.reasoning,
          } : message;
          return <ChatMessage key={`${firstShown + index}-${message.role}`} message={shown} {...shared} player={messagePlayer}
            {...(message.role === "user" ? avatar : characterAvatar)} actions={message.id > 0 ? actions : undefined}
            thinkingSince={message.id === -2 ? preview?.thinkingSince : active?.thinkingSince}
            phase={message.id === -2 ? preview?.phase : active?.phase} />;
        })}
      </div>
    </div>

    <div className="chat-dock">
      {error && !panelOpen && <AppAlert {...error} dismiss={onDismissError} />}
      <div className="chat-dock-meta">
        {jumpState !== "hidden" && <button className="quiet jump-latest" data-idle={jumpState === "idle" || undefined} type="button" onClick={() => {
          const pane = transcript.current;
          if (pane) { follow.current = true; pane.scrollTop = pane.scrollHeight; }
        }}><ArrowDown size={15} aria-hidden="true" />Jump to latest</button>}
        {!provider.model && <button className="chat-model-hint" type="button" onClick={() => {
          if (menu.current) menu.current.open = true;
        }}>Set up a model to chat</button>}
        <span className="chat-history-count">History <TokenCount value={historyTokens} label="Chat history" /></span>
      </div>
      <form {...attachment.drop} className="chat-composer" ref={composer} onSubmit={(event) => { event.preventDefault(); void send(); }}>
        {preview?.mode !== "send" && attachment.preview}
        {preview?.mode !== "send" && attachment.urls && !bonus.inlineMedia &&
          <small className="local-media-hint">Only you can see these files. Turn on “Send inline media” in Bonus to share them with the model.</small>}
        {localCommand && <small className="local-media-hint">Local extension command · Optional message index starts at 0</small>}
        <PlanControl text={draft} change={onDraft} disabled={locked} limit={planSourceLimit}/>
        {promptDraft.trim().length > 8000 && <small role="alert" className="local-media-hint">Add a caption or shorten the message. The model can receive 8,000 characters per message.</small>}
        <textarea onPaste={attachment.paste} ref={input} aria-label="Your message" placeholder="Enter to send · Shift+Enter for a new line" rows={1} maxLength={planSourceLimit}
          readOnly={locked} value={draft} onChange={(event) => onDraft(event.target.value)} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }} />
        <div className="chat-composer-actions">
          <div className="chat-composer-left">
            <ChatPersonaPicker personas={personas} selectedId={chat.persona_id} locked={locked} countTokens={countTokens} onSelect={onPersona} onSave={onSavePersona} />
            <ChatTransfer chatId={chat.id} locked={locked} onImport={onImport} />
          </div>
          <div className="chat-send-tools">
            {provider.model && <button type="button" className="quiet" title="Draft a message as your persona" aria-label="Impersonate persona" disabled={locked || !!draft.trim() || !!attachment.urls} onClick={() => void onReply("impersonate")}><UserPen size={16} /></button>}
            {attachment.picker}
            {provider.model && provider.thinking.enabled && <ThinkingPicker key={provider.id} model={provider.model}
              levels={provider.thinking.levels} value={preferences.thinkingLevel} disabled={locked} change={onThinking}/>}
            {preview ? <button type="button" className="secondary chat-send" onClick={onStop} aria-label="Stop reply" title="Stop reply"><Square size={15} aria-hidden="true" /></button>
              : <button className="primary chat-send" aria-label="Send" title="Send" disabled={!canSend}><ArrowUp size={19} aria-hidden="true" /></button>}
          </div>
        </div>
      </form>
    </div>
    {discard && <PresetDialog compact title="Discard chat settings?" close={() => setDiscard(null)}>
      <p className="dialog-message">You have unsaved changes in this chat’s settings.</p>
      <footer className="preset-dialog-actions">
        <button type="button" className="secondary" onClick={() => setDiscard(null)}>Keep editing</button>
        <button type="button" className="quiet danger" onClick={() => {
          try { localStorage.removeItem("dundra.generation." + chat.id); } catch { /* Storage disabled. */ }
          closeSettings(discard === "chat", true);
        }}>Discard</button>
      </footer>
    </PresetDialog>}
    {memoryText && memoryBook && <RememberMessage chatId={chat.id} content={memoryText} close={() => setMemoryText("")} />}
    {rename !== null && <PresetDialog compact title="Manage chat" close={() => { if (!locked) setRename(null); }}>
      <form className="form new-chat-form" onSubmit={async event => {
        event.preventDefault();
        if (rename.trim() && await onRename(rename.trim())) setRename(null);
      }}>
        <label>Chat title<input autoFocus maxLength={100} value={rename} required onChange={event => setRename(event.target.value)} /></label>
        {error && <AppAlert {...error} />}
        <div className="manage-actions">
          <button type="button" className="quiet danger" disabled={locked} onClick={() => { setRename(null); onDelete(); }}>Delete chat</button>
          <button className="primary" disabled={locked || !rename.trim() || rename.trim() === chat.title}>Rename chat</button>
        </div>
      </form>
    </PresetDialog>}
    {showTokens && <PresetDialog compact title="Estimated tokens" close={() => setShowTokens(false)}>
      <dl className="token-breakdown">
        {breakdown.map(row => !!row.value && <div key={row.label}><dt>{row.label}</dt><dd>{row.value.toLocaleString()}</dd></div>)}
        <div><dt>Total</dt><dd>{totalTokens?.toLocaleString() ?? "…"}</dd></div>
      </dl>
      {!preview && lastInput && <p className="token-caption">Last request · {lastInput.reported ? "Provider reported " : "Estimated ~"}{lastInput.tokens.toLocaleString()} input tokens</p>}
      <p className="token-caption">{totalTokens === null ? preferences.loreWarning || "Estimate unavailable" : preview?.requestTokens != null ? (preview.reported ? "Input tokens reported by the provider." : "Outgoing text after prompt processing. Media excluded.") : "Saved context after regex, memory and context trimming. Drafts and media excluded."}</p>
    </PresetDialog>}
    {deleteIndex >= 0 && <PresetDialog title="Delete messages?" close={() => { if (!locked) setDeleteTarget(null); }}>
      <p className="preset-import-content">{deleteIndex === messages.length - 1
        ? "This message will be permanently deleted."
        : `This message and ${messages.length - deleteIndex - 1} later ${deleteIndex === messages.length - 2 ? "message" : "messages"} will be permanently deleted.`}</p>
      {error && <AppAlert {...error} /> }
      <footer className="preset-dialog-actions">
        <button type="button" className="quiet" disabled={locked} onClick={() => setDeleteTarget(null)}>Cancel</button>
        <button type="button" className="secondary danger" disabled={locked} onClick={async () => {
          if (await onDeleteFrom(messages[deleteIndex].id)) setDeleteTarget(null);
        }}>Delete {deleteIndex === messages.length - 1 ? "message" : "messages"}</button>
      </footer>
    </PresetDialog>}
  </main>;
}
