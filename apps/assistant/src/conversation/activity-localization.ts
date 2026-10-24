import type {
  ConversationActivityPresentationEntry,
  ConversationActivityPresentationPort,
  ConversationOperationReadModel,
  ConversationPresentationPart,
  ConversationToolPart,
  TrustedConversationOperationReference,
} from "./model.js";
import { conversationApprovalId, conversationOperationId, conversationRecoveryId } from "./projection.js";

interface ActivityTranscript {
  readonly rows: readonly { readonly parts: readonly ConversationPresentationPart[] }[];
}

/** Enrich existing rows only; failure cannot affect execution or transcript availability. */
export async function attachConversationActivityMessages<T extends ActivityTranscript>(
  sessionId: string,
  transcript: T,
  port: ConversationActivityPresentationPort | undefined,
): Promise<T> {
  const { tools, entries } = await readPresentations(sessionId, transcript, port);
  return attach(transcript, tools, entries);
}

export async function attachConversationOperationActivityMessages(
  operation: ConversationOperationReadModel,
  reference: TrustedConversationOperationReference | undefined,
  port: ConversationActivityPresentationPort | undefined,
): Promise<ConversationOperationReadModel> {
  const { tools, entries } = await readPresentations(operation.sessionId, operation.transcript, port);
  if (entries.length === 0) return operation;
  const transcript = attach(operation.transcript, tools, entries);
  if (reference === undefined || reference.sessionId !== operation.sessionId || conversationOperationId(reference) !== operation.operationId) return transcript === operation.transcript ? operation : { ...operation, transcript };
  const reviews = entries.flatMap(entry => entry.review === undefined ? [] : [{ ...entry.review, toolName: tools.get(entry.detailRef)?.name }]);
  return {
    ...operation,
    transcript,
    ...(operation.approvals === undefined ? {} : { approvals: { ...operation.approvals, items: operation.approvals.items.map(item => {
      const review = reviews.find(review => review.kind === "approval" && review.toolName === item.tool.name && review.revision === item.approvalRevision && conversationApprovalId(reference, review.executionId) === item.approvalId);
      return review === undefined ? item : { ...item, tool: { ...item.tool, titleMessage: review.title }, ...(review.presentation === undefined ? {} : { presentationMessages: review.presentation }) };
    }) } }),
    ...(operation.recovery === undefined ? {} : { recovery: { ...operation.recovery, items: operation.recovery.items.map(item => {
      const review = reviews.find(review => review.kind === "recovery" && review.toolName === item.tool.name && review.revision === item.recoveryRevision && conversationRecoveryId(reference, review.executionId) === item.recoveryId);
      return review === undefined ? item : { ...item, tool: { ...item.tool, titleMessage: review.title } };
    }) } }),
  };
}

async function readPresentations(
  sessionId: string,
  transcript: ActivityTranscript,
  port: ConversationActivityPresentationPort | undefined,
): Promise<{ tools: ReadonlyMap<string, ConversationToolPart>; entries: readonly ConversationActivityPresentationEntry[] }> {
  const tools = new Map<string, ConversationToolPart>();
  const empty = { tools, entries: [] };
  if (port === undefined) return empty;
  // Capture last-part ownership before prioritizing pending review calls.
  for (const row of transcript.rows) {
    for (const part of row.parts) {
      if (part.type === "tool" && part.detailRef !== undefined) tools.set(part.detailRef, part);
    }
  }
  if (tools.size === 0) return empty;
  const pending = (tool: ConversationToolPart) => tool.state === "approval_required" || tool.state === "waiting" || tool.state === "needs_attention";
  const ordered = [...tools.values()].sort((a, b) => Number(pending(b)) - Number(pending(a)));
  const entries: ConversationActivityPresentationEntry[] = [];
  // The transcript is already bounded. Bound each port call, not language coverage.
  for (let offset = 0; offset < ordered.length; offset += 64) {
    const batch = ordered.slice(offset, offset + 64);
    const references = new Set(batch.map(tool => tool.detailRef));
    try {
      const result = await port.listPresentations({ sessionId, tools: batch });
      entries.push(...result.filter(entry => references.has(entry.detailRef)).slice(0, 64));
    } catch {
      // An unavailable batch must not suppress the remaining admitted rows.
    }
  }
  return { tools, entries };
}

function attach<T extends ActivityTranscript>(
  transcript: T,
  tools: ReadonlyMap<string, ConversationToolPart>,
  entries: readonly ConversationActivityPresentationEntry[],
): T {
  const accepted = new Map(entries.map(entry => [entry.detailRef, entry.presentation]));
  if (accepted.size === 0) return transcript;
  return {
    ...transcript,
    rows: transcript.rows.map(row => ({
      ...row,
      parts: row.parts.map(part => {
        const messages = part.type === "tool" && part.detailRef !== undefined && tools.get(part.detailRef) === part ? accepted.get(part.detailRef) : undefined;
        return messages === undefined ? part : { ...part, activityMessages: messages };
      }),
    })),
  };
}
