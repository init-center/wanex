import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { SecretResolver, StaticSecretProvider } from "@wanex/runtime/secrets";
import { WanexRuntimeHost } from "@wanex/runtime/host"
import { writeModelEndpoint } from "@wanex/runtime/provider"
import {
  createStorageTestStore,
  type StorageTestStore
} from "@wanex/storage/testing"
import {
  PlanWorkflow,
  type PlanWorkflowRuntimePort
} from "../src/workflows/plan/index.js"
import { captureConversationPlan, proposedPlanText } from "../src/workflows/plan/conversation.js";
import { createPlanProgressTool, projectPlanStepProgress } from "../src/workflows/plan/progress.js";
import { readExecutionPlan, readTranscriptPlans } from "../src/workflows/plan/read-model.js";
import { AllowAllToolsPolicy, ToolRegistry } from "@wanex/runtime/tools";
import { projectWanexAppSessionTranscriptReadModel } from "../src/read-model.js";
import { appTestModelEndpoint } from "./model-endpoint-fixture.js"

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`
)
const generatedPlan = JSON.stringify({
  title: "Runtime plan",
  summary: "Review before execution",
  steps: [
    { id: "step_1", title: "Inspect" },
    { id: "step_2", title: "Implement", detail: "Use the App workflow" }
  ]
})

const tempDirs: string[] = []
const clients: StorageTestStore[] = []
const hosts: WanexRuntimeHost[] = []
const workflows: PlanWorkflow[] = []

afterEach(async () => {
  vi.unstubAllGlobals();
  while (workflows.length > 0) {
    workflows.pop()?.dispose()
  }
  while (hosts.length > 0) {
    await hosts.pop()?.dispose()
  }
  while (clients.length > 0) {
    await clients.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe("@wanex/app-plan-workflow", () => {
  it("persists actual step reports through restart and never equates turn success with all steps done", async () => {
    const text = "<proposed_plan>\n# Composer\n\n1. Inspect\n   Read the state.\n2. Verify\n</proposed_plan>";
    const { workflow, storage, host, storeDir } = await createRuntime(text, true);
    const sessionId = "ses_progress";
    await createSourceSession(storage, sessionId); await conversationEndpoint(storage, text);
    const source = await host.submitUserTurn({ sessionId, modelEndpointId: "conversation", content: [{ type: "text", text: "Plan the change" }], origin: { kind: "interactive", metadata: { conversationMode: "plan" } } });
    await host.runOnce();
    const proposal = await captureConversationPlan(storage, sessionId, source.turnId);
    expect(proposal.steps).toEqual([{ id: "step_1", title: "Inspect", detail: "Read the state." }, { id: "step_2", title: "Verify" }]);
    await workflow.approveProposal({ proposalId: proposal.id, expectedRevision: 1, actorId: "user", idempotencyKey: "approve" });
    const execution = await workflow.executeProposal({ proposalId: proposal.id, expectedRevision: 2, modelEndpointId: "conversation", idempotencyKey: "execute" });
    const replies = ["running", "completed"].map((state, index) => ({ choices: [{ delta: { tool_calls: [{ index: 0, id: `progress_${index}`, type: "function", function: { name: "report_plan_progress", arguments: JSON.stringify({ steps: [{ id: "step_1", state }] }) } }] }, finish_reason: "tool_calls" }] }));
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      const chunk = replies[calls++] ?? { choices: [{ delta: { content: "Inspection finished; verification remains." }, finish_reason: "stop" }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    }));
    await host.runOnce();
    const turn = (await storage.getSessionTurn(execution.submission.turn.id))!;
    expect(turn.state, JSON.stringify(turn.error)).toBe("succeeded"); expect(calls).toBe(3);
    const queue = await storage.readSessionTurnQueue({ sessionId, lookupTurnId: turn.id });
    const plan = (await readExecutionPlan(storage, queue.lookup!.input, turn))!;
    expect(plan).toMatchObject({ ready: false, executionState: "succeeded", progressComplete: true, content: { steps: [{ state: "completed" }, { state: "pending" }] } });
    const canonical = (await storage.getPlanProposal({ proposalId: proposal.id }))!;
    const reports = await storage.listToolExecutions({ turnId: turn.id });
    const messages = await storage.listSessionMessages({ sessionId, turnIds: [turn.id] });
    expect(reports).toHaveLength(2);
    const corrupt = reports.map(report => ({ ...report, contentDigest: "0".repeat(64) }));
    expect(projectPlanStepProgress(canonical, turn, corrupt, messages).every(step => step.state === "pending")).toBe(true);
    expect(projectPlanStepProgress(canonical, { ...turn, sessionId: "foreign" }, reports, messages).every(step => step.state === "pending")).toBe(true);
    expect(projectPlanStepProgress(canonical, turn, reports.map(report => ({ ...report, state: "running" })), messages).every(step => step.state === "pending")).toBe(true);
    expect(projectPlanStepProgress(canonical, turn, [...reports, ...reports], messages).every(step => step.state === "pending")).toBe(true);
    expect(projectPlanStepProgress(canonical, turn, reports, messages.map(message => ({ ...message, content: message.content.map(part =>
      part.type === "tool_call" ? { ...part, input: { steps: [{ id: "step_2", state: "completed" }] } } : part,
    ) })))).toEqual([{ id: "step_1", state: "pending" }, { id: "step_2", state: "pending" }]);
    expect(projectPlanStepProgress(canonical, { ...turn, executionBinding: { ...turn.executionBinding, toolSnapshot: { tools: [] } } }, reports, messages).every(step => step.state === "pending")).toBe(true);
    await host.dispose(); await storage.dispose(); clients.splice(clients.indexOf(storage), 1);
    const reopened = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir, serviceBin }); clients.push(reopened);
    expect(await readExecutionPlan(reopened, queue.lookup!.input, turn)).toEqual(plan);
    const sourceMessages = await reopened.listSessionMessages({ sessionId, turnIds: [source.turnId] });
    const sourceTurn = (await reopened.getSessionTurn(source.turnId))!;
    const sourceInput = (await reopened.readSessionTurnQueue({ sessionId, lookupTurnId: source.turnId })).lookup!.input;
    const transcript = projectWanexAppSessionTranscriptReadModel(sessionId, { messages: sourceMessages, inputs: [sourceInput], turns: [sourceTurn] });
    const history = await readTranscriptPlans(reopened, transcript.rows, sourceMessages, [sourceInput], [sourceTurn]);
    expect(history.find(row => row.role === "assistant")?.plan).toEqual(plan);
  });
  it("captures completed conversational plans without another Provider call and executes exactly once", async () => {
    const text = "<proposed_plan>\n# Improve the composer\n\nRead the sources, implement the change, and verify it.\n</proposed_plan>";
    const { workflow, storage, host } = await createRuntime(text);
    const sessionId = "ses_conversation_plan";
    await createSourceSession(storage, sessionId);
    await conversationEndpoint(storage, text);
    const source = await host.submitUserTurn({ sessionId, modelEndpointId: "conversation", content: [{ type: "text", text: "Plan the change" }], origin: { kind: "interactive", metadata: { conversationMode: "plan" } } });
    await host.runOnce();
    const proposal = await captureConversationPlan(storage, sessionId, source.turnId);
    expect(proposal).toMatchObject({ revision: 1, state: "open", title: "Improve the composer", summary: "# Improve the composer\n\nRead the sources, implement the change, and verify it.", source: { sessionId, headTurnId: source.turnId } });
    expect(await captureConversationPlan(storage, sessionId, source.turnId)).toEqual(proposal);
    expect(await storage.listProviderInvocations({ turnId: source.turnId })).toHaveLength(1);
    await workflow.approveProposal({ proposalId: proposal.id, expectedRevision: 1, actorId: "user", idempotencyKey: "approve-conversation" });
    const request = { proposalId: proposal.id, expectedRevision: 2, modelEndpointId: "conversation", idempotencyKey: "execute-conversation" };
    const execution = await workflow.executeProposal(request);
    expect((await workflow.executeProposal(request)).submission.turn.id).toBe(execution.submission.turn.id);
    expect(execution.submission.turn.executionBinding).not.toEqual((await storage.getSessionTurn(source.turnId))!.executionBinding);
    expect(execution.submission.turn.state).toBe("queued");
  });

  it.each(["normal", "partial", "stale", "missing-block"] as const)("rejects an ineligible conversation plan: %s", async mode => {
    const { storage, host } = await createRuntime(mode === "missing-block" ? "A discussion, not a final plan" : "<proposed_plan>\n# A plan\nDo the work\n</proposed_plan>");
    const sessionId = `ses_plan_${mode}`;
    await createSourceSession(storage, sessionId);
    await conversationEndpoint(storage, mode === "missing-block" ? "A discussion" : "<proposed_plan>\n# A plan\nDo the work\n</proposed_plan>");
    const source = await host.submitUserTurn({ sessionId, modelEndpointId: "conversation", content: [{ type: "text", text: "Plan" }], origin: { kind: "interactive", metadata: mode === "normal" ? {} : { conversationMode: "plan" } } });
    if (mode !== "partial") await host.runOnce();
    if (mode === "stale") { await host.submitUserTurn({ sessionId, modelEndpointId: "conversation", content: [{ type: "text", text: "Newer work" }] }); await host.runOnce(); }
    await expect(captureConversationPlan(storage, sessionId, source.turnId)).rejects.toThrow("no longer current");
    expect(await storage.listPlanProposals({ sourceSessionId: sessionId })).toEqual([]);
  });

  it("recognizes only one complete plan outside fenced code", () => {
    const parse = (text: string) => proposedPlanText([{ id: "text", type: "text", text }]);
    expect(parse("```xml\n<proposed_plan>\nexample\n</proposed_plan>\n```" )).toBeUndefined();
    expect(parse("<proposed_plan>\nunfinished")).toBeUndefined();
    expect(parse("<proposed_plan>\na\n</proposed_plan>\n<proposed_plan>\nb\n</proposed_plan>")).toBeUndefined();
    expect(parse("<proposed_plan>\n# Plan\n```xml\n<proposed_plan>\nexample\n</proposed_plan>\n```\n</proposed_plan>" )).toContain("example");
  });

  it("generates a durable proposal with exact source and Provider evidence", async () => {
    const { workflow, storage } = await createRuntime()
    await createSourceSession(storage, "ses_plan_generate")

    const proposal = await generateProposal(
      workflow,
      "ses_plan_generate",
      "planp_generate"
    )

    expect(proposal).toMatchObject({
      id: "planp_generate",
      principalId: "agent_plan_runtime",
      revision: 1,
      state: "open",
      title: "Runtime plan",
      source: {
        sessionId: "ses_plan_generate",
        headSequence: 0,
        planningRequest: [
          expect.objectContaining({ type: "text", text: "Plan this work" })
        ]
      },
      generation: {
        endpointId: "direct:fake:fake-model",
        protocolId: "fake",
        providerId: "fake",
        modelId: "fake-model",
        output: [expect.objectContaining({ type: "text", text: generatedPlan })]
      },
      steps: [
        { id: "step_1", title: "Inspect" },
        {
          id: "step_2",
          title: "Implement",
          detail: "Use the App workflow"
        }
      ],
      references: [
        {
          kind: "resource",
          id: "resource_plan_input",
          role: "input"
        }
      ]
    })
    expect(proposal.source.analysisInputDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(proposal.generation.endpointDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(proposal.generation.outputDigest).toMatch(/^[0-9a-f]{64}$/)

    await expect(
      workflow.listProposals({
        sourceSessionId: "ses_plan_generate",
        referenceKind: "resource",
        referenceId: "resource_plan_input",
        state: "open"
      })
    ).resolves.toEqual([expect.objectContaining({ id: proposal.id })])
  })

  it("does not persist malformed generation output", async () => {
    const { workflow, storage } = await createRuntime("not valid JSON")
    await createSourceSession(storage, "ses_plan_malformed")

    await expect(
      generateProposal(workflow, "ses_plan_malformed", "planp_malformed")
    ).rejects.toThrow("plan generation output must be one JSON object")
    await expect(workflow.listProposals()).resolves.toEqual([])
  })

  it("revises with revision CAS and records an explicit human approval", async () => {
    const { workflow, storage } = await createRuntime()
    await createSourceSession(storage, "ses_plan_review")
    const proposal = await generateProposal(
      workflow,
      "ses_plan_review",
      "planp_review"
    )
    const content = {
      title: "Revised runtime plan",
      summary: "Human-reviewed plan",
      steps: [{ id: "step_review", title: "Implement atomically" }],
      references: proposal.references
    }

    const revised = await workflow.reviseProposal({
      proposalId: proposal.id,
      expectedRevision: 1,
      actorId: "reviewer_plan_runtime",
      content,
      reason: "tighten the plan",
      idempotencyKey: "plan-review-revise"
    })
    expect(revised).toMatchObject({
      operation: "revise",
      actor: { kind: "human", id: "reviewer_plan_runtime" },
      fromRevision: 1,
      toRevision: 2,
      fromState: "open",
      toState: "open"
    })

    await expect(
      workflow.reviseProposal({
        proposalId: proposal.id,
        expectedRevision: 1,
        actorId: "reviewer_plan_runtime",
        content,
        idempotencyKey: "plan-review-stale"
      })
    ).rejects.toThrow("plan proposal revision changed")

    const approved = await workflow.approveProposal({
      proposalId: proposal.id,
      expectedRevision: 2,
      actorId: "reviewer_plan_runtime",
      reason: "approved",
      idempotencyKey: "plan-review-approve"
    })
    expect(approved).toMatchObject({
      operation: "approve",
      actor: { kind: "human", id: "reviewer_plan_runtime" },
      fromRevision: 2,
      toRevision: 3,
      fromState: "open",
      toState: "approved"
    })

    const history = await workflow.getHistory(proposal.id)
    expect(history?.view.proposal).toMatchObject({
      revision: 3,
      state: "approved",
      title: "Revised runtime plan"
    })
    expect(history?.operations.map((operation) => operation.operation)).toEqual([
      "revise",
      "approve"
    ])
  })

  it("atomically binds approved execution and projects canonical records", async () => {
    const { workflow, storage, host } = await createRuntime()
    await createSourceSession(storage, "ses_plan_execute")
    await writeModelEndpoint(storage, appTestModelEndpoint({
      endpointId: "execution-endpoint",
      providerId: "execution-provider",
      modelId: "execution-model"
    }))
    const proposal = await generateProposal(
      workflow,
      "ses_plan_execute",
      "planp_execute"
    )
    await workflow.approveProposal({
      proposalId: proposal.id,
      expectedRevision: 1,
      actorId: "reviewer_plan_runtime",
      idempotencyKey: "plan-execute-approve"
    })

    const request = {
      proposalId: proposal.id,
      expectedRevision: 2,
      modelEndpointId: "execution-endpoint",
      idempotencyKey: "plan-execute-admit",
      maxSteps: 7
    }
    const executed = await workflow.executeProposal(request)
    expect(executed).toMatchObject({
      proposal: {
        id: proposal.id,
        revision: 2,
        state: "approved",
        execution: {
          inputId: expect.any(String),
          turnId: expect.any(String),
          jobId: expect.any(String)
        }
      },
      submission: {
        turn: {
          state: "queued",
          maxSteps: 7,
          executionBinding: {
            modelEndpoint: {
              endpointId: "execution-endpoint",
              connection: { providerId: "execution-provider" },
              model: { id: "execution-model" }
            }
          }
        },
        job: { state: "ready" }
      }
    })
    expect(executed.proposal.generation.endpointId).toBe(
      "direct:fake:fake-model"
    )

    const duplicate = await workflow.executeProposal(request)
    expect(duplicate.proposal.execution).toEqual(executed.proposal.execution)
    expect(duplicate.submission.turn.id).toBe(executed.submission.turn.id)
    expect(duplicate.submission.job.id).toBe(executed.submission.job.id)
    await expect(
      workflow.executeProposal({
        ...request,
        idempotencyKey: "plan-execute-conflict"
      })
    ).rejects.toThrow("plan proposal already has an execution binding")

    await host.runOnce()
    const view = await workflow.getProposal(proposal.id)
    expect(view?.execution).toMatchObject({
      input: {
        id: executed.submission.admission.inputId,
        origin: { kind: "plan", sourceRef: proposal.id },
        status: "completed"
      },
      turn: {
        id: executed.submission.turn.id,
        jobId: executed.submission.job.id,
        state: "succeeded"
      },
      job: { id: executed.submission.job.id, state: "succeeded" }
    })
    expect(view?.proposal.state).toBe("approved")
  })

  it("keeps reject and withdraw terminal without execution state", async () => {
    const { workflow, storage } = await createRuntime()
    await createSourceSession(storage, "ses_plan_terminal")
    const rejected = await generateProposal(
      workflow,
      "ses_plan_terminal",
      "planp_reject"
    )
    const withdrawn = await generateProposal(
      workflow,
      "ses_plan_terminal",
      "planp_withdraw"
    )

    await expect(
      workflow.rejectProposal({
        proposalId: rejected.id,
        expectedRevision: 1,
        actorId: "reviewer_plan_runtime",
        reason: "not safe",
        idempotencyKey: "plan-reject"
      })
    ).resolves.toMatchObject({ toState: "rejected", toRevision: 2 })
    await expect(
      workflow.withdrawProposal({
        proposalId: withdrawn.id,
        expectedRevision: 1,
        actorId: "reviewer_plan_runtime",
        reason: "superseded",
        idempotencyKey: "plan-withdraw"
      })
    ).resolves.toMatchObject({ toState: "withdrawn", toRevision: 2 })

    await expect(
      workflow.executeProposal({
        proposalId: rejected.id,
        expectedRevision: 2,
        idempotencyKey: "plan-reject-execute"
      })
    ).rejects.toThrow("plan proposal is not approved")
    const withdrawnView = await workflow.getProposal(withdrawn.id)
    expect(withdrawnView?.proposal.state).toBe("withdrawn")
    expect(withdrawnView?.proposal.execution).toBeUndefined()
  })

  it("aborts active generation on disposal and rejects later operations", async () => {
    const { host, storage } = await createRuntime()
    await createSourceSession(storage, "ses_plan_dispose")
    let notifyStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve
    })
    const delayedRuntime: PlanWorkflowRuntimePort = {
      async runEphemeralQuery(request) {
        notifyStarted?.()
        return await new Promise<never>((_resolve, reject) => {
          const abort = (): void => reject(new DOMException("aborted", "AbortError"))
          if (request.signal?.aborted === true) {
            abort()
          } else {
            request.signal?.addEventListener("abort", abort, { once: true })
          }
        })
      },
      prepareUserTurn: (request) => host.prepareUserTurn(request),
      wake: () => host.wake()
    }
    const workflow = trackWorkflow(
      new PlanWorkflow({
        storage,
        runtime: delayedRuntime,
        principalId: "agent_plan_runtime"
      })
    )
    const generating = generateProposal(
      workflow,
      "ses_plan_dispose",
      "planp_dispose"
    )
    await started

    workflow.dispose()

    await expect(generating).rejects.toThrow(/aborted/i)
    await expect(storage.listPlanProposals({})).resolves.toEqual([])
    await expect(workflow.getProposal("planp_dispose")).rejects.toThrow(
      "plan workflow is disposed"
    )
  })
})

async function createRuntime(responseText = generatedPlan, progress = false): Promise<{
  storeDir: string
  readonly storage: StorageTestStore
  readonly host: WanexRuntimeHost
  readonly workflow: PlanWorkflow
}> {
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-plan-proposal-"))
  tempDirs.push(storeDir)
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir,
    serviceBin
  })
  clients.push(storage)
  const host = new WanexRuntimeHost({
    storage,
    workerCount: 1,
    secretResolver: new SecretResolver([new StaticSecretProvider({ values: { "static://conversation-test": "local-test-key" } })]),
    fakeResponseText: responseText,
    ...(progress ? { resolveAgentContext: async (request: import("@wanex/runtime/execution").ResolveSessionTurnAgentContextRequest) => {
      if (request.origin?.kind !== "plan" || !request.origin.sourceRef) return undefined;
      const proposal = (await storage.getPlanProposal({ proposalId: request.origin.sourceRef }))!;
      const tools = new ToolRegistry(); tools.register(createPlanProgressTool({ storage, proposal, sessionId: request.sessionId, inputId: request.inputId, turnId: request.turnId }));
      return { context: { tools, toolPermissionPolicy: new AllowAllToolsPolicy() } };
    } } : {}),
  })
  hosts.push(host)
  const workflow = trackWorkflow(
    new PlanWorkflow({
      storage,
      runtime: host,
      principalId: "agent_plan_runtime"
    })
  )
  return { storage, host, workflow, storeDir }
}

async function createSourceSession(
  storage: StorageTestStore,
  id: string
): Promise<void> {
  await storage.createSession({ id, kind: "agent", title: "Plan source" })
}

async function generateProposal(
  workflow: PlanWorkflow,
  sessionId: string,
  id: string
) {
  return await workflow.generateProposal({
    id,
    sessionId,
    planningRequest: [
      { id: `part_${id}_request`, type: "text", text: "Plan this work" }
    ],
    references: [
      { kind: "resource", id: "resource_plan_input", role: "input" }
    ],
    idempotencyKey: `generate:${id}`
  })
}

function trackWorkflow(workflow: PlanWorkflow): PlanWorkflow {
  workflows.push(workflow)
  return workflow
}

async function conversationEndpoint(storage: StorageTestStore, text: string): Promise<void> {
  const chunks = [ { choices: [{ delta: { content: text }, finish_reason: null }] }, { choices: [{ delta: {}, finish_reason: "stop" }] } ];
  vi.stubGlobal("fetch", vi.fn(async () => new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } })));
  await writeModelEndpoint(storage, appTestModelEndpoint({ endpointId: "conversation", providerId: "test", protocolId: "openai-chat-completions", modelId: "local-test", baseUrl: "http://127.0.0.1:1/v1", secretRef: "static://conversation-test" }));
}
