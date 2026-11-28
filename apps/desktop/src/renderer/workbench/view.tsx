import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Plus, RefreshCw, Square, Trash2 } from "@wanex/assistant-ui/icons";
import { useAppTranslation, type AppProps } from "@wanex/assistant-ui/client";
import type { BrowserState, WorkbenchBridge } from "../../workbench/bridge.js";
import "./styles.css";
import { FilesView } from "./files.js";
import { TerminalView } from "./terminal.js";

type Input = Parameters<NonNullable<AppProps["workspaceTools"]>["render"]>[0];
export function readWorkbenchTools(): AppProps["workspaceTools"] {
  const bridge = (globalThis as typeof globalThis & { wanexWorkbench?: WorkbenchBridge }).wanexWorkbench;
  return bridge ? { render: input => <WorkbenchView {...input} bridge={bridge}/> } : undefined;
}
function WorkbenchView(props: Input & { readonly bridge: WorkbenchBridge }) {
  const { id, kind, bridge } = props;
  useEffect(() => () => { void bridge.request({ type: "close", id }).catch(() => {}); }, [id, bridge]);
  return kind === "browser" ? <BrowserView {...props}/> : kind === "files" ? <FilesView {...props}/> : <TerminalView {...props}/>;
}
function BrowserView({ id, bridge, visible, onTitle, onAdopt, initialUrl, onOpenBrowserTab }: Input & { readonly bridge: WorkbenchBridge }) {
  const { t } = useAppTranslation("workbench");
  const editingAddress = useRef(false);
  const viewport = useRef<HTMLDivElement>(null), title = useRef(onTitle); title.current = onTitle;
  const openTab = useRef(onOpenBrowserTab); openTab.current = onOpenBrowserTab;
  const initialUrlRef = useRef(initialUrl);
  const clearedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [state, setState] = useState<BrowserState>(), [address, setAddress] = useState(initialUrl ?? "");
  const [failed, setFailed] = useState(false), [adopting, setAdopting] = useState(false);
  const [clearingData, setClearingData] = useState(false), [clearedNotice, setClearedNotice] = useState(false);
  useEffect(() => {
    let live = true;
    const update = (next: BrowserState) => { if (!live) return; setState(next); title.current(next.title || next.url); if (next.url && !editingAddress.current) setAddress(next.url); };
    const unsubscribe = bridge.subscribe(event => {
      if (event.id !== id) return;
      if (event.kind === "browser") update(event.state);
      else if (event.kind === "browser-open-tab") {
        if (openTab.current) openTab.current(event.url);
        else void bridge.request({ type: "browser-navigate", id, url: event.url }).catch(() => { if (live) setFailed(true); });
      }
    });
    void bridge.request({ type: "browser-create", id }).then(value => {
      if (value && typeof value === "object") update(value as BrowserState);
      if (live && initialUrlRef.current) {
        const target = initialUrlRef.current;
        initialUrlRef.current = undefined;
        void bridge.request({ type: "browser-navigate", id, url: target }).catch(() => { if (live) setFailed(true); });
      }
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; unsubscribe(); if (clearedTimer.current !== undefined) clearTimeout(clearedTimer.current); };
  }, [bridge, id]);
  useLayoutEffect(() => {
    const node = viewport.current; if (!node || !state) return;
    if (!visible) {
      void bridge.request({ type: "browser-bounds", id, bounds: null }).catch(() => {});
      return;
    }
    let scheduled = 0;
    let lastBounds: string | undefined;
    const overlaySelector = 'dialog[open], [role="alertdialog"], [role="dialog"]:not([data-ui-workbench]), [role="menu"], [role="listbox"]';
    const overlayCandidateSelector = 'dialog, [role="alertdialog"], [role="dialog"], [role="menu"], [role="listbox"]';
    const surfaces = [node.closest('[data-ui-workbench-tool-pane]'), node.closest('[data-ui-workbench]'), node.closest('[data-ui-layout]')].filter((element): element is HTMLElement => element instanceof HTMLElement);
    const update = () => {
      cancelAnimationFrame(scheduled);
      scheduled = requestAnimationFrame(() => {
        const blocked = [...document.querySelectorAll(overlaySelector)].some(element =>
          element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden" && !element.closest('[hidden], [inert], [data-closed]'));
        const rect = node.getBoundingClientRect();
        const width = Math.max(0, Math.min(Math.floor(rect.width), window.innerWidth - Math.ceil(rect.left)));
        const height = Math.max(0, Math.min(Math.floor(rect.height), window.innerHeight - Math.ceil(rect.top)));
        const bounds = !blocked && width > 0 && height > 0 ? { x: Math.ceil(rect.left), y: Math.ceil(rect.top), width, height } : null;
        const key = JSON.stringify(bounds);
        if (key !== lastBounds) {
          lastBounds = key;
          void bridge.request({ type: "browser-bounds", id, bounds }).catch(() => { if (lastBounds === key) lastBounds = undefined; });
        }
        // Transforms and moving grid tracks change position without resizing this
        // viewport. Follow finite pane/layout motion; never poll at rest.
        if (surfaces.some(surface => surface.getAnimations().some(animation =>
          animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime)))) update();
      });
    };
    const isOverlayRelevantNode = (candidate: Node | null): boolean => {
      if (!(candidate instanceof Element)) return false;
      if (candidate.closest("[data-ui-conversation-timeline], [data-ui-team-timeline]") !== null) {
        return candidate.matches(overlayCandidateSelector) || candidate.querySelector(overlayCandidateSelector) !== null;
      }
      return candidate.matches(overlayCandidateSelector) || candidate.querySelector(overlayCandidateSelector) !== null;
    };
    const mutation = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          if (record.target instanceof Element && (record.target.matches(overlayCandidateSelector) || record.target.querySelector(overlayCandidateSelector) !== null)) {
            update();
            return;
          }
        } else if (record.type === "childList") {
          for (const added of record.addedNodes) {
            if (isOverlayRelevantNode(added)) { update(); return; }
          }
          for (const removed of record.removedNodes) {
            if (isOverlayRelevantNode(removed)) { update(); return; }
          }
        }
      }
    });
    const resize = new ResizeObserver(update); resize.observe(node);
    mutation.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "role", "data-open", "hidden", "inert", "data-closed"] });
    const transition = (event: Event) => { if (surfaces.includes(event.target as HTMLElement)) update(); };
    const motionEvents = ["transitionrun", "transitionend", "transitioncancel", "animationstart", "animationend", "animationcancel"];
    for (const surface of surfaces) for (const type of motionEvents) surface.addEventListener(type, transition);
    window.addEventListener("resize", update); update();
    return () => { resize.disconnect(); mutation.disconnect(); window.removeEventListener("resize", update); for (const surface of surfaces) for (const type of motionEvents) surface.removeEventListener(type, transition); cancelAnimationFrame(scheduled); void bridge.request({ type: "browser-bounds", id, bounds: null }).catch(() => {}); };
  }, [bridge, id, visible, state !== undefined]);
  async function navigate() {
    setFailed(false);
    try { await bridge.request({ type: "browser-navigate", id, url: address.trim() }); } catch { setFailed(true); }
  }
  const action = (value: "back" | "forward" | "reload" | "stop") => { void bridge.request({ type: "browser-action", id, action: value }).catch(() => setFailed(true)); };
  return <div className="workbench-tool" data-ui-browser-tool>
    <div className="workbench-browser-bar">
      <button type="button" aria-label={t("back")} disabled={!state?.back} onClick={() => action("back")}><ArrowLeft size={16}/></button>
      <button type="button" aria-label={t("forward")} disabled={!state?.forward} onClick={() => action("forward")}><ArrowRight size={16}/></button>
      <button type="button" aria-label={t(state?.loading ? "stop" : "reload")} onClick={() => action(state?.loading ? "stop" : "reload")} disabled={!state?.url}>{state?.loading ? <Square size={14}/> : <RefreshCw size={16}/>}</button>
      <form onSubmit={event => { event.preventDefault(); void navigate(); }}><input type="text" value={address} onChange={event => setAddress(event.target.value)} onFocus={() => { editingAddress.current = true; }} onBlur={() => { editingAddress.current = false; }} aria-label={t("address")} maxLength={4096} spellCheck={false} autoComplete="off" placeholder="https://"/></form>
      <button type="button" data-ui-browser-clear-data aria-label={clearedNotice ? t("browserDataCleared") : t("clearBrowserData")} title={clearedNotice ? t("browserDataCleared") : t("clearBrowserData")} disabled={clearingData || !state} onClick={() => {
        setClearingData(true);
        void bridge.request({ type: "browser-clear-data", id }).then(() => {
          setClearedNotice(true);
          if (clearedTimer.current !== undefined) clearTimeout(clearedTimer.current);
          clearedTimer.current = setTimeout(() => setClearedNotice(false), 2000);
        }).catch(() => setFailed(true)).finally(() => setClearingData(false));
      }}>{clearedNotice ? <Check size={15}/> : <Trash2 size={15}/>}</button>
      <button type="button" className="workbench-adopt" aria-label={t("addToChat")} title={t("addToChat")} disabled={adopting || !state?.url || state.loading || state.failed} onClick={() => {
        setAdopting(true);
        void bridge.request({ type: "browser-extract", id }).then(value => { const v = value as { title: string; url: string; text: string }; if (!v || typeof v.title !== "string" || typeof v.url !== "string" || typeof v.text !== "string" || v.title.length > 200 || v.url.length > 4096 || v.text.length > 24000) throw new Error("Invalid page text"); onAdopt(`${v.title}\n${v.url}\n\n${v.text}`); }).catch(() => setFailed(true)).finally(() => setAdopting(false));
      }}><Plus size={14}/><span>{t("addToChat")}</span></button>
    </div>
    {failed || state?.failed ? <p className="workbench-error" role="alert">{t("pageFailed")}</p> : null}
    <div ref={viewport} className="workbench-browser-viewport" data-ui-browser-viewport/>
  </div>;
}
