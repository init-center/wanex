import {
  CheckCheck, ChevronDown, CircleAlert, CircleCheck, CircleMinus, Clock3, FilePen,
  FileText, FolderOpen, Image, LoaderCircle, ScanEye, Search,
  ShieldCheck, Sparkles, Terminal, Undo2, Wrench,
} from "lucide-react";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { OperationDetailContext, OperationDetails } from "./operation-details.js";
import type { ConversationHistoryRow } from "../../application/model.js";
import { classes } from "../classes.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { TFunction } from "i18next";
import { activityMessage, activityValue } from "../../i18n/activity-message.js";

export type ConversationToolPart = Extract<ConversationHistoryRow["parts"][number], { readonly type: "tool" }>;
type ToolActivityState = ConversationToolPart["state"];
type Action = NonNullable<NonNullable<ConversationToolPart["presentation"]>["action"]>;

export function ToolActivity({ tools, visible = true }: { readonly tools: readonly ConversationToolPart[]; readonly visible?: boolean }): ReactNode {
  const { t, i18n } = useAppTranslation("conversation");
  const state = aggregateState(tools);
  const [expanded, setExpanded] = useState(state !== "succeeded");
  const userInteracted = useRef(false);
  // Reader choice survives a streaming single growing into a group.
  const [openTools, setOpenTools] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!userInteracted.current) setExpanded(state !== "succeeded" || openTools.size > 0);
  }, [state, openTools]);
  if (tools.length === 0) return null;
  const list = <ul className={classes("step-list")}>
    {tools.map(tool => <li key={tool.key}><StepRow tool={tool} visible={visible && (tools.length === 1 || expanded)} open={openTools.has(tool.key)} onToggle={open => setOpenTools(previous => {
      const next = new Set(previous); if (open) next.add(tool.key); else next.delete(tool.key); return next;
    })} /></li>)}
  </ul>;
  return <div className={classes(`tool-activity is-${state}${tools.length === 1 ? " is-single" : " is-group"}`)} data-ui-tool-activity={tools.length === 1 ? "single" : "group"} data-ui-tool-count={String(tools.length)}>
    {tools.length === 1 ? null :
      <button type="button" data-ui-tool-group-toggle className={classes("tool-group-toggle")} aria-label={`${groupLabel(tools, t, i18n.language)}. ${t(`toolStates.${state}`)}`} aria-expanded={expanded} onClick={() => { userInteracted.current = true; setExpanded(value => !value); }}>
        <span className={classes("tool-group-leading")} aria-hidden="true">
          <span className={classes("tool-group-symbol")}><GroupIcon state={state} /></span>
          <span className={classes("tool-group-arrow")}><ChevronDown size={14} /></span>
        </span>
        <span className={classes("tool-group-label")}>{groupLabel(tools, t, i18n.language)}</span>
      </button>
    }
    <div hidden={tools.length > 1 && !expanded}>{list}</div>
  </div>;
}

function StepRow({ tool, open, visible, onToggle }: { readonly tool: ConversationToolPart; readonly open: boolean; readonly visible: boolean; readonly onToggle: (open: boolean) => void }): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { t: activityT, i18n } = useAppTranslation("activity");
  const context = useContext(OperationDetailContext);
  const rich = supportsRichDetails(tool) && context?.sessionId !== undefined;
  const presentation = tool.presentation;
  const details = tool.activityMessages === undefined ? presentation?.details ?? [] : tool.activityMessages.details.map(detail => ({
    label: activityValue(detail.label, activityT, i18n.language), value: activityValue(detail.value, activityT, i18n.language),
  }));
  const additionalDetails = details.filter(detail => !isRedundantToolDetail(tool.state, detail.value, t));
  const targets = presentation?.targets ?? [];
  const summary = tool.activityMessages === undefined ? presentation?.summary ?? humanizeToolName(tool.name, t("tool")) : activityMessage(tool.activityMessages.summary, activityT, i18n.language);
  const expandable = targets.length > 1 || rich;
  const hasInlineDetails = !expandable && additionalDetails.length > 0;
  const generatingImage = tool.activityMessages?.summary.code === "generate_image" && tool.state === "running";
  const [prefetch, setPrefetch] = useState(false);
  const header = <>
    <span className={classes("step-leading")} data-ui-tool-action={presentation?.action ?? "tool"} aria-hidden="true">
      <span className={classes("step-symbol")}><SemanticIcon action={presentation?.action} /></span>
      {expandable ? <span className={classes("step-arrow")}><ChevronDown size={14} /></span> : null}
    </span>
    <span className={classes("step-verb")}>{summary}</span>
    {targets.length > 0 ? <span className={classes("step-target")} title={targets.join("\n")}><code className={classes("step-target-value")}>{targets[0]}</code>{targets.length > 1 ? <span>+{targets.length - 1}</span> : null}</span> : null}
    {tool.state !== "succeeded" ? <span className={classes("step-state")} role="status"><ActivityIcon state={tool.state} /><span>{t(`toolStates.${tool.state}`)}</span></span> : null}
  </>;
  return <div className={classes("step")} data-ui-tool={tool.name} data-ui-tool-key={tool.key} data-ui-tool-state={tool.state}>
    {expandable ? <details open={open} data-ui-tool-details onToggle={event => { if (event.currentTarget.open !== open) onToggle(event.currentTarget.open); }}>
      <summary className={classes("step-heading")} onPointerEnter={() => { if (rich) setPrefetch(true); }} onFocus={() => { if (rich) setPrefetch(true); }}>{header}</summary>
      <div className={classes("step-details")}>
        {targets.length > 1 ? <ul className={classes("step-target-list")}>{targets.map((target, index) => <li key={`${index}:${target}`}>{target}</li>)}</ul> : null}
        {rich ? <OperationDetails tool={tool} active={open && visible} prefetch={prefetch} /> : <dl>{additionalDetails.map((detail, index) => <div key={index}><dt>{detail.label}</dt><dd>{detail.value}</dd></div>)}</dl>}
      </div>
    </details> : <div className={classes("step-heading")}>{header}</div>}
    {hasInlineDetails ? <dl className={classes("step-inline-details")}>{additionalDetails.map((detail, index) => <div key={index}><dt>{detail.label}</dt><dd>{detail.value}</dd></div>)}</dl> : null}
    {generatingImage && visible ? <ImageGenerationPreview /> : null}
  </div>;
}

