import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ConversationHistoryRow } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./conversation-map.module.css";
import type { TimelineNavigation } from "./virtual-timeline.js";

interface MapEntry { readonly id: string; readonly question: string }
export function conversationMapEntries(rows: readonly ConversationHistoryRow[]): readonly MapEntry[] {
  const entries: MapEntry[] = [];
  for (const row of rows) {
    if (row.role !== "user") continue;
    const text = row.parts.flatMap(part => part.type === "text" && part.outputPhase !== "commentary" ? [part.text] : []).join("\n");
    entries.push({ id: row.id, question: text.slice(0, 240) });
  }
  return entries;
}

export function ConversationMap({ rows, viewportRef, contentRef, navigate, virtualNavigation, navigateRow }: {
  readonly rows: readonly ConversationHistoryRow[];
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly contentRef: RefObject<HTMLDivElement | null>;
  readonly navigate: (element: HTMLElement) => void;
  readonly virtualNavigation?: RefObject<TimelineNavigation | null>;
  readonly navigateRow?: (id: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const entries = useMemo(() => conversationMapEntries(rows), [rows]);
  const identity = JSON.stringify(entries.map(entry => entry.id));
  const [active, setActive] = useState(0);
  const [overflow, setOverflow] = useState(false);
  const [preview, setPreview] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const nav = useRef<HTMLElement>(null);
  const tooltipId = useId();

  useLayoutEffect(() => {
    const viewport = viewportRef.current, content = contentRef.current;
    if (viewport === null || content === null || entries.length < 3) return;
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      const nodes = new Map(Array.from(content.querySelectorAll<HTMLElement>("[data-ui-conversation-row]")).map(node => [node.dataset.uiConversationRow, node]));
      setOverflow(viewport.scrollHeight > viewport.clientHeight + 1);
      let current = 0;
      const top = viewport.getBoundingClientRect().top + 120;
      for (const [index, entry] of entries.entries()) {
        const node = nodes.get(entry.id);
        const position = node?.getBoundingClientRect().top ?? virtualNavigation?.current?.top(entry.id);
        if (position !== undefined && position <= top) current = index;
      }
      setActive(current);
    };
    const schedule = () => { if (frame === undefined) frame = requestAnimationFrame(update); };
    viewport.addEventListener("scroll", schedule, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    observer?.observe(content); observer?.observe(viewport);
    update();
    return () => { viewport.removeEventListener("scroll", schedule); observer?.disconnect(); if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [identity, viewportRef, contentRef, virtualNavigation]);

  if (entries.length < 3 || !overflow) return null;
  const tabStop = entries.some(entry => entry.id === focused) ? focused : entries[active]?.id;
  const container = viewportRef.current?.closest('[data-ui-conversation-main]');
  const map = <nav ref={nav} className={styles.map} data-ui-conversation-map data-sheet={!!container || undefined} aria-label={t("mapTitle")}
    onPointerLeave={() => setPreview(undefined)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setPreview(undefined); setFocused(undefined); } }}>
    {entries.map((entry, index) => <button key={entry.id} type="button" className={styles.marker} data-ui-map-row={entry.id} data-preview={entry.id === preview || undefined}
      aria-current={index === active ? "location" : undefined} aria-label={t("mapJump", { number: index + 1, question: entry.question.slice(0, 80) })}
      aria-describedby={entry.id === preview ? `${tooltipId}-${index}` : undefined} tabIndex={entry.id === tabStop ? 0 : -1}
      onPointerEnter={() => setPreview(entry.id)} onFocus={() => { setFocused(entry.id); setPreview(entry.id); }}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); setPreview(undefined); return; }
        const next = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1
          : event.key === "ArrowUp" || event.key === "ArrowLeft" ? Math.max(0, index - 1)
          : event.key === "ArrowDown" || event.key === "ArrowRight" ? Math.min(entries.length - 1, index + 1) : undefined;
        if (next !== undefined) { event.preventDefault(); nav.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus(); }
      }}
      onClick={() => {
        if (navigateRow !== undefined) { navigateRow(entry.id); setPreview(undefined); return; }
        const node = Array.from(contentRef.current?.querySelectorAll<HTMLElement>("[data-ui-conversation-row]") ?? []).find(node => node.dataset.uiConversationRow === entry.id);
        if (node !== undefined) navigate(node);
        setPreview(undefined);
      }}><span className={styles.tick} aria-hidden="true" /><span className={styles.preview} id={`${tooltipId}-${index}`} role="tooltip" aria-hidden={entry.id !== preview} data-ui-map-preview>
        {entry.question.slice(0, 40) || t("mapAttachment")}
      </span></button>)}
  </nav>;
  // Keep the map independent from viewport clipping, scrolling and composer height.
  return container ? createPortal(map, container) : map;
}
