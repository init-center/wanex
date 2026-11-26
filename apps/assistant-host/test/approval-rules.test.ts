import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import type { ToolDescriptor, ToolPermissionPolicy, ToolPermissionRequest } from "@wanex/runtime/tools";
import { createToolRuntimeBinding } from "@wanex/runtime/tools";
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing";
import {
  clearSessionApprovalRules,
  deriveCommandPrefixRule,
  matchSessionApprovalRule,
  readSessionApprovalRules,
  recordSessionApprovalRule,
  sessionApprovalPolicy,
} from "../src/provider/approval-rules.js";

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
);
const tempDirs: string[] = [];
const stores: StorageTestStore[] = [];

afterEach(async () => {
  while (stores.length > 0) await stores.pop()?.dispose();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  }
});

async function createStore() {
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-approval-rules-"));
  tempDirs.push(storeDir);
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "oneshot",
    storeDir,
    serviceBin,
  });
  stores.push(storage);
  return storage;
}

function makeRequest(
  sessionId: string,
  name: string,
  input: Record<string, unknown> = {},
): ToolPermissionRequest {
  const descriptor: ToolDescriptor = {
    name,
    description: name,
    inputSchema: { type: "object" },
    risk: name === "workspace_exec" ? "external" : "mutating",
    idempotent: name !== "workspace_exec",
    concurrency: "exclusive",
    resultMode: "immediate",
  };
  return {
    principalId: "p",
    sessionId,
    inputId: "in_1",
    turnId: "turn_1",
    attemptId: "att_1",
    call: {
      id: "part_1",
      type: "tool_call",
      toolCallId: "call_1",
      toolName: name,
      input: input as never,
    },
    descriptor,
  };
}

