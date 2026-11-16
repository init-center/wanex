import type { MessagePart, PlanProposalRecord } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import type { PlanStore } from "@wanex/storage/plan";
import { conversationPlanContent } from "./conversation-content.js";
import { createHash } from "node:crypto";

export function proposedPlanText(parts: readonly MessagePart[]): string | undefined {
  const text = parts.flatMap(part => part.type === "text" && part.visibility !== "internal" && part.visibility !== "provider_replay_only" ? [part.text] : []).join("");
  let fence: string | undefined;
  let open = false, closed = false;
  const lines: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (!fence && marker) fence = marker[1];
    else if (fence && line.trim().match(new RegExp(`^${fence[0]}{${fence.length},}\\s*$`))) fence = undefined;
    if (!fence && line.trim() === "<proposed_plan>") {
      if (open || closed) return undefined;
      open = true; continue;
    }
    if (!fence && line.trim() === "</proposed_plan>") {
      if (!open || closed) return undefined;
      closed = true; continue;
    }
    if (open && !closed) lines.push(line);
  }
  const plan = lines.join("\n").trim();
  return closed && plan && Array.from(plan).length <= 20_000 ? plan : undefined;
}

/** Capture an already completed response; this path never invokes a Provider. */
export async function captureConversationPlan(storage: CoreStore & PlanStore, sessionId: string, turnId: string): Promise<PlanProposalRecord> {
  const id = conversationPlanId(sessionId, turnId);
  const existing = await storage.getPlanProposal({ proposalId: id });
  if (existing !== null) return existing;
  const [turn, inputs, messages, invocations, history] = await Promise.all([
    storage.getSessionTurn(turnId),
    storage.listSessionInputs({ sessionId, limit: 1 }),
    storage.listSessionMessages({ sessionId, limit: 1 }),
    storage.listProviderInvocations({ turnId }),
    storage.readSessionHistory(sessionId),
  ]);
  const input = inputs.find(item => item.id === turn?.primaryInputId);
  const head = messages.at(-1);
  const invocation = invocations.find(item => item.assistantMessageId === head?.id && item.state === "succeeded");
  const plan = head === undefined ? undefined : proposedPlanText(head.content);
  if (turn?.sessionId !== sessionId || turn.state !== "succeeded" || input?.origin?.metadata?.conversationMode !== "plan" ||
      history.latestTurnId !== turnId || head?.turnId !== turnId || head.role !== "assistant" || head.status !== "completed" ||
      head.id !== history.headMessageId || invocation?.responseCheckpoint === undefined || invocation.finishedAt === undefined || plan === undefined) {
    throw new Error("The completed plan is no longer current. Review the latest response before executing.");
  }
  const output = invocation.responseCheckpoint.parts;
  if (proposedPlanText(output) !== plan) throw new Error("Plan response evidence does not match its checkpoint");
  const endpoint = turn.executionBinding.modelEndpoint;
  const content = conversationPlanContent(plan);
  return storage.createPlanProposal({
    id, principalId: input.principalId,
    ...content, references: [],
    source: { sessionId, headSequence: head.sequence, headMessageId: head.id, headTurnId: turnId,
      analysisInputDigest: invocation.requestDigest, planningRequest: input.content },
    generation: { endpointId: endpoint.endpointId, endpointDigest: endpoint.endpointDigest,
      protocolId: endpoint.protocol.id, providerId: endpoint.connection.providerId, modelId: endpoint.model.id,
      generatedAt: invocation.finishedAt, outputDigest: digest(JSON.parse(JSON.stringify(output))), output },
    idempotencyKey: `conversation-plan:${turnId}`,
  });
}

function digest(value: unknown): string {
  function canonical(item: unknown): string {
    if (Array.isArray(item)) return `[${item.map(canonical).join(",")}]`;
    if (item !== null && typeof item === "object") return `{${Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
    return JSON.stringify(item);
  }
  return createHash("sha256").update(canonical(value)).digest("hex");
}

export function conversationPlanId(sessionId: string, turnId: string): string {
  return `plan_conversation_${digest({ sessionId, turnId })}`;
}
