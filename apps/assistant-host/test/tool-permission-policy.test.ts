import { describe, expect, it } from "vite-plus/test"
import type { ToolDescriptor, ToolPermissionRequest } from "@wanex/runtime/tools"
import { LocalToolPermissionPolicy } from "../src/index.js"

describe("LocalToolPermissionPolicy", () => {
  const policy = new LocalToolPermissionPolicy()

  it("allows read-only tools and the exact built-in image generation contract", async () => {
    await expect(policy.authorize(permissionRequest({
      ...descriptor("inspect", "read_only")
    }))).resolves.toMatchObject({ status: "allow" })
    await expect(policy.authorize(permissionRequest({
      ...descriptor("image_generate", "external"),
      idempotent: true,
      concurrency: "exclusive",
      resultMode: "deferred",
      requiredCapabilities: [{
        operation: "image.generate",
        inputModalities: ["text"],
        outputModalities: ["image"],
        features: []
      }]
    }))).resolves.toEqual({
      status: "allow",
      reason: "assistant_local_image_generation_tool"
    })
  })

  it("allows the exact image analysis contract", async () => {
    await expect(policy.authorize(permissionRequest({
      ...descriptor("image_analyze", "external"),
      idempotent: true,
      concurrency: "parallel_safe",
      resultMode: "immediate"
    }))).resolves.toEqual({ status: "allow", reason: "assistant_local_image_analyze_tool" })
    await expect(policy.authorize(permissionRequest({
      ...descriptor("image_analyze", "external"),
      idempotent: true,
      resultMode: "deferred"
    }))).resolves.toMatchObject({ status: "deny" })
  })

  it("allows only the durable workspace mutation contracts", async () => {
    for (const name of ["workspace_apply_changeset", "workspace_undo_changeset", "workspace_reapply_changeset", "workspace_prepare_isolated_changes"]) {
      await expect(policy.authorize(permissionRequest({
        ...descriptor(name, "mutating"),
        idempotent: false,
        concurrency: "exclusive",
        resultMode: "immediate"
      }))).resolves.toEqual({
        status: "allow",
        reason: "assistant_local_workspace_changeset_tool"
      })
    }
    await expect(policy.authorize(permissionRequest({
      ...descriptor("workspace_stop_preview", "mutating"),
      idempotent: true
    }))).resolves.toEqual({
      status: "allow",
      reason: "assistant_local_workspace_preview_tool"
    })
    await expect(policy.authorize(permissionRequest(
      descriptor("workspace_exec", "external")
    ))).resolves.toEqual({
      status: "allow",
      reason: "assistant_local_workspace_command_tool"
    })
  })

  it("denies other effects and lookalike image tools", async () => {
    for (const override of [{ concurrency: "parallel_safe" as const }, { idempotent: true }, { resultMode: "deferred" as const }]) {
      await expect(policy.authorize(permissionRequest({
        ...descriptor("workspace_prepare_isolated_changes", "mutating"),
        ...override
      }))).resolves.toMatchObject({ status: "deny" })
    }
    await expect(policy.authorize(permissionRequest(
      descriptor("shell_exec", "mutating")
    ))).resolves.toMatchObject({ status: "deny" })
    await expect(policy.authorize(permissionRequest(
      descriptor("workspace_stop_preview", "mutating")
    ))).resolves.toMatchObject({ status: "deny" })
    await expect(policy.authorize(permissionRequest({
      ...descriptor("image_generate", "external"),
      resultMode: "immediate"
    }))).resolves.toMatchObject({ status: "deny" })
  })

  it("requires explicit approval for manage_schedule with structured details and denies lookalikes", async () => {
    const decision = await policy.authorize({
      ...permissionRequest({
        ...descriptor("manage_schedule", "mutating"),
        idempotent: true,
        concurrency: "exclusive",
        resultMode: "immediate",
      }),
      call: {
        id: "part-call",
        type: "tool_call",
        toolCallId: "call_sched",
        toolName: "manage_schedule",
        input: {
          operation: "create",
          title: "Daily Digest",
          prompt: "Summarize overnight activity",
          trigger: { kind: "cron", expression: "0 9 * * *", timeZone: "Asia/Shanghai" },
          assistantId: "asst_briefing",
        },
      },
    })
    expect(decision).toEqual({
      status: "approval_required",
      reason: "assistant_local_schedule_mutation",
      presentation: {
        summary: "Create a scheduled task",
        details: [
          { label: "Title", value: "Daily Digest" },
          { label: "Schedule", value: "cron 0 9 * * * (Asia/Shanghai)" },
          { label: "Assistant", value: "asst_briefing" },
          { label: "Prompt", value: "Summarize overnight activity" },
        ],
      },
    })
    await expect(policy.authorize(permissionRequest({
      ...descriptor("manage_schedule", "mutating"),
      idempotent: false,
    }))).resolves.toMatchObject({ status: "deny" })
  })
})

function descriptor(name: string, risk: ToolDescriptor["risk"]): ToolDescriptor {
  return {
    name,
    description: name,
    inputSchema: { type: "object" },
    risk,
    idempotent: false,
    concurrency: "exclusive",
    resultMode: "immediate"
  }
}

function permissionRequest(descriptor: ToolDescriptor): ToolPermissionRequest {
  return {
    principalId: "principal",
    sessionId: "session",
    inputId: "input",
    turnId: "turn",
    attemptId: "attempt",
    call: {
      id: "part-call",
      type: "tool_call",
      toolCallId: "call",
      toolName: descriptor.name,
      input: {}
    },
    descriptor
  }
}
