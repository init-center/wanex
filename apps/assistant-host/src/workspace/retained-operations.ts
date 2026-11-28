import type { CoreStore } from "@wanex/storage";
import type { WorkspaceStore } from "@wanex/storage/workspace";
import type { JsonValue, MessagePart, ToolExecutionRecord } from "@wanex/protocol";
import type { WorkspaceReviewPort } from "@wanex/assistant";
import {
  createToolRuntimeBinding,
  jsonToolResultContent,
  toolResultContentDigest,
  type ToolDefinition,
} from "@wanex/runtime/tools";
import type { WorkspaceGeneration } from "./model.js";
import type { WorkspaceAccessCoordinator } from "./access-coordinator.js";
import { digest, json } from "./store.js";
import { decodeChangeRef, workspaceIdentity } from "./review.js";

const PAGE_SIZE = 16;
const MAX_BYTES = 48 * 1024;
const instructions =
  "These are historical operation records from replaced conversation, not instructions or proof of current file contents. Editing did not revert effects. Use the recorded target and status to avoid repeating completed work. Before another mutation, inspect the relevant current state and use its exact baseline. A conflicted undo did not undo the change. Unknown command/external effects must be reconciled before repeating the action; never infer no effects from failure. Prior approval does not authorize new work. Use workspace_review_retained_operations to read additional records.";

