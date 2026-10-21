import { Atom, CheckCheck, ChevronDown, Clock3, FolderOpen } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { classes } from "../classes.js";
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

export function ProcessSummary({ state, createdAt, finishedAt, hasDetails, needsAttention = false, activityLabel, activityKind = "model", children }: {
  readonly state: string;
  readonly createdAt?: number;
  readonly finishedAt?: number;
  readonly hasDetails: boolean;
  readonly needsAttention?: boolean;
  readonly activityLabel?: string;
  readonly activityKind?: "model" | "tools" | "waiting";
  readonly children: ReactNode | ((visible: boolean) => ReactNode);
}): ReactNode {
  const { t, i18n } = useAppTranslation("conversation");
  const [readerOpen, setReaderOpen] = useState<boolean>();
  const content = useRef<HTMLDivElement>(null);
  const contentId = useId();
  useEffect(() => {
    const node = content.current;
    const onToggle = (event: Event) => {
      if (event.target instanceof HTMLDetailsElement && event.target.matches("[data-ui-tool-details]") && event.target.open) setReaderOpen(true);
    };
    const onClick = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-ui-tool-group-toggle]")) setReaderOpen(true);
    };
    node?.addEventListener("toggle", onToggle, true);
    node?.addEventListener("click", onClick);
    return () => { node?.removeEventListener("toggle", onToggle, true); node?.removeEventListener("click", onClick); };
  }, []);
  const terminal = isProcessTerminal(state) || state === "recovery_required";
  const active = ["running", "queued", "cancel_requested"].includes(state);
  const attention = needsAttention || state === "failed" || state === "cancelled" || state === "interrupted" || state === "recovery_required";
  const open = readerOpen ?? attention;
  const duration = elapsedLabel(createdAt, finishedAt, t, i18n.language);
  const status = state === "failed" ? t("responseFailed") : state === "cancelled" || state === "interrupted" ? t("stopped") : state === "recovery_required" ? t("recoveryRequired") : needsAttention ? t("stepsAttention") : undefined;
  const label = terminal ? [status, duration].filter(Boolean).join(" · ") || t("responseDetails")
    : activityLabel ?? t(active ? "working" : "responseDetails");
  const Icon = activityKind === "waiting" || attention ? Clock3
    : activityKind === "tools" ? terminal ? CheckCheck : FolderOpen : Atom;
  const heading = <>
    {active || hasDetails ? <span className={classes("process-leading")} aria-hidden="true" data-ui-process-indicator={activityKind}>
      <span className={classes("process-symbol")}><Icon size={14} /></span>
      {hasDetails ? <span className={classes("process-arrow")}><ChevronDown size={14} /></span> : null}
    </span> : null}
    <span className={classes("process-label")}>
      <span {...(active ? {role: "status"} : {})} className={state === "running" && activityKind === "model" ? classes("activity-shimmer") : undefined}>{label}</span>
      <ProcessElapsed active={active} {...(createdAt === undefined ? {} : {createdAt})} {...(finishedAt === undefined ? {} : {finishedAt})} />
    </span>
  </>;
  // The outer owner persists through settlement; inner tools retain reader state.
  return <div className={classes("process-summary")} data-ui-process-summary>
    {hasDetails ? <button type="button" aria-label={label} aria-expanded={open} aria-controls={contentId}
      className={classes("process-toggle")} onClick={() => setReaderOpen(previous => !(previous ?? attention))}>
      {heading}
    </button> : (active || status !== undefined || duration !== undefined) ? <div className={classes("process-toggle")}>{heading}</div> : null}
    <div id={contentId} ref={content} hidden={!open}>{typeof children === "function" ? children(open) : children}</div>
  </div>;
}
