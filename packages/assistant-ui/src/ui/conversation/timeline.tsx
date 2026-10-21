import {
  ArrowDown,
  ArrowUp,
  Bot,
  CircleAlert,
  Code2,
  FileText,
  GitPullRequest,
  LoaderCircle,
  ListChecks,
  UserRound,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type {
  WorkspaceChangeReadModel,
  WorkspaceChangeSummary,
} from "@wanex/assistant";
import type {
  ConversationHistoryRow,
  Action,
  Snapshot,
} from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { WorkspaceChangeCard } from "./workspace-change.js";
import { OperationDetailContext } from "./operation-details.js";
import { classes } from "../classes.js";
import { emptyStateSuggestions, type EmptyStateSuggestion } from "./suggestions.js";
import { requestKey } from "../shared/request-key.js";
import { ResourceCard } from "../resources/card.js";
import type { DispatchAction } from "../shared/action.js";
import {
  ConversationRichText,
  projectMessageClipboardText,
} from "./content.js";
import { ApprovalPanel } from "./approval.js";
import { CapabilityRequestCard } from "./interactions.js";
import { RecoveryPanel } from "./recovery.js";
import { ConversationActivity } from "./activity.js";
import { Reasoning } from "./reasoning.js";
import { MessageActions } from "./message-actions.js";
import { ContextCompaction } from "./context-compaction.js";
import { ConversationScrollArea } from "../primitives/scroll-area.js";
import { groupResponses, isContextRow, isProcessPart } from "./response-groups.js";
import { assistantStreamText } from "../../application/conversation/stream.js";
import { useConversationScrollOwnership } from "./scroll.js";
import { ConversationMap } from "./conversation-map.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ToolActivity,
  type ConversationToolPart,
} from "./tool-activity.js";