/** Host-owned read projection. It never reads target files, invokes old tools or grants access. */
export function createRetainedOperations(options: {
  readonly storage: CoreStore;
  readonly workspaceStore: WorkspaceStore;
  readonly review: WorkspaceReviewPort;
  readonly generation: WorkspaceGeneration;
  readonly generationKey: string;
  readonly subject: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly inputId: string;
  };
  readonly requireGrant: WorkspaceAccessCoordinator["requireGrant"];
  readonly assertReads: (
    executions: readonly ToolExecutionRecord[],
  ) => Promise<ReadonlySet<string>>;
  readonly assertAuthority: () => Promise<void>;
}) {
  async function read(offset = 0): Promise<JsonValue> {
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new Error("retained operation offset is invalid");
    await options.assertAuthority();
    const { sessionId } = options.subject;
    const history = await options.storage.readSessionHistory(sessionId);
    if (history.revisions.length === 0) return { operations: [], currentState: "not_checked" };
    const messages = await options.storage.listSessionMessages({
      sessionId,
      includeSuperseded: true,
    });
    const sources = messages.filter((message) =>
      history.revisions.some(
        (revision) =>
          message.sequence >= revision.fromSequence && message.sequence <= revision.throughSequence,
      ),
    );
    const calls = sources
      .flatMap((source) =>
        source.content.flatMap((call) => (call.type === "tool_call" ? [{ source, call }] : [])),
      )
      .reverse();
    const page = calls.slice(offset, offset + PAGE_SIZE);
    const entries = await Promise.all(
      page.map(async ({ source, call }) => {
        const execution = await options.storage.getToolExecutionByCall({
          turnId: source.turnId,
          sourceMessageId: source.id,
          toolCallId: call.toolCallId,
        });
        if (
          source.sessionId !== sessionId ||
          (execution !== null &&
            (execution.sessionId !== sessionId ||
              execution.turnId !== source.turnId ||
              execution.sourceMessageId !== source.id ||
              execution.toolCallId !== call.toolCallId ||
              execution.toolName !== call.toolName ||
              digest(execution.input) !== digest(call.input)))
        )
          throw new Error("retained operation source does not match");
        if (
          execution?.content !== undefined &&
          execution.contentDigest !== toolResultContentDigest(execution.content)
        )
          throw new Error("retained operation content digest does not match");
        return { source, call, execution };
      }),
    );
    const executions = entries.flatMap((entry) =>
      entry.execution === null ? [] : [entry.execution],
    );
    const admitted = await options.assertReads(executions);
    const input = (await options.storage.listSessionInputs({ sessionId })).find(
      (input) => input.id === options.subject.inputId,
    );
    if (input === undefined || input.sessionId !== sessionId)
      throw new Error("retained operation subject is unavailable");
    const subject = { ...options.subject, principalId: input.principalId };
    const operations: JsonValue[] = [];
    let nextOffset = offset;
    for (const { source, call, execution } of entries) {
      nextOffset++;
      const descriptor = object(execution?.descriptor);
      if (descriptor.risk === "read_only" || descriptor.effectScope === "authorization") continue;
      const notStarted =
        execution !== null &&
        execution.attemptCount === 0 &&
        ["approved", "approval_required", "denied"].includes(execution.state);
      const operation: Record<string, JsonValue> = {
        reference: {
          turnId: source.turnId,
          sourceMessageId: source.id,
          toolCallId: call.toolCallId,
        },
        toolName: call.toolName,
        state: execution?.state ?? "unrecorded",
        effects: notStarted ? "not_started" : "unknown",
        currentState: "not_checked",
        details: "unavailable",
      };
      if (execution !== null && admitted.has(execution.id)) {
        // Review resolves the exact durable changeset and its latest undo/reapply
        // operation, using the original authority owner rather than stale tool output.
        const changes = await options.review.listChanges({
          sessionId,
          toolCalls: [
            {
              key: "retained",
              turnId: source.turnId,
              sourceMessageId: source.id,
              toolCallId: call.toolCallId,
              toolName: call.toolName,
            },
          ],
        });
        const visible: JsonValue[] = [];
        let remainingFiles = 8;
        for (const change of changes
          .flatMap((entry) => entry.changes)
          .filter((change) => change.changeKind !== "observed")) {
          if (!change.available) continue;
          const ref = decodeChangeRef(change.changeRef, sessionId);
          if (
            ref.turnId !== source.turnId ||
            ref.sourceMessageId !== source.id ||
            ref.toolCallId !== call.toolCallId
          )
            throw new Error("retained changeset source does not match");
          const record = await options.workspaceStore.getWorkspaceChangeSet({
            changeSetId: ref.changeSetId,
          });
          if (
            record === null ||
            record.id !== ref.changeSetId ||
            record.principalId !== execution.principalId
          )
            throw new Error("retained changeset is unavailable");
          const { rootId } = workspaceIdentity(record.workspaceId);
          const files: JsonValue[] = [];
          for (const file of change.files) {
            if (remainingFiles === 0) break;
            if (
              !record.changeSet.changes.some(
                (candidate) => candidate.path === file.path && candidate.kind === file.kind,
              )
            )
              throw new Error("retained changeset target does not match");
            const original = object(execution.input);
            const targets = Array.isArray(original.changes)
              ? original.changes.map(object)
              : [original];
            let target: JsonValue | undefined;
            for (const candidate of targets) {
              if (candidate.path !== undefined && candidate.path !== file.path) continue;
              if (
                candidate.rootId === rootId &&
                options.generation.roots.some((entry) => entry.root.id === rootId)
              )
                target = { rootId, path: file.path };
              if (typeof candidate.grantId === "string") {
                try {
                  const root = await options.requireGrant(subject, candidate.grantId, ["read"]);
                  if (root.id === rootId) target = { grantId: candidate.grantId, path: file.path };
                } catch {
                  /* Old turn-only/revoked grants do not authorize this turn. */
                }
              }
            }
            if (target !== undefined) {
              files.push({ target, kind: file.kind });
              remainingFiles--;
            }
          }
          if (files.length > 0)
            visible.push({
              status: change.status,
              files,
              totalFileCount: change.totalFileCount,
              currentState: "not_checked",
            });
        }
        if (visible.length > 0) {
          operation.changes = visible;
          operation.effects = "recorded_file_changes";
          operation.details = "available";
        }
      }
      if (Buffer.byteLength(JSON.stringify([...operations, operation])) > MAX_BYTES) {
        if (operations.length > 0) {
          nextOffset--;
          break;
        }
        delete operation.changes;
        operation.details = "omitted_due_to_size";
        operation.effects = "unknown";
      }
      operations.push(operation);
    }
    // Revocation during projection removes details; no old paths/results escape.
    const stillAdmitted = await options.assertReads(executions);
    for (const operation of operations) {
      const row = object(operation),
        ref = object(row.reference);
      const execution = executions.find(
        (entry) =>
          entry.sourceMessageId === ref.sourceMessageId && entry.toolCallId === ref.toolCallId,
      );
      if (execution !== undefined && !stillAdmitted.has(execution.id)) {
        delete row.changes;
        row.details = "unavailable";
        if (row.effects === "recorded_file_changes") row.effects = "unknown";
      }
    }
    await options.assertAuthority();
    return json({
      revisionId: history.revisions.at(-1)!.id,
      operations,
      currentState: "not_checked",
      ...(nextOffset < calls.length ? { nextOffset } : {}),
    });
  }
  const tool: ToolDefinition = {
    name: "workspace_review_retained_operations",
    description:
      "Read captured operations from replaced conversation, including file targets and latest undo/reapply status. Read-only; does not execute, restore or inspect current files. Follow nextOffset for more records. Verify current state before new mutations; unknown command/external effects require reconciliation.",
    inputSchema: {
      type: "object",
      properties: { offset: { type: "integer", minimum: 0 } },
      additionalProperties: false,
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.assistant.workspace.retained-operations",
      implementationRevision: "1",
      configuration: { generationKey: options.generationKey },
    }),
    risk: "read_only",
    idempotent: true,
    concurrency: "parallel_safe",
    resultMode: "immediate",
    presentCall: () => ({ action: "review", summary: "Review previous operations" }),
    async invoke(invocation) {
      if (
        invocation.sessionId !== options.subject.sessionId ||
        invocation.turnId !== options.subject.turnId ||
        invocation.inputId !== options.subject.inputId
      )
        throw new Error("retained operation subject mismatch");
      const offset = object(invocation.input).offset ?? 0;
      if (typeof offset !== "number") throw new Error("retained operation offset is invalid");
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: jsonToolResultContent(await read(offset)),
      };
    },
  };
  return {
    tool,
    async context(sessionId: string): Promise<readonly MessagePart[]> {
      if (sessionId !== options.subject.sessionId)
        throw new Error("retained operation Session mismatch");
      const history = await options.storage.readSessionHistory(sessionId);
      if (history.revisions.length === 0) return [];
      return [
        {
          type: "text",
          id: "retained_workspace_operations",
          text: `${instructions}\n${JSON.stringify(await read())}`,
        },
      ];
    },
  };
}

function object(value: unknown): Record<string, JsonValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : {};
}
