import { resolveAuxiliaryModel } from "./provider/auxiliary-model.js";
import { createHash, randomUUID } from "node:crypto";
import {
  parseCompactContextRequest,
  parseCancelContextCompactionRequest,
  type CancelContextCompactionRequest,
  type ContextCompactionFailure,
  type CompactContextRequest,
  type ContextCompactionPort,
  type ContextCompactionReason,
  type ContextCompactionResult,
} from "@wanex/assistant";
import type { JsonValue, ModelEndpointExecutionBinding, SchedulerJobRecord } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import { contextDigest, prepareManualContextCompaction } from "@wanex/runtime/context";
import { ActiveExecutionAbortRegistry, WanexWorker } from "@wanex/runtime/jobs";
import { WanexSessionCore } from "@wanex/runtime/sessions";
import {
  createMemoryCompactionJobHandler,
  memoryCompactionJobResultToJson,
  memoryCompactionPayloadFromJson,
  memoryCompactionPayloadToJson,
  submitMemoryCompactionJob,
} from "@wanex/runtime/memory";
import {
  modelEndpointExecutionBinding,
} from "@wanex/runtime/provider";
import type { SecretResolverPort } from "@wanex/runtime/secrets";

const prefix = "assistant.context-compaction.";
const principalId = "assistant-host-context-compaction";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const jobIdentity = (sessionId: string, requestId: string) =>
  "manual_context_" + hash(sessionId + ":" + requestId);
const terminalTurns = new Set(["succeeded", "failed", "cancelled", "interrupted"]);
const terminalJobs = new Set(["succeeded", "failed", "cancelled"]);
interface Intent {
  requestId: string;
  jobId: string;
  sourceDigest: string;
  payload: JsonValue;
}

function validatedIntent(input: JsonValue, sessionId?: string): Intent {
  const value = input as Record<string, JsonValue>;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) => !["requestId", "jobId", "sourceDigest", "payload"].includes(key),
    ) ||
    value.payload === undefined
  )
    throw new Error("Invalid context compaction intent");
  const payload = memoryCompactionPayloadFromJson(value.payload);
  const request = parseCompactContextRequest({
    sessionId: payload.evidence.sessionId,
    requestId: value.requestId,
    sourceDigest: value.sourceDigest,
  });
  if (
    (sessionId !== undefined && request.sessionId !== sessionId) ||
    value.jobId !== jobIdentity(request.sessionId, request.requestId) ||
    contextDigest(payload.metadata) !== contextDigest({ sourceDigest: request.sourceDigest }) ||
    contextDigest(memoryCompactionPayloadToJson(payload)) !== contextDigest(value.payload)
  )
    throw new Error("Invalid context compaction intent binding");
  return {
    requestId: request.requestId,
    jobId: value.jobId as string,
    sourceDigest: request.sourceDigest,
    payload: value.payload,
  };
}