describe("Phase 2054: Session approval rules (execpolicy & tool rules)", () => {
  it("derives safe structured argv prefixes and rejects shell/eval interpreters", () => {
    expect(deriveCommandPrefixRule({ program: "git", args: ["status", "--short"] })).toEqual({
      program: "git",
      argsPrefix: ["status"],
    });
    expect(deriveCommandPrefixRule({ program: "pnpm", args: ["test", "--filter", "x"] })).toEqual({
      program: "pnpm",
      argsPrefix: ["test"],
    });
    expect(deriveCommandPrefixRule({ program: "ls", args: ["-la"] })).toEqual({
      program: "ls",
      argsPrefix: [],
    });
    // Unsafe shells & eval flags are strictly rejected
    expect(deriveCommandPrefixRule({ program: "bash", args: ["-c", "rm -rf /"] })).toBeUndefined();
    expect(deriveCommandPrefixRule({ program: "sh", args: ["script.sh"] })).toBeUndefined();
    expect(deriveCommandPrefixRule({ program: "node", args: ["-e", "process.exit(1)"] })).toBeUndefined();
    expect(deriveCommandPrefixRule({ program: "python3", args: ["-c", "print(1)"] })).toBeUndefined();
    expect(deriveCommandPrefixRule({ program: "node", args: ["index.js"] })).toBeUndefined();
  });

  it("matches structured command prefixes strictly and never matches workspace_request_access", () => {
    const rules = [
      { id: "r1", kind: "command_prefix" as const, program: "git", argsPrefix: ["status"], createdAt: 1 },
      { id: "r2", kind: "tool" as const, toolName: "manage_schedule", createdAt: 2 },
    ];
    expect(matchSessionApprovalRule(rules, makeRequest("s1", "workspace_exec", { program: "git", args: ["status", "-s"] }))?.id).toBe("r1");
    expect(matchSessionApprovalRule(rules, makeRequest("s1", "workspace_exec", { program: "git", args: ["push", "--force"] }))).toBeUndefined();
    expect(matchSessionApprovalRule(rules, makeRequest("s1", "workspace_exec", { program: "git", args: ["status", "-c", "evil"] }))).toBeUndefined();
    expect(matchSessionApprovalRule(rules, makeRequest("s1", "manage_schedule", { operation: "create" }))?.id).toBe("r2");
    expect(matchSessionApprovalRule(rules, makeRequest("s1", "workspace_request_access", {}))).toBeUndefined();
  });

  it("persists session rules in SQLite, authorizes matching approval_required calls with authorizationRef, isolates sessions, and never overrides deny", async () => {
    const storage = await createStore();
    const basePolicy: ToolPermissionPolicy = {
      snapshot: () =>
        createToolRuntimeBinding({
          implementationId: "test.policy",
          implementationRevision: "1",
          configuration: {},
        }),
      async authorize(request) {
        if (request.descriptor.name === "forbidden_tool") {
          return { status: "deny", reason: "always_denied" };
        }
        return {
          status: "approval_required",
          reason: "needs_approval",
          presentation: { summary: "Needs approval" },
        };
      },
    };

    const policy = sessionApprovalPolicy(basePolicy, storage);
    expect(policy.snapshot()).toEqual(basePolicy.snapshot());

    // Store a durable tool rule and command_prefix rule for session A
    const fakeStorage = {
      ...storage,
      getToolExecution: async (id: string) => {
        if (id === "exec_sched") {
          return {
            id,
            sessionId: "ses_A",
            state: "approval_required",
            approvalRevision: 1,
            toolName: "manage_schedule",
            input: { operation: "create" },
          } as never;
        }
        if (id === "exec_git") {
          return {
            id,
            sessionId: "ses_A",
            state: "approval_required",
            approvalRevision: 2,
            toolName: "workspace_exec",
            input: { program: "git", args: ["diff", "HEAD"] },
          } as never;
        }
        return null;
      },
    } as unknown as typeof storage;

    const toolRule = await recordSessionApprovalRule(fakeStorage, {
      sessionId: "ses_A",
      executionId: "exec_sched",
      expectedApprovalRevision: 1,
      rule: "session_tool",
      now: () => 1_000,
    });
    const cmdRule = await recordSessionApprovalRule(fakeStorage, {
      sessionId: "ses_A",
      executionId: "exec_git",
      expectedApprovalRevision: 2,
      rule: "session_command_prefix",
      now: () => 2_000,
    });
    expect(await readSessionApprovalRules(storage, "ses_A")).toHaveLength(2);

    // Matching calls in ses_A are allowed with exact authorizationRef
    await expect(policy.authorize(makeRequest("ses_A", "manage_schedule", { operation: "update" }))).resolves.toEqual({
      status: "allow",
      reason: "session_approval_rule",
      authorizationRef: `approval_rule:${toolRule.id}`,
    });
    await expect(policy.authorize(makeRequest("ses_A", "workspace_exec", { program: "git", args: ["diff", "--stat"] }))).resolves.toEqual({
      status: "allow",
      reason: "session_approval_rule",
      authorizationRef: `approval_rule:${cmdRule.id}`,
    });

    // Non-matching prefix in ses_A still requires approval
    await expect(policy.authorize(makeRequest("ses_A", "workspace_exec", { program: "git", args: ["reset", "--hard"] }))).resolves.toMatchObject({
      status: "approval_required",
    });

    // Session isolation: ses_B still requires approval
    await expect(policy.authorize(makeRequest("ses_B", "manage_schedule", { operation: "create" }))).resolves.toMatchObject({
      status: "approval_required",
    });

    // Deny is NEVER overridden
    await expect(policy.authorize(makeRequest("ses_A", "forbidden_tool", {}))).resolves.toEqual({
      status: "deny",
      reason: "always_denied",
    });

    // Clearing removes rules cleanly
    await clearSessionApprovalRules(storage, "ses_A");
    expect(await readSessionApprovalRules(storage, "ses_A")).toEqual([]);
    await expect(policy.authorize(makeRequest("ses_A", "manage_schedule", { operation: "create" }))).resolves.toMatchObject({
      status: "approval_required",
    });
  });
});
