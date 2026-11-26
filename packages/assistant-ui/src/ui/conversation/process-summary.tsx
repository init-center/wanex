import { StatusGlyph } from "../primitives/status-glyph.js";
import activityStyles from "./activity.module.css";
import { ChevronDown, WifiOff } from "../icons/index.js";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ProcessElapsed, formatProcessDuration } from "./process-time.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { createAppI18n } from "../../i18n/instance.js";
import type { TFunction } from "i18next";
import { DeferredMount } from "../primitives/deferred-mount.js";
import { DisclosureRoot, DisclosurePanel, DisclosureTrigger } from "../primitives/disclosure.js";

export function elapsedLabel(createdAt: number | undefined, finishedAt: number | undefined, translate?: TFunction<"conversation">, locale = "en"): string | undefined {
  if (createdAt === undefined || finishedAt === undefined || !Number.isFinite(createdAt) ||
      !Number.isFinite(finishedAt) || createdAt < 0 || finishedAt < createdAt) return undefined;
  const t = translate ?? createAppI18n("en").getFixedT(null, "conversation");
  return t("totalTime", { duration: formatProcessDuration(finishedAt - createdAt, t, locale) });
}

export function isProcessTerminal(state: string): boolean {
  return ["succeeded", "failed", "rejected", "cancelled", "interrupted", "recovery_required"].includes(state);
}

export function ProcessSummary({ state, termination, createdAt, finishedAt, hasDetails, hasAnswer, stepCount = 0, preserveReading = false, compactTerminal = false, activityLabel, activityKind = "model", children }: {
  readonly state: string;
  readonly termination?: string | undefined;
  readonly createdAt?: number;
  readonly finishedAt?: number;
  readonly hasDetails: boolean;
  readonly hasAnswer: boolean;
  readonly stepCount?: number;
  readonly preserveReading?: boolean;
  readonly compactTerminal?: boolean;
  readonly activityLabel?: string;
  readonly activityKind?: "model" | "tools" | "waiting" | "reconnecting";
  readonly children: ReactNode | ((visible: boolean, readerOwned: boolean, presented: boolean) => ReactNode);
}): ReactNode {
  const { t, i18n } = useAppTranslation("conversation");
  const [readerOpen, setReaderOpen] = useState<boolean>();
  const content = useRef<HTMLDivElement>(null);
  const contentId = useId();
  const terminal = isProcessTerminal(state);
  const active = ["running", "queued", "waiting", "cancel_requested"].includes(state);
  const wasActive = useRef(active);
  const attention = state === "failed" || state === "rejected" || state === "cancelled" || state === "interrupted" || state === "recovery_required";
  const defaultOpen = active || (!compactTerminal && !hasAnswer && (attention || state === "succeeded"));
  // Only a response seen running can acquire reading ownership from the timeline.
  // Loading older completed responses must not expand them all when the reader scrolls.
  const protectingReader = preserveReading && wasActive.current;
  const open = hasDetails && (readerOpen ?? (defaultOpen || protectingReader));
  const rememberReading = useCallback(() => {
    if (open) setReaderOpen(previous => previous ?? true);
  }, [open]);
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
    const onClick = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-ui-tool-group-toggle], [data-ui-tool-details] [data-ui-disclosure-trigger]")) rememberReading();
    };
    node?.addEventListener("click", onClick);
    return () => { node?.removeEventListener("click", onClick); };
  }, [rememberReading]);
  const duration = elapsedLabel(createdAt, finishedAt, t, i18n.language);
  const status = termination === "output_limit" || state === "failed" || state === "rejected" ? t("responseFailed") : state === "cancelled" || state === "interrupted" ? t("stopped") : state === "recovery_required" ? t("recoveryRequired") : undefined;
  const title = state === "succeeded" ? t("completed") : terminal ? status ?? t("responseDetails")
    : activityLabel ?? t(active ? "working" : "responseDetails");
  const steps = stepCount > 0 ? t("processSteps", { count: stepCount }) : undefined;
  const label = [compactTerminal ? steps ?? t("responseDetails") : title, !compactTerminal && terminal ? duration : undefined, compactTerminal ? undefined : steps].filter(Boolean).join(" · ");
  const heading = <>
    <span className={activityStyles["process-leading"]} aria-hidden="true" {...(active ? { "data-ui-process-indicator": activityKind } : { "data-ui-process-terminal": true })}>
      <span className={activityStyles["process-symbol"]}>{active ? activityKind === "reconnecting" ? <WifiOff size={14} /> : <StatusGlyph state={activityKind === "waiting" ? "waiting" : "working"} /> : <StatusGlyph state={state === "succeeded" ? "done" : state === "failed" || state === "rejected" || state === "recovery_required" ? "failed" : state === "cancelled" || state === "interrupted" ? "stopped" : "pending"} />}</span>
      {hasDetails ? <span className={activityStyles["process-arrow"]}><ChevronDown size={14} /></span> : null}
    </span>
    <span className={activityStyles["process-label"]}>
      <span data-ui-process-title {...(active ? {role: "status"} : {})} className={state === "running" && (activityKind === "model" || activityKind === "tools") ? activityStyles["activity-shimmer"] : undefined}>{title}</span>
      {terminal && duration ? <><span className={activityStyles["process-separator"]}> · </span><span data-ui-process-duration>{duration}</span></> : null}
      {steps ? <><span className={activityStyles["process-separator"]}> · </span><span data-ui-process-steps>{steps}</span></> : null}
      <ProcessElapsed active={active} {...(createdAt === undefined ? {} : {createdAt})} {...(finishedAt === undefined ? {} : {finishedAt})} />
    </span>
  </>;
  if (compactTerminal && !hasDetails) return null;
  // The outer owner persists through settlement; inner tools retain reader state.
  return <DisclosureRoot open={open} onOpenChange={() => setReaderOpen(previous => !(previous ?? (defaultOpen || protectingReader)))} className={activityStyles["process-summary"]} data-ui-process-summary>
    {hasDetails ? <DisclosureTrigger type="button" aria-label={label} aria-controls={contentId}
      data-ui-live={active} className={activityStyles["process-toggle"]}>
      {compactTerminal ? <><ChevronDown className={activityStyles["process-disclosure"]} size={14} aria-hidden="true" /><span>{label}</span></> : heading}
    </DisclosureTrigger> : (active || terminal || duration !== undefined) ? <div className={activityStyles["process-toggle"]}>{heading}</div> : null}
    <DisclosurePanel id={contentId} ref={content} inert={!open}
      onPointerDownCapture={rememberReading} onTouchStartCapture={rememberReading} onFocusCapture={rememberReading}
      onWheelCapture={event => { if (!event.ctrlKey && !event.metaKey) rememberReading(); }}>
      {presented => <div className={activityStyles["process-content"]}><DeferredMount active={open}>{() => typeof children === "function" ? children(open, readerOpen === true || protectingReader, presented) : children}</DeferredMount></div>}
    </DisclosurePanel>
  </DisclosureRoot>;
}