/** Durable manual intent; existing scheduler leases and epoch CAS own execution. */
export function createContextCompaction(options: {
  storage: CoreStore;
  secretResolver: SecretResolverPort;
  timeoutMs?: number;
}): ContextCompactionPort & { close(): Promise<void> } {
  const storage = options.storage;
  const aborts = new ActiveExecutionAbortRegistry();
  const worker = new WanexWorker({
    session: new WanexSessionCore({ storage }),
    workerId: `manual_context_${randomUUID()}`,
    kinds: ["memory.compaction"],
    leaseMs: 60_000,
    timeoutMs: options.timeoutMs ?? 90_000,
    activeAbortRegistry: aborts,
  });
  const handler = createMemoryCompactionJobHandler({
    storage,
    secretResolver: options.secretResolver,
  });
  const manualHandler = createMemoryCompactionJobHandler({
    storage,
    secretResolver: options.secretResolver,
    enforceMinimumTokenSavings: true,
  });
  const listeners = new Set<() => void>();
  const notify = () => {
    if (closed) return;
    for (const listener of listeners) {
      try { listener(); } catch { /* Presentation listeners cannot affect durable execution. */ }
    }
  };
  worker.register("memory.compaction", async (context) => {
    if (closed || context.signal.aborted) throw new Error("Context compaction Host stopped");
    if (context.job.principalId !== principalId) return handler(context);
    const payload = memoryCompactionPayloadFromJson(context.job.payload);
    const saved = await intent(payload.evidence.sessionId);
    if (!saved.value) throw new Error("Manual context compaction intent missing");
    validateJob(context.job, payload.evidence.sessionId, saved.value);
    const active = await storage.getActiveContextEpoch({ sessionId: payload.evidence.sessionId });
    if (active?.jobId === context.job.id && active.summaryDigest !== undefined)
      return memoryCompactionJobResultToJson({
        sessionId: active.sessionId,
        epochId: active.id,
        cutSequence: active.cutSequence,
        summaryDigest: active.summaryDigest,
        tokenEstimateBefore: active.tokenEstimateBefore,
        tokenEstimateAfter: active.tokenEstimateAfter,
        ...(payload.metadata === undefined ? {} : { metadata: payload.metadata }),
      });
    const source = await capture(payload.evidence.sessionId, payload.evidence.modelEndpoint);
    if (!source.prepared?.evidence || source.digest !== saved.value.sourceDigest)
      throw new Error("Manual context compaction source changed before dispatch");
    return manualHandler(context);
  });
  const loop = worker.start({ idleIntervalMs: 1000, onResult(result) {
    if (result.status === "idle" || result.job?.principalId !== principalId) return;
    notify();
  } });
  let closed = false;
  // Resume only a previously committed explicit request. Status reads never enqueue work.
  const ready = recoverIntents().catch(() => undefined);
  const unavailable = (
    sessionId: string,
    reason: ContextCompactionReason,
  ): ContextCompactionResult => ({
    kind: "assistant.context-compaction",
    sessionId,
    state: "idle",
    canCompact: false,
    reason,
  });

  async function availableSession(sessionId: string) {
    const session = await storage.getSession(sessionId);
    return session?.status === "active" && session.kind === "agent" && session.scope === undefined
      ? session
      : undefined;
  }
  async function capture(sessionId: string, frozenEndpoint?: ModelEndpointExecutionBinding) {
    const [session, messages, turns, activeEpoch, history, queue] = await Promise.all([
      availableSession(sessionId),
      storage.listSessionMessages({ sessionId }),
      storage.listSessionTurns({ sessionId }),
      storage.getActiveContextEpoch({ sessionId }),
      storage.readSessionHistory(sessionId),
      storage.readSessionTurnQueue({ sessionId }),
    ]);
    if (!session) return { reason: "unavailable" as const };
    if (turns.some((turn) => !terminalTurns.has(turn.state)) || queue.items.length > 0)
      return { reason: "busy" as const };
    const latest = turns.find((turn) => turn.id === history.latestTurnId);
    if (!latest) return { reason: "no_compactable_turns" as const };
    const endpoint = frozenEndpoint === undefined ? await resolveAuxiliaryModel(storage, latest.executionBinding.modelEndpoint.endpointId) : undefined;
    const modelEndpoint = frozenEndpoint ?? (endpoint === undefined ? undefined : modelEndpointExecutionBinding(endpoint.endpoint));
    if (modelEndpoint === undefined) return { reason: "unavailable" as const };
    const prepared = prepareManualContextCompaction({
      sessionId,
      messages,
      turns,
      activeEpoch,
      modelEndpoint,
    });
    const digest = contextDigest({
      sessionId,
      history,
      sessionRevision: session.revision,
      modelEndpoint,
      evidence: prepared.evidence ?? null,
    });
    const reason: ContextCompactionReason | undefined =
      prepared.decision === "submit"
        ? undefined
        : prepared.reason === "above_waterline" || prepared.reason === "below_waterline"
          ? "unavailable"
          : prepared.reason;
    return { prepared, digest, reason };
  }
  async function intent(sessionId: string) {
    const entry = await storage.getConfigEntry(prefix + hash(sessionId));
    return { entry, value: entry ? validatedIntent(entry.value, sessionId) : undefined };
  }
  function validateJob(job: SchedulerJobRecord, sessionId: string, value: Intent) {
    if (
      job.id !== value.jobId ||
      job.kind !== "memory.compaction" ||
      job.principalId !== principalId ||
      job.concurrencyKey !== `session:${sessionId}` ||
      job.idempotencyKey !== value.jobId ||
      contextDigest(job.payload) !== contextDigest(value.payload)
    )
      throw new Error("Context compaction job binding mismatch");
  }
  async function ensureJob(sessionId: string, value: Intent): Promise<SchedulerJobRecord> {
    const existing = await storage.getJob({ jobId: value.jobId });
    if (existing) {
      validateJob(existing, sessionId, value);
      return existing;
    }
    if (closed || !(await availableSession(sessionId)))
      throw new Error("Context compaction session unavailable");
    const payload = memoryCompactionPayloadFromJson(value.payload);
    const job = await submitMemoryCompactionJob(storage, {
      id: value.jobId,
      principalId,
      evidence: payload.evidence,
      ...(payload.metadata === undefined ? {} : { metadata: payload.metadata }),
      concurrencyKey: `session:${sessionId}`,
      idempotencyKey: value.jobId,
    });
    validateJob(job, sessionId, value);
    loop.wake();
    return job;
  }
  async function recoverIntents() {
    let afterKey: string | undefined;
    while (!closed) {
      const entries = await storage.listConfigEntries({
        prefix,
        ...(afterKey === undefined ? {} : { afterKey }),
        limit: 100,
      });
      for (const entry of entries) {
        if (closed) return;
        try {
          const value = validatedIntent(entry.value);
          const sessionId = memoryCompactionPayloadFromJson(value.payload).evidence.sessionId;
          if (entry.key !== prefix + hash(sessionId)) continue;
          await ensureJob(sessionId, value);
        } catch {
          /* Corrupt or revoked intents never dispatch; reads expose safe failure. */
        }
      }
      if (entries.length < 100) return;
      afterKey = entries.at(-1)!.key;
    }
  }
  async function read({ sessionId }: { sessionId: string }): Promise<ContextCompactionResult> {
    await ready;
    if (closed || !(await availableSession(sessionId)))
      return unavailable(sessionId, "unavailable");
    const saved = await intent(sessionId);
    const job = saved.value ? await storage.getJob({ jobId: saved.value.jobId }) : undefined;
    if (job && saved.value) validateJob(job, sessionId, saved.value);
    const operationId = saved.value?.jobId;
    const active = saved.value ? await storage.getActiveContextEpoch({ sessionId }) : undefined;
    const applied =
      active !== undefined &&
      active !== null &&
      active.jobId === operationId &&
      active.state === "active" &&
      active.generationState === "succeeded";
    const epochs = operationId ? await storage.listContextEpochs({ sessionId }) : [];
    const epoch = epochs.find(value => value.jobId === operationId);
    const code = epoch?.error && typeof epoch.error === "object" && !Array.isArray(epoch.error) ? (epoch.error as Record<string, JsonValue>).code : undefined;
    const failure: ContextCompactionFailure | undefined = !applied && job?.state === "failed"
      ? ["summary_truncated", "summary_interrupted", "summary_invalid", "summary_not_useful"].includes(String(code)) ? code as ContextCompactionFailure : epoch?.generationState === "ambiguous" ? "recovery_required" : "unavailable"
      : undefined;
    if (!applied && job && !terminalJobs.has(job.state))
      return {
        kind: "assistant.context-compaction",
        sessionId,
        state: job.state === "running" ? "running" : "queued",
        canCompact: false,
        operationId: job.id,
        ...(epoch === undefined ? {} : { attempt: epoch.generationAttempt }),
      };
    const source = await capture(sessionId);
    return {
      kind: "assistant.context-compaction",
      sessionId,
      state: !saved.value ? "idle" : applied || job?.state === "succeeded" ? "succeeded" : job?.state === "cancelled" ? "cancelled" : "failed",
      canCompact: source.prepared?.decision === "submit",
      ...(failure === undefined ? {} : { failure }),
      ...(epoch === undefined ? {} : { attempt: epoch.generationAttempt }),
      ...(source.reason === undefined ? {} : { reason: source.reason }),
      ...(source.digest === undefined ? {} : { sourceDigest: source.digest }),
      ...(operationId === undefined ? {} : { operationId }),
    };
  }
  async function compact(input: CompactContextRequest): Promise<ContextCompactionResult> {
    await ready;
    parseCompactContextRequest(input);
    if (closed || !(await availableSession(input.sessionId)))
      return unavailable(input.sessionId, "unavailable");
    const jobId = jobIdentity(input.sessionId, input.requestId);
    // A retried transport request never starts another Provider invocation.
    const replay = await storage.getJob({ jobId });
    if (replay) {
      if (
        replay.kind !== "memory.compaction" ||
        replay.principalId !== principalId ||
        memoryCompactionPayloadFromJson(replay.payload).evidence.sessionId !== input.sessionId ||
        contextDigest(memoryCompactionPayloadFromJson(replay.payload).metadata) !==
          contextDigest({ sourceDigest: input.sourceDigest })
      )
        throw new Error("Context compaction retry binding mismatch");
      return read(input);
    }
    const before = await intent(input.sessionId);
    if (before.value) {
      const current = await ensureJob(input.sessionId, before.value);
      if (!terminalJobs.has(current.state) || before.value.requestId === input.requestId)
        return read(input);
    }
    const source = await capture(input.sessionId);
    if (!source.prepared?.evidence || source.prepared.decision !== "submit") return read(input);
    if (source.digest !== input.sourceDigest) return unavailable(input.sessionId, "source_changed");
    const payload = memoryCompactionPayloadToJson({
      evidence: source.prepared.evidence,
      metadata: { sourceDigest: source.digest },
    });
    const key = prefix + hash(input.sessionId);
    const saved = await storage.compareAndApplyConfigMutations({
      conditions: [{ key, expectedRevision: before.entry?.revision ?? null }],
      puts: [
        { key, value: { requestId: input.requestId, jobId, sourceDigest: source.digest, payload } },
      ],
      deletes: [],
    });
    if (saved.kind !== "applied") return read(input);
    await ensureJob(input.sessionId, {
      requestId: input.requestId,
      jobId,
      sourceDigest: source.digest,
      payload,
    });
    return read(input);
  }
  async function cancel(input: CancelContextCompactionRequest): Promise<ContextCompactionResult> {
    await ready;
    parseCancelContextCompactionRequest(input);
    if (closed || !(await availableSession(input.sessionId))) return unavailable(input.sessionId, "unavailable");
    const saved = await intent(input.sessionId);
    // A stale stop can never cancel a newer request, even across transport retry.
    if (saved.value?.jobId !== input.operationId) return read(input);
    const job = await ensureJob(input.sessionId, saved.value);
    validateJob(job, input.sessionId, saved.value);
    if (!terminalJobs.has(job.state)) {
      await storage.cancelJob({ jobId: job.id, reason: "summary_cancelled" });
      aborts.abort({ jobId: job.id }, { kind: "cancel", message: "Context compaction cancelled" });
      notify();
    }
    return read(input);
  }
  return {
    read,
    compact,
    cancel,
    subscribe(listener) { if (!closed) listeners.add(listener); return () => { listeners.delete(listener); }; },
    async close() {
      closed = true;
      listeners.clear();
      loop.stop();
      aborts.abortAll({ kind: "host_shutdown", message: "Context compaction Host stopped" });
      await ready;
      await loop.waitForIdle();
    },
  };
}
