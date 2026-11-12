import { createServer, type Server } from "node:http"
import { appendFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { AllowAllToolsPolicy, createToolRuntimeBinding, ToolRegistry } from "@wanex/runtime/tools"
import { describe, expect, it } from "vite-plus/test"
import { SecretResolver, StaticSecretProvider } from "@wanex/runtime/secrets"
import {
  createStorageTestStore,
  createTestTurnExecutionBinding
} from "@wanex/storage/testing"
import { createWanexApp } from "../src/internal-index.js"
import { createStoreDir, serviceBin } from "./helpers.js"
import { appTestModelEndpoint } from "./model-endpoint-fixture.js"

const secretRef = "static://app-goal-provider"
const secretResolver = new SecretResolver([
  new StaticSecretProvider({ values: { [secretRef]: "goal-test-key" } })
])

describe("@wanex/app Goal commands", () => {
  it("blocks an exhausted output limit without verifying partial work as success and resumes from history", async () => {
    const storeDir = await createStoreDir();
    let calls = 0, verifierCalls = 0, finish = false;
    const server = createServer(async (request, response) => {
      const body = await readJsonRequest(request);
      const verifier = JSON.stringify(body).includes("WANEX_GOAL_VERIFIER_V1");
      if (verifier) verifierCalls++; else calls++;
      const content = verifier ? JSON.stringify({ disposition: "succeeded", result: "passed", reason: "Done" }) : finish ? "The goal is complete" : `Partial work ${calls}`;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: verifier || finish ? "stop" : "length" }] })}\n\ndata: [DONE]\n\n`);
    });
    const baseUrl = await listen(server);
    const app = await createGoalApp(storeDir, baseUrl, "goal-provider", "goal-model");
    const storage = createGoalStorage(storeDir);
    try {
      await storage.createSession({ id: "ses_output_goal", kind: "agent" });
      await app.commands.startGoal({ id: "goal_output", sessionId: "ses_output_goal", objective: "Finish the document",
        successCriteria: ["Document is finished"], stopPolicy: { maxAttempts: 3, maxConsecutiveBlockedAttempts: 1 }, idempotencyKey: "output-goal" });
      const blocked = await eventually(async () => { const goal = await app.commands.readGoal({ objectiveId: "goal_output" }); expect(goal?.objective.state).toBe("blocked"); return goal!; });
      expect(calls).toBe(3); expect(verifierCalls).toBe(0);
      expect(blocked.verifications.map(value => value.result)).toEqual(["blocked"]);
      finish = true;
      await app.commands.resumeGoal({ objectiveId: "goal_output", expectedRevision: blocked.objective.revision, idempotencyKey: "resume-output-goal" });
      const completed = await eventually(async () => { const goal = await app.commands.readGoal({ objectiveId: "goal_output" }); expect(goal?.objective.state).toBe("succeeded"); return goal!; });
      expect(completed.attempts).toHaveLength(2);
      expect(calls).toBe(4); expect(verifierCalls).toBe(1);
    } finally { await app.dispose(); await storage.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  });

  it("continues after failed verification and freezes the current Provider per attempt", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenScriptedGoalProvider({
      verifierDecisions: [
        { disposition: "continue", result: "failed", reason: "more work remains" },
        { disposition: "succeeded", result: "passed", reason: "goal is complete" }
      ],
      holdFirstVerifier: true
    })
    const app = await createGoalApp(storeDir, provider.baseUrl, "goal-provider-a", "model-a")
    const storage = createGoalStorage(storeDir)
    const goalEvents: Array<
      Parameters<Parameters<typeof app.events.subscribeGoalEvents>[0]>[0]
    > = []
    const unsubscribe = app.events.subscribeGoalEvents((event) => {
      goalEvents.push(event)
    })

    try {
      await storage.createSession({
        id: "ses_app_goal_provider_switch",
        title: "Goal Provider switch",
        kind: "agent"
      })
      const started = await app.commands.startGoal({
        id: "objective_app_goal_provider_switch",
        sessionId: "ses_app_goal_provider_switch",
        objective: "Complete the bounded implementation",
        boundaries: ["Keep the public contract stable"],
        constraints: ["Use the existing runtime host"],
        successCriteria: ["The implementation is complete and verified"],
        stopPolicy: {
          maxAttempts: 2,
          maxConsecutiveBlockedAttempts: 1
        },
        idempotencyKey: "app-goal-provider-switch"
      })
      expect(started.objective).toMatchObject({
        state: "active",
        activeAttemptId: expect.any(String),
        revision: 2
      })

      await withTimeout(
        provider.firstVerifierStarted,
        5_000,
        "first Goal verifier did not start"
      )
      await app.commands.upsertModelEndpoint({
        modelEndpoint: goalModelEndpoint(
          "goal-provider-b",
          "model-b",
          provider.baseUrl
        ),
        makeActive: true
      })
      provider.releaseFirstVerifier()

      const completed = await eventually(async () => {
        const goal = await app.commands.readGoal({
          objectiveId: "objective_app_goal_provider_switch"
        })
        expect(goal?.objective.state).toBe("succeeded")
        return goal!
      })
      expect(completed.attempts).toHaveLength(2)
      expect(completed.reviews.map((review) => review.disposition)).toEqual([
        "continue",
        "succeeded"
      ])
      expect(completed.verifications.map((verification) => verification.result)).toEqual([
        "failed",
        "passed"
      ])

      const turns = await storage.listSessionTurns({
        sessionId: "ses_app_goal_provider_switch"
      })
      expect(turns.map((turn) =>
        turn.executionBinding.modelEndpoint.endpointId
      )).toEqual([
        "goal-provider-a",
        "goal-provider-b"
      ])
      expect(provider.requests.map((request) => [request.kind, request.model])).toEqual([
        ["execution", "model-a"],
        ["verifier", "model-a"],
        ["execution", "model-b"],
        ["verifier", "model-b"]
      ])
      expect(goalEvents.map((event) => event.cause)).toEqual([
        "created",
        "attempt_admitted",
        "attempt_reviewed",
        "attempt_admitted",
        "attempt_reviewed"
      ])
      expect(goalEvents.at(-1)).toMatchObject({
        kind: "wanex-app.goal.invalidated",
        objectiveId: completed.objective.id,
        sessionId: completed.objective.sessionId
      })
    } finally {
      unsubscribe()
      provider.releaseFirstVerifier()
      await storage.dispose()
      await app.dispose()
      await closeServer(provider.server)
    }
  })

  it("retries verification without another execution and parks the exact result across restart", async () => {
    const storeDir = await createStoreDir()
    const effects = join(storeDir, "effects.txt")
    const tools = new ToolRegistry()
    tools.register({ name: "write_once", description: "Append fixture result", inputSchema: { type: "object" }, risk: "mutating", idempotent: false,
      concurrency: "exclusive", resultMode: "immediate", runtimeBinding: createToolRuntimeBinding({ implementationId: "wanex.test.goal-write", implementationRevision: "1" }),
      async invoke(request) {
        await appendFile(effects, "written\n")
        return { outcome: "succeeded", toolCallId: request.toolCallId, content: [{ type: "text", text: "The file was written" }] }
      },
    })
    const runtimeContext = { tools, toolPermissionPolicy: new AllowAllToolsPolicy() }
    const provider = await listenScriptedGoalProvider({
      writeTool: true,
      verifierDecisions: ["not-json", "still-not-json", {
        disposition: "succeeded", result: "passed", reason: "existing result is complete"
      }]
    })
    let app = await createGoalApp(storeDir, provider.baseUrl, "goal-provider", "goal-model", runtimeContext)
    const storage = createGoalStorage(storeDir)
    try {
      await storage.createSession({ id: "ses_verification_retry", title: "Verification retry", kind: "agent" })
      await app.commands.startGoal({
        id: "objective_verification_retry", sessionId: "ses_verification_retry",
        objective: "Write once, verify independently", successCriteria: ["The result is complete"],
        stopPolicy: { maxAttempts: 3, maxConsecutiveBlockedAttempts: 1 },
        idempotencyKey: "verification-retry"
      })
      const paused = await eventually(async () => {
        const goal = await app.commands.readGoal({ objectiveId: "objective_verification_retry" })
        expect(goal?.objective.state).toBe("paused")
        return goal!
      })
      expect(paused.objective.reason.code).toBe("verification_inconclusive")
      expect(paused.objective.activeAttemptId).toBe(paused.attempts[0]?.id)
      expect(paused.attempts).toHaveLength(1)
      expect(paused.reviews).toEqual([])
      expect(provider.requests.map(request => request.kind)).toEqual(["execution", "execution", "verifier", "verifier"])
      await app.dispose()
      app = await createGoalApp(storeDir, provider.baseUrl, "goal-provider", "goal-model", runtimeContext)
      const restored = await app.commands.readGoal({ objectiveId: paused.objective.id })
      expect(restored?.objective).toEqual(paused.objective)
      expect(provider.requests).toHaveLength(4)
      await app.commands.resumeGoal({
        objectiveId: paused.objective.id, expectedRevision: paused.objective.revision,
        idempotencyKey: "retry-verification-explicitly"
      })
      const completed = await eventually(async () => {
        const value = await app.commands.readGoal({ objectiveId: paused.objective.id })
        expect(value?.objective.state).toBe("succeeded")
        return value!
      })
      expect(completed.attempts).toHaveLength(1)
      expect(provider.requests.map(request => request.kind)).toEqual(["execution", "execution", "verifier", "verifier", "verifier"])
      expect(JSON.stringify(completed)).not.toContain("not-json")
      expect(await readFile(effects, "utf8")).toBe("written\n")
      const attempt = completed.attempts[0]!
      const operation = await app.commands.readConversationOperation({ sessionId: completed.objective.sessionId,
        turnId: attempt.turnId, inputId: attempt.inputId, jobId: attempt.jobId })
      expect(operation).toMatchObject({ kind: "found", operation: { statistics: {
        turns: 1, steps: 2, providerInvocations: 5, reportedInvocations: 5,
        inputTokens: 500, outputTokens: 100, totalTokens: 600, cacheReadTokens: 400,
      } } })
      const accounted = await storage.queryEvents({ scope: { sessionId: completed.objective.sessionId }, type: "provider.call.accounted" })
      expect(JSON.stringify(accounted)).not.toMatch(/not-json|existing result|WANEX_GOAL_VERIFIER/)

    } finally {
      await app.dispose()
      await storage.dispose()
      await closeServer(provider.server)
    }
  })

  it("recovers a malformed check automatically by checking the same completed attempt", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenScriptedGoalProvider({ verifierDecisions: ["not-json", {
      disposition: "succeeded", result: "passed", reason: "existing result passes"
    }] })
    const app = await createGoalApp(storeDir, provider.baseUrl)
    const storage = createGoalStorage(storeDir)
    try {
      await storage.createSession({ id: "ses_check_only", title: "Check only", kind: "agent" })
      await app.commands.startGoal({
        id: "goal_check_only", sessionId: "ses_check_only", objective: "Complete once",
        successCriteria: ["Complete"], stopPolicy: { maxAttempts: 1, maxConsecutiveBlockedAttempts: 1 },
        idempotencyKey: "goal-check-only"
      })
      const completed = await eventually(async () => {
        const goal = await app.commands.readGoal({ objectiveId: "goal_check_only" })
        expect(goal?.objective.state).toBe("succeeded")
        return goal!
      })
      expect(completed.attempts).toHaveLength(1)
      expect(provider.requests.map(request => request.kind)).toEqual(["execution", "verifier", "verifier"])
    } finally {
      await app.dispose()
      await storage.dispose()
      await closeServer(provider.server)
    }
  })

  it("keeps a selected task thinking level out of its bounded independent verifier", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenScriptedGoalProvider({ verifierDecisions: [{ disposition: "succeeded", result: "passed", reason: "Complete" }] })
    const base = goalModelEndpoint("reasoning", "model", provider.baseUrl)
    const endpoint = { ...base, reasoningOptionId: "high", model: { ...base.model, features: [...base.model.features, "reasoning" as const].filter((value, index, values) => values.indexOf(value) === index),
      reasoning: { kind: "openai-effort" as const, options: [{ id: "high", value: "high" }] } } }
    const app = await createWanexApp({ storage: { kind: "local-system-service", storeDir }, artifacts: { explicitPath: serviceBin }, modelEndpoint: endpoint, secretResolver })
    try {
      const started = await app.commands.startGoal({ sessionId: "reasoning-session", objective: "Complete once", successCriteria: ["Done"], idempotencyKey: "reasoning-goal",
        conversation: { content: [{ type: "text", text: "Complete once" }], modelEndpointId: endpoint.id, reasoningOptionId: "high" } })
      await eventually(async () => expect((await app.commands.readGoal({ objectiveId: started.objective.id }))?.objective.state).toBe("succeeded"))
      expect(provider.requests.map(request => [request.kind, request.reasoning])).toEqual([["execution", "high"], ["verifier", undefined]])
    } finally { await app.dispose(); await closeServer(provider.server) }
  })

  it("parks a lost verification batch at startup without dispatching another task or check", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenScriptedGoalProvider({ verifierDecisions: [] })
    const storage = createGoalStorage(storeDir)
    const endpoint = goalModelEndpoint("recovery", "model", provider.baseUrl)
    await seedSettledGoalAttempt(storage, endpoint)
    const objective = (await storage.listObjectives({ sessionId: "ses_app_goal_startup_recovery" }))[0]!
    const key = `wanex.app.goal-verification.${objective.activeAttemptId}:${objective.revision}`
    await storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: null }], puts: [{ key, value: { attemptId: objective.activeAttemptId!, objectiveRevision: objective.revision } }], deletes: [] })
    const app = await createGoalApp(storeDir, provider.baseUrl, "recovery", "model")
    try {
      const goal = await app.commands.readGoal({ objectiveId: objective.id })
      expect(goal?.objective).toMatchObject({ state: "paused", reason: { code: "verification_inconclusive" }, activeAttemptId: objective.activeAttemptId })
      expect(goal?.attempts).toHaveLength(1)
      expect(provider.requests).toEqual([])
    } finally { await app.dispose(); await storage.dispose(); await closeServer(provider.server) }
  })

  it("reviews a settled unreviewed attempt during startup recovery", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenScriptedGoalProvider({
      verifierDecisions: [
        { disposition: "succeeded", result: "passed", reason: "recovered evidence passes" }
      ]
    })
    const modelEndpoint = goalModelEndpoint(
      "goal-recovery-provider",
      "goal-recovery-model",
      provider.baseUrl
    )
    const storage = createGoalStorage(storeDir)
    await seedSettledGoalAttempt(storage, modelEndpoint)

    const app = await createWanexApp({
      storage: { kind: "local-system-service", storeDir },
      artifacts: { explicitPath: serviceBin },
      modelEndpoint,
      secretResolver
    })
    try {
      const recovered = await app.commands.readGoal({
        objectiveId: "objective_app_goal_startup_recovery"
      })
      expect(recovered).toMatchObject({
        objective: {
          state: "succeeded"
        },
        reviews: [{ disposition: "succeeded" }],
        verifications: [{ result: "passed" }]
      })
      expect(recovered?.objective).not.toHaveProperty("activeAttemptId")
      expect(provider.requests).toEqual([{
        kind: "verifier",
        model: "goal-recovery-model"
      }])
    } finally {
      await app.dispose()
      await storage.dispose()
      await closeServer(provider.server)
    }
  })

  it("cancels a running Goal attempt durably before aborting Provider work", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenBlockingGoalProvider()
    const app = await createGoalApp(storeDir, provider.baseUrl)
    const storage = createGoalStorage(storeDir)

    try {
      await storage.createSession({
        id: "ses_app_goal_cancel",
        title: "Cancel Goal",
        kind: "agent"
      })
      const started = await app.commands.startGoal({
        id: "objective_app_goal_cancel",
        sessionId: "ses_app_goal_cancel",
        objective: "Run until explicitly cancelled",
        successCriteria: ["The work completes"],
        idempotencyKey: "app-goal-cancel"
      })
      await withTimeout(
        provider.requestStarted,
        5_000,
        "running Goal Provider request did not start"
      )
      const cancelled = await app.commands.cancelGoal({
        objectiveId: started.objective.id,
        expectedRevision: started.objective.revision,
        reason: "user stopped Goal Mode",
        idempotencyKey: "app-goal-cancel-request"
      })
      expect(["cancel_requested", "cancelled"]).toContain(cancelled.objective.state)
      await withTimeout(
        provider.responseClosed,
        5_000,
        "Goal Provider request was not aborted"
      )

      const terminal = await eventually(async () => {
        const goal = await app.commands.readGoal({
          objectiveId: started.objective.id
        })
        expect(goal?.objective.state).toBe("cancelled")
        return goal!
      })
      expect(terminal.reviews).toEqual([])
      expect(terminal.verifications).toEqual([])
      const [attempt] = terminal.attempts
      const [turn] = await storage.listSessionTurns({
        sessionId: started.objective.sessionId
      })
      expect(turn).toMatchObject({
        id: attempt?.turnId,
        state: "cancelled",
        cancelReason: "user stopped Goal Mode"
      })
    } finally {
      await storage.dispose()
      await app.dispose()
      await closeServer(provider.server)
    }
  })

  it("parks an active Goal without a Provider and wakes it after Provider setup", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenScriptedGoalProvider({
      verifierDecisions: [
        { disposition: "succeeded", result: "passed", reason: "configured work passes" }
      ]
    })
    const storage = createGoalStorage(storeDir)
    await seedUnadmittedGoal(storage, {
      sessionId: "ses_app_goal_provider_setup",
      objectiveId: "objective_app_goal_provider_setup"
    })
    const app = await createWanexApp({
      storage: { kind: "local-system-service", storeDir },
      artifacts: { explicitPath: serviceBin },
      secretResolver
    })

    try {
      const parked = await app.commands.readGoal({
        objectiveId: "objective_app_goal_provider_setup"
      })
      expect(parked).toMatchObject({
        objective: { state: "active", revision: 1 },
        attempts: []
      })

      await app.commands.upsertModelEndpoint({
        modelEndpoint: goalModelEndpoint(
          "goal-provider-after-setup",
          "goal-model-after-setup",
          provider.baseUrl
        ),
        makeActive: true
      })
      const completed = await eventually(async () => {
        const goal = await app.commands.readGoal({
          objectiveId: "objective_app_goal_provider_setup"
        })
        expect(goal?.objective.state).toBe("succeeded")
        return goal!
      })
      expect(completed.attempts).toHaveLength(1)
      expect(provider.requests.map((request) => request.kind)).toEqual([
        "execution",
        "verifier"
      ])
    } finally {
      await app.dispose()
      await storage.dispose()
      await closeServer(provider.server)
    }
  })

  it("lets already admitted user work finish before admitting Goal work", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenScriptedGoalProvider({
      verifierDecisions: [
        { disposition: "succeeded", result: "passed", reason: "goal work passes" }
      ]
    })
    const app = await createGoalApp(storeDir, provider.baseUrl)
    const storage = createGoalStorage(storeDir)

    try {
      await storage.createSession({
        id: "ses_app_goal_user_priority",
        title: "User work priority",
        kind: "agent"
      })
      await app.stop()
      await app.commands.submitConversationOperation({
        sessionId: "ses_app_goal_user_priority",
        content: [{ type: "text", text: "Finish this user turn first" }],
        idempotencyKey: "app-goal-user-priority-turn"
      })
      const goal = await app.commands.startGoal({
        id: "objective_app_goal_user_priority",
        sessionId: "ses_app_goal_user_priority",
        objective: "Run only after existing user work",
        successCriteria: ["The Goal attempt runs after the user turn"],
        stopPolicy: {
          maxAttempts: 1,
          maxConsecutiveBlockedAttempts: 1
        },
        idempotencyKey: "app-goal-user-priority"
      })
      expect(goal.objective).toMatchObject({ state: "active", revision: 1 })
      expect(goal.attempts).toEqual([])

      app.start()
      const completed = await eventually(async () => {
        const current = await app.commands.readGoal({
          objectiveId: goal.objective.id
        })
        expect(current?.objective.state).toBe("succeeded")
        return current!
      })
      expect(completed.attempts).toHaveLength(1)
      expect(provider.requests.map((request) => request.kind)).toEqual([
        "execution",
        "execution",
        "verifier"
      ])
      const turns = await storage.listSessionTurns({
        sessionId: "ses_app_goal_user_priority"
      })
      expect(turns).toHaveLength(2)
      expect(turns[0]?.primaryInputId).not.toBe(completed.attempts[0]?.inputId)
      expect(turns[1]?.primaryInputId).toBe(completed.attempts[0]?.inputId)
    } finally {
      await storage.dispose()
      await app.dispose()
      await closeServer(provider.server)
    }
  })

  it("parks recovery-required Goal work without verification or replay", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenRecoveryRequiredGoalProvider()
    const app = await createGoalApp(storeDir, provider.baseUrl)
    const storage = createGoalStorage(storeDir)

    try {
      await storage.createSession({
        id: "ses_app_goal_recovery_required",
        title: "Goal recovery required",
        kind: "agent"
      })
      await app.commands.startGoal({
        id: "objective_app_goal_recovery_required",
        sessionId: "ses_app_goal_recovery_required",
        objective: "Do not replay ambiguous partial output",
        successCriteria: ["Explicit recovery resolves partial work"],
        idempotencyKey: "app-goal-recovery-required"
      })

      const parked = await eventually(async () => {
        const goal = await app.commands.readGoal({
          objectiveId: "objective_app_goal_recovery_required"
        })
        expect(goal?.objective.state).toBe("paused")
        return goal!
      })
      expect(parked.objective).toMatchObject({
        activeAttemptId: parked.attempts[0]?.id,
        reason: {
          code: "execution_recovery_required",
          detail: "goal attempt requires explicit execution recovery"
        }
      })
      expect(parked.attempts).toHaveLength(1)
      expect(parked.reviews).toEqual([])
      expect(parked.verifications).toEqual([])
      const [turn] = await storage.listSessionTurns({
        sessionId: "ses_app_goal_recovery_required"
      })
      expect(turn?.state).toBe("recovery_required")
      expect(provider.requestCount).toBe(1)
      // Explicit resumes abandon only the missing Provider response, then admit new work.
      // Repeated pauses have distinct revision keys; no active/paused spin or verifier call.
      for (let count = 2; count <= 3; count++) {
        const current = await app.commands.readGoal({ objectiveId: parked.objective.id })
        await app.commands.resumeGoal({ objectiveId: parked.objective.id, expectedRevision: current!.objective.revision,
          idempotencyKey: `resume-provider-${count}` })
        const next = await eventually(async () => {
          const goal = await app.commands.readGoal({ objectiveId: parked.objective.id })
          expect(goal?.objective.state).toBe("paused")
          expect(goal?.attempts).toHaveLength(count)
          return goal!
        })
        expect(next.objective.reason.code).toBe("execution_recovery_required")
        expect(provider.requestCount).toBe(count)
        expect(next.verifications).toHaveLength(count - 1)
        expect(Object.values(next.executionNotices ?? {})).toEqual(Array(count - 1).fill("provider_response_abandoned"))
        expect(next.verifications.every(value => value.evidence.every(item => item.kind === "runtime_projection"))).toBe(true)
      }
      const recovered = await storage.listSessionTurns({ sessionId: "ses_app_goal_recovery_required" })
      expect(recovered.map(turn => turn.state)).toEqual(["failed", "failed", "recovery_required"])
      expect(recovered[0]?.error).toMatchObject({ code: "provider_response_abandoned" })
    } finally {
      await storage.dispose()
      await app.dispose()
      await closeServer(provider.server)
    }
  })

  it("reviews an in-flight attempt while paused and continues only after resume", async () => {
    const storeDir = await createStoreDir()
    const provider = await listenScriptedGoalProvider({
      verifierDecisions: [
        { disposition: "continue", result: "failed", reason: "stale pre-pause review" },
        { disposition: "continue", result: "failed", reason: "pause after this attempt" },
        { disposition: "succeeded", result: "passed", reason: "resumed work passes" }
      ],
      holdFirstVerifier: true
    })
    const app = await createGoalApp(storeDir, provider.baseUrl)
    const storage = createGoalStorage(storeDir)

    try {
      await storage.createSession({
        id: "ses_app_goal_pause_resume",
        title: "Pause and resume Goal",
        kind: "agent"
      })
      const started = await app.commands.startGoal({
        id: "objective_app_goal_pause_resume",
        sessionId: "ses_app_goal_pause_resume",
        objective: "Pause safely between bounded attempts",
        successCriteria: ["Resumed work passes verification"],
        stopPolicy: {
          maxAttempts: 2,
          maxConsecutiveBlockedAttempts: 1
        },
        idempotencyKey: "app-goal-pause-resume"
      })
      await withTimeout(
        provider.firstVerifierStarted,
        5_000,
        "Goal verifier did not reach the pause boundary"
      )
      const pausing = await app.commands.pauseGoal({
        objectiveId: started.objective.id,
        expectedRevision: started.objective.revision,
        reason: "user paused Goal Mode",
        idempotencyKey: "app-goal-pause"
      })
      expect(pausing.objective).toMatchObject({
        state: "paused",
        activeAttemptId: started.objective.activeAttemptId
      })
      provider.releaseFirstVerifier()

      const paused = await eventually(async () => {
        const goal = await app.commands.readGoal({
          objectiveId: started.objective.id
        })
        expect(goal?.objective.state).toBe("paused")
        expect(goal?.objective).not.toHaveProperty("activeAttemptId")
        expect(goal?.reviews).toHaveLength(1)
        return goal!
      })
      expect(paused.attempts).toHaveLength(1)
      expect(paused.reviews[0]?.disposition).toBe("continue")

      const resumed = await app.commands.resumeGoal({
        objectiveId: paused.objective.id,
        expectedRevision: paused.objective.revision,
        reason: "user resumed Goal Mode",
        idempotencyKey: "app-goal-resume"
      })
      expect(resumed.objective.state).toBe("active")
      const completed = await eventually(async () => {
        const goal = await app.commands.readGoal({
          objectiveId: started.objective.id
        })
        expect(goal?.objective.state).toBe("succeeded")
        return goal!
      })
      expect(completed.attempts.map((attempt) => attempt.trigger)).toEqual([
        "initial",
        "user_resume"
      ])
      expect(completed.reviews).toHaveLength(2)
    } finally {
      provider.releaseFirstVerifier()
      await storage.dispose()
      await app.dispose()
      await closeServer(provider.server)
    }
  })
})

function createGoalApp(
  storeDir: string,
  baseUrl: string,
  endpointId = "goal-provider",
  modelId = "goal-model",
  runtimeContext?: { tools: ToolRegistry; toolPermissionPolicy: AllowAllToolsPolicy }
) {
  return createWanexApp({
    storage: { kind: "local-system-service", storeDir },
    artifacts: { explicitPath: serviceBin },
    modelEndpoint: goalModelEndpoint(endpointId, modelId, baseUrl),
    ...(runtimeContext === undefined ? {} : { runtimeContext }),
    secretResolver
  })
}

function goalModelEndpoint(id: string, modelId: string, baseUrl: string) {
  return appTestModelEndpoint({
    endpointId: id,
    protocolId: "openai-chat-completions",
    providerId: id,
    modelId,
    baseUrl,
    secretRef
  })
}

function createGoalStorage(storeDir: string) {
  return createStorageTestStore({
    kind: "local-system-service",
    mode: "oneshot",
    storeDir,
    serviceBin
  })
}

async function seedSettledGoalAttempt(
  storage: ReturnType<typeof createGoalStorage>,
  modelEndpoint: ReturnType<typeof goalModelEndpoint>
): Promise<void> {
  const session = await storage.createSession({
    id: "ses_app_goal_startup_recovery",
    title: "Goal startup recovery",
    kind: "agent"
  })
  const objective = await storage.createObjective({
    id: "objective_app_goal_startup_recovery",
    sessionId: session.id,
    principalId: "wanex-app-goal",
    objective: "Recover and review settled work",
    successCriteria: [{
      id: "goal_criterion_001",
      description: "Settled work passes independent verification"
    }],
    verificationPolicy: {
      requirements: [{
        id: "goal_completion",
        criterionIds: ["goal_criterion_001"],
        verifierKind: "model",
        verifierRef: "wanex-app-goal-verifier-v1"
      }]
    },
    stopPolicy: {
      maxAttempts: 1,
      maxConsecutiveBlockedAttempts: 1
    },
    idempotencyKey: "app-goal-startup-recovery-create"
  })
  const admitted = await storage.admitObjectiveAttempt({
    objectiveId: objective.id,
    expectedRevision: objective.revision,
    trigger: "initial",
    idempotencyKey: "app-goal-startup-recovery-admit",
    turn: {
      id: "inp_app_goal_startup_recovery",
      turnId: "turn_app_goal_startup_recovery",
      sessionId: session.id,
      principalId: objective.principalId,
      idempotencyKey: "app-goal-startup-recovery-input",
      jobId: "job_app_goal_startup_recovery",
      jobIdempotencyKey: "app-goal-startup-recovery-job",
      content: [{
        id: "part_app_goal_startup_recovery",
        type: "text",
        text: "Perform the recovered Goal attempt"
      }],
      origin: { kind: "objective", sourceRef: objective.id },
      executionBinding: createTestTurnExecutionBinding(modelEndpoint)
    }
  })
  if (admitted.status !== "admitted") {
    throw new Error("startup recovery Goal attempt was not admitted")
  }
  const workerId = "worker_app_goal_startup_recovery"
  const job = await storage.claimJob({
    workerId,
    leaseMs: 60_000,
    kinds: ["session.turn"]
  })
  if (job?.leaseToken === undefined || job.id !== admitted.attempt.jobId) {
    throw new Error("startup recovery Goal job was not claimed")
  }
  const started = await storage.startSessionTurnAttempt({
    sessionId: session.id,
    turnId: admitted.attempt.turnId,
    inputId: admitted.attempt.inputId,
    jobId: admitted.attempt.jobId,
    workerId,
    leaseToken: job.leaseToken
  })
  const invocation = await storage.beginProviderInvocation({
      inputResources: [],
    sessionId: session.id,
    turnId: admitted.attempt.turnId,
    attemptId: started.attempt.id,
    inputId: admitted.attempt.inputId,
    jobId: admitted.attempt.jobId,
    workerId,
    leaseToken: job.leaseToken,
    step: 1,
    invocationNumber: 1,
    requestDigest: "app-goal-startup-recovery-provider-request"
  })
  await storage.settleSessionTurn({
    sessionId: session.id,
    turnId: admitted.attempt.turnId,
    attemptId: started.attempt.id,
    inputId: admitted.attempt.inputId,
    jobId: admitted.attempt.jobId,
    workerId,
    leaseToken: job.leaseToken,
    outcome: "succeeded",
    providerInvocationId: invocation.id,
    assistantMessage: [{
      id: "assistant_app_goal_startup_recovery",
      type: "text",
      text: "Recovered Goal attempt completed"
    }]
  })
}

async function seedUnadmittedGoal(
  storage: ReturnType<typeof createGoalStorage>,
  options: {
    readonly sessionId: string
    readonly objectiveId: string
  }
): Promise<void> {
  await storage.createSession({
    id: options.sessionId,
    title: "Unadmitted Goal",
    kind: "agent"
  })
  await storage.createObjective({
    id: options.objectiveId,
    sessionId: options.sessionId,
    principalId: "wanex-app-goal",
    objective: "Resume after Provider setup",
    successCriteria: [{
      id: "goal_criterion_001",
      description: "Configured Provider completes the work"
    }],
    verificationPolicy: {
      requirements: [{
        id: "goal_completion",
        criterionIds: ["goal_criterion_001"],
        verifierKind: "model",
        verifierRef: "wanex-app-goal-verifier-v1"
      }]
    },
    stopPolicy: {
      maxAttempts: 1,
      maxConsecutiveBlockedAttempts: 1
    },
    idempotencyKey: `create:${options.objectiveId}`
  })
}

interface ScriptedGoalProvider {
  readonly server: Server
  readonly baseUrl: string
  readonly requests: Array<{
    readonly reasoning?: string
    readonly kind: "execution" | "verifier"
    readonly model: string
  }>
  readonly firstVerifierStarted: Promise<void>
  releaseFirstVerifier(): void
}

async function listenScriptedGoalProvider(options: {
  readonly verifierDecisions: readonly (
    | string
    | {
        readonly disposition: string
        readonly result: string
        readonly reason: string
      }
  )[]
  readonly holdFirstVerifier?: boolean
  readonly writeTool?: boolean
}): Promise<ScriptedGoalProvider> {
  const firstVerifierStarted = deferred<void>()
  const firstVerifierRelease = deferred<void>()
  const requests: ScriptedGoalProvider["requests"] = []
  let executionCount = 0
  let verifierCount = 0
  let verifierReleased = false
  const server = createServer(async (request, response) => {
    const body = await readJsonRequest(request)
    const serialized = JSON.stringify(body)
    const model = typeof body.model === "string" ? body.model : "missing-model"
    const kind = serialized.includes("WANEX_GOAL_VERIFIER_V1")
      ? "verifier" as const
      : "execution" as const
    requests.push({ kind, model, ...(typeof body.reasoning_effort === "string" ? { reasoning: body.reasoning_effort } : {}) })
    if (kind === "execution" && options.writeTool && Array.isArray(body.messages) && body.messages.at(-1)?.role === "user") {
      response.writeHead(200, { "content-type": "text/event-stream" })
      response.end(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: `write_${requests.length}`, type: "function", function: { name: "write_once", arguments: "{}" } }] }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 80 } })}\n\ndata: [DONE]\n\n`)
      return
    }
    let content: string
    if (kind === "verifier") {
      if (verifierCount === 0) {
        firstVerifierStarted.resolve(undefined)
        if (options.holdFirstVerifier === true && !verifierReleased) {
          await firstVerifierRelease.promise
        }
      }
      const decision = options.verifierDecisions[verifierCount]
      verifierCount += 1
      content = typeof decision === "string"
        ? decision
        : JSON.stringify(decision ?? {
            disposition: "continue",
            result: "inconclusive",
            reason: "fixture has no verifier decision"
          })
    } else {
      executionCount += 1
      content = `Goal execution ${String(executionCount)} completed`
    }
    writeOpenAIStream(response, content)
  })
  const baseUrl = await listen(server)
  return {
    server,
    baseUrl,
    requests,
    firstVerifierStarted: firstVerifierStarted.promise,
    releaseFirstVerifier() {
      verifierReleased = true
      firstVerifierRelease.resolve(undefined)
    }
  }
}

