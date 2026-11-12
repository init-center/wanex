import activityStyles from "./activity.module.css";
import { Atom, ChevronDown, Clock3, FolderOpen, WifiOff } from "../icons/index.js";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ProcessElapsed, formatProcessDuration } from "./process-time.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { createAppI18n } from "../../i18n/instance.js";
import type { TFunction } from "i18next";

export function elapsedLabel(createdAt: number | undefined, finishedAt: number | undefined, translate?: TFunction<"conversation">, locale = "en"): string | undefined {
  if (createdAt === undefined || finishedAt === undefined || !Number.isFinite(createdAt) ||
      !Number.isFinite(finishedAt) || createdAt < 0 || finishedAt < createdAt) return undefined;
  const t = translate ?? createAppI18n("en").getFixedT(null, "conversation");
  return t("totalTime", { duration: formatProcessDuration(finishedAt - createdAt, t, locale) });
}

export function isProcessTerminal(state: string): boolean {
  return ["succeeded", "failed", "cancelled", "interrupted", "recovery_required"].includes(state);
}

export function ProcessSummary({ state, termination, createdAt, finishedAt, hasDetails, hasAnswer, preserveReading = false, activityLabel, activityKind = "model", children }: {
  readonly state: string;
  readonly termination?: string | undefined;
  readonly createdAt?: number;
  readonly finishedAt?: number;
  readonly hasDetails: boolean;
  readonly hasAnswer: boolean;
  readonly preserveReading?: boolean;
  readonly activityLabel?: string;
  readonly activityKind?: "model" | "tools" | "waiting" | "reconnecting";
  readonly children: ReactNode | ((visible: boolean, readerOwned: boolean) => ReactNode);
}): ReactNode {
  const { t, i18n } = useAppTranslation("conversation");
  const [readerOpen, setReaderOpen] = useState<boolean>();
  const content = useRef<HTMLDivElement>(null);
  const contentId = useId();
  const terminal = isProcessTerminal(state);
  const active = ["running", "queued", "waiting", "cancel_requested"].includes(state);
  const wasActive = useRef(active);
  const attention = state === "failed" || state === "cancelled" || state === "interrupted" || state === "recovery_required";
  const defaultOpen = active || attention || (state === "succeeded" && !hasAnswer);
  // Only a response seen running can acquire reading ownership from the timeline.
  // Loading older completed responses must not expand them all when the reader scrolls.
  const protectingReader = preserveReading && wasActive.current;
  const open = hasDetails && (readerOpen ?? (defaultOpen || protectingReader));
  const rememberReading = useCallback(() => {
    if (content.current?.hidden === false) setReaderOpen(previous => previous ?? true);
  }, []);
  useEffect(() => {
    if (active) wasActive.current = true;
    if (preserveReading && wasActive.current && hasDetails) setReaderOpen(previous => previous ?? true);
  }, [active, hasDetails, preserveReading]);
  useEffect(() => {
    const node = content.current;
    if (!active || !open || node === null) return;
    const onSelection = () => {
      const selection = node.ownerDocument.getSelection();
      if (selection === null || selection.isCollapsed) return;
      for (let index = 0; index < selection.rangeCount; index++) {
        if (selection.getRangeAt(index).intersectsNode(node)) { rememberReading(); break; }
      }
    };
    node.ownerDocument.addEventListener("selectionchange", onSelection);
    return () => node.ownerDocument.removeEventListener("selectionchange", onSelection);
  }, [active, open, rememberReading]);
  useEffect(() => {
    const node = content.current;
    const onToggle = (event: Event) => {
      if (event.target instanceof HTMLDetailsElement && event.target.matches("[data-ui-tool-details]") && event.target.open) rememberReading();
    };
    const onClick = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-ui-tool-group-toggle]")) rememberReading();
    };
    node?.addEventListener("toggle", onToggle, true);
    node?.addEventListener("click", onClick);
    return () => { node?.removeEventListener("toggle", onToggle, true); node?.removeEventListener("click", onClick); };
  }, [rememberReading]);
  const duration = elapsedLabel(createdAt, finishedAt, t, i18n.language);
  const status = termination === "output_limit" ? t("outputLimitStatus") : state === "failed" ? t("responseFailed") : state === "cancelled" || state === "interrupted" ? t("stopped") : state === "recovery_required" ? t("recoveryRequired") : undefined;
  const label = state === "succeeded" ? duration === undefined ? t("completed")
    : t("completedTime", { duration: formatProcessDuration(finishedAt! - createdAt!, t, i18n.language) })
    : terminal ? [status, duration].filter(Boolean).join(" · ") || t("responseDetails")
    : activityLabel ?? t(active ? "working" : "responseDetails");
  const Icon = activityKind === "reconnecting" ? WifiOff : activityKind === "waiting" ? Clock3 : activityKind === "tools" ? FolderOpen : Atom;
  const heading = <>
    {active ? <span className={activityStyles["process-leading"]} aria-hidden="true" data-ui-process-indicator={activityKind}>
      <span className={activityStyles["process-symbol"]}><Icon size={14} /></span>
      {hasDetails ? <span className={activityStyles["process-arrow"]}><ChevronDown size={14} /></span> : null}
    </span> : null}
    <span className={activityStyles["process-label"]}>
      <span {...(active ? {role: "status"} : {})} className={state === "running" && activityKind === "model" ? activityStyles["activity-shimmer"] : undefined}>{label}</span>
      <ProcessElapsed active={active} {...(createdAt === undefined ? {} : {createdAt})} {...(finishedAt === undefined ? {} : {finishedAt})} />
    </span>
    {!active && hasDetails ? <ChevronDown size={14} aria-hidden="true" className={activityStyles["process-disclosure"]} /> : null}
  </>;
  // The outer owner persists through settlement; inner tools retain reader state.
  return <div className={activityStyles["process-summary"]} data-ui-process-summary>
    {hasDetails ? <button type="button" aria-label={label} aria-expanded={open} aria-controls={contentId}
      className={activityStyles["process-toggle"]} onClick={() => setReaderOpen(previous => !(previous ?? (defaultOpen || protectingReader)))}>
      {heading}
    </button> : (active || terminal || duration !== undefined) ? <div className={activityStyles["process-toggle"]}>{heading}</div> : null}
    <div id={contentId} ref={content} hidden={!open}
      onPointerDownCapture={rememberReading} onTouchStartCapture={rememberReading} onFocusCapture={rememberReading}
      onWheelCapture={event => { if (!event.ctrlKey && !event.metaKey) rememberReading(); }}>
      {typeof children === "function" ? children(open, readerOpen === true || protectingReader) : children}
    </div>
  </div>;
}
