import { useLayoutEffect, useState, type ReactNode } from "react";
import type { AssistantSummary } from "@wanex/assistant/assistants";
import { parseCardActionMessage } from "@wanex/assistant/ui-cards";
import type { ConversationHistoryRow, Snapshot } from "../../application/model.js";
import { assistantStreamText } from "../../application/conversation/stream.js";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { CardActionBubble } from "../cards/card-action-bubble.js";
import { cx } from "../cx.js";
import { Assistant, CircleAlert, LoaderCircle, UserRound } from "../icons/index.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { MoonMark } from "../primitives/moon.js";
import { ResourceCard } from "../resources/card.js";
import { ResourceImageGallery } from "../resources/image-gallery.js";
import type { DispatchAction } from "../shared/action.js";
import { useTransientAssistant } from "../shell/transient-stream-store.js";
import { ConversationRichText, projectMessageClipboardText } from "./content.js";
import { ContextCompaction } from "./context-compaction.js";
import { CapabilityRequestCard } from "./interactions.js";
import { MessageActions } from "./message-actions.js";
import { Reasoning } from "./reasoning.js";
import conversationStyles from "./styles.module.css";
import { emptyStateSuggestions, type EmptyStateSuggestion } from "./suggestions.js";
import { ToolActivity, type ConversationToolPart } from "./tool-activity.js";
import { useQuestionBubbleMotion } from "./use-question-bubble-motion.js";
import { WorkspaceChangeCard } from "./workspace-change.js";

export function StreamingAssistantBody({
  conversation,
  incomplete,
  onStreamLayout,
}: {
  readonly conversation: Snapshot["conversation"];
  readonly incomplete: boolean;
  readonly onStreamLayout: () => void;
}): ReactNode {
  const stream = useTransientAssistant(conversation);
  const transientText = assistantStreamText(stream);
  useLayoutEffect(() => {
    if (stream !== undefined) onStreamLayout();
  }, [stream?.lastSequence, onStreamLayout]);
  if (transientText === undefined) return null;
  return (
    <div className={conversationStyles["message-body"]} data-ui-transient-assistant>
      <ConversationRichText
        source={transientText}
        streaming={conversation.state === "running" && stream?.phase === "text"}
        partial={incomplete}
      />
    </div>
  );
}