async function listenBlockingGoalProvider(): Promise<{
  readonly server: Server
  readonly baseUrl: string
  readonly requestStarted: Promise<void>
  readonly responseClosed: Promise<void>
}> {
  const requestStarted = deferred<void>()
  const responseClosed = deferred<void>()
  const server = createServer(async (request, response) => {
    await readJsonRequest(request)
    response.once("close", () => responseClosed.resolve(undefined))
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache"
    })
    response.flushHeaders()
    requestStarted.resolve(undefined)
  })
  return {
    server,
    baseUrl: await listen(server),
    requestStarted: requestStarted.promise,
    responseClosed: responseClosed.promise
  }
}

async function listenRecoveryRequiredGoalProvider(): Promise<{
  readonly server: Server
  readonly baseUrl: string
  readonly requestCount: number
}> {
  let requestCount = 0
  const server = createServer(async (request, response) => {
    await readJsonRequest(request)
    requestCount += 1
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache"
    })
    response.end(`data: ${JSON.stringify({
      choices: [{ delta: { content: "partial Goal output" }, finish_reason: null }]
    })}\n\ndata: [DONE]\n\n`)
  })
  const result = {
    server,
    baseUrl: await listen(server),
    get requestCount() {
      return requestCount
    }
  }
  return result
}

