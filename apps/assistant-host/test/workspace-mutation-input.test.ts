import { expect, it, vi } from "vite-plus/test";
import type { ToolInvocation } from "@wanex/runtime/tools";
import { createWorkspaceMutationTools, type WorkspaceMutationToolOptions } from "../src/workspace/mutation-tools.js";

function fixture(effects: readonly string[] = ["read", "write", "create", "remove"]) {
  const bind = vi.fn(async () => { throw new Error("unexpected filesystem binding"); });
  const getWorkspaceChangeSet = vi.fn(async () => { throw new Error("unexpected changeset read"); });
  const requireGrant = vi.fn(async () => { throw new Error("unexpected grant lookup"); });
  const assertAuthority = vi.fn(async () => {});
  const options = { generationKey: "generation", generation: { roots: [{ root: { id: "root", effects } }] }, environment: { bind }, workspaceStore: { getWorkspaceChangeSet }, accessCoordinator: { requireGrant }, assertAuthority } as unknown as WorkspaceMutationToolOptions;
  return { tools: createWorkspaceMutationTools(options), bind, getWorkspaceChangeSet, requireGrant, assertAuthority };
}
const invocation = (input: ToolInvocation["input"]): ToolInvocation => ({ principalId: "principal", sessionId: "session", inputId: "input", turnId: "turn", attemptId: "attempt", toolCallId: "call", toolName: "test", idempotencyKey: "effect-key", resources: {} as ToolInvocation["resources"], input });

it.each(["workspace_apply_changeset", "workspace_undo_changeset", "workspace_reapply_changeset"])("publishes exclusive directory selection in %s's schema", name => {
  const tool = fixture().tools.find(tool => tool.name === name)!;
  const schema = name === "workspace_apply_changeset" ? (tool.inputSchema.properties as { changes: { items: unknown } }).changes.items : tool.inputSchema;
  expect(schema).toMatchObject({ oneOf: [{ required: ["rootId"] }, { required: ["grantId"] }] });
  expect(tool.description).toContain("exactly one of rootId or grantId");
});
it.each([{}, { rootId: "root", grantId: "grant" }])("rejects invalid target %j before any filesystem or grant work", async target => {
  const f = fixture();
  for (const tool of f.tools) {
    const input = tool.name === "workspace_apply_changeset" ? { changes: [{ ...target, path: "note.txt", kind: "create", targetText: "MUST_NOT_WRITE" }] } : { ...target, changeSetId: "change" };
    expect(await tool.invoke(invocation(input))).toEqual({ outcome: "failed", toolCallId: "call", content: [{ type: "json", value: { code: "workspace_target_directory_invalid", effects: "none", message: expect.stringContaining("This call did not modify files.") } }] });
  }
  expect(f.assertAuthority).toHaveBeenCalledTimes(f.tools.length);
  expect(f.bind).not.toHaveBeenCalled();
  expect(f.getWorkspaceChangeSet).not.toHaveBeenCalled();
  expect(f.requireGrant).not.toHaveBeenCalled();
});
it.each(["create", "update", "delete"])("rejects incomplete atomic-save access before binding a helper for %s", async kind => {
  const f = fixture(["read", "write", "create"]);
  const tool = f.tools.find(tool => tool.name === "workspace_apply_changeset")!;
  // A delete without remove is rejected by its operation check; create/update
  // must also be rejected before temporary artifacts can be created.
  const operation = tool.invoke(invocation({ changes: [{ rootId: "root", path: "note.md", kind, baseText: "old", targetText: "new" }] }));
  if (kind === "delete") await expect(operation).rejects.toThrow("does not allow delete");
  else expect(await operation).toMatchObject({ outcome: "failed", content: [{ value: { code: "workspace_edit_access_required", effects: "none", requiredEffects: ["read", "write", "create", "remove"] } }] });
  expect(f.bind).not.toHaveBeenCalled();
});
it("rejects a later invalid change before committing any earlier valid change", async () => {
  const f = fixture(), tool = f.tools.find(tool => tool.name === "workspace_apply_changeset")!;
  const result = await tool.invoke(invocation({ changes: [{ rootId: "root", path: "first.txt", kind: "create", targetText: "NO" }, { path: "second.txt", kind: "create", targetText: "NO" }] }));
  expect(result).toMatchObject({ outcome: "failed", content: [{ type: "json", value: { effects: "none" } }] });
  expect(f.bind).not.toHaveBeenCalled();
});
it("keeps authority rejection ahead of validation and never fabricates no-effect evidence", async () => {
  const f = fixture(); f.assertAuthority.mockRejectedValue(new Error("revoked"));
  for (const tool of f.tools) await expect(tool.invoke(invocation({}))).rejects.toThrow("revoked");
  expect(f.bind).not.toHaveBeenCalled();
});
