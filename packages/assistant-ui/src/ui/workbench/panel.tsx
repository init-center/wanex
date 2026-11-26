import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AppProps } from "../../client/contracts.js";
import type { WorkbenchFileTarget } from "./open-file-context.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { FileCode, FolderOpen, Globe, Plus, Target, SquareTerminal, UsersRound, X } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";
import { captureReturnFocus, resolveReturnFocus } from "../shared/active-layer.js";
import shared from "../shared/styles.module.css";
import styles from "./styles.module.css";
import { usePaneMotion } from "./use-pane-motion.js";

const MIN_PANEL_WIDTH = 320;
const MAX_PANEL_WIDTH = 820;

export type PanelPage = "results" | "goal" | "members" | `tool_${string}`;
type ToolTab = { readonly id: `tool_${string}`; readonly kind: "browser" | "terminal" | "files"; readonly title?: string; readonly initialUrl?: string };
export function WorkspacePanel({ open, visible, selected, select, close, tools, hasResults, hasGoal, hasMembers, narrow, children, onAdopt, opener, panelWidth, onResizeWidth, onResizeCommit, onResizingChange, fileRequest, defaultWorkspacePath, sessionId }: {
  readonly open: boolean; readonly visible: boolean; readonly selected?: PanelPage;
  readonly select: (page: PanelPage) => void; readonly close: () => void;
  readonly tools?: AppProps["workspaceTools"]; readonly hasResults: boolean; readonly hasGoal: boolean; readonly hasMembers: boolean;
  readonly narrow: boolean; readonly children: ReactNode; readonly onAdopt: (text: string) => void;
  readonly opener?: HTMLElement | null;
  readonly panelWidth?: number | undefined;
  readonly onResizeWidth?: (width: number | undefined) => void;
  readonly onResizeCommit?: (width: number | undefined) => void;
  readonly onResizingChange?: (resizing: boolean) => void;
  readonly fileRequest?: WorkbenchFileTarget | undefined;
  readonly defaultWorkspacePath?: string | undefined;
  readonly sessionId?: string | undefined;
}) {
  const { t } = useAppTranslation("workbench");
  const prefix = useId();
  const focusFromMenu = useRef(false);
  const focusAfterClose = useRef<string | undefined>(undefined);
  const [tabs, setTabs] = useState<readonly ToolTab[]>([]);
  const tabsLengthRef = useRef(0);
  tabsLengthRef.current = tabs.length;
  const handledFileNonce = useRef<number | undefined>(undefined);
  const selectRef = useRef(select);
  selectRef.current = select;
  const openBrowserTab = (url: string) => {
    if (!tools || tabsLengthRef.current >= 12) return;
    const id = `tool_${crypto.randomUUID()}` as const;
    setTabs((current) => (current.length >= 12 ? current : [...current, { id, kind: "browser", initialUrl: url }]));
    selectRef.current(id);
  };
  useEffect(() => {
    if (!tools || !fileRequest || handledFileNonce.current === fileRequest.nonce) return;
    handledFileNonce.current = fileRequest.nonce;
    const existing = tabs.find((tab) => tab.kind === "files");
    if (existing) {
      selectRef.current(existing.id);
      return;
    }
    if (tabs.length >= 12) return;
    const id = `tool_${crypto.randomUUID()}` as const;
    setTabs((current) => [...current, { id, kind: "files" }]);
    selectRef.current(id);
  }, [fileRequest, tabs, tools]);
  const body = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null), returnFocus = useRef<HTMLElement | null>(null);
  const drag = useRef<{ readonly pointerId: number; readonly startX: number; readonly startWidth: number; lastWidth: number } | undefined>(undefined);
  const clampWidth = (raw: number): number => {
    const viewportCap = typeof window === "undefined" ? MAX_PANEL_WIDTH : Math.floor(window.innerWidth * 0.6);
    const max = Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, viewportCap));
    return Math.round(Math.max(MIN_PANEL_WIDTH, Math.min(max, raw)));
  };
  const previouslyOpen = useRef(false);
  useLayoutEffect(() => {
    if (open && visible && !previouslyOpen.current) returnFocus.current = opener ?? captureReturnFocus();
    if (!open && previouslyOpen.current && !narrow && panel.current?.contains(document.activeElement)) {
      const target = resolveReturnFocus(returnFocus.current);
      if (target) target.focus({ preventScroll: true });
    }
    previouslyOpen.current = open && visible;
  }, [open, visible, narrow, opener]);
  const boundary = useFocusBoundary({ active: open && visible && narrow, containerRef: panel, returnFocusRef: returnFocus, initialFocusSelector: '[data-ui-close-workbench]' });
  const pages = [
    ...(hasResults ? [{ id: "results" as const, icon: FolderOpen, label: t("results") }] : []),
    ...(hasGoal ? [{ id: "goal" as const, icon: Target, label: t("goal") }] : []),
    ...(hasMembers ? [{ id: "members" as const, icon: UsersRound, label: t("members") }] : []),
  ];
  useLayoutEffect(() => {
    if (!focusAfterClose.current) return;
    document.getElementById(focusAfterClose.current)?.focus({ preventScroll: true });
    focusAfterClose.current = undefined;
  }, [tabs, selected]);
  useLayoutEffect(() => {
    if (open && visible && selected) document.getElementById(`${prefix}-tab-${selected}`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [open, visible, selected, prefix]);
  const toolActive = tabs.some(tab => tab.id === selected);
  usePaneMotion(body, open && visible && !toolActive ? selected ?? pages[0]?.id : undefined);
  return <aside ref={panel} className={styles.panel} hidden={!open} inert={!open || !visible || undefined} data-ui-context-panel data-ui-workbench data-ui-workbench-tool={toolActive}
    role={narrow ? "dialog" : "region"} aria-label={t("panel")} aria-modal={narrow || undefined}
    onKeyDown={event => { if (event.nativeEvent.isComposing || event.keyCode === 229) return; boundary.handleKeyDown(event); if (event.key === "Escape" && !event.defaultPrevented && !(event.target instanceof Element && event.target.closest('[role="menu"], [role="listbox"]'))) { event.preventDefault(); close(); } }}>
    {!narrow && onResizeWidth ? (
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("resizePanel")}
        aria-valuemin={MIN_PANEL_WIDTH}
        aria-valuemax={MAX_PANEL_WIDTH}
        aria-valuenow={panelWidth ?? (toolActive ? 620 : 420)}
        tabIndex={0}
        className={styles["resize-handle"]}
        data-ui-workbench-resize
        onDoubleClick={() => {
          onResizeWidth(undefined);
          onResizeCommit?.(undefined);
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !panel.current) return;
          event.preventDefault();
          const startWidth = panel.current.getBoundingClientRect().width || panelWidth || 420;
          drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth, lastWidth: clampWidth(startWidth) };
          event.currentTarget.setPointerCapture?.(event.pointerId);
          onResizingChange?.(true);
        }}
        onPointerMove={(event) => {
          const active = drag.current;
          if (!active || active.pointerId !== event.pointerId) return;
          const nextWidth = clampWidth(active.startWidth + (active.startX - event.clientX));
          active.lastWidth = nextWidth;
          onResizeWidth(nextWidth);
        }}
        onPointerUp={(event) => {
          const active = drag.current;
          if (!active || active.pointerId !== event.pointerId) return;
          drag.current = undefined;
          event.currentTarget.releasePointerCapture?.(event.pointerId);
          onResizingChange?.(false);
          onResizeCommit?.(active.lastWidth);
        }}
        onPointerCancel={(event) => {
          if (drag.current?.pointerId !== event.pointerId) return;
          drag.current = undefined;
          onResizingChange?.(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Home") {
            event.preventDefault();
            onResizeWidth(undefined);
            onResizeCommit?.(undefined);
            return;
          }
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const current = panel.current?.getBoundingClientRect().width || panelWidth || 420;
          const nextWidth = clampWidth(current + (event.key === "ArrowLeft" ? 24 : -24));
          onResizeWidth(nextWidth);
          onResizeCommit?.(nextWidth);
        }}
      />
    ) : null}
    <header className={styles.header}>
      <div className={styles.tabs} role="tablist" aria-label={t("panel")} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
        const at = items.indexOf(event.target as HTMLButtonElement); if (at < 0 || !items.length) return;
        event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (at + (event.key === "ArrowLeft" ? -1 : 1) + items.length) % items.length;
        items[next]?.focus(); items[next]?.click();
      }}>
        {pages.map(page => <span key={page.id} className={styles.tab} data-active={selected === page.id}><button id={`${prefix}-tab-${page.id}`} aria-controls={`${prefix}-panel-${page.id}`} type="button" role="tab" aria-selected={selected === page.id} tabIndex={selected === page.id || (!selected && page.id === pages[0]?.id) ? 0 : -1} onClick={() => select(page.id)}><page.icon size={14}/>{page.label}</button></span>)}
        {tabs.map(tab => <span key={tab.id} className={styles.tab} data-active={selected === tab.id}>
          <button type="button" id={`${prefix}-tab-${tab.id}`} aria-controls={`${prefix}-panel-${tab.id}`} role="tab" aria-selected={selected === tab.id} tabIndex={selected === tab.id ? 0 : -1} title={tab.title} onClick={() => select(tab.id)}>{tab.kind === "browser" ? <Globe size={14}/> : tab.kind === "files" ? <FileCode size={14}/> : <SquareTerminal size={14}/>}<span>{tab.title || t(tab.kind)}</span></button>
          <button type="button" className={styles["tab-close"]} aria-label={t("closeTab", { title: tab.title || t(tab.kind) })} onClick={() => {
            const index = tabs.indexOf(tab);
            const next = selected === tab.id ? (tabs[index + 1]?.id ?? tabs[index - 1]?.id ?? pages[0]?.id) : selected;
            focusAfterClose.current = next ? `${prefix}-tab-${next}` : undefined;
            setTabs(current => current.filter(item => item.id !== tab.id));
            if (selected === tab.id) { if (next) select(next); else close(); }
          }}><X size={12}/></button>
        </span>)}
      </div>
      {tools ? <Menu><MenuTrigger><button type="button" className={`${shared["icon-button"]} ${styles.add}`} data-ui-workbench-add aria-label={t("newTab")} disabled={tabs.length >= 12}><Plus size={16}/></button></MenuTrigger><MenuContent label={t("newTab")} align="end" side="bottom" finalFocus={() => { const restore = !focusFromMenu.current; focusFromMenu.current = false; return restore; }}>
        {(["files", "terminal", "browser"] as const).map(kind => <MenuItem key={kind} title={t(kind)} icon={kind === "browser" ? <Globe size={16}/> : kind === "files" ? <FileCode size={16}/> : <SquareTerminal size={16}/>} onSelect={() => { focusFromMenu.current = true; const id = `tool_${crypto.randomUUID()}` as const; focusAfterClose.current = `${prefix}-tab-${id}`; setTabs(current => [...current, { id, kind }]); select(id); }}/>)}
      </MenuContent></Menu> : null}
      <button type="button" className={shared["icon-button"]} data-ui-close-workbench aria-label={t("closePanel")} onClick={close}><X size={18}/></button>
    </header>
    <div ref={body} className={styles.body} hidden={toolActive} data-ui-workbench-page={toolActive ? undefined : selected ?? pages[0]?.id} id={toolActive ? undefined : `${prefix}-panel-${selected ?? pages[0]?.id}`} aria-labelledby={toolActive ? undefined : `${prefix}-tab-${selected ?? pages[0]?.id}`} role="tabpanel">{children}</div>
    {pages.filter(page => page.id !== (selected ?? pages[0]?.id)).map(page => <div key={page.id} hidden id={`${prefix}-panel-${page.id}`} role="tabpanel" aria-labelledby={`${prefix}-tab-${page.id}`}/>)}
    {tabs.map(tab => <div key={tab.id} className={styles["tool-body"]} data-ui-workbench-tool-pane hidden={selected !== tab.id} id={`${prefix}-panel-${tab.id}`} role="tabpanel" aria-labelledby={`${prefix}-tab-${tab.id}`}>
      {tools?.render({
        id: tab.id,
        kind: tab.kind,
        visible: open && visible && selected === tab.id,
        onAdopt,
        onTitle: title => setTabs(current => current.map(item => item.id === tab.id && item.title !== title ? { ...item, title } : item)),
        ...(defaultWorkspacePath !== undefined ? { defaultWorkspacePath } : {}),
        ...(sessionId !== undefined ? { sessionId } : {}),
        ...(tab.kind === "browser" && tab.initialUrl !== undefined ? { initialUrl: tab.initialUrl } : {}),
        ...(tab.kind === "browser" ? { onOpenBrowserTab: openBrowserTab } : {}),
        ...(tab.kind === "files" && fileRequest !== undefined ? { requestedFile: fileRequest } : {}),
      })}
    </div>)}
  </aside>;
}
