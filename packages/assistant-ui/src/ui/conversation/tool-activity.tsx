import sharedStyles from "../shared/styles.module.css";
import activityStyles from "./activity.module.css";
import { MoonMark } from "../primitives/moon.js";
import { DisclosureTrigger, DisclosureRoot, DisclosurePanel } from "../primitives/disclosure.js";
import conversationStyles from "./styles.module.css";
import resourcesStyles from "../resources/styles.module.css";
import {
  Check, CheckCheck, ChevronDown, CircleAlert, CircleCheck, CircleMinus, Clock3, FilePen,
  FileText, FolderOpen, Globe, Sun, Image, Memory, ScanEye, Search,
  ShieldCheck, Sparkles, Terminal, Undo2, Wrench,
} from "../icons/index.js";
import { useContext, useState, type ReactNode } from "react";
import { OperationDetailContext, OperationDetails } from "./operation-details.js";
import type { ConversationHistoryRow } from "../../application/model.js";
import { cx } from "../cx.js";
import { DeferredMount } from "../primitives/deferred-mount.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { TFunction } from "i18next";
import { activityMessage, activityValue } from "../../i18n/activity-message.js";

export type ConversationToolPart = Extract<ConversationHistoryRow["parts"][number], { readonly type: "tool" }>;
type ToolActivityState = ConversationToolPart["state"];
type Action = NonNullable<NonNullable<ConversationToolPart["presentation"]>["action"]>;

type DisplayAction = Action | "weather" | "webpage" | "webSearch" | "tool";

function displayAction(tool: ConversationToolPart): DisplayAction {
  switch (tool.activityMessages?.summary.code) {
    case "check_weather": return "weather";
    case "read_webpage": return "webpage";
    case "search_web": return "webSearch";
    default: return tool.presentation?.action ?? "tool";
  }
}

export function ToolActivity({ tools, visible = true, presented = visible, expandedByDefault = false }: { readonly tools: readonly ConversationToolPart[]; readonly visible?: boolean; readonly presented?: boolean; readonly expandedByDefault?: boolean }): ReactNode {
  const { t, i18n } = useAppTranslation("conversation");
  const state = aggregateState(tools);
  const [readerExpanded, setReaderExpanded] = useState<boolean>();
  // Reader choice survives a streaming single growing into a group.
  const [openTools, setOpenTools] = useState<ReadonlySet<string>>(new Set());
  // Default expansion follows the current owner in the same commit. Mirroring it
  // in an effect can open the group between pointer focus and its click toggle.
  const expanded = readerExpanded ?? (expandedByDefault || state !== "succeeded" || openTools.size > 0);
  const open = tools.length === 1 || expanded;
  if (tools.length === 0) return null;
  const list = (groupPresented: boolean) => <ul className={conversationStyles["step-list"]}>
    {tools.map(tool => <li key={tool.key}><StepRow tool={tool} visible={visible && open} presented={presented && (open || groupPresented)} open={openTools.has(tool.key)} onToggle={open => setOpenTools(previous => {
      const next = new Set(previous); if (open) next.add(tool.key); else next.delete(tool.key); return next;
    })} /></li>)}
  </ul>;
  return <DisclosureRoot open={open} onOpenChange={() => setReaderExpanded(previous => !(previous ?? (expandedByDefault || state !== "succeeded" || openTools.size > 0)))} className={cx(conversationStyles["tool-activity"], state === "running" && conversationStyles["is-running"])} data-ui-tool-activity={tools.length === 1 ? "single" : "group"} data-ui-tool-count={String(tools.length)}>
    {tools.length === 1 ? null :
      <DisclosureTrigger type="button" data-ui-tool-group-toggle data-ui-live={state === "running" || state === "waiting" || state === "approval_required"} className={conversationStyles["tool-group-toggle"]} aria-label={`${groupLabel(tools, t, i18n.language)}. ${t(`toolStates.${state}`)}`}>
        <span className={conversationStyles["tool-group-leading"]} aria-hidden="true">
          <span className={conversationStyles["tool-group-symbol"]}>{state === "running" ? <MoonMark /> : <GroupIcon state={state} />}</span>
          <span className={conversationStyles["tool-group-arrow"]}><ChevronDown size={14} /></span>
        </span>
        <span className={cx(conversationStyles["tool-group-label"], state === "running" && activityStyles["activity-shimmer"])}>{groupLabel(tools, t, i18n.language)}</span>
      </DisclosureTrigger>
    }
    <DisclosurePanel inert={!open}>{groupPresented => <DeferredMount active={open}>{() => list(groupPresented)}</DeferredMount>}</DisclosurePanel>
  </DisclosureRoot>;
}

