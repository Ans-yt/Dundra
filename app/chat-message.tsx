"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReplyPhase } from "./chat-workspace";
import { BookPlus, ChevronDown, Timer, ChevronLeft, ChevronRight, ChevronsRight, Copy, GitFork, Pencil, Trash2 } from "lucide-react";
import Markdown, { type Components } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { hasUnclosedPlan, planContext } from "../lib/plans";
import { PlanControl } from "./plan-control";
import { HtmlFragment } from "./message-html";
import type {Root as MarkdownRoot} from "mdast";
import type {PluggableList} from "unified";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import type { Element, Root, Text } from "hast";
import type { ThinkingFormats } from "../lib/chat-options";
import { expandNames, splitThinking } from "../lib/chat-text";
import { blockOpening, elementEnd, separateThoughtDetails } from "../lib/message-markup";
import type { Message } from "../lib/types";
import { MessageGallery, useChatAttachment } from "./chat-attachment";
import { asFiles, fileType, attachmentKinds, type Media } from "../lib/attachment";
import { Mark } from "./workspace";

// Preserve only CSS text colors through sanitization, including legacy font tags.
function inlineColor(value: unknown) {
  if (typeof value !== "string") return undefined;
  const color = value.trim().replace(/[,;]$/, "").trim();
  return /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d.%+,/\s-]+\))$/i.test(color) ? color : undefined;
}

function markInlineColors() {
  return (tree: Root) => {
    function visit(parent: Element | Root) {
      for (const node of parent.children) {
        if (node.type !== "element") continue;
        if (node.tagName === "span" || node.tagName === "font") {
          const style = String(node.properties.style || "");
          const color = inlineColor(/(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)?.[1]) ?? inlineColor(node.properties.color);
          if (color) {
            node.tagName = "span";
            node.properties.dataTextColor = color;
          }
        }
        visit(node);
      }
    }
    visit(tree);
  };
}

