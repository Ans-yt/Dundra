"use client";

import { Map as MapIcon, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { planCandidates, unclosedPlanMessage, wrapPlan, type Plan } from "../lib/plans";
import { PresetDialog } from "./preset-dialog";
import { useTokenCounter } from "./token-count";

type Props = { text: string; change: (value: string) => void; disabled: boolean; limit: number };

export function PlanControl(props: Props) {
  const blocks = useMemo(() => planCandidates(props.text), [props.text]);
  const [open, setOpen] = useState(false);
  if (!blocks.length) return null;
  if (blocks.at(-1)?.incomplete) return <small role="alert" className="local-media-hint">{unclosedPlanMessage}</small>;
  const count = blocks.filter(b => b.caption).length;
  return <div className="plan-control">
    <button type="button" disabled={props.disabled} onClick={() => setOpen(true)} aria-haspopup="dialog">
      <MapIcon size={15}/>
      <span>{count ? blocks.length === 1 ? "Plan · " + blocks[0].caption : count + " of " + blocks.length + " captioned"
        : "Send a plan caption instead of HTML"}</span>
      <ChevronRight size={14}/>
    </button>
    {open && createPortal(<PlanEditor {...props} blocks={blocks} close={() => setOpen(false)}/>, document.body)}
  </div>;
}

function PlanEditor({ text, change, limit, blocks, close, disabled }: Props & { blocks: Plan[]; close: () => void }) {
  const [captions, setCaptions] = useState(() => blocks.map(b => b.caption));
  const [index, setIndex] = useState(0);
  const count = useTokenCounter();
  const current = blocks[index];
  const caption = captions[index];
  const before = useMemo(() => count?.(current.html), [count, current]);
  const dirty = blocks.some((b, i) => captions[i] !== b.caption);
  const result = useMemo(() => {
    let source = "", offset = 0;
    blocks.forEach((b, i) => {
      source += text.slice(offset, b.start);
      source += captions[i] === b.caption ? text.slice(b.start, b.end)
        : captions[i].trim() ? wrapPlan(b.html, captions[i]) : b.html;
      offset = b.end;
    });
    return source + text.slice(offset);
  }, [text, blocks, captions]);
  const preview = "[Plan: " + caption.trim() + "]";
  return <PresetDialog title="Plan caption" close={close} className="plan-dialog">
    <div className="plan-fields" data-unsaved={dirty}>
      {blocks.length > 1 && <label>HTML block
        <select value={index} onChange={event => setIndex(Number(event.target.value))}>
          {blocks.map((b, i) => <option key={i} value={i}>{i + 1} · {(captions[i] || b.html).slice(0, 60)}</option>)}
        </select>
      </label>}
      <p>Your chat keeps the full visual. Replies and memory summaries use this description in its place. Leave it blank to send the HTML.</p>
      <label>Describe the layout for the model
        <textarea rows={3} value={caption} autoFocus placeholder="Entry to the south. Stairs opposite the door. Kitchen on the left."
          onChange={e => setCaptions(captions.map((value, i) => i === index ? e.target.value : value))}/>
      </label>
      <section aria-label="Model preview">
        <div>Model preview {before !== undefined && count && <small>~{before.toLocaleString()} tokens{caption.trim() && " → ~" + count(preview).toLocaleString()}</small>}</div>
        <pre>{caption.trim() ? preview : current.html.slice(0, 400) + (current.html.length > 400 ? "…" : "")}</pre>
      </section>
      {result.length > limit && <p role="alert">Shorten the source or caption by {result.length - limit} characters.</p>}
    </div>
    <footer className="preset-dialog-actions">
      <button type="button" className="quiet" onClick={close}>Cancel</button>
      <button type="button" className="primary" disabled={disabled || result.length > limit || !dirty} onClick={() => { change(result); close(); }}>Apply</button>
    </footer>
  </PresetDialog>;
}