export function ConversationTimeline({
  snapshot,
  dispatch,
  client,
  onSnapshot,
  onError,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const conversation = snapshot.conversation;
  const transientText = assistantStreamText(conversation.transientAssistant);
  const currentRowIds = new Set(conversation.operation?.transcript.rows.map(row => row.key) ?? []);
  const currentProcessKeys = new Set(conversation.operation?.transcript.rows.flatMap(row => row.process === undefined ? [] : [row.process.key]) ?? []);
  for (const row of conversation.historyRows) if (row.process !== undefined && currentProcessKeys.has(row.process.key)) currentRowIds.add(row.id);
  const canonicalRevision = [
    conversation.historyRows
      .map((row) => `${row.id}:${row.updatedAt}:${row.status}`)
      .join(","),
    conversation.operation?.updatedAt ?? "",
  ].join("|");
  const {
    viewportRef,
    contentRef,
    showJumpToLatest,
    handleScroll,
    jumpToLatest,
    navigateToElement,
    prepareForHistoryPrepend,
    cancelHistoryPrepend,
  } = useConversationScrollOwnership({
    sessionKey: conversation.sessionId ?? "new-conversation",
    canonicalRevision,
    ...(conversation.transientAssistant === undefined
      ? {}
      : { transientRevision: `${conversation.transientAssistant.lastSequence}` }),
  });
  const currentCapabilityRowIds = new Set(
    conversation.operation?.transcript.rows
      .filter((row) => row.capabilityRequests.length > 0)
      .map((row) => row.key) ?? [],
  );
  const [historyLoadState, setHistoryLoadState] = useState<
    "idle" | "loading" | "failed"
  >("idle");
  const [historyLoadError, setHistoryLoadError] = useState<string>();
  useEffect(() => {
    setHistoryLoadState("idle");
    setHistoryLoadError(undefined);
  }, [conversation.sessionId]);

  async function loadEarlierHistory(): Promise<void> {
    const sessionId = conversation.sessionId;
    const cursor = conversation.historyPage.nextCursor;
    if (
      sessionId === undefined ||
      cursor === undefined ||
      historyLoadState === "loading"
    ) return;
    setHistoryLoadState("loading");
    setHistoryLoadError(undefined);
    try {
      prepareForHistoryPrepend();
      const loaded = await dispatch({
        type: "load-earlier-history",
        input: {
          sessionId,
          cursor,
          limit: conversation.historyPage.limit,
        },
      });
      if (!loaded) {
        cancelHistoryPrepend();
        throw new Error(t("historyFailed"));
      }
      setHistoryLoadState("idle");
    } catch (reason) {
      setHistoryLoadState("failed");
      setHistoryLoadError(
        reason instanceof Error ? reason.message : t("historyFailed"),
      );
    }
  }
  const rows: ReactNode[] = [];
  const units = [...groupResponses(conversation.historyRows, currentRowIds, conversation.operationId)];
  const currentGroup = units.filter(unit => unit.kind === "response" && unit.rows.some(row => currentRowIds.has(row.id))).at(-1);
  const needsTail = currentGroup === undefined || units.slice(units.indexOf(currentGroup) + 1).some(unit => unit.kind !== "row" || !isContextRow(unit.row));
  const tailIdentity = conversation.operationId ?? (conversation.transientAssistant === undefined ? undefined : `stream:${conversation.transientAssistant.attemptId}`);
  const tailUnit = units.at(-1);
  const tailAnchor = tailUnit?.kind === "row" ? tailUnit.row.id : undefined;
  if (needsTail && tailIdentity !== undefined) units.push({ kind: "response", key: tailAnchor === undefined ? `${tailIdentity}:head:0` : `response:${tailAnchor}:0`, rows: [] });
  for (const unit of units) {
    const props = { client, dispatch, currentCapabilityRowIds, onSnapshot, onError,
      ...(conversation.operationId === undefined ? {} : { operationId: conversation.operationId }),
      ...(conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId }) };
    if (unit.kind === "row") {
      rows.push(<TimelineRow key={unit.row.id} row={unit.row} timestamp={unit.row.createdAt} hideProcess={false} {...props} />);
      continue;
    }
    const current = needsTail ? unit === units.at(-1) && unit.rows.length === 0 : unit === currentGroup;
    const parts = unit.rows.flatMap(row => row.parts);
    const streamParts = current ? conversation.transientAssistant?.parts.map((part, index) => ({ ...part, key: `stream:${index}` })) ?? [] : [];
    const visibleRows = unit.rows.map(row => ({ ...row, parts: row.parts.filter(part => !isProcessPart(part)) }));
    const copyText = visibleRows.map(projectMessageClipboardText).filter((text): text is string => text !== undefined).join("\n\n");
    const process = unit.process;
    const laterSegment = process !== undefined && units.some(other => other.kind === "response" && other !== unit && other.process?.key === process.key && units.indexOf(other) > units.indexOf(unit));
    const activityProcess = laterSegment ? {state: "succeeded"} : process ?? (current ? undefined : {state: "unknown"});
    const lastAssistantRow = unit.rows.filter(row => row.role === "assistant").at(-1);
    const footerId = lastAssistantRow?.id ?? conversation.operationId ?? unit.key;
    const timestamp = laterSegment ? lastAssistantRow?.createdAt : current ? conversation.operation?.finishedAt
      : process?.finishedAt ?? (process === undefined ? lastAssistantRow?.createdAt : undefined);
    rows.push(<article key={unit.key} className={classes("message is-assistant")} data-ui-assistant-response={unit.key} data-ui-response-target={footerId}>
      <ConversationActivity conversation={conversation} dispatch={dispatch} parts={[...parts, ...streamParts]}
        showFeedback={current} {...(activityProcess === undefined ? {} : {process:activityProcess})} />
      {visibleRows.map(row => <TimelineRow key={row.id} row={row} timestamp={row.createdAt}
        hideProcess={true} grouped={true} {...props} />)}
      {current && transientText !== undefined ? <div className={classes("message-body")} data-ui-transient-assistant>
        <ConversationRichText source={transientText} />
      </div> : null}
      <MessageActions rowId={footerId} {...(copyText.length === 0 ? {} : {text:copyText})}
        {...(timestamp === undefined ? {} : {timestamp})} {...(current ? {conversation} : {})} dispatch={dispatch} />
    </article>);
  }
  if (units.length === 0) rows.push(<ConversationActivity key="activity" conversation={conversation} dispatch={dispatch} />);
  return (
    <OperationDetailContext.Provider value={{ client, sessionId: conversation.sessionId, accessKey: JSON.stringify(snapshot.workspaceFolders) }}><ConversationScrollArea
        overlay={<ConversationMap key={conversation.sessionId ?? "new"} rows={conversation.historyRows} viewportRef={viewportRef} contentRef={contentRef} navigate={navigateToElement} />}
        ref={viewportRef}
        className={classes("timeline")}
        role="log"
        aria-label={t("messages")}
        aria-live="polite"
        aria-relevant="additions text"
        data-ui-conversation-timeline
        data-ui-conversation-state={conversation.state}
        data-ui-history-expanded={conversation.historyExpanded ? "true" : "false"}
        onScroll={handleScroll}
        {...(conversation.sessionId === undefined
          ? {}
          : { "data-ui-session-id": conversation.sessionId })}
        {...(conversation.operationId === undefined
          ? {}
          : { "data-ui-operation-id": conversation.operationId })}
      >
        <div ref={contentRef} className={classes("timeline-content")}>
          {conversation.historyPage.hasMore ? (
            <div className={classes("history-loader")} data-ui-history-loader>
              <button
                type="button"
                disabled={historyLoadState === "loading"}
                onClick={() => void loadEarlierHistory()}
              >
                {historyLoadState === "loading" ? (
                  <LoaderCircle size={14} className={classes("is-running")} />
                ) : (
                  <ArrowUp size={14} />
                )}
                {t(historyLoadState === "loading" ? "historyLoading" : "historyLoad")}
              </button>
              {historyLoadError === undefined ? null : (
                <span role="alert">{historyLoadError}</span>
              )}
            </div>
          ) : null}
          {conversation.historyPage.liveRowsTruncated ? (
            <p className={classes("history-notice")} role="status">
              {t("pendingHidden")}
            </p>
          ) : null}
          {rows}
          {conversation.operation?.steering?.pending.map((item) => (
            <PendingMessage
              key={item.steeringId}
              label={t("guiding")}
              state="Pending"
              text={item.text}
            />
          ))}
          {(conversation.operation?.approvals?.items.length ?? 0) > 0
            ? <ApprovalPanel snapshot={snapshot} dispatch={dispatch} />
            : null}
          <RecoveryPanel conversation={conversation} dispatch={dispatch} />
        </div>
      {showJumpToLatest ? (
        <button
          type="button"
          className={classes("jump-latest")}
          data-ui-action="jump-to-latest"
          onClick={jumpToLatest}
        >
          <ArrowDown size={14} aria-hidden="true" /> {t("jumpLatest")}
        </button>
      ) : null}
    </ConversationScrollArea></OperationDetailContext.Provider>
  );
}