function markDialogue() {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    function visit(parent: Root | Element) {
      if (parent.type === "element") {
        if (["pre", "a"].includes(parent.tagName) || parent.properties.dataTextColor) return;
        if (parent.tagName === "code") {
          // Only style paired emphasis in Markdown spans. Never parse markup as HTML.
          const child = parent.children[0];
          const start = parent.position?.start.offset;
          if (start === undefined || source[start] !== "`" || child?.type !== "text" || parent.children.length !== 1) return;
          const pieces = child.value.split(/((?<![\w*\\])(?:\*\*[^*\s](?:[^*\n]*?[^*\s])?\*\*|\*[^*\s](?:[^*\n]*?[^*\s])?\*)(?![\w*]))/g);
          if (pieces.length > 1) parent.children = pieces.map((value, i): Text | Element => {
            if (!(i % 2)) return { type: "text", value };
            const n = value.startsWith("**") ? 2 : 1;
            return { type: "element", tagName: n === 2 ? "strong" : "em", properties: {},
              children: [{ type: "text", value: value.slice(n, -n) }] };
          });
          return;
        }
      }
      const out: Element["children"] = [];
      let start = -1;
      let closing = "";
      for (const node of parent.children) {
        if (node.type === "doctype") continue;
        if (node.type !== "text") {
          if (node.type === "element") {
            visit(node);
            if (!["em", "strong", "del", "code", "a", "span"].includes(node.tagName)) start = -1;
          }
          out.push(node);
          continue;
        }
        for (const part of node.value.split(/(["“”\n])/)) {
          if (!part) continue;
          out.push({ type: "text", value: part });
          if (part === "\n") start = -1;
          else if (start >= 0 && part === closing) {
            const children = out.splice(start);
            out.push({ type: "element", tagName: "span", properties: { className: ["chat-dialogue"] }, children });
            start = -1;
          } else if (start < 0 && (part === '"' || part === "“")) {
            start = out.length - 1;
            closing = part === '"' ? '"' : "”";
          }
        }
      }
      parent.children = out;
    }
    visit(tree);
  };
}

function htmlBlocks() {
  return (tree: MarkdownRoot, file: { value: unknown }) => {
    const source = String(file.value);
    function preserveUnknown(node: {type:string;value?:string;children?:typeof tree.children}) {
      if (node.type === "html" && node.value && !blockOpening.test(node.value) &&
        /^<\/?(?:think|thinking|[\w]+_[\w-]+)\b/i.test(node.value)) node.type = "text";
      node.children?.forEach(child=>preserveUnknown(child as typeof node));
    }
    preserveUnknown(tree);
    const nodes: MarkdownRoot["children"] = [];
    for (let index = 0; index < tree.children.length; index++) {
      const node = tree.children[index];
      // Markdown parses the underscore in this preset wrapper as plain text.
      // Match the source so escaped examples and code remain visible.
      if (node.type === "paragraph" && node.position && node.children.length === 1 &&
        node.children[0].type === "text" && /^\s*<\/?internal_states\s*>\s*$/i.test(
          source.slice(node.position.start.offset, node.position.end.offset))) continue;
      // A single newline can leave the wrapper attached to the preceding prose.
      if (node.type === "paragraph" && node.position && tree.children[index + 1]?.type === "html" &&
          /\n[ \t]*<internal_states\s*>\s*$/i.test(source.slice(node.position.start.offset, node.position.end.offset))) {
        const last = node.children.at(-1);
        if (last?.type === "text") {
          last.value = last.value.replace(/(?:\n|^)[ \t]*<internal_states\s*>\s*$/i, "");
          if (!last.value) node.children.pop();
          if (node.children.at(-1)?.type === "break") node.children.pop();
          if (!node.children.length) continue;
        }
      }
      if (node.type !== "html") { nodes.push(node); continue; }
      const opening = blockOpening.exec(node.value);
      const start = node.position?.start.offset;
      if (!opening || start === undefined) { nodes.push(node); continue; }
      const closing = elementEnd(source, start, opening[1]);
      if (closing === undefined && /^\s*<internal_states\s*>\s*$/i.test(node.value)) continue;
      let end = Math.max(node.position?.end.offset ?? start, closing ?? start);
      for (let next = tree.children[index + 1]; next; next = tree.children[index + 1]) {
        const nextStart = next.position?.start.offset ?? Infinity;
        if (nextStart >= end && (next.type !== "html" || !blockOpening.test(next.value))) break;
        const tag = next.type === "html" ? blockOpening.exec(next.value)?.[1] : undefined;
        end = Math.max(end, next.position?.end.offset ?? end, tag ? elementEnd(source, nextStart, tag) ?? end : end);
        index++;
      }
      nodes.push({ type: "paragraph", children: [], data: { hName: "div", hProperties: { dataNitanorHtml: source.slice(start, end) } } });
    }
    tree.children = nodes;
  };
}
const remarkPlugins = [remarkGfm, remarkBreaks, htmlBlocks];
const rehypePlugins:PluggableList = [rehypeRaw,markInlineColors,[rehypeSanitize,{...defaultSchema,attributes:{...defaultSchema.attributes,span:[...(defaultSchema.attributes?.span ?? []),"dataTextColor"],div:[...(defaultSchema.attributes?.div ?? []),"dataNitanorHtml"]}}],markDialogue];
function imageAddress(href: string) {
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    const url = new URL(href);
    return /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(url.pathname)
      || /^(?:avif|gif|jpe?g|png|webp)$/i.test(url.searchParams.get("format") || "");
  } catch { return false; }
}

function ImageLink({ href }: { href: string }) {
  const [failed, setFailed] = useState(false);
  return <a className={failed ? undefined : "chat-image-link"} href={href} target="_blank" rel="noreferrer">
    {failed ? href : <img src={href} alt="Open linked image" loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
  </a>;
}

const markdownComponents: Components = {
  div: ({node,children}) => typeof node?.properties.dataNitanorHtml==="string" ? <HtmlFragment html={node.properties.dataNitanorHtml}/> : <div>{children}</div>,
  span: ({ node, children, className }) => {
    const color = inlineColor(node?.properties.dataTextColor);
    return <span className={color ? "chat-inline-color" : className} style={color ? { color } : undefined}>{children}</span>;
  },
  a: ({ href, children, node }) => {
    const label = node?.children[0];
    if (href && label?.type === "text" && node?.children.length === 1 && imageAddress(href)
      && (label.value === href || imageAddress(label.value))) {
      return <ImageLink key={href} href={href} />;
    }
    return <a href={href} rel="noreferrer" target="_blank">{children}</a>;
  },
  img: ({ src, alt }) => typeof src === "string" && src ? <img src={src} alt={alt || ""} loading="lazy" referrerPolicy="no-referrer" /> : null,
};

export const MessageMarkdown = memo(function MessageMarkdown({ content }: { content: string }) {
  return <div className="chat-prose"><Markdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins}
    components={markdownComponents}>{content}</Markdown></div>;
});

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + seconds % 60 + "s";
}

function ThinkingClock({ since, elapsed }: { since: number; elapsed: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const current = performance.now();
      setNow(current);
      timer = setTimeout(tick, 1000 - Math.floor(elapsed + Math.max(0, current - since)) % 1000);
    }
    tick();
    return () => clearTimeout(timer);
  }, [since, elapsed]);
  return <span className="thinking-clock" role="timer">{duration(elapsed + Math.max(0, now - since))}</span>;
}

