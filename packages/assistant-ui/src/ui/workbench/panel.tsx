import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AppProps } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { FolderOpen, Globe, Plus, Target, SquareTerminal, UsersRound, X } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";
import shared from "../shared/styles.module.css";
import styles from "./styles.module.css";
import { usePaneMotion } from "./use-pane-motion.js";

export type PanelPage = "results" | "goal" | "members" | `tool_${string}`;
type ToolTab = { readonly id: `tool_${string}`; readonly kind: "browser" | "terminal"; readonly title?: string };
export function WorkspacePanel({ open, visible, selected, select, close, tools, hasResults, hasGoal, hasMembers, narrow, children, onAdopt, opener }: {
  readonly open: boolean; readonly visible: boolean; readonly selected?: PanelPage;
  readonly select: (page: PanelPage) => void; readonly close: () => void;
  readonly tools?: AppProps["workspaceTools"]; readonly hasResults: boolean; readonly hasGoal: boolean; readonly hasMembers: boolean;
  readonly narrow: boolean; readonly children: ReactNode; readonly onAdopt: (text: string) => void;
  readonly opener?: HTMLElement | null;
}) {
  const { t } = useAppTranslation("workbench");
  const prefix = useId();
  const focusFromMenu = useRef(false);
  const focusAfterClose = useRef<string | undefined>(undefined);
  const [tabs, setTabs] = useState<readonly ToolTab[]>([]);
  const body = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null), returnFocus = useRef<HTMLElement | null>(null);
  const previouslyOpen = useRef(false);
  useLayoutEffect(() => {
    if (open && visible && !previouslyOpen.current) returnFocus.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (!open && previouslyOpen.current && !narrow && panel.current?.contains(document.activeElement)) {
      const target = returnFocus.current;
      if (target?.isConnected && !target.closest('[inert], [hidden]')) target.focus({ preventScroll: true });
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
          <button type="button" id={`${prefix}-tab-${tab.id}`} aria-controls={`${prefix}-panel-${tab.id}`} role="tab" aria-selected={selected === tab.id} tabIndex={selected === tab.id ? 0 : -1} title={tab.title} onClick={() => select(tab.id)}>{tab.kind === "browser" ? <Globe size={14}/> : <SquareTerminal size={14}/>}<span>{tab.title || t(tab.kind)}</span></button>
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
        {(["browser", "terminal"] as const).map(kind => <MenuItem key={kind} title={t(kind)} icon={kind === "browser" ? <Globe size={16}/> : <SquareTerminal size={16}/>} onSelect={() => { focusFromMenu.current = true; const id = `tool_${crypto.randomUUID()}` as const; focusAfterClose.current = `${prefix}-tab-${id}`; setTabs(current => [...current, { id, kind }]); select(id); }}/>)}
      </MenuContent></Menu> : null}
      <button type="button" className={shared["icon-button"]} data-ui-close-workbench aria-label={t("closePanel")} onClick={close}><X size={18}/></button>
    </header>
    <div ref={body} className={styles.body} hidden={toolActive} data-ui-workbench-page={toolActive ? undefined : selected ?? pages[0]?.id} id={toolActive ? undefined : `${prefix}-panel-${selected ?? pages[0]?.id}`} aria-labelledby={toolActive ? undefined : `${prefix}-tab-${selected ?? pages[0]?.id}`} role="tabpanel">{children}</div>
    {pages.filter(page => page.id !== (selected ?? pages[0]?.id)).map(page => <div key={page.id} hidden id={`${prefix}-panel-${page.id}`} role="tabpanel" aria-labelledby={`${prefix}-tab-${page.id}`}/>)}
    {tabs.map(tab => <div key={tab.id} className={styles["tool-body"]} data-ui-workbench-tool-pane hidden={selected !== tab.id} id={`${prefix}-panel-${tab.id}`} role="tabpanel" aria-labelledby={`${prefix}-tab-${tab.id}`}>
      {tools?.render({ id: tab.id, kind: tab.kind, visible: open && visible && selected === tab.id, onAdopt, onTitle: title => setTabs(current => current.map(item => item.id === tab.id && item.title !== title ? { ...item, title } : item)) })}
    </div>)}
  </aside>;
}