/** Greeting shown above the composer when a conversation has no messages yet. */
export function EmptyGreeting({
  canAddFolder,
  now = new Date(),
}: {
  readonly canAddFolder: boolean;
  readonly now?: Date;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const hour = now.getHours();
  const greeting =
    hour < 5 ? "late" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  return (
    <div className={conversationStyles["empty-heading"]}>
      <MoonMark state="usage" phase={0.62} size={44} />
      <h2>{t(greeting)}</h2>
      <p>{t(canAddFolder ? "greeting" : "greetingWithoutFolder")}</p>
    </div>
  );
}

export function QuickStarts({
  snapshot,
  disabled,
  folderBusy,
  onChoose,
}: {
  readonly snapshot: Snapshot;
  readonly disabled: boolean;
  readonly folderBusy: boolean;
  readonly onChoose: (card: EmptyStateSuggestion) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const cards = emptyStateSuggestions(snapshot, t);
  if (!cards.length) return null;
  return (
    <div className={conversationStyles.empty}>
      <div
        className={conversationStyles["quick-starts"]}
        data-ui-quick-starts
        role="group"
        aria-label={t("suggestions")}
      >
        {cards.map((card) => (
          <button
            key={card.kind}
            type="button"
            data-ui-home-action={card.kind}
            disabled={
              disabled || (folderBusy && (card.kind === "grant" || card.kind === "regrant"))
            }
            className={conversationStyles["quick-start"]}
            onClick={() => onChoose(card)}
          >
            <card.icon size={18} aria-hidden="true" />
            <span>{card.label}</span>
            <small>{card.description}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

export function TimelineRow({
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
  partial = false,
  highlighted = false,
  findMatch = false,
  findActive = false,
  onEditQuestion,
  questionEditor,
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
  readonly partial?: boolean;
  readonly highlighted?: boolean;
  readonly findMatch?: boolean;
  readonly findActive?: boolean;
  readonly onEditQuestion?: (row: ConversationHistoryRow) => void;
  readonly questionEditor?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const role = row.role === "user" ? "user" : row.role === "assistant" ? "assistant" : "system";
  const bubble = useQuestionBubbleMotion(questionEditor !== undefined);
  const isToolRow = row.role === "tool";
  const status = messageStatusLabel(row.status);
  const clipboardText =
    row.presentation === "plan_execution"
      ? t("planExecution")
      : projectMessageClipboardText(row);
  const history = conversation?.history;
  const canEdit =
    role === "user" &&
    !row.superseded &&
    row.editSource !== undefined &&
    sessionId !== undefined &&
    history?.revision !== undefined;
  const busy =
    conversation !== undefined &&
    (!conversation.canSubmit || (conversation.queuedMessages?.length ?? 0) > 0);

  const visibleParts = hideProcess
    ? row.parts.filter((part) => part.type !== "reasoning" && part.type !== "tool")
    : row.parts;
  const lastTextPart = partial
    ? visibleParts.filter((part) => part.type === "text" && part.text.trim() !== "").at(-1)
    : undefined;
  if (row.presentation === "goal_continuation") {
    return (
      <div
        className={conversationStyles["context-compaction"]}
        data-ui-goal-continuation
        role="note"
      >
        <span>{t("goalContinuation")}</span>
      </div>
    );
  }
  if (visibleParts.length > 0 && visibleParts.every((part) => part.type === "context_compaction"))
    return <ContextCompaction occurredAt={row.createdAt} />;
  if (
    row.presentation === undefined &&
    visibleParts.length === 0 &&
    row.capabilityRequests.length === 0 &&
    (row.workspaceChanges?.length ?? 0) === 0
  )
    return null;
  return (
    <article
      className={
        grouped
          ? conversationStyles["response-row"]
          : cx(conversationStyles["message"], conversationStyles[`is-${role}`])
      }
      data-ui-conversation-row={row.id}
      data-ui-role={role}
      data-ui-editing-question={questionEditor === undefined ? undefined : row.id}
      data-ui-search-target={highlighted ? "true" : undefined}
      data-ui-find-match={findMatch ? "true" : undefined}
      data-ui-find-active={findActive ? "true" : undefined}
    >
      {role === "user" || isToolRow || (role === "assistant" && status === undefined) ? null : (
        <MessageHeader
          label={role === "assistant" ? t("assistant") : t("system")}
          meta={status === "working" || status === "failed" ? t(status) : status}
          working={status === "working"}
          role={role}
        />
      )}
      <div
        ref={role === "user" ? bubble : undefined}
        className={cx(
          conversationStyles["message-body"],
          role === "user" && conversationStyles["question-bubble"],
        )}
        data-ui-question-bubble={role === "user" ? row.id : undefined}
        data-editing={questionEditor === undefined ? undefined : "true"}
      >
        {questionEditor ?? (
          <>
            {row.presentation === "plan_execution" ? (
              <p data-ui-plan-confirmation>{t("planExecution")}</p>
            ) : null}
            {groupTimelineParts(visibleParts).map((group) => {
              if (group.type === "tools") {
                return <ToolActivity key={group.key} tools={group.tools} />;
              }
              if (group.type === "images") {
                return (
                  <ResourceImageGallery
                    key={group.key}
                    client={client}
                    images={group.images.map((part) => ({
                      resourceId: part.resourceId,
                      sha256: part.sha256,
                      sizeBytes: part.sizeBytes,
                      ...(part.mediaType === undefined ? {} : { mediaType: part.mediaType }),
                      label: part.label ?? resourceImageLabel(part, row.role, t),
                    }))}
                    user={role === "user"}
                    {...(sessionId === undefined ? {} : { sessionId })}
                  />
                );
              }
              const part = group.part;
              if (part.type === "context_compaction")
                return <ContextCompaction key={part.key} occurredAt={part.occurredAt} />;
              if (part.type === "reasoning") {
                return <Reasoning key={part.key} text={part.text} />;
              }
              if (part.type === "text") {
                if (role === "user") {
                  const cardAction = parseCardActionMessage(part.text);
                  if (cardAction) {
                    return <CardActionBubble key={part.key} action={cardAction} />;
                  }
                }
                return (
                  <ConversationRichText
                    key={part.key}
                    source={part.text}
                    partial={part === lastTextPart}
                  />
                );
              }
              return (
                <ResourceCard
                  key={part.key}
                  client={client}
                  resource={part}
                  {...(sessionId === undefined ? {} : { sessionId })}
                  {...(part.kind === "image"
                    ? { label: resourceImageLabel(part, row.role, t) }
                    : {})}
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
          </>
        )}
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
      {questionEditor === undefined && !grouped && (role === "assistant" || role === "user") ? (
        <MessageActions
          rowId={row.id}
          copyFeedback={role === "user" ? "question" : "reply"}
          {...(role !== "assistant" || row.process === undefined
            ? {}
            : { modelId: row.process.modelId, process: row.process })}
          {...(canEdit && !busy && onEditQuestion !== undefined
            ? { onEdit: () => onEditQuestion(row) }
            : {})}
          {...(clipboardText === undefined ? {} : { text: clipboardText })}
          timestamp={
            role === "user" ? timestamp : (conversation?.operation?.finishedAt ?? timestamp)
          }
          {...(conversation === undefined || role === "user" ? {} : { conversation })}
          dispatch={dispatch}
        />
      ) : null}
    </article>
  );
}

export function PendingMessage({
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
      className={conversationStyles["pending"]}
      data-ui-pending="steering"
      data-ui-pending-state={state}
      {...(operationId === undefined ? {} : { "data-ui-pending-operation-id": operationId })}
    >
      <MessageHeader label={label} meta={t("pending")} role="status" />
      <p>{text}</p>
    </article>
  );
}

export function MessageHeader({
  label,
  meta,
  role,
  assistant,
  working = false,
}: {
  readonly label: string;
  readonly meta: string | undefined;
  readonly role: "user" | "assistant" | "system" | "status";
  readonly working?: boolean;
  readonly assistant?: AssistantSummary;
}): ReactNode {
  const avatar = assistant ? (
    <AssistantAvatar
      identity={assistant.id}
      avatarId={assistant.avatarId}
      size={24}
      motion="static"
    />
  ) : role === "assistant" ? (
    working ? (
      <LoaderCircle size={14} className={conversationStyles["is-running"]} />
    ) : (
      <Assistant size={14} />
    )
  ) : role === "user" ? (
    <UserRound size={14} />
  ) : role === "status" ? (
    <LoaderCircle size={14} />
  ) : (
    <CircleAlert size={14} />
  );
  return (
    <header
      className={conversationStyles["message-header"]}
      data-ui-message-header
      data-ui-assistant-author={assistant?.id}
    >
      <span className={conversationStyles["message-avatar"]} aria-hidden="true">
        {avatar}
      </span>
      <strong>{label}</strong>
      {meta === undefined ? null : (
        <span className={conversationStyles["message-meta"]}>{meta}</span>
      )}
    </header>
  );
}

function stateLabel(value: string): string {
  return value.replaceAll("_", " ").replaceAll("-", " ");
}

type TimelinePart = ConversationHistoryRow["parts"][number];
type ImagePart = Extract<TimelinePart, { readonly type: "resource" }>;
type TimelinePartGroup =
  | { readonly type: "images"; readonly key: string; readonly images: readonly ImagePart[] }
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

function groupTimelineParts(parts: readonly TimelinePart[]): readonly TimelinePartGroup[] {
  const groups: TimelinePartGroup[] = [];
  for (const part of parts) {
    if (part.type === "resource" && part.kind === "image") {
      const previous = groups.at(-1);
      if (previous?.type === "images")
        groups[groups.length - 1] = { ...previous, images: [...previous.images, part] };
      else groups.push({ type: "images", key: `images:${part.key}`, images: [part] });
      continue;
    }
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
  if (normalized === "completed" || normalized === "succeeded" || normalized === "partial")
    return undefined;
  if (normalized.includes("run") || normalized.includes("stream")) return "working";
  if (normalized.includes("fail") || normalized.includes("error")) return "failed";
  return stateLabel(value);
}

export function resourceImageLabel(
  part: Extract<ConversationHistoryRow["parts"][number], { readonly type: "resource" }>,
  role: ConversationHistoryRow["role"],
  t: (key: "attachedImage" | "generatedImage" | "readImage" | "toolImage") => string,
): string {
  if (part.origin === "user_attachment" || (part.origin === undefined && role === "user"))
    return t("attachedImage");
  if (part.origin === "model_output" || (part.origin === undefined && role === "assistant"))
    return t("generatedImage");
  if (part.sourceToolName === "workspace_read_image") return t("readImage");
  if (part.sourceToolName === "image_generate") return t("generatedImage");
  return t("toolImage");
}

/** Read-only old conversation; its captured change cards retain their own authority checks. */
export function ReplacedHistory({
  sessionId,
  client,
  dispatch,
  onSnapshot,
  onError,
}: {
  readonly sessionId: string;
  readonly client: Client;
  readonly dispatch: DispatchAction;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const [rows, setRows] = useState<readonly ConversationHistoryRow[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function load(): Promise<void> {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const result = await client.dispatchAction({
        type: "read-replaced-history",
        input: { sessionId, limit: 60, ...(cursor === undefined ? {} : { cursor }) },
      });
      if (!result.ok || result.output?.kind !== "web.replaced-history") {
        setFailed(true);
        return;
      }
      const history = result.output.result.transcript;
      setRows((previous) => [...history.rows.filter((row) => row.superseded), ...previous]);
      setCursor(history.page.nextCursor);
      setLoaded(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <Disclosure
      className={conversationStyles["replaced-history"]}
      data-ui-replaced-history
      onOpenChange={(open) => {
        if (open && !loaded && !pending) void load();
      }}
    >
      <DisclosureTrigger>{t("replacedHistory")}</DisclosureTrigger>
      <div className={conversationStyles["replaced-history-content"]}>
        <p>{t("replacedHistoryNote")}</p>
        {pending ? <span role="status">{t("historyLoading")}</span> : null}
        {failed ? <p role="alert">{t("historyFailed")}</p> : null}
        {(failed || cursor !== undefined) && !pending ? (
          <button type="button" onClick={() => void load()}>
            {t(failed ? "historyRetry" : "historyLoad")}
          </button>
        ) : null}
        {rows.map((row) => (
          <TimelineRow
            key={row.id}
            row={row}
            timestamp={row.createdAt}
            hideProcess={false}
            currentCapabilityRowIds={new Set()}
            sessionId={sessionId}
            client={client}
            dispatch={dispatch}
            onSnapshot={onSnapshot}
            onError={onError}
          />
        ))}
      </div>
    </Disclosure>
  );
}
