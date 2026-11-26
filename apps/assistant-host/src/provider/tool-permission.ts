import { memoryWriteToolName } from "../assistants/conversation-memory-write.js";
import { buildScheduleApprovalPresentation, MANAGE_SCHEDULE_TOOL } from "../schedule/tool.js";
import {
  createToolRuntimeBinding,
  type ToolPermissionDecision,
  type ToolPermissionPolicy,
  type ToolPermissionRequest,
} from "@wanex/runtime/tools";

export class LocalToolPermissionPolicy implements ToolPermissionPolicy {
  snapshot() {
    return createToolRuntimeBinding({
      implementationId: "wanex.assistant-host.tool-policy",
      implementationRevision: "7",
      configuration: {
        readOnly: "allow",
        workspaceChanges: "allow_exact_builtin_contract",
        imageGenerate: "allow_exact_builtin_contract",
        imageAnalyze: "allow_exact_builtin_contract",
        teamDelegate: "allow_exact_builtin_contract",
        memoryProposal: "allow_exact_builtin_contract",
        scheduleManage: "approval_required_exact_builtin_contract",
        other: "deny",
      },
    });
  }

  async authorize(request: ToolPermissionRequest): Promise<ToolPermissionDecision> {
    if (request.descriptor.risk === "read_only") {
      return {
        status: "allow",
        reason: "assistant_local_read_only_tool",
      };
    }
    if (
      [memoryWriteToolName, "team_propose_memory", "propose_user_memory"].includes(request.descriptor.name) &&
      request.descriptor.risk === "mutating" &&
      request.descriptor.idempotent &&
      request.descriptor.concurrency === "exclusive" &&
      request.descriptor.resultMode === "immediate"
    )
      return { status: "allow", reason: "assistant_local_memory_candidate" };
    if (
      request.descriptor.risk === "mutating" &&
      request.descriptor.idempotent === false &&
      request.descriptor.concurrency === "exclusive" &&
      request.descriptor.resultMode === "immediate" &&
      request.descriptor.name === "workspace_apply_changeset"
    ) {
      return {
        status: "allow",
        reason: "assistant_local_workspace_changeset_tool",
      };
    }
    if (
      request.descriptor.name === "workspace_stop_preview" &&
      request.descriptor.risk === "mutating" &&
      request.descriptor.idempotent === true &&
      request.descriptor.concurrency === "exclusive" &&
      request.descriptor.resultMode === "immediate"
    ) {
      return {
        status: "allow",
        reason: "assistant_local_workspace_preview_tool",
      };
    }
    if (
      request.descriptor.name === "workspace_exec" &&
      request.descriptor.risk === "external" &&
      request.descriptor.idempotent === false &&
      request.descriptor.concurrency === "exclusive" &&
      request.descriptor.resultMode === "immediate"
    ) {
      return {
        status: "allow",
        reason: "assistant_local_workspace_command_tool",
      };
    }
    if (
      request.descriptor.risk === "mutating" &&
      request.descriptor.idempotent === false &&
      request.descriptor.concurrency === "exclusive" &&
      request.descriptor.resultMode === "immediate" &&
      (request.descriptor.name === "workspace_undo_changeset" ||
        request.descriptor.name === "workspace_reapply_changeset" ||
        request.descriptor.name === "workspace_prepare_isolated_changes")
    ) {
      return {
        status: "allow",
        reason: "assistant_local_workspace_changeset_tool",
      };
    }
    if (
      request.descriptor.name === "image_generate" &&
      request.descriptor.risk === "external" &&
      request.descriptor.idempotent === true &&
      request.descriptor.concurrency === "exclusive" &&
      request.descriptor.resultMode === "deferred" &&
      request.descriptor.requiredCapabilities?.some(
        (capability) =>
          capability.operation === "image.generate" &&
          capability.inputModalities.includes("text") &&
          capability.outputModalities.includes("image"),
      ) === true
    ) {
      return {
        status: "allow",
        reason: "assistant_local_image_generation_tool",
      };
    }
    // Registered only while the person has chosen an image-understanding
    // endpoint, and limited to images already in the conversation.
    if (
      request.descriptor.name === "image_analyze" &&
      request.descriptor.risk === "external" &&
      request.descriptor.idempotent === true &&
      request.descriptor.concurrency === "parallel_safe" &&
      request.descriptor.resultMode === "immediate"
    ) {
      return {
        status: "allow",
        reason: "assistant_local_image_analyze_tool",
      };
    }
    if (
      request.descriptor.name === "team_delegate" &&
      request.descriptor.risk === "external" &&
      request.descriptor.idempotent &&
      request.descriptor.concurrency === "exclusive" &&
      request.descriptor.resultMode === "deferred"
    ) {
      return { status: "allow", reason: "assistant_team_delegation" };
    }
    if (
      request.descriptor.name === MANAGE_SCHEDULE_TOOL &&
      request.descriptor.risk === "mutating" &&
      request.descriptor.idempotent === true &&
      request.descriptor.concurrency === "exclusive" &&
      request.descriptor.resultMode === "immediate"
    ) {
      return {
        status: "approval_required",
        reason: "assistant_local_schedule_mutation",
        presentation: buildScheduleApprovalPresentation(request.call.input),
      };
    }
    return {
      status: "deny",
      reason: "assistant_local_tool_not_allowed",
    };
  }
}