async function readJsonRequest(
  request: import("node:http").IncomingMessage
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>
}

function writeOpenAIStream(
  response: import("node:http").ServerResponse,
  content: string
): void {
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache"
  })
  response.end([
    `data: ${JSON.stringify({
      choices: [{ delta: { content }, finish_reason: null }]
    })}\n\n`,
    `data: ${JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 80 }
    })}\n\n`,
    "data: [DONE]\n\n"
  ].join(""))
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  const address = server.address()
  if (address === null || typeof address === "string") {
    throw new Error("Goal Provider fixture did not expose a TCP address")
  }
  return `http://127.0.0.1:${address.port}/v1`
}

async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections()
  if (!server.listening) return
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) resolve()
      else reject(error)
    })
  })
}

function deferred<T>(): {
  readonly promise: Promise<T>
  readonly resolve: (value: T | PromiseLike<T>) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

async function eventually<T>(run: () => Promise<T>): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      return await run()
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  throw lastError
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs)
      })
    ])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

it("keeps a Goal active through an actual network stream interruption and finishes in the same attempt", async () => {
  const storeDir = await createStoreDir()
  let calls = 0, verifierCalls = 0
  let release!: () => void, reconnect!: () => void
  const continueResponse = new Promise<void>(resolve => { release = resolve })
  const reconnected = new Promise<void>(resolve => { reconnect = resolve })
  const server = createServer(async (request, response) => {
    const body = await readJsonRequest(request)
    const verifier = JSON.stringify(body).includes("WANEX_GOAL_VERIFIER_V1")
    if (verifier) verifierCalls++; else calls++
    response.writeHead(200, { "content-type": "text/event-stream" })
    if (!verifier && calls === 1) {
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "Partial reasoning" }, finish_reason: null }] })}\n\n`)
      setTimeout(() => response.destroy(), 30)
      return
    }
    if (!verifier) await continueResponse
    const content = verifier ? JSON.stringify({ disposition: "succeeded", result: "passed", reason: "Done" }) : "The goal is complete"
    response.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`)
  })
  const baseUrl = await listen(server)
  const app = await createGoalApp(storeDir, baseUrl)
  const storage = createGoalStorage(storeDir)
  const unsubscribe = app.events.subscribeConversationEvents(event => {
    if (event.kind === "wanex-app.conversation.operation-invalidated" && event.reconnect) reconnect()
  })
  try {
    await storage.createSession({ id: "ses_network_goal", kind: "agent" })
    await app.commands.startGoal({ id: "goal_network", sessionId: "ses_network_goal", objective: "Finish the document",
      successCriteria: ["Document is finished"], stopPolicy: { maxAttempts: 3, maxConsecutiveBlockedAttempts: 1 }, idempotencyKey: "network-goal" })
    await withTimeout(reconnected, 5000, "missing reconnect progress")
    const active = await app.commands.readGoal({ objectiveId: "goal_network" })
    expect(active?.objective.state).toBe("active")
    expect(active?.attempts).toHaveLength(1)
    expect(active?.reviews).toEqual([])
    release()
    const completed = await eventually(async () => { const goal = await app.commands.readGoal({ objectiveId: "goal_network" }); expect(goal?.objective.state).toBe("succeeded"); return goal! })
    expect(completed.attempts).toHaveLength(1)
    expect(calls).toBe(2); expect(verifierCalls).toBe(1)
    const [turn] = await storage.listSessionTurns({ sessionId: "ses_network_goal" })
    expect((await storage.listProviderInvocations({ turnId: turn!.id })).map(p => p.state)).toEqual(["interrupted", "succeeded"])
  } finally {
    release(); unsubscribe(); await app.dispose(); await storage.dispose()
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
