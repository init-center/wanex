import { Maximize2, X } from "../icons/index.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./markdown.module.css";

function startRender(source: string, dark: boolean, container: HTMLDivElement): { promise: Promise<string>; dispose(): void } {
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
        frame.contentWindow?.postMessage({ kind: "wanex.diagram.render", id, source, dark }, "*");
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

// Prevent embedded resources/config overrides before the renderer sees untrusted text.
function canPreview(source: string): boolean {
  return source.length <= 20_000 && !/%%\{|^\s*---|(?:https?:|data:|file:|javascript:|\/\/)|<|url\s*\(|\b(?:click|image|img|icon)\b/imu.test(source);
}

export function MarkdownDiagram({ source, children }: { readonly source: string; readonly children: ReactNode }): ReactNode {
  const { t } = useAppTranslation("markdown");
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const [visible, setVisible] = useState(false);
  const [dark, setDark] = useState(false);
  const [result, setResult] = useState<{ source: string; dark: boolean; url?: string; failed?: boolean }>();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const renderer = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const allowed = canPreview(source);

  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const shell = element.closest("[data-ui-assistant-shell]") ?? document.documentElement;
    const sync = () => setDark(getComputedStyle(element).colorScheme === "dark");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(shell, { attributes: true, attributeFilter: ["data-theme", "class"] });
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
    if (!visible || !allowed || renderer.current === null) return;
    let current = true;
    let url: string | undefined;
    let job: ReturnType<typeof startRender> | undefined;
    const container = renderer.current;
    const timer = setTimeout(() => {
      job = startRender(source, dark, container);
      void job.promise.then(svg => {
        if (!current) return;
        url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        setResult({ source, dark, url });
      }).catch(() => { if (current) setResult({ source, dark, failed: true }); });
    }, 250);
    return () => { current = false; clearTimeout(timer); job?.dispose(); if (url !== undefined) URL.revokeObjectURL(url); };
  }, [allowed, visible, source, dark]);

  useEffect(() => {
    if (open) dialog.current?.showModal(); else dialog.current?.close();
  }, [open]);
  const current = result?.source === source && result.dark === dark ? result : undefined;
  const preview = allowed && mode === "preview";
  const image = current?.url === undefined ? null : <img src={current.url} alt={t("diagram")} onError={() => { setOpen(false); setResult({ source, dark, failed: true }); }} />;

  return <div ref={root} className={styles.diagram}>
    <div className={styles.tabs} role="group" aria-label={t("diagram")}>
      <button type="button" aria-pressed={preview} onClick={() => setMode("preview")} disabled={!allowed}>{t("diagram")}</button>
      <button type="button" aria-pressed={!preview} onClick={() => setMode("source")}>{t("source")}</button>
      {preview && current?.url !== undefined && <button type="button" aria-label={t("enlarge")} title={t("enlarge")} onClick={() => setOpen(true)}><Maximize2 size={16} /></button>}
    </div>
    {preview && !current?.failed ? <div className={styles.preview} data-ui-diagram-preview>{image ?? <span className={styles.notice} role="status">{t("loading")}</span>}</div> : <>{current?.failed && <p className={styles.notice} role="status">{t("unavailable")}</p>}{children}</>}
    <div ref={renderer} className={styles.renderer} aria-hidden="true" inert />
    <dialog ref={dialog} className={styles.viewer} aria-label={t("diagram")} onCancel={() => setOpen(false)} onClose={() => setOpen(false)}>
      <header>{t("diagram")}<button type="button" aria-label={t("close")} title={t("close")} onClick={() => setOpen(false)}><X size={18} /></button></header>
      {open && <div>{image}</div>}
    </dialog>
  </div>;
}