/** Greeting shown above the composer when a conversation has no messages yet. */
export function EmptyGreeting({ now = new Date() }: { readonly now?: Date }): ReactNode {
  const { t } = useAppTranslation("conversation");
  const hour = now.getHours();
  const greeting = hour < 5
    ? "late"
    : hour < 12
      ? "morning"
      : hour < 18
        ? "afternoon"
        : "evening";
  return (
    <div className={classes("empty-heading")}>
      <h2>{t(greeting)}</h2>
      <p>{t("greeting")}</p>
    </div>
  );
}

/**
 * Suggestions below the composer. They follow what is true right now: a folder
 * the user already trusts comes first, then generic starters. Without a model
 * there are none; the composer's model control is the one place to fix that.
 */
export function QuickStarts({
  snapshot,
  dispatch,
  onSelectPrompt,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly onSelectPrompt: (prompt: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const canRun = snapshot.view.providerRunGate.canRun;
  const suggestions = emptyStateSuggestions(snapshot, t);
  const sessionId = snapshot.conversation.sessionId;
  const session = sessionId === undefined ? {} : { sessionId };
  function choose(suggestion: EmptyStateSuggestion): void {
    if (suggestion.kind === "prompt") {
      onSelectPrompt(suggestion.prompt);
    } else if (suggestion.kind === "regrant") {
      void dispatch({
        type: "regrant-workspace-folder",
        input: { ...session, recentRef: suggestion.recentRef, idempotencyKey: requestKey("folder-reuse") },
      });
    } else {
      void dispatch({
        type: "grant-workspace-folder",
        input: { ...session, access: "read_write", idempotencyKey: requestKey("folder-add") },
      });
    }
  }
  return (
    <div className={classes("empty")}>
      {canRun ? (
        <div className={classes("quick-starts")} data-ui-quick-starts aria-label={t("suggestions")}>
          {suggestions.map((suggestion) => (
            <button
              key={suggestion.key}
              type="button"
              className={classes("quick-start")}
              onClick={() => choose(suggestion)}
            >
              <suggestion.icon size={16} aria-hidden="true" />
              <span>{suggestion.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function TimelineRow({
  row,
  hideProcess,
  client,
  currentCapabilityRowIds,
  operationId,
  sessionId,
  onSnapshot,
  onError,
  dispatch,
  conversation,
  timestamp,
  grouped = false,
}: {
  readonly row: ConversationHistoryRow;
  readonly hideProcess: boolean;
  readonly client: Client;
  readonly currentCapabilityRowIds: ReadonlySet<string>;
  readonly operationId?: string;
  readonly sessionId?: string;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
  readonly dispatch: DispatchAction;
  readonly conversation?: Snapshot["conversation"];
  readonly timestamp: number;
  readonly grouped?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const role = row.role === "user"
    ? "user"
    : row.role === "assistant"
      ? "assistant"
      : "system";
  const isToolRow = row.role === "tool";
  const status = messageStatusLabel(row.status);
  const clipboardText = projectMessageClipboardText(row);
  const visibleParts = hideProcess ? row.parts.filter(part => part.type !== "reasoning" && part.type !== "tool") : row.parts;
  if (visibleParts.length > 0 && visibleParts.every(part => part.type === "context_compaction")) return <ContextCompaction occurredAt={row.createdAt} />;
  if (visibleParts.length === 0 && row.capabilityRequests.length === 0 && (row.workspaceChanges?.length ?? 0) === 0) return null;
  return (
    <article
      className={classes(grouped ? "response-row" : `message is-${role}${clipboardText === undefined ? "" : " has-copy-action"}`)}
      data-ui-conversation-row={row.id}
      data-ui-role={role}
    >
      {role === "user" || isToolRow || (role === "assistant" && status === undefined) ? null : (
        <MessageHeader
          label={role === "assistant" ? t("assistant") : t("system")}
          meta={status === "working" || status === "failed" ? t(status) : status}
          working={status === "working"}
          role={role}
        />
      )}
      <div className={classes("message-body")}>
        {groupTimelineParts(visibleParts).map((group) => {
          if (group.type === "tools") {
            return <ToolActivity key={group.key} tools={group.tools} />;
          }
          const part = group.part;
          if (part.type === "context_compaction") return <ContextCompaction key={part.key} occurredAt={part.occurredAt} />;
          if (part.type === "reasoning") {
            return <Reasoning key={part.key} text={part.text} />;
          }
          if (part.type === "text") {
            return <ConversationRichText key={part.key} source={part.text} />;
          }
          return (
            <ResourceCard
              key={part.key}
              client={client}
              resource={part}
              {...(sessionId === undefined ? {} : { sessionId })}
              {...(part.kind === "image" ? { label: resourceImageLabel(part, row.role, t) } : {})}
            />
          );
        })}
        {row.capabilityRequests.map((request) => (
          <CapabilityRequestCard
            key={`${row.id}:${request.operation}`}
            request={request}
            current={request.setupRequired && currentCapabilityRowIds.has(row.id)}
            {...(operationId === undefined ? {} : { operationId })}
            {...(sessionId === undefined ? {} : { sessionId })}
            client={client}
            onSnapshot={onSnapshot}
            onError={onError}
          />
        ))}
      </div>
      {row.workspaceChanges?.map((change) => (
        <WorkspaceChangeCard
          key={change.changeRef}
          change={change}
          {...(sessionId === undefined ? {} : { sessionId })}
          client={client}
          onSnapshot={onSnapshot}
          onError={onError}
        />
      ))}
      {!grouped && (role === "assistant" || role === "user") ? <MessageActions rowId={row.id}
        {...(clipboardText === undefined ? {} : {text:clipboardText})}
        timestamp={role === "user" ? timestamp : conversation?.operation?.finishedAt ?? timestamp}
        {...(conversation === undefined ? {} : {conversation})} dispatch={dispatch} /> : null}
    </article>
  );
}

function PendingMessage({
  label,
  state,
  text,
  operationId,
}: {
  readonly label: string;
  readonly state: string;
  readonly text: string;
  readonly operationId?: string;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  return (
    <article
      className={classes("pending")}
      data-ui-pending="steering"
      data-ui-pending-state={state}
      {...(operationId === undefined
        ? {}
        : { "data-ui-pending-operation-id": operationId })}
    >
      <MessageHeader label={label} meta={t("pending")} role="status" /><p>{text}</p>
    </article>
  );
}

function MessageHeader({ label, meta, role, working = false }: {
  readonly label: string;
  readonly meta: string | undefined;
  readonly role: "user" | "assistant" | "system" | "status";
  readonly working?: boolean;
}): ReactNode {
  const avatar = role === "assistant"
    ? working
      ? <LoaderCircle size={14} className={classes("is-running")} />
      : <Bot size={14} />
    : role === "user"
      ? <UserRound size={14} />
      : role === "status"
        ? <LoaderCircle size={14} />
        : <CircleAlert size={14} />;
  return (
    <header className={classes("message-header")} data-ui-message-header>
      <span className={classes("message-avatar")} aria-hidden="true">{avatar}</span>
      <strong>{label}</strong>
      {meta === undefined ? null : <span className={classes("message-meta")}>{meta}</span>}
    </header>
  );
}

function stateLabel(value: string): string {
  return value.replaceAll("_", " ").replaceAll("-", " ");
}

type TimelinePart = ConversationHistoryRow["parts"][number];
type TimelinePartGroup =
  | {
      readonly type: "part";
      readonly key: string;
      readonly part: Exclude<TimelinePart, ConversationToolPart>;
    }
  | {
      readonly type: "tools";
      readonly key: string;
      readonly tools: readonly ConversationToolPart[];
    };

function groupTimelineParts(
  parts: readonly TimelinePart[],
): readonly TimelinePartGroup[] {
  const groups: TimelinePartGroup[] = [];
  for (const part of parts) {
    if (part.type !== "tool") {
      groups.push({ type: "part", key: part.key, part });
      continue;
    }
    const previous = groups.at(-1);
    if (previous?.type === "tools") {
      groups[groups.length - 1] = {
        ...previous,
        tools: [...previous.tools, part],
      };
      continue;
    }
    groups.push({ type: "tools", key: `tools:${part.key}`, tools: [part] });
  }
  return groups;
}

function messageStatusLabel(value: string): string | undefined {
  const normalized = value.toLocaleLowerCase();
  if (normalized === "completed" || normalized === "succeeded") return undefined;
  if (normalized.includes("run") || normalized.includes("stream")) return "working";
  if (normalized.includes("fail") || normalized.includes("error")) return "failed";
  return stateLabel(value);
}

function resourceImageLabel(
  part: Extract<ConversationHistoryRow["parts"][number], { readonly type: "resource" }>,
  role: ConversationHistoryRow["role"],
  t: (key: "attachedImage" | "generatedImage" | "readImage" | "toolImage") => string,
): string {
  if (part.origin === "user_attachment" || (part.origin === undefined && role === "user")) return t("attachedImage");
  if (part.origin === "model_output" || (part.origin === undefined && role === "assistant")) return t("generatedImage");
  if (part.sourceToolName === "workspace_read_image") return t("readImage");
  if (part.sourceToolName === "image_generate") return t("generatedImage");
  return t("toolImage");
}
