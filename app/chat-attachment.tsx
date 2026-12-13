"use client";

import { Paperclip, X } from "lucide-react";
import { useRef, useState, type ClipboardEvent } from "react";
import { attachmentLimit } from "../lib/attachment";
import { AppAlert } from "./alerts";

type FilePreview = { name: string; url: string };

export function useChatAttachment(allowed: string[], locked: boolean, existing?: string) {
  // Undefined keeps the saved attachment, null explicitly removes it.
  const [change, setChange] = useState<FilePreview | null>();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const file = change === undefined && existing ? { name: "Current attachment", url: existing } : change;
  const readerRef = useRef<FileReader | null>(null);
  function reset() {
    readerRef.current?.abort();
    setChange(undefined);
    setError("");
  }
  function read(file?: File) {
    if (!file || locked || reading) return;
    if (!allowed.includes(file.type) || !file.size || file.size > attachmentLimit) {
      setError("Choose a supported file up to 8 MiB.");
      return;
    }
    setError("");
    setReading(true);
    const reader = new FileReader();
    readerRef.current = reader;
    reader.onload = () => setChange({ url: String(reader.result), name: file.name || "Pasted image" });
    reader.onerror = () => setError("Could not read the file. Try another image.");
    reader.onloadend = () => { readerRef.current = null; setReading(false); };
    reader.readAsDataURL(file);
  }
  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const images = Array.from(event.clipboardData.files).filter(item => item.type.startsWith("image/"));
    if (!images.length || locked) return;
    event.preventDefault();
    if (images.length > 1) setError("Paste one image at a time.");
    else read(images[0]);
  }
  const label = file ? "Replace attachment" : "Attach media";
  const picker = <label className="attach-media" title={label + " or paste an image"}><Paperclip size={17} />
    <input type="file" aria-label={label} accept={allowed.join(",")} disabled={locked || reading}
      onChange={event => { read(event.target.files?.[0]); event.target.value = ""; }} />
  </label>;
  const preview = <>
    {error && <AppAlert message={error} tone="warning" dismiss={() => setError("")} />}
    {reading ? <small role="status">Reading attachment…</small> : file && <div className="attached-file">
      {file.url.startsWith("data:image/") && <img src={file.url} alt="Attachment preview" />}
      <span>{file.name}</span>
      <button className="quiet" type="button" aria-label="Remove attachment" title="Remove attachment" disabled={locked}
        onClick={() => { setChange(null); setError(""); }}><X size={16} /></button>
    </div>}
  </>;
  return { paste, picker, preview, reset, reading, url: file?.url, change: change === null ? null : change?.url };
}
