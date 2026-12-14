"use client";

import { ChevronLeft, ChevronRight, Download, FileAudio, FileVideo, Maximize2, Paperclip, Replace, X, ZoomIn, ZoomOut } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ClipboardEvent, type DragEvent } from "react";
import { asFiles, attachmentCount, attachmentLimit, batchLimit, fileType, fileSize, type Media } from "../lib/attachment";
import { AppAlert } from "./alerts";

export type DraftFile = { name: string; url: string };
const isImage = (url: string) => fileType(url).startsWith("image/");
const isAudio = (url: string) => fileType(url).startsWith("audio/");
const sizeLabel = (n: number) => n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB";

function describe(url: string, index: number) {
  const format = fileType(url).split("/")[1];
  return { url, name: (isImage(url) ? "Image" : isAudio(url) ? "Audio" : "Video") + " " + (index + 1) + "." + (format === "mpeg" ? "mp3" : format) };
}

function Viewer({ files, start, close }: { files: DraftFile[]; start: number; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(start);
  const [zoom, setZoom] = useState(false);
  const drag = useRef(0);
  const current = files[index] ?? files[0];
  useEffect(() => {
    ref.current?.querySelector("footer [aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [index]);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const move = (offset: number) => {
    setIndex(value => (value + files.length + offset) % files.length);
    setZoom(false);
  };
  return <dialog ref={ref} className="media-viewer" aria-label="Attachment preview"
    onCancel={event => { event.preventDefault(); close(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.target instanceof HTMLMediaElement) return;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        move(event.key === "ArrowRight" ? 1 : -1);
      }
    }}>
    <header>
      <span aria-live="polite">{index + 1} / {files.length}</span>
      <strong title={current.name}>{current.name}</strong>
      {isImage(current.url) && <button type="button" aria-label={zoom ? "Fit image" : "Zoom in"} onClick={() => setZoom(!zoom)}>{zoom ? <ZoomOut/> : <ZoomIn/>}</button>}
      <a aria-label="Download attachment" href={current.url} download={current.name}><Download /></a>
      <button type="button" aria-label="Close preview" onClick={close}><X /></button>
    </header>
    <div key={index} className="media-stage" data-zoom={zoom}
      onTouchStart={e => { drag.current = e.touches[0].clientX; }}
      onTouchEnd={e => { const dx = e.changedTouches[0].clientX - drag.current;
        if (!zoom && isImage(current.url) && Math.abs(dx) > 55) move(dx < 0 ? 1 : -1);
      }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      {isImage(current.url) ? <img alt={current.name} src={current.url} onClick={() => setZoom(!zoom)}/>
        : isAudio(current.url) ? <audio controls src={current.url} /> : <video controls playsInline src={current.url} />}
    </div>
    {files.length > 1 && <footer>
      <button type="button" aria-label="Previous attachment" onClick={() => move(-1)}><ChevronLeft /></button>
      {files.map((file, i) => <button key={i} type="button" aria-label={"Show attachment " + (i + 1)} aria-current={index === i}
        onClick={() => { setIndex(i); setZoom(false); }}><Thumbnail file={file} /></button>)}
      <button type="button" aria-label="Next attachment" onClick={() => move(1)}><ChevronRight /></button>
    </footer>}
  </dialog>;
}

function Thumbnail({ file }: { file: DraftFile }) {
  return isImage(file.url) ? <img src={file.url} alt="" draggable={false}/> : isAudio(file.url) ? <FileAudio/> : <FileVideo/>;
}

export const MessageGallery = memo(function MessageGallery({ media, player }: { media: Media; player: boolean }) {
  const files = useMemo(() => asFiles(media).map(describe), [media]);
  const [active, setActive] = useState<number>();
  const images = files.filter(file => isImage(file.url));
  return <div className="message-media">
    {images.length > 0 && <div className="media-grid" data-count={images.length} data-player={player}>
      {images.map((file, i) => <button type="button" key={i} aria-label={"Open image " + (i + 1)}
        onClick={() => setActive(files.indexOf(file))}>
        <img src={file.url} alt={file.name} loading="lazy" decoding="async" />
        <Maximize2 size={16} aria-hidden="true"/>
      </button>)}
    </div>}
    {files.map((file, i) => isImage(file.url) ? null : <div key={i} className="message-clip">
      {isAudio(file.url) ? <audio aria-label={file.name} src={file.url} controls preload="none"/> :
        <video aria-label={file.name} src={file.url} controls playsInline preload="metadata"/>}
      <button type="button" aria-label={"Open " + file.name} onClick={() => setActive(i)}><Maximize2 size={16}/></button>
    </div>)}
    {active !== undefined && files[active] && <Viewer start={active} files={files} close={() => setActive(undefined)} />}
  </div>;
});

function readFile(file: File) {
  return new Promise<DraftFile>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name || "Pasted image", url: String(reader.result) });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function useChatAttachment(allowed: string[], locked: boolean, existing?: Media, drafts?: { key: string; values: Map<string, DraftFile[]> }) {
  const [change, setChange] = useState<DraftFile[] | undefined>(() => drafts?.values.get(drafts.key));
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [active, setActive] = useState<number>();
  const [dragging, setDragging] = useState(false);
  const version = useRef(0);
  const strip = useRef<HTMLDivElement>(null);
  const files = useMemo(() => change ?? asFiles(existing).map(describe), [change, existing]);
  const urls = useMemo(() => files.length ? files.map(file => file.url) : undefined, [files]);
  const total = files.reduce((bytes, file) => bytes + fileSize(file.url), 0);
  function update(next?: DraftFile[]) {
    setChange(next);
    setError("");
    if (drafts) {
      if (next?.length) drafts.values.set(drafts.key, next);
      else drafts.values.delete(drafts.key);
    }
  }
  function reset() {
    version.current++;
    setReading(false);
    setActive(undefined);
    update();
  }
  async function add(incoming: File[], replace?: number) {
    if (!incoming.length || locked || reading) return;
    if (replace === undefined && files.length + incoming.length > attachmentCount) {
      setError("Attach up to " + attachmentCount + " files per message.");
      return;
    }
    const invalid = incoming.find(file => !allowed.includes(file.type) || !file.size || file.size > attachmentLimit);
    if (invalid) {
      setError(invalid.name + " cannot be added. Choose " + (allowed.length > 4 ? "supported media" : "a PNG, JPEG, WebP or GIF") + " up to 8 MiB.");
      return;
    }
    if (incoming.reduce((sum, file) => sum + file.size, total) - (replace === undefined ? 0 : fileSize(files[replace].url)) > batchLimit) {
      setError("Attachments can add up to 24 MiB per message.");
      return;
    }
    const current = ++version.current;
    setError("");
    setReading(true);
    try {
      const loaded = await Promise.all(incoming.map(readFile));
      if (version.current !== current) return;
      if (replace === undefined) {
        update([...files, ...loaded]);
        requestAnimationFrame(() => { if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth; });
      } else update(files.map((file, i) => i === replace ? loaded[0] : file));
    } catch { if (version.current === current) setError("Could not read the file. Try again."); }
    finally { if (version.current === current) setReading(false); }
  }
  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (!event.clipboardData.files.length || locked) return;
    event.preventDefault();
    void add(Array.from(event.clipboardData.files));
  }
  const drop = {
    "data-dragging": dragging,
    onDragOver(event: DragEvent) {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      if (!locked && !reading) setDragging(true);
    },
    onDragLeave(event: DragEvent) { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); },
    onDrop(event: DragEvent) {
      setDragging(false);
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      void add(Array.from(event.dataTransfer.files));
    },
  };
  useEffect(() => {
    const row = strip.current;
    if (!row) return;
    function wheel(event: WheelEvent) {
      if (!row || event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
      const end = row.scrollWidth - row.clientWidth;
      if (event.deltaY < 0 ? row.scrollLeft <= 0 : row.scrollLeft >= end - 1) return;
      event.preventDefault();
      row.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 18 : 1);
    }
    row.addEventListener("wheel", wheel, { passive: false });
    return () => row.removeEventListener("wheel", wheel);
  }, [files.length, locked]);
  const full = files.length >= attachmentCount;
  const picker = <label className="attach-media" title={full ? "Attachment limit reached" : "Attach, drop or paste files · 8 MiB each, 24 MiB total"}>
    <Paperclip size={17} />
    <input type="file" aria-label="Attach media" multiple accept={allowed.join(",")} disabled={locked || reading || full}
      onChange={event => { void add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
  </label>;
  const preview = <>
    {error && <AppAlert message={error} tone="warning" dismiss={() => setError("")} />}
    {(reading || files.length > 0) && <section className="attachment-tray" aria-label="Attachments">
      <div className="attachment-strip" ref={strip} style={{ "--tile-count": files.length || 1 } as CSSProperties}>
        {files.map((file, i) => <div key={i} className="draft-tile">
          <button type="button" aria-label={"Preview " + file.name} title={file.name + " · " + sizeLabel(fileSize(file.url))} onClick={() => setActive(i)}>
            <Thumbnail file={file} />
            {!isImage(file.url) && <small>{fileType(file.url).split("/")[1]}</small>}
          </button>
          <button type="button" aria-label={"Remove attachment " + (i+1)} title="Remove" disabled={locked || reading}
            onClick={() => update(files.filter((_, n) => n !== i))}><X size={14} /></button>
          <label title="Replace file"><Replace size={13} /><input type="file" aria-label={"Replace attachment " + (i+1)}
            accept={allowed.join(",")} disabled={locked || reading} onChange={e => { void add(Array.from(e.target.files ?? []), i); e.target.value = ""; }} /></label>
        </div>)}
        {reading && <span role="status">Reading…</span>}
      </div>
      <div className="attachment-count"><small aria-live="polite">{files.length} / {attachmentCount}</small>
        <small>{sizeLabel(total)}</small>{files.length > 1 && <button type="button" disabled={locked || reading} onClick={() => update([])}>Clear all</button>}
      </div>
      {active !== undefined && files[active] && <Viewer start={active} files={files} close={() => setActive(undefined)} />}
    </section>}
  </>;
  return { paste, drop, picker, preview, reset, reading, urls, change: change === undefined ? undefined : urls ?? null };
}