function StepRow({ tool, open, visible, presented, onToggle }: { readonly tool: ConversationToolPart; readonly open: boolean; readonly visible: boolean; readonly presented: boolean; readonly onToggle: (open: boolean) => void }): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { t: activityT, i18n } = useAppTranslation("activity");
  const context = useContext(OperationDetailContext);
  const rich = tool.activityMessages?.detailBody === "operation" && tool.detailRef !== undefined && context?.sessionId !== undefined;
  const presentation = tool.presentation;
  const additionalDetails = tool.activityMessages === undefined ? presentation?.details ?? [] : tool.activityMessages.details.filter(detail => !isRedundantToolDetail(tool.state, detail)).map(detail => ({
    label: activityValue(detail.label, activityT, i18n.language), value: activityValue(detail.value, activityT, i18n.language),
  }));
  const targets = tool.activityMessages?.targets ?? presentation?.targets ?? [];
  const summary = tool.name === "request_user_input" ? t("askUser") : tool.name === "agent_delegate" ? t("delegateTasks") : tool.activityMessages === undefined ? presentation?.summary ?? humanizeToolName(tool.name, t("tool")) : activityMessage(tool.activityMessages.summary, activityT, i18n.language);
  const expandable = targets.length > 1 || rich || additionalDetails.length > 0;
  const activityCode = tool.activityMessages?.summary.code;
  const generatingImage = activityCode === "generate_image" && tool.state === "running";
  const memoryOutcome = activityCode === "memory_saved" || activityCode === "memory_pending"
    || activityCode === "memory_forgotten" || activityCode === "memory_skipped";
  const memoryUpdate = memoryOutcome || activityCode === "update_memory";
  const memoryFailed = memoryUpdate && tool.state === "failed";
  const memoryFailureReason = memoryFailed && additionalDetails.length === 1 ? additionalDetails[0]?.value : undefined;
  const canPrefetch = rich && !memoryUpdate;
  const action = displayAction(tool);
  const symbol = tool.state === "running" ? <MoonMark /> : memoryUpdate ? <Memory size={14} /> : <SemanticIcon action={action} />;
  const [prefetch, setPrefetch] = useState(false);
  const header = <>
    <span className={conversationStyles["step-leading"]} data-ui-tool-action={action} aria-hidden="true">
      <span className={conversationStyles["step-symbol"]}>{symbol}</span>
      {expandable ? <span className={conversationStyles["step-arrow"]}><ChevronDown size={14} /></span> : null}
    </span>
    <span className={cx(conversationStyles["step-verb"], tool.state === "running" && activityStyles["activity-shimmer"])} role={memoryFailed && !expandable ? "status" : undefined}>{memoryFailed ? t("memoryUpdateFailed") : summary}</span>
    {targets.length > 0 ? <span className={conversationStyles["step-target"]} title={targets.join("\n")}><code className={conversationStyles["step-target-value"]}>{targets[0]}</code>{targets.length > 1 ? <span>+{targets.length - 1}</span> : null}</span> : null}
    {tool.state === "running" ? <span className={sharedStyles["sr-only"]} role="status">{t("toolStates.running")}</span> : null}
    {tool.state === "succeeded" ? <span className={conversationStyles["step-success"]} data-ui-tool-success aria-label={t("toolStates.succeeded")}><Check size={13} aria-hidden="true" /></span> : null}
    {tool.state !== "succeeded" && tool.state !== "running" && !memoryFailed ? <span className={conversationStyles["step-state"]} role="status"><ActivityIcon state={tool.state} /><span>{t(`toolStates.${tool.state}`)}</span></span> : null}
  </>;
  return <div className={conversationStyles["step"]} data-ui-tool={tool.name} data-ui-tool-key={tool.key} data-ui-tool-state={tool.state}>
    {expandable ? <DisclosureRoot open={open} data-ui-tool-details data-ui-disclosure onOpenChange={onToggle}>
      <DisclosureTrigger data-ui-live={tool.state === "running" || tool.state === "waiting" || tool.state === "approval_required"} className={conversationStyles["step-heading"]} onPointerEnter={() => { if (canPrefetch) setPrefetch(true); }} onPointerLeave={() => setPrefetch(false)} onFocus={() => { if (canPrefetch) setPrefetch(true); }} onBlur={() => setPrefetch(false)}>{header}</DisclosureTrigger>
      <DisclosurePanel inert={!open}>{detailPresented => <div className={conversationStyles["step-details"]}>
        {targets.length > 0 && (targets.length > 1 || !rich) ? <ul className={conversationStyles["step-target-list"]}>{targets.map((target, index) => <li key={`${index}:${target}`}>{target}</li>)}</ul> : null}
        {rich ? <OperationDetails tool={tool} active={open && visible} presented={presented && (open || detailPresented)} prefetch={canPrefetch && prefetch && visible} />
          : memoryFailureReason !== undefined ? <p className={conversationStyles["step-reason"]}>{memoryFailureReason}</p>
          : <dl>{additionalDetails.map((detail, index) => <div key={index}><dt>{detail.label}</dt><dd>{detail.value}</dd></div>)}</dl>}
      </div>}</DisclosurePanel>
    </DisclosureRoot> : <div className={conversationStyles["step-heading"]}>{header}</div>}
    {generatingImage && visible ? <ImageGenerationPreview /> : null}
  </div>;
}

