import { Code2, Maximize2, X } from "../icons/index.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { readDiagramTheme, type DiagramTheme } from "../../client/diagram-theme.js";
import { ContentCopyButton } from "./content-copy.js";
import styles from "./markdown.module.css";

const MAX_DIAGRAM_CACHE_ENTRIES = 48;
const MAX_DIAGRAM_CACHE_BYTES = 4 * 1024 * 1024;

interface CachedDiagram {
  readonly svg: string;
  readonly bytes: number;
  height?: number;
}

const diagramCache = new Map<string, CachedDiagram>();
let diagramCacheBytes = 0;

function diagramCacheKey(source: string, theme: DiagramTheme): string {
  return `${JSON.stringify(theme)}|${source}`;
}

function getCachedDiagram(source: string, theme: DiagramTheme): CachedDiagram | undefined {
  const key = diagramCacheKey(source, theme);
  const existing = diagramCache.get(key);
  if (existing === undefined) return undefined;
  diagramCache.delete(key);
  diagramCache.set(key, existing);
  return existing;
}

function setCachedDiagram(source: string, theme: DiagramTheme, svg: string): CachedDiagram {
  const key = diagramCacheKey(source, theme);
  const previous = diagramCache.get(key);
  if (previous !== undefined) {
    diagramCacheBytes -= previous.bytes;
    diagramCache.delete(key);
  }
  const bytes = svg.length * 2;
  const entry: CachedDiagram = {
    svg,
    bytes,
    ...(previous?.height === undefined ? {} : { height: previous.height }),
  };
  if (bytes <= MAX_DIAGRAM_CACHE_BYTES) {
    diagramCache.set(key, entry);
    diagramCacheBytes += bytes;
    while (diagramCache.size > MAX_DIAGRAM_CACHE_ENTRIES || diagramCacheBytes > MAX_DIAGRAM_CACHE_BYTES) {
      const oldestKey = diagramCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = diagramCache.get(oldestKey);
      diagramCache.delete(oldestKey);
      if (oldest !== undefined) diagramCacheBytes -= oldest.bytes;
    }
  }
  return entry;
}

function startRender(source: string, theme: DiagramTheme, container: HTMLDivElement): { promise: Promise<string>; dispose(): void } {
  const frame = document.createElement("iframe");
  frame.src = "/assets/diagram.html";
  frame.sandbox.add("allow-scripts");
  frame.width = "760"; frame.height = "1000";
  frame.setAttribute("aria-hidden", "true");
  const id = crypto.randomUUID();
  let settled = false;
  let rejectJob: (error: Error) => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let receive: (event: MessageEvent) => void = () => undefined;
  const dispose = () => {
    window.removeEventListener("message", receive);
    clearTimeout(timer);
    frame.remove();
    if (!settled) { settled = true; rejectJob(new Error("Diagram rendering cancelled")); }
  };
  const promise = new Promise<string>((resolve, reject) => {
    rejectJob = reject;
    receive = event => {
      if (event.source !== frame.contentWindow || event.origin !== "null") return;
      const message = event.data;
      if (message?.kind === "wanex.diagram.ready") {
        frame.contentWindow?.postMessage({ kind: "wanex.diagram.render", id, source, theme }, "*");
      } else if (message?.kind === "wanex.diagram.result" && message.id === id) {
        settled = true;
        if (typeof message.svg === "string" && message.svg.length <= 2_000_000) resolve(message.svg);
        else reject(new Error("Diagram rendering failed"));
        dispose();
      }
    };
    window.addEventListener("message", receive);
    timer = setTimeout(() => { dispose(); }, 15_000);
    container.append(frame);
  });
  return { promise, dispose };
}

