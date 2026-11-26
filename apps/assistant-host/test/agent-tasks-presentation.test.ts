import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vite-plus/test";
import type { CoreStore } from "@wanex/storage";
import type { DelegationStore } from "@wanex/storage/delegation";
import { createConversationTasks } from "../src/agent-tasks/presentation.js";

describe("Phase 2085: child task presentation access, stepCount & usage projection", () => {
  it("projects isolation access mode, invocation stepCount, and aggregated token usage in read() and readDetail()", async () => {
    const parentSessionId = "ses_parent";
    const parentTurnId = "turn_parent";
    const toolCallId = "call_1";
    const idempotencyKey = "idem_1";
    const graphId = `dgraph_agent_${createHash("sha256")
      .update(JSON.stringify([parentSessionId, parentTurnId, toolCallId, idempotencyKey]))
      .digest("hex")}`;
    const nodeId = "node_child_1";
    const expectedTaskId = createHash("sha256").update(nodeId).digest("hex");

    const storage = {
      listToolExecutions: vi.fn(async (req: { sessionId: string; turnId?: string }) => {
        if (req.sessionId === parentSessionId) {
          return [
            {
              id: "exec_parent_delegate",
              sessionId: parentSessionId,
              turnId: parentTurnId,
              toolCallId,
              toolName: "agent_delegate",
              idempotencyKey,
              state: "running",
            },
          ];
        }
        return [
          {
            id: "exec_child_tool_1",
            sessionId: "ses_child_1",
            turnId: "turn_child_1",
            toolCallId: "child_call_1",
            toolName: "workspace_read_text",
            state: "succeeded",
            activity: { call: { summary: "Read src/index.ts" } },
            content: [{ type: "text", text: "export const ok = true;" }],
          },
        ];
      }),
      getSessionTurn: vi.fn(async () => ({
        id: "turn_child_1",
        sessionId: "ses_child_1",
        primaryInputId: "in_child_1",
        jobId: "job_child_1",
        state: "running",
        createdAt: 10_000,
      })),
      listProviderInvocations: vi.fn(async () => [
        {
          id: "inv_1",
          responseCheckpoint: { usage: { inputTokens: 800, outputTokens: 150 } },
        },
        {
          id: "inv_2",
          responseCheckpoint: { usage: { inputTokens: 1_200, outputTokens: 250 } },
        },
      ]),
      listSessionMessages: vi.fn(async () => [
        { id: "m1", role: "user", createdAt: 10_001, content: [{ type: "text", text: "Audit routing" }] },
        {
          id: "m2",
          role: "assistant",
          createdAt: 10_500,
          content: [
            { type: "tool_call", toolCallId: "child_call_1", toolName: "workspace_read_text", input: { path: "src/index.ts" } },
            { type: "text", text: "Inspecting routing table now." },
          ],
        },
      ]),
    } as unknown as CoreStore;

    const graphs = {
      getDelegationGraph: vi.fn(async () => ({
        id: graphId,
        metadata: {
          kind: "agent_tasks",
          parentSessionId,
          parentTurnId,
          toolExecutionId: "exec_parent_delegate",
        },
      })),
      listDelegationGraphNodes: vi.fn(async () => [
        {
          id: nodeId,
          schedulerJobId: "job_child_1",
          metadata: { ordinal: 0 },
          payload: {
            id: nodeId,
            name: "Audit Router",
            session_id: "ses_child_1",
            input_id: "in_child_1",
            turn_id: "turn_child_1",
            job_id: "job_child_1",
            access: "isolated_workspace",
          },
        },
      ]),
    } as unknown as DelegationStore;

    const port = createConversationTasks(storage, graphs);
    const rows = await port.read({ sessionId: parentSessionId, turnId: parentTurnId });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: expectedTaskId,
      name: "Audit Router",
      state: "running",
      access: "isolated_workspace",
      stepCount: 2,
      usage: { inputTokens: 2_000, outputTokens: 400, totalTokens: 2_400 },
      canCancel: true,
    });

    const detail = await port.readDetail!({ sessionId: parentSessionId, taskId: expectedTaskId });
    expect(detail).toMatchObject({
      kind: "assistant.child-task.detail",
      id: expectedTaskId,
      access: "isolated_workspace",
      stepCount: 2,
      usage: { inputTokens: 2_000, outputTokens: 400, totalTokens: 2_400 },
      prompt: "Audit routing",
    });
  });
});
