import { useReasoningVisibility } from "../shared/renderer-preferences.js";
import activityStyles from "./activity.module.css";
import conversationStyles from "./styles.module.css";
import type { ReactNode } from "react";
import type { ConversationViewModel } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { ConversationFeedback } from "./feedback.js";
import { Reasoning } from "./reasoning.js";
import { ToolActivity } from "./tool-activity.js";
import { ProcessSummary } from "./process-summary.js";
import { ConversationRichText } from "./content.js";
import { isProcessPart, type ResponsePart } from "./response-groups.js";
import { ChildTasks } from "./child-tasks.js";
import { ContextCompaction } from "./context-compaction.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { useTransientAssistant } from "../shell/transient-stream-store.js";

export function ConversationActivity({ childTasks = [], conversation, dispatch, parts: suppliedParts, process, showFeedback = true, preserveReading = false, terminalAfterAnswer = false, compactTerminal = false }: {
  readonly childTasks?: readonly import("@wanex/assistant").ConversationTask[];
  readonly conversation: ConversationViewModel;
  readonly dispatch: DispatchAction;
  readonly parts?: readonly ResponsePart[];
  readonly process?: { readonly termination?: string; readonly state: string; readonly createdAt?: number; readonly finishedAt?: number };
  readonly showFeedback?: boolean;
  readonly terminalAfterAnswer?: boolean;
  readonly compactTerminal?: boolean;
  readonly preserveReading?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const showReasoning = useReasoningVisibility();
  const transientAssistant = useTransientAssistant(conversation, showFeedback);
  const liveStreamParts =
    showFeedback && transientAssistant !== undefined
      ? transientAssistant.parts.map((part, index) => ({ ...part, key: `stream:${index}` }))
      : [];
  const baseParts =
    suppliedParts ?? (conversation.operation?.transcript.rows.flatMap((row) => row.parts) ?? []);
  const combinedParts =
    liveStreamParts.length > 0 && !baseParts.some((part) => part.key.startsWith("stream:"))
      ? [...baseParts, ...liveStreamParts]
      : baseParts;
  const parts = combinedParts.filter(part => !(childTasks.length > 0 && part.type === "tool" && part.name === "agent_delegate" &&
    (["running", "waiting", "succeeded"].includes(part.state) ||
      (part.state === "failed" && childTasks.some(task => task.state === "cancelled" || task.state === "stopping")))));
  const activeChildren = childTasks.some(task => ["queued", "running", "waiting", "stopping"].includes(task.state));
  const displayedParts = parts.filter(part =>
    (showReasoning || part.type !== "reasoning") &&
    (!compactTerminal || part.type !== "text"),
  );
  const processParts = displayedParts.filter(part => isProcessPart(part) &&
    ((part.type !== "reasoning" && part.type !== "text") || part.text.trim().length > 0));
  const hasAnswer = parts.some(part => part.type === "resource" ||
    (part.type === "text" && part.outputPhase !== "commentary" && part.text.trim().length > 0));
  const timing = process ?? conversation.operation;
  const state = process?.state ?? conversation.state;
  const streamParts = transientAssistant?.parts;
  const lastStreamPart = streamParts?.at(-1);
  const streamedReasoning = showFeedback && state === "running" && transientAssistant?.phase === "reasoning" && lastStreamPart?.type === "reasoning";
  const waitingTool = processParts.some(part => part.type === "tool" && part.state === "approval_required");
  const pendingTool = processParts.some(part => part.type === "tool" && (part.state === "approved" || part.state === "waiting"));
  const runningTool = processParts.some(part => part.type === "tool" && part.state === "running");
  const waitingQuestion = conversation.operation?.userInputs?.some(item => item.state === "pending") === true;
  const reconnect = showFeedback && state === "running" ? transientAssistant?.reconnect : undefined;
  const activityLabel = reconnect ? t("reconnecting", { count: reconnect.retryCount, max: reconnect.maxRetries }) : waitingQuestion && state === "waiting" ? t("waitingAnswer") : state === "cancel_requested" ? t("stopping")
    : activeChildren ? t("delegatingTasks")
    : state === "queued" ? t("queued")
    : state === "waiting" ? waitingTool || (conversation.operation?.approvals?.items.length ?? 0) > 0 ? t("waitingApproval") : t("waitingContinuation")
    : state === "running" ? waitingTool || (showFeedback && (conversation.operation?.approvals?.items.length ?? 0) > 0) ? t("waitingApproval")
      : runningTool ? t("executing") : pendingTool ? t("waitingContinuation") : streamedReasoning ? t("thinking")
      : showFeedback && transientAssistant?.phase === "text" ? t("responding") : t("waitingResponse")
    : undefined;
  const thinking = state === "running" && !waitingTool && !pendingTool && !runningTool && !(showFeedback && (conversation.operation?.approvals?.items.length ?? 0) > 0) && streamedReasoning;
  const activityKind = reconnect ? "reconnecting" : activeChildren && state !== "cancel_requested" ? "tools" : state === "waiting" || state === "queued" || state === "cancel_requested" || waitingTool || pendingTool ||
    (showFeedback && (conversation.operation?.approvals?.items.length ?? 0) > 0) ? "waiting"
    : runningTool ? "tools" : "model";
  const activeReasoningKey = thinking ? `stream:${streamParts!.length - 1}` : undefined;
  const activeCommentaryKey = showFeedback && state === "running" && transientAssistant?.phase === "text" && lastStreamPart?.type === "text" && lastStreamPart.outputPhase === "commentary" ? `stream:${streamParts!.length - 1}` : undefined;
  const hasActivity = childTasks.length > 0 || processParts.length > 0 || process?.finishedAt !== undefined ||
    (showFeedback && (conversation.operation?.finishedAt !== undefined ||
    conversation.state === "running" || conversation.state === "queued" ||
    conversation.state === "cancel_requested" || conversation.state === "failed" ||
    conversation.state === "rejected" || conversation.state === "recovery_required"));
  if (!hasActivity) return null;
  return <section className={activityStyles["conversation-activity"]} data-ui-conversation-activity
    aria-label={t("activity")}>
    <ProcessSummary stepCount={conversation.operation?.transcript.truncated ? 0 : parts.filter(part => part.type === "tool").length + childTasks.length} state={state} termination={process?.termination ?? (showFeedback ? conversation.operation?.error?.code : undefined)} hasDetails={processParts.length > 0 || (compactTerminal && childTasks.length > 0)} hasAnswer={hasAnswer} preserveReading={preserveReading} compactTerminal={compactTerminal}
      {...(activityLabel === undefined ? {} : {activityLabel})} activityKind={activityKind}
      {...(timing?.createdAt === undefined ? {} : {createdAt:timing.createdAt})}
      {...(timing?.finishedAt === undefined ? {} : {finishedAt:timing.finishedAt})}>
      {(visible, readerOwned, presented) => <>
        <OrderedProcess parts={displayedParts} visible={visible} presented={presented}
        keepStepsOpen={readerOwned || ["running", "queued", "waiting", "cancel_requested"].includes(state) || !hasAnswer}
        {...(activeReasoningKey === undefined ? {} : {activeReasoningKey})}
        {...(activeCommentaryKey === undefined ? {} : {activeCommentaryKey})} />
        {compactTerminal ? <ChildTasks tasks={childTasks} /> : null}
      </>}
    </ProcessSummary>
    {showFeedback ? <ConversationFeedback conversation={conversation} dispatch={dispatch} progressInSummary terminalAfterAnswer={terminalAfterAnswer} /> : null}
  </section>;
}

function OrderedProcess({ parts, visible, presented, keepStepsOpen, activeReasoningKey, activeCommentaryKey }: { readonly parts: readonly ResponsePart[]; readonly visible: boolean; readonly presented: boolean; readonly keepStepsOpen: boolean; readonly activeReasoningKey?: string; readonly activeCommentaryKey?: string }): ReactNode {
  const entries: ReactNode[] = [];
  let reasoningIndex = 0;
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!;
    if (part.type === "reasoning") {
      const text = [part.text];
      let active = part.key === activeReasoningKey;
      while (parts[index + 1]?.type === "reasoning") {
        const next = parts[++index] as Extract<ResponsePart, {type: "reasoning"}>;
        text.push(next.text); active ||= next.key === activeReasoningKey;
      }
      entries.push(<Reasoning key={`reasoning:${reasoningIndex++}`} text={text.join("\n\n")} visible={presented} active={active && visible} />);
    } else if (part.type === "tool") {
      const tools = [part];
      while (parts[index + 1]?.type === "tool") tools.push(parts[++index] as Extract<ResponsePart, {type: "tool"}>);
      entries.push(<ToolActivity key={part.key} tools={tools} visible={visible} presented={presented} expandedByDefault={keepStepsOpen} />);
    } else if (part.type === "text" && part.outputPhase === "commentary") {
      entries.push(<div key={part.key} className={conversationStyles["process-commentary"]} data-ui-process-commentary><ConversationRichText source={part.text} streaming={visible && part.key === activeCommentaryKey} caret={false} /></div>);
    } else if (part.type === "context_compaction") {
      entries.push(<ContextCompaction key={part.key} occurredAt={part.occurredAt} />);
    }
  }
  return entries;
}
