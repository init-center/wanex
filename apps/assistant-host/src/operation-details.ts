import type { CoreStore } from "@wanex/storage";
import type { ToolExecutionRecord } from "@wanex/protocol";
import { isOperationDetailReadModel, parseOperationDetailRequest, type OperationDetailPort, type OperationDetailBlock, type WorkspaceReviewPort } from "@wanex/assistant";
import { digest } from "./workspace/store.js";
import { bounded, projectCapturedDetail, record } from "./operation-detail-projection.js";
import { projectOperationDetailMessages } from "./operation-presentation.js";

export function createOperationDetailPort(options: {
  readonly storage: CoreStore;
  readonly workspaceReview?: WorkspaceReviewPort;
  readonly assertWorkspaceRead?: (execution: ToolExecutionRecord) => Promise<void>;
}): OperationDetailPort {
  return {
    async readDetail(input) {
      const request = parseOperationDetailRequest(input);
      const ref = decode(request.detailRef);
      if (ref.sessionId !== request.sessionId) throw unavailable();
      try {
        const execution = await options.storage.getToolExecutionByCall(ref);
        if (execution === null || execution.sessionId !== request.sessionId || execution.turnId !== ref.turnId || execution.sourceMessageId !== ref.sourceMessageId || execution.toolCallId !== ref.toolCallId || execution.toolName !== ref.toolName) throw unavailable();
        const turn = await options.storage.getSessionTurn(execution.turnId);
        if (turn === null || turn.sessionId !== request.sessionId) throw unavailable();
        const descriptor = record(execution.descriptor);
        const binding = record(descriptor.runtimeBinding);
        const implementation = typeof binding.implementationId === "string" ? binding.implementationId : "";
        const fileEvidence = implementation.startsWith("wanex.assistant.workspace.") || implementation.startsWith("wanex.workspace.tool.");
        const check = async () => {
          if (fileEvidence) {
            if (options.assertWorkspaceRead === undefined) throw unavailable();
            await options.assertWorkspaceRead(execution);
          }
        };
        await check();
        const blocks: OperationDetailBlock[] = projectCapturedDetail(execution, implementation);
        if (["workspace_apply_changeset", "workspace_prepare_isolated_changes"].includes(execution.toolName) && options.workspaceReview !== undefined) {
          const entries = await options.workspaceReview.listChanges({ sessionId: request.sessionId, toolCalls: [{ key: "source", turnId: execution.turnId, sourceMessageId: execution.sourceMessageId, toolCallId: execution.toolCallId, toolName: execution.toolName }] });
          const changes = entries.flatMap(entry => entry.changes).filter(change => change.changeKind !== "observed");
          for (const change of changes.slice(0, 4)) {
            if (!change.available) throw unavailable();
            const detail = await options.workspaceReview.readChange({ sessionId: request.sessionId, changeRef: change.changeRef });
            if (!detail.available) throw unavailable();
            const files = detail.files.map(file => ({ path: file.path, kind: file.kind,
              ...Object.fromEntries((["before", "after"] as const).flatMap(side => {
                const preview = file[side];
                if (preview === undefined) return [];
                const text = preview.text === undefined ? undefined : bounded(preview.text, 8192);
                return [[side, { ...(text === undefined ? {} : { text }), truncated: preview.truncated || text !== preview.text }]];
              })) }));
            let block: Extract<OperationDetailBlock, { type: "changes" }> = { type: "changes", change: { status: detail.status, totalFileCount: detail.totalFileCount, files: [] } };
            for (const file of files) {
              const candidate = { ...block, change: { ...block.change, files: [...block.change.files, file] } };
              if (Buffer.byteLength(JSON.stringify([...blocks, candidate])) > 240_000) break;
              block = candidate;
            }
            blocks.push(block);
          }
          if (changes.length > 4) blocks.push({ type: "notice", code: "additional_change_groups" });
        }
        await check();
        const current = await options.storage.getToolExecutionByCall(ref);
        if (current === null || current.updatedAt !== execution.updatedAt || current.state !== execution.state || current.contentDigest !== execution.contentDigest || digest(current.activity ?? null) !== digest(execution.activity ?? null)) throw new Error("Operation evidence changed. Reopen the detail.");
        const blockMessages = projectOperationDetailMessages(blocks, implementation, execution.input);
        const result = { kind: "assistant.operation-detail" as const, detailRef: request.detailRef, revision: `${execution.updatedAt}:${digest([execution.state, execution.contentDigest ?? null, execution.activity ?? null])}`, blocks, ...(blockMessages.length === 0 ? {} : { blockMessages }) };
        if (!isOperationDetailReadModel(result)) throw unavailable();
        return result;
      } catch {
        // Native paths, grant identities and raw tool errors stay in the Host.
        throw unavailable();
      }
    },
  };
}

function decode(value: string): { sessionId: string; turnId: string; sourceMessageId: string; toolCallId: string; toolName: string } {
  try {
    const decoded = Buffer.from(value, "base64url");
    if (decoded.toString("base64url") !== value) throw unavailable();
    const ref = JSON.parse(decoded.toString("utf8")) as Record<string, unknown>;
    const keys = ["sessionId", "turnId", "sourceMessageId", "toolCallId", "toolName"];
    if (Object.keys(ref).length !== keys.length || !keys.every(key => typeof ref[key] === "string" && ref[key].length > 0 && ref[key].length <= 512 && !/[\p{Cc}]/u.test(ref[key]))) throw unavailable();
    return ref as ReturnType<typeof decode>;
  } catch { throw unavailable(); }
}
function unavailable(): Error { return new Error("Operation details are unavailable or access has changed."); }
