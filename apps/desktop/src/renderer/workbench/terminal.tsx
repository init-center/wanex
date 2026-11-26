import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Eraser, FolderOpen, MessageSquare, RotateCcw, ScrollText } from "@wanex/assistant-ui/icons";
import { useAppTranslation, type AppProps } from "@wanex/assistant-ui/client";
import type { WorkbenchBridge } from "../../workbench/bridge.js";

type Input = Parameters<NonNullable<AppProps["workspaceTools"]>["render"]>[0];
export function TerminalView({ id, bridge, visible, onTitle, onAdopt, defaultWorkspacePath, sessionId }: Input & { readonly bridge: WorkbenchBridge }) {
  const { t } = useAppTranslation("workbench");
  const running = useRef(false), opening = useRef(false), owner = useRef<object | undefined>(undefined);
  const autoAttempted = useRef(false);
  const frame = useRef<HTMLIFrameElement>(null), ready = useRef(false), sequence = useRef(0);
  const pending = useRef<{ sequence: number; data: string }[]>([]);
  const [cwd, setCwd] = useState<string>(), [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false), [exit, setExit] = useState<number>(), [frameReady, setFrameReady] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const title = useRef(onTitle); title.current = onTitle;
  const adopt = useRef(onAdopt); adopt.current = onAdopt;
  const shown = useRef(visible); shown.current = visible;
  const post = (value: object) => frame.current?.contentWindow?.postMessage({ ...value, id }, "*");
  useLayoutEffect(() => { const token = {}; owner.current = token; return () => { if (owner.current === token) owner.current = undefined; }; }, [id, bridge]);
  useEffect(() => {
    const token = owner.current;
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== "null" || !event.data || typeof event.data !== "object") return;
      const value = event.data;
      if (value.kind === "terminal.ready") {
        ready.current = true; setFrameReady(true);
        post({ kind: "terminal.init" }); post({ kind: "terminal.enabled", enabled: running.current });
        for (const output of pending.current.splice(0)) post({ kind: "terminal.output", ...output });
        return;
      }
      if (value.id !== id) return;
      if (running.current && value.kind === "terminal.input" && typeof value.data === "string" && value.data.length <= 32768)
        void bridge.request({ type: "terminal-input", id, data: value.data }).catch(() => { if (owner.current === token) setFailed(true); });
      if (running.current && value.kind === "terminal.resize" && Number.isSafeInteger(value.cols) && Number.isSafeInteger(value.rows))
        void bridge.request({ type: "terminal-resize", id, cols: value.cols, rows: value.rows }).catch(() => {});
      if (value.kind === "terminal.ack" && Number.isSafeInteger(value.sequence))
        void bridge.request({ type: "terminal-ack", id, sequence: value.sequence }).catch(() => {});
      if (value.kind === "terminal.selection" && typeof value.hasSelection === "boolean")
        setHasSelection(value.hasSelection);
      if ((value.kind === "terminal.selection-text" || value.kind === "terminal.tail-text") && typeof value.text === "string" && value.text.trim().length > 0)
        adopt.current(`\`\`\`\n${value.text.trim()}\n\`\`\``);
    };
    window.addEventListener("message", receive);
    const unsubscribe = bridge.subscribe(event => {
      if (event.id !== id) return;
      if (event.kind === "output" && event.sequence > sequence.current) {
        sequence.current = event.sequence;
        if (ready.current) post({ kind: "terminal.output", data: event.data, sequence: event.sequence });
        else if (pending.current.length < 8) pending.current.push(event);
      }
      if (event.kind === "exit") { running.current = false; setExit(event.code); post({ kind: "terminal.enabled", enabled: false }); }
    });
    return () => { window.removeEventListener("message", receive); unsubscribe(); };
  }, [bridge, id]);
  useEffect(() => { if (visible && ready.current) post({ kind: "terminal.fit" }); }, [visible]);
  useEffect(() => {
    const node = frame.current;
    if (!frameReady || !node) return;
    const sync = () => {
      const style = getComputedStyle(node);
      post({ kind: "terminal.appearance", background: style.backgroundColor, foreground: style.color, cursor: style.caretColor, fontFamily: style.fontFamily });
    };
    const shell = node.closest('[data-ui-assistant-shell]');
    const observer = new MutationObserver(sync);
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
    const media = matchMedia("(prefers-color-scheme: dark)"); media.addEventListener("change", sync); sync();
    return () => { observer.disconnect(); media.removeEventListener("change", sync); };
  }, [frameReady, id]);
  async function open(
    restart = false,
    auto?: { readonly preferredCwd?: string; readonly sessionId?: string; readonly autoOnly?: boolean },
  ): Promise<void> {
    if (opening.current || (cwd && !restart)) return;
    const token = owner.current;
    opening.current = true; setBusy(true); setFailed(false);
    try {
      if (restart) {
        await bridge.request({ type: "close", id }).catch(() => {});
        if (owner.current !== token) return;
        sequence.current = 0;
        setCwd(undefined);
        setExit(undefined);
      }
      const value = await bridge.request({
        type: "terminal-open",
        id,
        ...(auto?.preferredCwd ? { preferredCwd: auto.preferredCwd } : {}),
        ...(auto?.sessionId ? { sessionId: auto.sessionId } : {}),
        ...(auto?.autoOnly ? { autoOnly: true } : {}),
      });
      if (owner.current !== token) return;
      if (value && typeof value === "object" && "cwd" in value && typeof value.cwd === "string") {
        running.current = true; setCwd(value.cwd); setExit(undefined);
        post({ kind: "terminal.enabled", enabled: true });
        title.current(value.cwd.split(/[\\/]/u).filter(Boolean).at(-1) ?? t("terminal"));
        post({ kind: "terminal.fit" });
        if (shown.current) post({ kind: "terminal.focus" });
      }
    } catch { if (owner.current === token) setFailed(true); }
    finally { opening.current = false; if (owner.current) setBusy(false); }
  }
  useEffect(() => {
    if (!defaultWorkspacePath || cwd || autoAttempted.current) return;
    autoAttempted.current = true;
    void open(false, {
      preferredCwd: defaultWorkspacePath,
      ...(sessionId ? { sessionId } : {}),
      autoOnly: true,
    });
  }, [defaultWorkspacePath, sessionId, cwd]);
  return <div className="workbench-tool workbench-terminal" data-ui-terminal-tool>
    <header className="workbench-terminal-bar">
      <span className="workbench-terminal-dots" aria-hidden="true"><i/><i/><i/></span>
      <span className="workbench-terminal-title">{t("terminal")}</span>
      {cwd ? <span className="workbench-terminal-cwd" title={cwd}>{cwd}</span> : <button type="button" className="workbench-terminal-open" disabled={busy} onClick={() => void open()}><FolderOpen size={15}/>{t("openFolder")}</button>}
      {cwd ? <button type="button" className="workbench-terminal-clear" data-ui-terminal-change-folder disabled={busy} aria-label={t("changeFolder")} title={t("changeFolder")}
        onClick={() => void open(true)}><FolderOpen size={15}/></button> : null}
      {hasSelection ? <button type="button" className="workbench-terminal-open" data-ui-terminal-adopt disabled={!frameReady} aria-label={t("addToChat")} title={t("addToChat")}
        onClick={() => post({ kind: "terminal.read-selection" })}><MessageSquare size={14}/>{t("addToChat")}</button> : null}
      {cwd ? <button type="button" className="workbench-terminal-clear" data-ui-terminal-adopt-tail disabled={!frameReady} aria-label={t("sendRecentOutput")} title={t("sendRecentOutput")}
        onClick={() => post({ kind: "terminal.read-tail" })}><ScrollText size={15}/></button> : null}
      <button type="button" className="workbench-terminal-clear" disabled={!frameReady} aria-label={t("clearTerminal")} title={t("clearTerminal")}
        onClick={() => post({ kind: "terminal.clear" })}><Eraser size={16}/></button>
    </header>
    {failed ? <p className="workbench-error" role="alert">{t("toolFailed")}</p> : null}
    {exit === undefined ? null : <p className="workbench-terminal-exit" role="status"><span>{t("terminalExited", { code: exit })}</span> <button type="button" className="workbench-terminal-open" data-ui-terminal-restart disabled={busy} onClick={() => void open(true, {
      ...(cwd ?? defaultWorkspacePath ? { preferredCwd: cwd ?? defaultWorkspacePath } : {}),
      ...(sessionId ? { sessionId } : {}),
    })}><RotateCcw size={14}/>{t("restartTerminal")}</button></p>}
    <iframe ref={frame} onLoad={() => { ready.current = false; setFrameReady(false); post({ kind: "terminal.hello" }); }} src="/assets/terminal.html" sandbox="allow-scripts" title={t("terminal")} className="workbench-terminal-frame"/>
  </div>;
}
