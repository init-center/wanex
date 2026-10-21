import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { ConversationHistoryRow } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./conversation-map.module.css";

interface MapEntry { readonly id: string; readonly question: string; readonly answer: string }
export function conversationMapEntries(rows: readonly ConversationHistoryRow[]): readonly MapEntry[] {
  const entries: { id: string; question: string; answer: string }[] = [];
  for (const row of rows) {
    const text = row.parts.flatMap(part => part.type === "text" && part.outputPhase !== "commentary" ? [part.text] : []).join("\n");
    if (row.role === "user") entries.push({ id: row.id, question: text.slice(0, 240), answer: "" });
    else if (row.role === "assistant" && entries.length > 0) {
      const entry = entries[entries.length - 1]!;
      entry.answer = [entry.answer, text].filter(Boolean).join("\n").slice(0, 360);
    }
  }
  return entries;
}

export function ConversationMap({ rows, viewportRef, contentRef, navigate }: {
  readonly rows: readonly ConversationHistoryRow[];
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly contentRef: RefObject<HTMLDivElement | null>;
  readonly navigate: (element: HTMLElement) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const entries = useMemo(() => conversationMapEntries(rows), [rows]);
  const identity = JSON.stringify(entries.map(entry => entry.id));
  const [active, setActive] = useState(0);
  const [overflow, setOverflow] = useState(false);
  const [preview, setPreview] = useState<number>();
  const [focused, setFocused] = useState<number>();
  const nav = useRef<HTMLElement>(null);
  const tooltipId = useId();

  useLayoutEffect(() => {
    const viewport = viewportRef.current, content = contentRef.current;
    if (viewport === null || content === null || entries.length < 3) return;
    const nodes = new Map(Array.from(content.querySelectorAll<HTMLElement>("[data-ui-conversation-row]")).map(node => [node.dataset.uiConversationRow, node]));
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      setOverflow(viewport.scrollHeight > viewport.clientHeight + 1);
      let current = 0;
      const top = viewport.getBoundingClientRect().top + 32;
      for (const [index, entry] of entries.entries()) {
        const node = nodes.get(entry.id);
        if (node !== undefined && node.getBoundingClientRect().top <= top) current = index;
      }
      setActive(current);
    };
    const schedule = () => { if (frame === undefined) frame = requestAnimationFrame(update); };
    viewport.addEventListener("scroll", schedule, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    observer?.observe(content); observer?.observe(viewport);
    update();
    return () => { viewport.removeEventListener("scroll", schedule); observer?.disconnect(); if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [identity, viewportRef, contentRef]);

  if (entries.length < 3 || !overflow) return null;
  const shown = preview === undefined ? undefined : entries[preview];
  return <nav ref={nav} className={styles.map} data-ui-conversation-map aria-label={t("mapTitle")} style={{ "--map-count": entries.length } as CSSProperties}
    onPointerLeave={() => setPreview(undefined)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setPreview(undefined); setFocused(undefined); } }}>
    {entries.map((entry, index) => <button key={entry.id} type="button" className={styles.marker} data-ui-map-row={entry.id} data-long={entry.question.length > 80}
      aria-current={index === active ? "location" : undefined} aria-label={t("mapJump", { number: index + 1, question: entry.question.slice(0, 80) })}
      aria-describedby={index === preview ? tooltipId : undefined} tabIndex={index === (focused ?? active) ? 0 : -1}
      onPointerEnter={() => setPreview(index)} onFocus={() => { setFocused(index); setPreview(index); }}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); setPreview(undefined); return; }
        const next = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1
          : event.key === "ArrowUp" || event.key === "ArrowLeft" ? Math.max(0, index - 1)
          : event.key === "ArrowDown" || event.key === "ArrowRight" ? Math.min(entries.length - 1, index + 1) : undefined;
        if (next !== undefined) { event.preventDefault(); nav.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus(); }
      }}
      onClick={() => {
        const node = Array.from(contentRef.current?.querySelectorAll<HTMLElement>("[data-ui-conversation-row]") ?? []).find(node => node.dataset.uiConversationRow === entry.id);
        if (node !== undefined) navigate(node);
        setPreview(undefined);
      }}><span aria-hidden="true" /></button>)}
    {shown !== undefined && <div className={styles.preview} id={tooltipId} role="tooltip" data-ui-map-preview>
      <small>{(preview ?? 0) + 1} / {entries.length}</small><strong>{shown.question || t("mapAttachment")}</strong>{shown.answer && <span>{shown.answer}</span>}
    </div>}
  </nav>;
}