function Thoughts({ text, phase, elapsed, since }: { text: string; phase?: ReplyPhase; elapsed?: number; since?: number }) {
  const panel = useRef<HTMLDetailsElement>(null);
  const body = useRef<HTMLParagraphElement>(null);
  const follow = useRef(true);
  const label = phase === "thinking" ? "Thinking" : phase === "waiting" ? "Waiting for the model" : elapsed !== undefined ? "Thought for " + duration(elapsed) : phase === "answering" ? "Answering" : "Thoughts";
  useLayoutEffect(() => {
    if (phase && panel.current?.open && body.current && follow.current) body.current.scrollTop = body.current.scrollHeight;
  }, [text, phase]);
  return <details className="chat-thoughts" data-phase={phase ?? "complete"} ref={panel} onToggle={e => {
    if (e.currentTarget.open && phase && body.current && follow.current) body.current.scrollTop = body.current.scrollHeight;
  }}>
    <summary><Timer size={15} aria-hidden="true"/><span role="status">{label}</span>
      {phase === "thinking" && since !== undefined && <ThinkingClock since={since} elapsed={elapsed ?? 0}/>}
      {phase === "answering" && elapsed !== undefined && <span className="sr-only">Answering</span>}
      {phase && <span className="thought-activity" aria-hidden="true"><i/><i/><i/></span>}<ChevronDown className="thought-chevron" size={14} aria-hidden="true"/></summary>
    <p ref={body} onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 16; }}>
      {text || (phase === "waiting" ? "Waiting for the first tokens…" : "No thoughts received.")}
    </p>
  </details>;
}

type MessageActions = {
  edit: (id: number, content: string, media?: Media | null) => Promise<boolean>;
  remember?: (text: string) => void;
  fork: (id: number) => void;
  delete: (id: number) => void;
  select: (id: number, variant: number) => void;
  generate: (id: number, mode: "continue" | "alternate") => void;
};

