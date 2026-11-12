import { expect, it, vi } from "vite-plus/test";
import type { SessionTurnExecutionBinding } from "@wanex/protocol";
import {
  createAgentDelegateTool,
  parseAgentTasks,
  type PrepareAgentTaskRequest,
} from "../src/tools/agent-tasks.js";
import { unavailableToolResources } from "./tool-invocation-fixture.js";
const binding = { completion: { maxOutputTokens: 8000 } } as SessionTurnExecutionBinding;
const invocation = {
  principalId: "p",
  sessionId: "s",
  inputId: "i",
  turnId: "t",
  attemptId: "a",
  toolCallId: "call",
  toolName: "agent_delegate",
  idempotencyKey: "stable",
  input: { tasks: [{ name: "Review", task: "Find risks", context: "explicit-source-only" }] },
  resources: unavailableToolResources,
};
it("rejects ambiguous/unbounded handoffs before acquiring child contexts", async () => {
  for (const input of [
    { tasks: [] },
    { tasks: Array(3).fill({ name: "n", task: "x" }) },
    { tasks: [{ name: "n", task: "x", authority: "all" }] },
    { tasks: [{ name: "n\n", task: "x" }] },
    { tasks: [{ name: "n", task: "中".repeat(12000) }] },
  ])
    expect(() => parseAgentTasks(input)).toThrow();
  const prepare = vi.fn();
  const tool = createAgentDelegateTool({ binding, prepare });
  await expect(tool.invoke({ ...invocation, input: { tasks: [] } })).rejects.toThrow();
  expect(prepare).not.toHaveBeenCalled();
});
it("freezes explicit isolated child identities and preserves explicit inherited output, committing only on durable handoff", async () => {
  const context = { commit: vi.fn(), rollback: vi.fn() };
  const prepare = vi.fn(async (_request: PrepareAgentTaskRequest) => ({ binding, context }));
  const tool = createAgentDelegateTool({ binding, prepare });
  const first = await tool.invoke(invocation),
    replay = await tool.invoke(invocation);
  expect(first.outcome).toBe("deferred");
  if (first.outcome !== "deferred" || replay.outcome !== "deferred")
    throw new Error("missing handoff");
  expect(first.operation).toEqual(replay.operation);
  expect(prepare.mock.calls[0]?.[0]).toMatchObject({
    maxOutputTokens: 8000,
    inheritedContextBinding: binding,
    origin: { kind: "agent", sourceRef: "t" },
  });
  expect(JSON.stringify(prepare.mock.calls[0]?.[0])).toContain("explicit-source-only");
  expect(context.commit).not.toHaveBeenCalled();
  first.settlement?.commit();
  expect(context.commit).toHaveBeenCalledTimes(1);
});
it("rolls back every prepared child when a sibling preparation fails", async () => {
  const context = { commit: vi.fn(), rollback: vi.fn() };
  const prepare = vi
    .fn()
    .mockResolvedValueOnce({ binding, context })
    .mockRejectedValueOnce(new Error("revoked parent generation"));
  const tool = createAgentDelegateTool({ binding, prepare });
  await expect(
    tool.invoke({
      ...invocation,
      input: {
        tasks: [
          { name: "one", task: "one" },
          { name: "two", task: "two" },
        ],
      },
    }),
  ).rejects.toThrow("revoked parent generation");
  expect(context.rollback).toHaveBeenCalledTimes(1);
  expect(context.commit).not.toHaveBeenCalled();
});

it("requires an available isolated capability before preparing an explicit change task", async () => {
  const context = { commit: vi.fn(), rollback: vi.fn() };
  const prepare = vi.fn(async (_request: PrepareAgentTaskRequest) => ({ binding, context }));
  const input = { tasks: [{ name: "Change", task: "Fix the issue", access: "isolated" }] } as const;
  await expect(createAgentDelegateTool({ binding, prepare }).invoke({ ...invocation, input })).rejects.toThrow("unavailable");
  expect(prepare).not.toHaveBeenCalled();
  const result = await createAgentDelegateTool({ binding, prepare, allowIsolated: true }).invoke({ ...invocation, input });
  expect(result.outcome).toBe("deferred");
  if (result.outcome !== "deferred" || result.operation.kind !== "agent_tasks") throw new Error("missing tasks");
  expect(result.operation.tasks[0]?.access).toBe("isolated");
  expect(prepare.mock.calls[0]?.[0].origin.metadata?.agentTaskAccess).toBe("isolated");
  expect(prepare.mock.calls[0]?.[0].content[0]?.text).toContain("never claim the original workspace was modified");
  expect(() => parseAgentTasks({ tasks: [{ name: "x", task: "x", access: "writable" }] })).toThrow();
});
