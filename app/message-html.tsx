"use client";
import DOMPurify from "dompurify";
import { ArrowDownToLine, GripHorizontal, Maximize2, Minimize2, PictureInPicture2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

type Box = { x: number; y: number; width: number; height: number };

function fitBox(box: Box) {
  const width = Math.min(innerWidth - 16, Math.max(240, box.width));
  const height = Math.min(innerHeight - 16, Math.max(154, box.height));
  return {
    width, height,
    x: Math.max(8, Math.min(box.x, innerWidth - width - 8)),
    y: Math.max(8, Math.min(box.y, innerHeight - height - 8)),
  };
}

function FloatingHtml({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: Box; resize: boolean } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [expanded, setExpanded] = useState(false);

  function detach() {
    const rect = panel.current!.getBoundingClientRect();
    const width = Math.min(780, Math.max(440, rect.width));
    const height = Math.min(innerHeight * .74, Math.max(200, rect.height + 44));
    setExpanded(false);
    setBox(fitBox({ x: (innerWidth - width) / 2, y: (innerHeight - height) / 2, width, height }));
  }

  function dock() {
    drag.current = null;
    setBox(null);
    openButton.current?.focus({ preventScroll: true });
  }

  const floating = !!box;
  // A manual popover escapes chat clipping without remounting the iframe.
  useLayoutEffect(() => {
    if (!floating) return;
    const el = panel.current!;
    if (typeof el.showPopover === "function") {
      el.popover = "manual";
      el.showPopover();
    }
    handle.current?.focus({ preventScroll: true });
    const resize = () => setBox(current => current && fitBox(current));
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      el.removeAttribute("popover");
    };
  }, [floating]);

  function begin(event: PointerEvent<HTMLButtonElement>, resize: boolean) {
    if (!box || expanded || event.button !== 0 || !event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: box, resize };
  }

  function adjust(start: Box, dx: number, dy: number, resize: boolean) {
    setBox(fitBox(resize ? { ...start,
      width: Math.min(innerWidth - start.x - 8, start.width + dx),
      height: Math.min(innerHeight - start.y - 8, start.height + dy),
    } : { ...start, x: start.x + dx, y: start.y + dy }));
  }

  function controls(resize: boolean) {
    return {
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => begin(event, resize),
      onLostPointerCapture: () => { drag.current = null; },
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        const d = drag.current;
        if (d?.id === event.pointerId) adjust(d.start, event.clientX - d.x, event.clientY - d.y, d.resize);
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        if (!box || expanded || !event.key.startsWith("Arrow")) return;
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 40 : 10;
        adjust(box, event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0,
          event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0, resize);
      },
    };
  }

  return <div className="html-host">
    <button aria-expanded={floating} className="html-detach" type="button" ref={openButton} onClick={floating ? dock : detach}
      title={floating ? "Return to chat" : "Pop out HTML"} aria-label={floating ? "Return HTML here" : "Pop out HTML"}>
      {floating ? <><ArrowDownToLine size={15}/> Return here</> : <PictureInPicture2 size={16}/>}
    </button>
    <div ref={panel} className={floating ? "html-float" : undefined} role={floating ? "region" : undefined}
      aria-label={floating ? "Floating HTML" : undefined} onKeyDown={event => {
        if (floating && event.key === "Escape") { event.stopPropagation(); dock(); }
      }}
      data-expanded={floating && expanded} style={box && !expanded ?
        { left: box.x, top: box.y, width: box.width, height: box.height } : undefined}>
      {floating && <div className="html-float-bar">
        <button type="button" ref={handle} className="html-grip" {...controls(false)}
          title="Drag or use arrow keys to move" aria-label="Move HTML window" onDoubleClick={() => setExpanded(!expanded)}>
          <GripHorizontal size={18}/> HTML
        </button>
        <button type="button" title={expanded ? "Restore size" : "Maximize"} aria-label={expanded ? "Restore size" : "Maximize"}
          onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button>
        <button type="button" aria-label="Return to chat" title="Return to chat" onClick={dock}><ArrowDownToLine size={17}/></button>
      </div>}
      {children}
      {floating && !expanded && <button type="button" {...controls(true)} className="html-resize"
        title="Drag or use arrow keys to resize" aria-label="Resize HTML window" />}
    </div>
  </div>;
}


export function HtmlFragment({html}:{html:string}) {
  const frame=useRef<HTMLIFrameElement>(null);
  const observer=useRef<ResizeObserver | null>(null);
  const [source,setSource]=useState("");
  useEffect(()=>{
    const safe=DOMPurify.sanitize(html,{FORCE_BODY:true,USE_PROFILES:{html:true,svg:true},FORBID_TAGS:["form","input","button","a","iframe","object","embed","base","link","meta","script"]});
    const { color: ink, colorScheme } = getComputedStyle(frame.current!);
    const scheme = colorScheme === "light" ? "light" : "dark";
    setSource(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><style>*{box-sizing:border-box}html,body{margin:0;background:transparent}html{color-scheme:${scheme}}body{display:flow-root;color:${ink};font:16px/1.5 system-ui;overflow-wrap:anywhere}img{max-width:100%}figure[data-plan]{margin:0}</style>`+safe);
    return ()=>observer.current?.disconnect();
  },[html]);
  return <FloatingHtml><iframe ref={frame} className="message-html" title="Formatted message" sandbox="allow-same-origin" referrerPolicy="no-referrer" srcDoc={source} onLoad={()=>{
    observer.current?.disconnect();
    const el=frame.current, body=el?.contentDocument?.body;if(!el || !body)return;
    const prose = el.closest(".chat-prose");
    if (prose) {
      const type = getComputedStyle(prose);
      body.style.fontSize = type.fontSize;
      body.style.fontFamily = type.fontFamily;
    }
    const fit=()=>{el.style.height=Math.min(1600,Math.max(24,Math.ceil(body.getBoundingClientRect().height)))+"px";};
    fit(); observer.current=new ResizeObserver(fit);observer.current.observe(body);
  }}/></FloatingHtml>;
}