export const ChatMessage = memo(function ChatMessage({ message, speaker, character, player, portraitId, hasPortrait, portrait,
  formats, phase, thinkingSince, locked, hasModel, colorfulEditing, allowed, imageSwipe = "generate", actions }: {
  message: Message; speaker: string; character: string; player: string; portraitId?: string; hasPortrait?: boolean; portrait?: string;
  formats: ThinkingFormats; phase?: ReplyPhase; thinkingSince?: number; locked: boolean; hasModel: boolean;
  colorfulEditing: boolean; allowed: string[]; imageSwipe?: "generate" | "rollover"; actions?: MessageActions;
}) {
  const pending = Boolean(phase);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const attachment = useChatAttachment(message.role === "user" ? allowed : attachmentKinds(false, false), locked, message.media);
  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(""), 2000);
    return () => clearTimeout(timer);
  }, [copyStatus]);
  const isPlayer = message.role === "user";
  const visibleContent = message.displayContent ?? message.content;
  const text = useMemo(() => {
    if (isPlayer) return { content: visibleContent, reasoning: "" };
    const tagged = splitThinking(visibleContent, { ...formats, customTags: [...(formats.customTags ?? []), { tag: "internal_thoughts", enabled: true }] });
    const details = separateThoughtDetails(tagged.content, true);
    return { content: details.content, reasoning: [tagged.reasoning, details.reasoning].filter(Boolean).join("\n\n") };
  }, [isPlayer, visibleContent, formats]);
  const rendered = useMemo(() => expandNames(text.content, character, player), [text.content, character, player]);
  const thoughts = [message.reasoning, text.reasoning].filter(Boolean).join("\n\n").trim();
  const variant = message.variant ?? 1;
  const count = message.variantCount ?? 1;
  const previous = variant > 1;
  const next = variant < count;
  const rollOver = !isPlayer && !next && count > 1 && imageSwipe === "rollover"
    && (asFiles(message.media).some(url => fileType(url).startsWith("image/")) || /!\[[^\]]*\]\(|<img\b/i.test(rendered));

  return <article id={message.id > 0 ? "message-" + message.id : undefined} className={"chat-message" + (isPlayer ? " chat-player" : "")}>
    <div className="chat-message-avatar"><Mark name={speaker} id={portraitId} hasPortrait={hasPortrait} src={portrait} /></div>
    <div className="chat-message-main" data-streaming={!!(pending && !isPlayer && rendered.trim())}>
      <div className="chat-message-heading"><h2>{speaker}</h2>{message.edited && <small className="chat-edited">Edited</small>}</div>
      {!editing && message.media && <MessageGallery key={variant} media={message.media} player={isPlayer} />}
      {(thoughts || phase) && <Thoughts text={expandNames(thoughts, character, player)} phase={phase} elapsed={message.thinkingMs} since={thinkingSince}/>}
      {editing && actions ? <form {...attachment.drop} className="chat-edit-form" onSubmit={async (event) => {
        event.preventDefault();
        if (!locked && !attachment.reading && (draft.trim() || attachment.urls) && await actions.edit(message.id, draft, attachment.change)) {
          setEditing(false);
          attachment.reset();
        }
      }}>
        {attachment.preview}
        {isPlayer && <PlanControl text={draft} change={setDraft} disabled={locked} limit={2_000_000}/>}
        <textarea onPaste={attachment.paste} onKeyDown={event => {
          if (event.key === "Escape" && !locked) { attachment.reset(); setEditing(false); }
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) event.currentTarget.form?.requestSubmit();
        }} aria-label="Edit message text" value={draft} onChange={(event) => setDraft(event.target.value)}
          rows={Math.min(12, Math.max(4, draft.split("\n").length + 1))} maxLength={2_000_000} disabled={locked} autoFocus />
        {colorfulEditing && <div className="chat-edit-preview" aria-label="Formatted preview"><MessageMarkdown content={expandNames(draft, character, player)} /></div>}
        <div>{attachment.picker}<button className="quiet" type="button" onClick={() => { attachment.reset(); setEditing(false); }} disabled={locked}>Cancel</button>
          <button className="primary" disabled={locked || attachment.reading || (isPlayer && hasUnclosedPlan(draft)) || (!draft.trim() && !attachment.urls)}>Save message</button></div>
      </form> : <>
        {rendered.trim() && <MessageMarkdown content={rendered} />}
        {pending && actions && !isPlayer && <p className="chat-variants" aria-label={`Reply ${variant} of ${count}`}>{variant} / {count}</p>}
        {actions && !pending && <div className="chat-message-controls">
          <button type="button" className="quiet" title="Edit message" aria-label={"Edit " + speaker + " message"} disabled={locked}
            onClick={() => { attachment.reset(); setDraft(message.content); setEditing(true); }}><Pencil size={15} aria-hidden="true" /></button>
          <button type="button" className="quiet" title="Copy message" aria-label="Copy message" disabled={locked}
            onClick={() => { if (!navigator.clipboard) { setCopyStatus("Clipboard unavailable."); return; } navigator.clipboard.writeText(rendered).then(() => setCopyStatus("Copied."), () => setCopyStatus("Could not copy.")); }}>
            <Copy size={15} aria-hidden="true" /></button>
          {actions.remember && rendered.trim() && <button type="button" className="quiet" title="Save to lorebook memory" aria-label="Save to lorebook memory" disabled={locked}
            onClick={() => actions.remember?.((isPlayer ? planContext(rendered) : rendered).trim())}><BookPlus size={15} aria-hidden="true" /></button>}
          <button type="button" className="quiet" title="Fork into new chat" aria-label="Fork into new chat" disabled={locked}
            onClick={() => actions.fork(message.id)}><GitFork size={15} aria-hidden="true" /></button>
          <button type="button" className="quiet danger" title="Delete from this message" aria-label={"Delete " + speaker + " message"} disabled={locked}
            onClick={() => actions.delete(message.id)}><Trash2 size={15} aria-hidden="true" /></button>
          {copyStatus && <small role="status">{copyStatus}</small>}
          {message.opening && count > 1 && <div className="chat-variants">
            <button type="button" className="quiet" title="Previous opening" aria-label="Previous opening" disabled={locked || !previous}
              onClick={() => actions.select(message.id, variant - 1)}><ChevronLeft size={18} aria-hidden="true" /></button>
            <small aria-label={`Opening ${variant} of ${count}`}>{variant} / {count}</small>
            <button type="button" className="quiet" title="Next opening" aria-label="Next opening" disabled={locked || !next}
              onClick={() => actions.select(message.id, variant + 1)}><ChevronRight size={18} aria-hidden="true" /></button>
          </div>}
          {!isPlayer && !message.opening && <>
            <button type="button" className="quiet" title="Continue this scene" aria-label="Continue this scene" disabled={locked || !hasModel}
              onClick={() => actions.generate(message.id, "continue")}><ChevronsRight size={19} aria-hidden="true" /></button>
            <div className="chat-variants">
              {count > 1 && <><button type="button" className="quiet" title="Previous reply" aria-label="Previous reply" disabled={locked || !previous}
                onClick={() => actions.select(message.id, variant - 1)}><ChevronLeft size={18} aria-hidden="true" /></button>
                <small aria-label={`Reply ${variant} of ${count}`}>{variant} / {count}</small></>}
              <button type="button" className="quiet" title={next ? "Next reply" : rollOver ? "First saved reply" : "Generate alternate reply"}
                aria-label={next ? "Next reply" : rollOver ? "First saved reply" : "Generate alternate reply"} disabled={locked || (!next && !rollOver && !hasModel)}
                onClick={() => next || rollOver ? actions.select(message.id, rollOver ? 1 : variant + 1) : actions.generate(message.id, "alternate")}><ChevronRight size={18} aria-hidden="true" /></button>
            </div>
          </>}
        </div>}
      </>}
    </div>
  </article>;
});
