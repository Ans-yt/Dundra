"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

export function PresetDialog({ title, close, children, compact = false, className = "" }: { title: string; close: () => void; children: ReactNode; compact?: boolean; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [confirm, setConfirm] = useState(false);
  function dismiss() {
    if (dialog.current?.querySelector(':scope > [data-unsaved="true"]')) setConfirm(true);
    else close();
  }
  useEffect(() => { dialog.current?.showModal(); }, []);

  return <dialog ref={dialog} className={"preset-dialog " + (compact ? "preset-dialog-compact " : "") + className} aria-labelledby={titleId}
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <div className="preset-dialog-head">
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="quiet preset-icon" aria-label="Close dialog" onClick={dismiss}><X size={18} /></button>
    </div>
    {children}
    {confirm && <PresetDialog compact title="Discard changes?" close={() => setConfirm(false)}>
      <p className="dialog-message">Your edits haven’t been saved.</p>
      <footer className="preset-dialog-actions">
        <button className="secondary" type="button" onClick={() => setConfirm(false)}>Keep editing</button>
        <button className="quiet danger" type="button" onClick={close}>Discard</button>
      </footer>
    </PresetDialog>}
  </dialog>;
}
