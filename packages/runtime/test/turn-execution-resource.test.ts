import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createStorageTestStore } from "@wanex/storage/testing";
import { ActiveExecutionAbortRegistry } from "../src/jobs/active-abort.js";
import { WanexAgentRuntime } from "../src/execution/agent-runtime/index.js";

it.each(["success", "cleanup_failure", "context_failure", "known_failure"] as const)(
  "joins owned execution resources before native Turn publication: %s",
  async (mode) => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-turn-resource-"));
    const storage = createStorageTestStore({
      kind: "local-system-service",
      mode: "persistent",
      storeDir: directory,
      serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const completions: string[] = [];
    const runtime = new WanexAgentRuntime({
      storage,
      workerId: "resource-owner",
      fakeResponseText: "READY",
      resolveAgentContext(request) {
        if (request.phase !== "execution") return undefined;
        return {
          ...(mode === "context_failure"
            ? { lease: { phase: "admission" as const, commit() {}, rollback() {} } }
            : {}),
          executionResource: {
            async complete(completion: { outcome: string }) {
              completions.push(completion.outcome);
              await gate;
              if (mode === "cleanup_failure") throw new Error("private-root/cleanup-secret");
              if (mode === "known_failure") return { outcome: "failed" as const };
            },
          },
        };
      },
    });
    let running: Promise<unknown> | undefined;
    try {
      const submitted = await runtime.submitUserTurn({
        sessionId: "resource-session",
        content: [{ type: "text", text: "work" }],
      });
      running = runtime.runOnce();
      await expect.poll(() => completions.length, { timeout: 10000 }).toBe(1);
      expect((await storage.getSessionTurn(submitted.receipt.turn.id))?.state).toBe("running");
      expect(
        (await runtime.session.listMessages({ sessionId: "resource-session" })).filter(
          (m) => m.role === "assistant",
        ),
      ).toHaveLength(0);
      release();
      await running;
      const turn = await storage.getSessionTurn(submitted.receipt.turn.id);
      expect(turn?.state).toBe(
        mode === "cleanup_failure"
          ? "recovery_required"
          : mode === "context_failure" || mode === "known_failure"
            ? "failed"
            : "succeeded",
      );
      expect(completions).toEqual([mode === "context_failure" ? "failed" : "succeeded"]);
      if (mode === "cleanup_failure")
        expect(JSON.stringify(turn?.error)).not.toContain("cleanup-secret");
    } finally {
      release();
      await running?.catch(() => {});
      await runtime.stop();
      await storage.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  },
  30000,
);

it("honors cancellation arriving while completion is held, without early publication", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wanex-resource-cancel-"));
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: directory,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let completing = false,
    calls = 0;
  const runtime = new WanexAgentRuntime({
    storage,
    workerId: "resource-cancel",
    fakeResponseText: "READY",
    resolveAgentContext: (request) =>
      request.phase === "execution"
        ? {
            executionResource: {
              async complete() {
                calls++;
                completing = true;
                await gate;
              },
            },
          }
        : undefined,
  });
  let running: Promise<unknown> | undefined;
  try {
    const submitted = await runtime.submitUserTurn({
      sessionId: "resource-cancel",
      content: [{ type: "text", text: "work" }],
    });
    running = runtime.runOnce();
    await expect.poll(() => completing, { timeout: 10000 }).toBe(true);
    const { turn, job } = submitted.receipt;
    await runtime.session.requestTurnCancel({
      sessionId: turn.sessionId,
      turnId: turn.id,
      inputId: turn.primaryInputId,
      jobId: job.id,
      reason: "stop",
    });
    expect((await storage.getSessionTurn(turn.id))?.state).toBe("cancel_requested");
    release();
    await running;
    expect((await storage.getSessionTurn(turn.id))?.state).toBe("cancelled");
    expect(calls).toBe(1);
    expect(
      (await runtime.session.listMessages({ sessionId: turn.sessionId })).filter(
        (m) => m.role === "assistant",
      ),
    ).toHaveLength(0);
  } finally {
    release();
    await running?.catch(() => {});
    await runtime.stop();
    await storage.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

it("does not reuse a closed resource when steering arrives during completion", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wanex-resource-steer-"));
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: directory,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let completing = false,
    calls = 0;
  const runtime = new WanexAgentRuntime({
    storage,
    workerId: "resource-steer",
    fakeResponseText: "READY",
    resolveAgentContext: (request) =>
      request.phase === "execution"
        ? {
            executionResource: {
              async complete() {
                calls++;
                completing = true;
                await gate;
              },
            },
          }
        : undefined,
  });
  let running: Promise<unknown> | undefined;
  try {
    const submitted = await runtime.submitUserTurn({
      sessionId: "resource-steer",
      content: [{ type: "text", text: "work" }],
    });
    running = runtime.runOnce();
    await expect.poll(() => completing, { timeout: 10000 }).toBe(true);
    const turn = (await storage.getSessionTurn(submitted.receipt.turn.id))!;
    const steer = await runtime.session.steerTurn({
      sessionId: turn.sessionId,
      principalId: "steering-user",
      expectedTurnId: turn.id,
      expectedAttemptId: turn.currentAttemptId!,
      idempotencyKey: "late-steer",
      content: [{ type: "text", id: "late-steer", text: "change the work" }],
    });
    expect(steer.status).toBe("accepted");
    release();
    await running;
    expect((await storage.getSessionTurn(turn.id))?.state).toBe("recovery_required");
    expect(calls).toBe(1);
    expect(await storage.listProviderInvocations({ turnId: turn.id })).toHaveLength(1);
  } finally {
    release();
    await running?.catch(() => {});
    await runtime.stop();
    await storage.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

it("rejects admission-owned resources after joining their disposal", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wanex-resource-admission-"));
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: directory,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
  });
  const outcomes: string[] = [];
  const runtime = new WanexAgentRuntime({
    storage,
    fakeResponseText: "unused",
    resolveAgentContext: () => ({
      executionResource: {
        async complete({ outcome }) {
          outcomes.push(outcome);
        },
      },
    }),
  });
  try {
    await expect(
      runtime.submitUserTurn({
        sessionId: "admission-resource",
        content: [{ type: "text", text: "work" }],
      }),
    ).rejects.toThrow("cannot be acquired during admission");
    expect(outcomes).toEqual(["abandoned"]);
    expect(await storage.listSessionTurns({ sessionId: "admission-resource" })).toHaveLength(0);
  } finally {
    await runtime.stop();
    await storage.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

it.each(["lease_lost", "host_shutdown"] as const)(
  "joins cleanup after %s without publishing an owned terminal result",
  async (kind) => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-resource-owner-loss-"));
    const storage = createStorageTestStore({
      kind: "local-system-service",
      mode: "persistent",
      storeDir: directory,
      serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
    });
    const aborts = new ActiveExecutionAbortRegistry();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const outcomes: string[] = [];
    let started = false;
    const runtime = new WanexAgentRuntime({
      storage,
      fakeResponseText: "unused",
      activeAbortRegistry: aborts,
      async resolveAgentContext(request) {
        if (request.phase !== "execution") return undefined;
        started = true;
        await new Promise<void>((resolve) =>
          request.signal!.addEventListener("abort", () => resolve(), { once: true }),
        );
        return {
          executionResource: {
            async complete({ outcome }) {
              outcomes.push(outcome);
              await gate;
            },
          },
        };
      },
    });
    let running: Promise<unknown> | undefined;
    try {
      const submitted = await runtime.submitUserTurn({
        sessionId: "owner-loss",
        content: [{ type: "text", text: "work" }],
      });
      running = runtime.runOnce();
      await expect.poll(() => started, { timeout: 10000 }).toBe(true);
      aborts.abortAll({ kind, message: "owner lost" });
      await expect.poll(() => outcomes.length, { timeout: 10000 }).toBe(1);
      expect(outcomes).toEqual(["abandoned"]);
      expect((await storage.getSessionTurn(submitted.turnId))?.state).toBe("running");
      expect(await storage.listProviderInvocations({ turnId: submitted.turnId })).toHaveLength(0);
      release();
      await running;
      expect((await storage.getSessionTurn(submitted.turnId))?.state).not.toBe("succeeded");
    } finally {
      release();
      await running?.catch(() => {});
      await runtime.stop();
      await storage.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  },
  30000,
);

it.each(["lease_lost", "host_shutdown"] as const)(
  "rechecks %s after held completion before canonical publication",
  async (kind) => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-resource-publication-"));
    const storage = createStorageTestStore({
      kind: "local-system-service",
      mode: "persistent",
      storeDir: directory,
      serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
    });
    const aborts = new ActiveExecutionAbortRegistry();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let completing = false,
      calls = 0;
    const runtime = new WanexAgentRuntime({
      storage,
      fakeResponseText: "READY",
      activeAbortRegistry: aborts,
      resolveAgentContext: (request) =>
        request.phase === "execution"
          ? {
              executionResource: {
                async complete() {
                  calls++;
                  completing = true;
                  await gate;
                },
              },
            }
          : undefined,
    });
    let running: Promise<unknown> | undefined;
    try {
      const submitted = await runtime.submitUserTurn({
        sessionId: "publication-loss",
        content: [{ type: "text", text: "work" }],
      });
      running = runtime.runOnce();
      await expect.poll(() => completing, { timeout: 10000 }).toBe(true);
      aborts.abortAll({ kind, message: "owner lost during completion" });
      release();
      await running;
      expect((await storage.getSessionTurn(submitted.turnId))?.state).not.toBe("succeeded");
      expect(
        (await runtime.session.listMessages({ sessionId: submitted.session.id })).filter(
          (m) => m.role === "assistant",
        ),
      ).toHaveLength(0);
      expect(await storage.listProviderInvocations({ turnId: submitted.turnId })).toHaveLength(1);
      expect(calls).toBe(1);
    } finally {
      release();
      await running?.catch(() => {});
      await runtime.stop();
      await storage.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  },
  30000,
);
