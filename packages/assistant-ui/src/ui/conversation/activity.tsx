import type { ReactNode } from "react";
import type { ConversationViewModel } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { classes } from "../classes.js";
import { ConversationFeedback } from "./feedback.js";
import { Reasoning } from "./reasoning.js";
import { ToolActivity } from "./tool-activity.js";
import { ProcessSummary } from "./process-summary.js";
import { ConversationRichText } from "./content.js";
import { isProcessPart, type ResponsePart } from "./response-groups.js";
import { ContextCompaction } from "./context-compaction.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function ConversationActivity({ conversation, dispatch, parts: suppliedParts, process, showFeedback = true }: {
  readonly conversation: ConversationViewModel;
  readonly dispatch: DispatchAction;
  readonly parts?: readonly ResponsePart[];
  readonly process?: { readonly state: string; readonly createdAt?: number; readonly finishedAt?: number };
  readonly showFeedback?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const parts = suppliedParts ?? [
    ...(conversation.operation?.transcript.rows.flatMap(row => row.parts) ?? []),
    ...(conversation.transientAssistant?.parts.map((part, index) => ({ ...part, key: `stream:${index}` })) ?? []),
  ];
  const processParts = parts.filter(isProcessPart);
  const timing = process ?? conversation.operation;
  const state = process?.state ?? conversation.state;
  const streamParts = conversation.transientAssistant?.parts;
  const lastStreamPart = streamParts?.at(-1);
  const streamedReasoning = showFeedback && state === "running" && conversation.transientAssistant?.phase === "reasoning" && lastStreamPart?.type === "reasoning";
  const waitingTool = processParts.some(part => part.type === "tool" && part.state === "waiting");
  const runningTool = processParts.some(part => part.type === "tool" && part.state === "running");
  const activityLabel = state === "cancel_requested" ? t("stopping")
    : state === "queued" ? t("queued")
    : state === "running" ? waitingTool || (showFeedback && (conversation.operation?.approvals?.items.length ?? 0) > 0) ? t("waitingApproval")
      : runningTool ? t("executing") : streamedReasoning ? t("thinking")
      : showFeedback && conversation.transientAssistant?.phase === "text" ? t("responding") : t("waitingResponse")
    : undefined;
  const thinking = state === "running" && !waitingTool && !runningTool && !(showFeedback && (conversation.operation?.approvals?.items.length ?? 0) > 0) && streamedReasoning;
  const activityKind = state === "queued" || state === "cancel_requested" || waitingTool ||
    (showFeedback && (conversation.operation?.approvals?.items.length ?? 0) > 0) ? "waiting"
    : runningTool || (state !== "running" && processParts.at(-1)?.type === "tool") ? "tools" : "model";
  const activeReasoningKey = thinking ? `stream:${streamParts!.length - 1}` : undefined;
  const hasActivity = processParts.length > 0 || process?.finishedAt !== undefined ||
    (showFeedback && (conversation.operation?.finishedAt !== undefined ||
    conversation.state === "running" || conversation.state === "queued" ||
    conversation.state === "cancel_requested" || conversation.state === "failed" ||
    conversation.state === "rejected" || conversation.state === "recovery_required"));
  if (!hasActivity) return null;
  return <section className={classes("conversation-activity")} data-ui-conversation-activity
    aria-label={t("activity")}>
    <ProcessSummary state={state} hasDetails={processParts.length > 0}
      {...(activityLabel === undefined ? {} : {activityLabel})} activityKind={activityKind}
      needsAttention={parts.some(part => part.type === "tool" && ["failed", "needs_attention", "waiting"].includes(part.state))}
      {...(timing?.createdAt === undefined ? {} : {createdAt:timing.createdAt})}
      {...(timing?.finishedAt === undefined ? {} : {finishedAt:timing.finishedAt})}>
      {visible => <OrderedProcess parts={parts} visible={visible} {...(activeReasoningKey === undefined ? {} : {activeReasoningKey})} />}
    </ProcessSummary>
    {showFeedback ? <ConversationFeedback conversation={conversation} dispatch={dispatch} progressInSummary /> : null}
  </section>;
}

function OrderedProcess({ parts, visible, activeReasoningKey }: { readonly parts: readonly ResponsePart[]; readonly visible: boolean; readonly activeReasoningKey?: string }): ReactNode {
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
      entries.push(<Reasoning key={`reasoning:${reasoningIndex++}`} text={text.join("\n\n")} visible={visible} active={active} />);
    } else if (part.type === "tool") {
      const tools = [part];
      while (parts[index + 1]?.type === "tool") tools.push(parts[++index] as Extract<ResponsePart, {type: "tool"}>);
      entries.push(<ToolActivity key={part.key} tools={tools} visible={visible} />);
    } else if (part.type === "text" && part.outputPhase === "commentary") {
      entries.push(<div key={part.key} className={classes("process-commentary")} data-ui-process-commentary><ConversationRichText source={part.text} /></div>);
    } else if (part.type === "context_compaction") {
      entries.push(<ContextCompaction key={part.key} occurredAt={part.occurredAt} />);
    }
  }
  return entries;
}