// Prevent embedded resources, dangerous HTML tags, and directive overrides before the sandboxed renderer sees untrusted text.
// Allow valid Mermaid syntax such as <br/>, reverse arrows (A <-- B), generics (List<T>), and UML stereotypes (<<interface>>).
export function canPreviewDiagram(source: string): boolean {
  return source.length <= 20_000 &&
    !/%%\{|^\s*---|(?:https?:|data:|file:|javascript:|\/\/)|url\s*\(|\b(?:click|image|img|icon)\b|<(?:\/?\s*(?:script|iframe|object|embed|foreignobject|img|image|svg|a|link|style|form|input|meta|base)\b|!)|\bon[a-z]+\s*=/imu.test(source);
}

export function MarkdownDiagram({ source, children }: { readonly source: string; readonly children: ReactNode }): ReactNode {
  const { t } = useAppTranslation("markdown");
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const [visible, setVisible] = useState(false);
  const [theme, setTheme] = useState<DiagramTheme>();
  const [result, setResult] = useState<{ source: string; theme: DiagramTheme; url?: string; failed?: boolean }>();
  const [reservedHeight, setReservedHeight] = useState<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const renderer = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const allowed = canPreviewDiagram(source);

  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const shell = element.closest("[data-ui-assistant-shell]") ?? document.documentElement;
    const sync = () => {
      if (renderer.current === null) return;
      const next = readDiagramTheme(renderer.current);
      setTheme(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(shell, { attributes: true, attributeFilter: ["data-theme", "data-palette", "class"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", sync);
    if (typeof IntersectionObserver === "undefined") setVisible(true);
    else {
      const intersection = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { setVisible(true); intersection.disconnect(); }
      }, { rootMargin: "200px" });
      intersection.observe(element);
      return () => { intersection.disconnect(); observer.disconnect(); media.removeEventListener("change", sync); };
    }
    return () => { observer.disconnect(); media.removeEventListener("change", sync); };
  }, []);

  useEffect(() => {
    if (!allowed || theme === undefined || renderer.current === null) return;
    const cached = getCachedDiagram(source, theme);
    if (cached !== undefined) {
      if (cached.height !== undefined) setReservedHeight(cached.height);
      const url = URL.createObjectURL(new Blob([cached.svg], { type: "image/svg+xml" }));
      setResult({ source, theme, url });
      return () => { URL.revokeObjectURL(url); };
    }
    if (!visible) return;
    let current = true;
    let url: string | undefined;
    let job: ReturnType<typeof startRender> | undefined;
    const container = renderer.current;
    const timer = setTimeout(() => {
      job = startRender(source, theme, container);
      void job.promise.then(svg => {
        if (!current) return;
        const entry = setCachedDiagram(source, theme, svg);
        if (entry.height !== undefined) setReservedHeight(entry.height);
        url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        setResult({ source, theme, url });
      }).catch(() => { if (current) setResult({ source, theme, failed: true }); });
    }, 250);
    return () => { current = false; clearTimeout(timer); job?.dispose(); if (url !== undefined) URL.revokeObjectURL(url); };
  }, [allowed, visible, source, theme]);

  useEffect(() => {
    if (open) dialog.current?.showModal(); else dialog.current?.close();
  }, [open]);
  const current = result?.source === source && result.theme === theme ? result : undefined;
  const preview = allowed && mode === "preview";
  const image = current?.url === undefined ? null : (
    <img
      src={current.url}
      alt={t("diagram")}
      onLoad={event => {
        const measured = Math.round(event.currentTarget.getBoundingClientRect().height);
        if (measured > 0 && theme !== undefined) {
          const cached = getCachedDiagram(source, theme);
          if (cached !== undefined) cached.height = measured;
          setReservedHeight(measured);
        }
      }}
      onError={() => { setOpen(false); if (theme) setResult({ source, theme, failed: true }); }}
    />
  );

  return <div ref={root} className={styles.diagram} data-ui-diagram>
    <div className={`${styles.toolbar} ${styles.diagramHeader}`} data-ui-diagram-header>
      <span>{t("diagram")}</span>
      <div className={styles.actions}>
        <button type="button" data-ui-diagram-source aria-label={t("source")} title={t("source")} aria-pressed={!preview} onClick={() => setMode(preview ? "source" : "preview")} disabled={!allowed}><Code2 size={14} /></button>
        {preview && current?.url !== undefined && <button type="button" aria-label={t("enlarge")} title={t("enlarge")} onClick={() => setOpen(true)}><Maximize2 size={14} /></button>}
        <ContentCopyButton kind="code" label={t("copySource")} qaValue="diagram" getText={() => source}/>
      </div>
    </div>
    {preview && !current?.failed ? (
      <div
        className={styles.preview}
        data-ui-diagram-preview
        style={reservedHeight !== undefined ? { minHeight: `${reservedHeight + 40}px` } : undefined}
      >
        {image ?? <span className={styles.notice} role="status">{t("loading")}</span>}
      </div>
    ) : <>{current?.failed && <p className={styles.notice} role="status">{t("unavailable")}</p>}{children}</>}
    <div ref={renderer} className={styles.renderer} aria-hidden="true" inert />
    <dialog ref={dialog} className={styles.viewer} aria-label={t("diagram")} onCancel={() => setOpen(false)} onClose={() => setOpen(false)}>
      <header>{t("diagram")}<button type="button" aria-label={t("close")} title={t("close")} onClick={() => setOpen(false)}><X size={18} /></button></header>
      <div>{image}</div>
    </dialog>
  </div>;
}
