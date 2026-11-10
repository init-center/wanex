import { expect, it, vi } from "vite-plus/test";
import { ToolRegistry, createToolRuntimeBinding, type ToolDefinition, type ToolPermissionDecision, type ToolPermissionRequest } from "@wanex/runtime/tools";
import { planningPolicy, planningTools } from "../src/context/planning.js";

function tool(name: string, risk: ToolDefinition["risk"]): ToolDefinition {
  return { name, risk, description: name, inputSchema: { type: "object" }, idempotent: true, concurrency: risk === "mutating" ? "exclusive" : "parallel_safe", resultMode: "immediate",
    runtimeBinding: createToolRuntimeBinding({ implementationId: `test.${name}`, implementationRevision: "1" }),
    invoke: async () => { throw new Error("not invoked by authorization"); } };
}
function request(descriptor: ToolDefinition): ToolPermissionRequest {
  return { descriptor, principalId: "user", sessionId: "session", inputId: "input", turnId: "turn", attemptId: "attempt",
    call: { id: "call", type: "tool_call", toolCallId: "call", toolName: descriptor.name, input: {} } };
}
it("filters planning tools without mutating the original registry", () => {
  const registry = new ToolRegistry();
  for (const entry of [tool("workspace_read_file", "read_only"), tool("workspace_search", "read_only"), tool("workspace_apply_changeset", "mutating"), tool("mcp_remote_write", "external"), tool("workspace_request_access", "read_only"), tool("agent_delegate", "read_only"), tool("workspace_run_command", "read_only")]) registry.register(entry);
  const plan = planningTools(registry);
  expect(plan.list().map(entry => entry.name)).toEqual(["workspace_read_file", "workspace_search"]);
  expect(registry.list()).toHaveLength(7);
  expect(planningTools(undefined).list()).toEqual([]);
});
it("retains original authorization and frozen policy evidence, and fails closed without it", async () => {
  const authorize = vi.fn(async (): Promise<ToolPermissionDecision> => ({ status: "deny", reason: "revoked" }));
  const base = { snapshot: () => createToolRuntimeBinding({ implementationId: "test.base", implementationRevision: "3", configuration: { grant: "existing" } }), authorize };
  const policy = planningPolicy(base);
  const read = request(tool("workspace_read_file", "read_only"));
  expect(await policy.authorize(read)).toEqual({ status: "deny", reason: "revoked" });
  expect(authorize).toHaveBeenCalledExactlyOnceWith(read);
  for (const entry of [tool("write", "mutating"), tool("remote", "external"), tool("agent_delegate", "read_only"), tool("workspace_request_access", "read_only"), tool("workspace_run_command", "read_only")]) expect(await policy.authorize(request(entry))).toEqual({ status: "deny", reason: "plan_mode_read_only" });
  expect(authorize).toHaveBeenCalledTimes(1);
  expect(policy.snapshot()).toEqual(planningPolicy(base).snapshot());
  expect(policy.snapshot()).not.toEqual(base.snapshot());
  expect(await planningPolicy(undefined).authorize(read)).toEqual({ status: "deny", reason: "plan_mode_requires_host_authority" });
  authorize.mockResolvedValueOnce({ status: "allow", reason: "existing grant" });
  expect(await policy.authorize(read)).toEqual({ status: "allow", reason: "existing grant" });
  authorize.mockResolvedValueOnce({ status: "approval_required", reason: "additional grant", presentation: { summary: "More access" } });
  expect(await policy.authorize(read)).toEqual({ status: "deny", reason: "plan_mode_existing_authority_only" });
});