function isRedundantToolDetail(state: ToolActivityState, detail: NonNullable<ConversationToolPart["activityMessages"]>["details"][number]): boolean {
  if (detail.label.type !== "message" || detail.label.message.code !== "outcome" || detail.value.type !== "message") return false;
  const code = detail.value.message.code;
  return (state === "succeeded" && code === "completed") || (state === "failed" && code === "failed")
    || (state === "cancelled" && code === "stopped") || (state === "needs_attention" && code === "needs_recovery");
}

function ImageGenerationPreview(): ReactNode {
  const { t } = useAppTranslation("resources");
  return <figure className={resourcesStyles["generation-preview"]} data-ui-image-generating>
    <div className={resourcesStyles["generation-frame"]} role="status" aria-label={t("generating")} aria-busy="true">
      <MoonMark size={26}/>
    </div>
  </figure>;
}

function GroupIcon({ state }: { readonly state: ToolActivityState }): ReactNode {
  if (state === "succeeded") return <CheckCheck size={14} />;
  if (state === "running") return <FolderOpen size={14} />;
  return <ActivityIcon state={state} />;
}

function SemanticIcon({ action }: { readonly action: DisplayAction }): ReactNode {
  switch (action) {
    case "weather": return <Sun size={14} />;
    case "webpage": return <Globe size={14} />;
    case "webSearch":
    case "search": return <Search size={14} />;
    case "read": return <FileText size={14} />;
    case "list": return <FolderOpen size={14} />;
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
    case "failed": return <CircleAlert size={14} className={conversationStyles["is-error"]} />;
    case "not_continued": return <CircleAlert size={14} className={conversationStyles["is-error"]} />;
    case "needs_attention": return <CircleAlert size={14} className={conversationStyles["is-warning"]} />;
    case "running": return <MoonMark />;
    case "waiting": return <Clock3 size={14} className={conversationStyles["is-waiting"]} />;
    case "approval_required": return <Clock3 size={14} className={conversationStyles["is-waiting"]} />;
    case "approved": return <ShieldCheck size={14} />;
    case "cancelled": return <CircleMinus size={14} />;
    case "succeeded": return <CircleCheck size={14} />;
  }
}
function groupLabel(tools: readonly ConversationToolPart[], t: TFunction<"conversation">, locale: string): string {
  const counts = new Map<DisplayAction, number>();
  for (const tool of tools) {
    const action = displayAction(tool);
    counts.set(action, (counts.get(action) ?? 0) + 1);
  }
  return [...counts].map(([action, count]) => t(`counts.${action}`, { count, formatParams: { count: { lng: locale } } })).join(" · ");
}
function aggregateState(tools: readonly ConversationToolPart[]): ToolActivityState {
  for (const state of ["needs_attention", "failed", "not_continued", "approval_required", "running", "approved", "waiting", "cancelled"] as const) if (tools.some(tool => tool.state === state)) return state;
  return "succeeded";
}
function humanizeToolName(name: string, fallback: string): string {
  const words = name.replace(/[._-]+/gu, " ").trim();
  return words.length === 0 ? fallback : words.charAt(0).toUpperCase() + words.slice(1);
}