/** Only operations with a typed OperationDetailBlock projection get a disclosure. */
function supportsRichDetails(tool: ConversationToolPart): boolean {
  if (tool.detailRef === undefined) return false;
  return [
    "workspace_read_text",
    "workspace_list_directory",
    "workspace_list_folders",
    "workspace_exec",
    "workspace_apply_changeset",
    "workspace_prepare_isolated_changes",
    "workspace_undo_changeset",
    "workspace_reapply_changeset",
    "image_generate",
    "image_analyze",
  ].includes(tool.name);
}

function isRedundantToolDetail(state: ToolActivityState, value: string, t: TFunction<"conversation">): boolean {
  const normalized = value.trim().toLocaleLowerCase();
  return t(`toolStates.${state}`).trim().toLocaleLowerCase() === normalized;
}

function ImageGenerationPreview(): ReactNode {
  const { t } = useAppTranslation("resources");
  const dots = Array.from({ length: 64 }, (_, index) => {
    const delay = ((index % 8) + Math.floor(index / 8)) * -90;
    return <span key={index} style={{ animationDelay: `${delay}ms` }} />;
  });
  return <figure className={classes("generation-preview")} data-ui-image-generating>
    <div className={classes("generation-frame")} aria-busy="true">
      <span className={classes("generation-size")} aria-hidden="true">1:1</span>
      <span className={classes("generation-dots")} aria-hidden="true">{dots}</span>
    </div>
    <figcaption className={classes("generation-status")} role="status">{t("generating")}</figcaption>
  </figure>;
}

function GroupIcon({ state }: { readonly state: ToolActivityState }): ReactNode {
  if (state === "succeeded") return <CheckCheck size={14} />;
  if (state === "running") return <FolderOpen size={14} />;
  return <ActivityIcon state={state} />;
}

function SemanticIcon({ action }: { readonly action: Action | undefined }): ReactNode {
  switch (action) {
    case "read": return <FileText size={14} />;
    case "list": return <FolderOpen size={14} />;
    case "search": return <Search size={14} />;
    case "execute": return <Terminal size={14} />;
    case "edit": return <FilePen size={14} />;
    case "undo": return <Undo2 size={14} />;
    case "review": return <ScanEye size={14} />;
    case "access": return <ShieldCheck size={14} />;
    case "inspect": return <ScanEye size={14} />;
    case "generate": return <Image size={14} />;
    case "analyze": return <ScanEye size={14} />;
    case "activate": return <Sparkles size={14} />;
    default: return <Wrench size={14} />;
  }
}
function ActivityIcon({ state }: { readonly state: ToolActivityState }): ReactNode {
  switch (state) {
    case "failed": return <CircleAlert size={14} className={classes("is-error")} />;
    case "needs_attention": return <CircleAlert size={14} className={classes("is-warning")} />;
    case "running": return <LoaderCircle size={14} className={classes("is-running")} />;
    case "waiting": return <Clock3 size={14} className={classes("is-waiting")} />;
    case "cancelled": return <CircleMinus size={14} className={classes("is-cancelled")} />;
    case "succeeded": return <CircleCheck size={14} />;
  }
}
function groupLabel(tools: readonly ConversationToolPart[], t: TFunction<"conversation">, locale: string): string {
  const counts = new Map<Action | "tool", number>();
  for (const tool of tools) {
    const action = tool.presentation?.action ?? "tool";
    counts.set(action, (counts.get(action) ?? 0) + 1);
  }
  return [...counts].map(([action, count]) => t(`counts.${action}`, { count, formatParams: { count: { lng: locale } } })).join(" · ");
}
function aggregateState(tools: readonly ConversationToolPart[]): ToolActivityState {
  for (const state of ["needs_attention", "failed", "waiting", "running", "cancelled"] as const) if (tools.some(tool => tool.state === state)) return state;
  return "succeeded";
}
function humanizeToolName(name: string, fallback: string): string {
  const words = name.replace(/[._-]+/gu, " ").trim();
  return words.length === 0 ? fallback : words.charAt(0).toUpperCase() + words.slice(1);
}
