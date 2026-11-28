import { ProviderConnectionError, providerRetryAt, waitForProviderRetry } from "./provider-retry.js"
import { incompleteResponseCode } from "./incomplete-response.js"
import { feasibleOutputLimit, outputHeadroom } from "../../provider/output-policy.js"
import { createHash } from "node:crypto"
import { ExecutionCompletionOwner } from "../completion-resource.js"
import type {
  PreparedProviderReplayMessage,
  ProviderAdapter,
  ProviderEvent,
  ProviderObservedEvent,
  ProviderRequest
} from "../../provider/index.js"
import { ProviderStreamError, providerTokenCounts } from "../../provider/index.js"
import type {
  JsonValue,
  RuntimeAbortSignal,
  ToolResultMessagePart
} from "@wanex/protocol"
import type { WanexSessionCore } from "../../sessions/index.js"
import {
  providerToolDefinitions,
  type ToolPermissionPolicy,
  type ToolRegistry
} from "../../tools/index.js"
import { runProviderCompletion } from "./completion.js"
import { persistProviderResponse, providerInputResources } from "./provider-response.js"
import { drainTurnControls } from "./run-control.js"
import { buildSessionReplayMessages } from "./session-replay.js"
import { runToolBatch } from "./tool-execution.js"
import { prepareProviderReplayResources } from "../../resources/input.js"
import {
  createDocumentProjector,
  type DocumentProjector
} from "../../resources/document-extraction.js"
import {
  ContextCapacityError,
  estimateContextCapacity,
  type ContextCapacityCompactor
} from "../../context/capacity/index.js"
import type { ActiveTurnAttempt, WanexAgentRunnerOptions } from "./types.js"
import {
  notifyAgentRuntimeExecutionStage,
  type AgentRuntimeExecutionStage,
  type AgentRuntimeExecutionStageObserver
} from "../stage.js"

export type RunnerReplayMessages = readonly PreparedProviderReplayMessage[]

export class RecoveryEvidenceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RecoveryEvidenceError"
  }
}

export class AgentRunnerExecutionContext {
  readonly session: WanexSessionCore
  readonly provider: ProviderAdapter
  readonly tools: ToolRegistry | undefined
  readonly timeoutMs: number | undefined
  readonly toolPermissionPolicy: ToolPermissionPolicy | undefined
  readonly toolMaxConcurrency: number
  private readonly observeProviderEvent: WanexAgentRunnerOptions["observeProviderEvent"]
  private readonly observeExecutionStage: AgentRuntimeExecutionStageObserver | undefined
  private readonly contextCompiler: WanexAgentRunnerOptions["contextCompiler"]
  private readonly compactContext: ContextCapacityCompactor | undefined
  private readonly describeImages: WanexAgentRunnerOptions["describeImages"]
  private readonly documentExtractor: WanexAgentRunnerOptions["documentExtractor"]
  private readonly documentProjector: DocumentProjector | undefined
  readonly executionCompletion: ExecutionCompletionOwner

  constructor(options: WanexAgentRunnerOptions) {
    this.session = options.session
    this.provider = options.provider
    this.tools = options.tools
    this.contextCompiler = options.contextCompiler
    this.compactContext = options.compactContext
    this.describeImages = options.describeImages
    this.documentExtractor = options.documentExtractor
    this.documentProjector = options.documentExtractor === undefined
      ? undefined
      : createDocumentProjector({
          storage: options.session,
          provider: {
            protocol: options.provider.protocol,
            inputModalities: options.provider.model.inputModalities
          },
          extractor: options.documentExtractor
        })
    this.executionCompletion = options.executionCompletion ?? new ExecutionCompletionOwner()
    this.timeoutMs = options.timeoutMs
    this.toolPermissionPolicy = options.toolPermissionPolicy
    this.toolMaxConcurrency = options.toolMaxConcurrency ?? 4
    this.observeProviderEvent = options.observeProviderEvent
    this.observeExecutionStage = options.observeExecutionStage
  }

  async settleTurn(request: import("@wanex/protocol").SettleSessionTurnRequest) {
    return await this.session.settleTurn(await this.executionCompletion.prepareSettlement(request))
  }

  observeStage(
    stage: AgentRuntimeExecutionStage,
    execution: ActiveTurnAttempt,
    details: { readonly step?: number; readonly toolCount?: number; readonly invocationId?: string; readonly retryCount?: number; readonly maxRetries?: number } = {}
  ): void {
    notifyAgentRuntimeExecutionStage(this.observeExecutionStage, {
      kind: "wanex-runtime.execution-stage",
      stage,
      sessionId: execution.sessionId,
      inputId: execution.inputId,
      turnId: execution.turnId,
      jobId: execution.jobId,
      attemptId: execution.attemptId,
      ...(details.step === undefined ? {} : { step: details.step }),
      ...(details.toolCount === undefined ? {} : { toolCount: details.toolCount }),
      ...(details.invocationId === undefined ? {} : { invocationId: details.invocationId }),
      ...(details.retryCount === undefined ? {} : { retryCount: details.retryCount }),
      ...(details.maxRetries === undefined ? {} : { maxRetries: details.maxRetries })
    })
  }

  async buildReplayMessages(sessionId: string): Promise<RunnerReplayMessages> {
    const messages = await buildSessionReplayMessages({
      session: this.session,
      sessionId,
      ...(this.contextCompiler === undefined
        ? {}
        : { contextCompiler: this.contextCompiler })
    })
    const prepared = await prepareProviderReplayResources(
      this.session,
      {
        protocol: this.provider.protocol,
        providerId: this.provider.providerId,
        modelId: this.provider.model.id,
        inputModalities: this.provider.model.inputModalities
      },
      messages,
      {
        describedImages: this.describeImages !== undefined,
        ...(this.documentExtractor === undefined
          ? {}
          : {
              extractableDocument: (resource) =>
                this.documentExtractor!.supports(resource)
            })
      }
    )
    const projectedDocuments = this.documentProjector === undefined
      ? prepared
      : await this.documentProjector.project(prepared)
    return this.describeImages === undefined
      ? projectedDocuments
      : await this.describeImages.describe(projectedDocuments)
  }

  async drainTurnControls(
    execution: ActiveTurnAttempt,
    applySteer: boolean
  ) {
    return await drainTurnControls(this.session, {
      execution,
      applySteer
    })
  }

  async runProviderCompletion(
    loadMessages: () => Promise<RunnerReplayMessages>,
    signal: RuntimeAbortSignal | undefined,
    execution: ActiveTurnAttempt,
    step: number,
    heartbeat: () => Promise<void>
  ) {
    const previous = await this.session.listProviderInvocations({ turnId: execution.turnId })
    const latestForStep = previous.filter((invocation) => invocation.step === step).at(-1)
    if (latestForStep?.state === "output_ready" || (latestForStep?.state === "succeeded" &&
        latestForStep.responseCheckpoint !== undefined && incompleteResponseCode(latestForStep.responseCheckpoint) !== undefined)) {
      if (latestForStep.responseCheckpoint === undefined) throw new RecoveryEvidenceError("provider ready checkpoint is missing")
      return { invocationId: latestForStep.id, response: latestForStep.responseCheckpoint }
    }
    const providerTools = this.providerTools()
    const prepared = await this.ensureProviderCapacity(
      await loadMessages(),
      providerTools,
      signal,
      execution,
      heartbeat
    )
    const messages = prepared.messages
    const toolsSupported = this.provider.model.features.includes("tool_calling")
    const providerRequest = {
      messages,
      signal,
      timeoutMs: this.timeoutMs,
      maxOutputTokens: execution.maxOutputTokens ?? feasibleOutputLimit(this.provider.defaultMaxOutputTokens, this.provider.model.limits?.contextWindowTokens, prepared.estimate.inputTokens),
      outputModalities: this.provider.model.outputModalities,
      ...(providerTools.length === 0 || !toolsSupported
        ? {}
        : {
            tools: providerTools,
            toolChoice: "auto" as const,
            parallelToolCalls:
              this.toolMaxConcurrency > 1 &&
              this.provider.model.features.includes("parallel_tool_calls")
          }),
    } satisfies Parameters<typeof runProviderCompletion>[1]
    const requestDigest = providerRequestDigest(providerRequest)
    this.observeStage("provider_request_prepared", execution, { step })
    if (
      (latestForStep?.state === "failed_before_output" || latestForStep?.state === "interrupted") &&
      latestForStep.requestDigest !== requestDigest
    ) {
      throw new RecoveryEvidenceError(
        "provider retry request does not match its durable request digest"
      )
    }
    let invocationNumber = previous
      .filter((invocation) => invocation.step === step)
      .reduce((maximum, invocation) => Math.max(maximum, invocation.invocationNumber), 0) + 1
    let retryFrom = latestForStep?.state === "failed_before_output" || latestForStep?.state === "interrupted" ? latestForStep : undefined
    if (retryFrom !== undefined && invocationNumber > execution.recovery.providerMaxAttempts) {
      throw new ProviderConnectionError(retryFrom.error as unknown as import("../../provider/types.js").ProviderError)
    }
    while (invocationNumber <= execution.recovery.providerMaxAttempts) {
      if (retryFrom !== undefined) {
        this.observeStage("provider_reconnecting", execution, { step, invocationId: retryFrom.id,
          retryCount: invocationNumber - 1, maxRetries: execution.recovery.providerMaxAttempts - 1 })
        await waitForProviderRetry(providerRetryAt(retryFrom), signal, () => this.drainTurnControls(execution, false), heartbeat)
      }
      const invocation = await this.session.beginProviderInvocation({
        ...executionIdentity(execution),
        step,
        invocationNumber,
        requestDigest,
        inputResources: providerInputResources(messages)
      })
      this.observeStage("provider_invocation_started", execution, { step })
      let outputMarked = invocation.outputObserved
      let firstOutputAt: number | undefined
      try {
        const candidate = await runProviderCompletion(this.provider, {
          ...providerRequest,
          observe: (event: ProviderObservedEvent) => this.observeProviderEvent?.({
            sessionId: execution.sessionId,
            inputId: execution.inputId,
            turnId: execution.turnId,
            jobId: execution.jobId,
            attemptId: execution.attemptId,
            invocationId: invocation.id,
            providerId: this.provider.providerId,
            modelId: this.provider.model.id,
            event
          }),
          checkpoint: async (event) => {
            if (outputMarked || !isProviderOutput(event)) return
            firstOutputAt ??= Date.now()
            const marked = await this.session.markProviderInvocationOutput({
              ...executionIdentity(execution),
              invocationId: invocation.id
            })
            if (marked === null) {
              throw new Error("turn lost its lease while journaling provider output")
            }
            outputMarked = true
          }
        })
        await this.recordProviderUsage(candidate, execution, invocation.id)
        const response = await persistProviderResponse(
          this.session,
          candidate,
          execution,
          invocation.id,
          signal,
          {
            systemPromptTokens: prepared.estimate.systemPromptTokens,
            toolDefinitionTokens: prepared.estimate.toolDefinitionTokens,
            conversationTokens: prepared.estimate.conversationTokens,
            inputTokens: prepared.estimate.inputTokens,
            ...(prepared.estimate.contextWindowTokens === undefined
              ? {}
              : { contextWindowTokens: prepared.estimate.contextWindowTokens }),
            ...(prepared.estimate.inputTokenCeiling === undefined
              ? {}
              : { inputTokenCeiling: prepared.estimate.inputTokenCeiling }),
          },
          firstOutputAt === undefined
            ? undefined
            : { timeToFirstTokenMs: Math.max(0, firstOutputAt - invocation.startedAt) }
        )
        this.observeStage("provider_invocation_succeeded", execution, { step })
        return { invocationId: invocation.id, response }
      } catch (error) {
        if (!(error instanceof ProviderStreamError)) throw error
        const canInterrupt = error.detail.outputObserved && error.detail.retryable &&
          (error.detail.category === "network" || error.detail.category === "timeout") &&
          providerRequest.outputModalities.length === 1 && providerRequest.outputModalities[0] === "text"
        let finished
        if (canInterrupt) {
          try {
            finished = await this.session.finishProviderInvocation({
              ...executionIdentity(execution), invocationId: invocation.id,
              outcome: "interrupted", error: error.detail as unknown as JsonValue
            })
          } catch {
            // Native authority may have found unresolved effects. Preserve ambiguity.
          }
        }
        finished ??= await this.session.finishProviderInvocation({
          ...executionIdentity(execution), invocationId: invocation.id,
          outcome: error.detail.outputObserved ? "ambiguous" : "failed_before_output",
          error: error.detail as unknown as JsonValue
        })
        if (finished === null) throw new Error("turn lost its lease while journaling provider failure")
        const retryable = error.detail.retryable &&
          (finished.invocation.state === "interrupted" || finished.invocation.state === "failed_before_output")
        if (retryable && invocationNumber < execution.recovery.providerMaxAttempts) {
          retryFrom = finished.invocation
          invocationNumber += 1
          continue
        }
        if (retryable) throw new ProviderConnectionError(error.detail)
        throw error
      }
    }
    throw new RecoveryEvidenceError("provider recovery attempt bound is exhausted")
  }

  private providerTools() {
    return this.tools === undefined ||
      this.tools.list().length === 0 ||
      !this.provider.model.features.includes("tool_calling")
      ? []
      : providerToolDefinitions(this.tools)
  }

  private async ensureProviderCapacity(
    initialMessages: RunnerReplayMessages,
    tools: ReturnType<typeof providerToolDefinitions>,
    signal: RuntimeAbortSignal | undefined,
    execution: ActiveTurnAttempt,
    heartbeat: () => Promise<void>,
    transformMessages: (messages: RunnerReplayMessages) => RunnerReplayMessages = messages => messages
  ): Promise<{ readonly messages: RunnerReplayMessages; readonly estimate: import("../../context/capacity/index.js").ContextCapacityEstimate }> {
    const initial = estimateContextCapacity({
      messages: initialMessages,
      tools,
      model: this.provider.model,
      maxOutputTokens: execution.maxOutputTokens ?? this.provider.outputHeadroomTokens ?? outputHeadroom(this.provider.model)
    })
    if (initial.decision === "dispatch") return { messages: initialMessages, estimate: initial }
    const compaction =
      this.compactContext === undefined
        ? { status: "skipped" as const, reason: "inline compactor unavailable" }
        : await this.compactContext({
            sessionId: execution.sessionId,
            estimate: initial,
            signal,
            heartbeat
          })
    if (compaction.status === "compacted") {
      const rebuilt = transformMessages(await this.buildReplayMessages(execution.sessionId))
      const rechecked = estimateContextCapacity({
        messages: rebuilt,
        tools,
        model: this.provider.model,
        maxOutputTokens: execution.maxOutputTokens ?? this.provider.outputHeadroomTokens ?? outputHeadroom(this.provider.model)
      })
      if (rechecked.decision === "dispatch") return { messages: rebuilt, estimate: rechecked }
      throw new ContextCapacityError({
        estimate: rechecked,
        compactionAttempted: true,
        compactionReason: "request still exceeds capacity after compaction"
      })
    }
    throw new ContextCapacityError({
      estimate: initial,
      compactionAttempted: this.compactContext !== undefined,
      ...(compaction.reason === undefined
        ? {}
        : { compactionReason: compaction.reason })
    })
  }

  private async recordProviderUsage(
    response: Awaited<ReturnType<typeof runProviderCompletion>>,
    execution: ActiveTurnAttempt,
    invocationId: string
  ): Promise<void> {
    if (execution.budgetGrantId !== undefined) {
      const tokens = providerTokenUsage(response.usage, this.provider.protocol.id)
      if (tokens !== undefined) {
        await this.session.recordBudgetUsage({
          grantId: execution.budgetGrantId,
          usage: { tokens },
          source: "provider",
          sourceId: invocationId,
          idempotencyKey: `provider:${invocationId}`
        })
      }
    }
  }

  async runToolBatch(
    tools: ToolRegistry,
    calls: Parameters<typeof runToolBatch>[1]["calls"],
    execution: ActiveTurnAttempt,
    sourceMessageId: string,
    step: number,
    signal: RuntimeAbortSignal | undefined
  ): Promise<ToolResultMessagePart[]> {
    return await runToolBatch(tools, {
      calls,
      principalId: execution.principalId,
      sessionId: execution.sessionId,
      inputId: execution.inputId,
      turnId: execution.turnId,
      attemptId: execution.attemptId,
      sourceMessageId,
      jobId: execution.jobId,
      workerId: execution.workerId,
      leaseToken: execution.leaseToken,
      permissionPolicy: this.toolPermissionPolicy,
      storage: this.session,
      signal,
      timeoutMs: this.timeoutMs,
      maxConcurrency: this.toolMaxConcurrency,
      budgetGrantId: execution.budgetGrantId,
      ...(this.observeExecutionStage === undefined
        ? {}
        : { observeExecutionStage: this.observeExecutionStage }),
      step
    })
  }
}

function executionIdentity(execution: ActiveTurnAttempt) {
  return {
    sessionId: execution.sessionId,
    turnId: execution.turnId,
    attemptId: execution.attemptId,
    inputId: execution.inputId,
    jobId: execution.jobId,
    workerId: execution.workerId,
    leaseToken: execution.leaseToken
  }
}

function providerRequestDigest(
  request: Omit<ProviderRequest, "signal" | "maxOutputTokens"> & { readonly maxOutputTokens?: number | undefined } & {
    readonly signal?: unknown
    readonly timeoutMs?: number | undefined
    readonly observe?: unknown
    readonly checkpoint?: unknown
  }
): string {
  const {
    signal: _signal,
    timeoutMs: _timeoutMs,
    observe: _observe,
    checkpoint: _checkpoint,
    ...durableRequest
  } = request
  return createHash("sha256")
    .update(stableJson(durableRequest))
    .digest("hex")
}

function stableJson(value: unknown): string {
  if (value instanceof Uint8Array) {
    return JSON.stringify({ type: "bytes", sha256: createHash("sha256").update(value).digest("hex"), sizeBytes: value.byteLength })
  }
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>
    const preverifiedBytes =
      record.type === "resource" &&
      record.bytes instanceof Uint8Array &&
      typeof record.sha256 === "string" &&
      record.sha256.length === 64 &&
      record.sizeBytes === record.bytes.byteLength
        ? JSON.stringify({ type: "bytes", sha256: record.sha256, sizeBytes: record.sizeBytes })
        : undefined
    const entries = Object.entries(record)
      .filter(([, item]) => item !== undefined && typeof item !== "function")
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    return `{${entries.map(([key, item]) =>
      `${JSON.stringify(key)}:${key === "bytes" && preverifiedBytes !== undefined ? preverifiedBytes : stableJson(item)}`
    ).join(",")}}`
  }
  return JSON.stringify(value)
}

function isProviderOutput(event: ProviderEvent): boolean {
  return event.type === "text_delta" ||
    event.type === "reasoning_delta" ||
    event.type === "tool_call_start" ||
    event.type === "image_output"
}

function providerTokenUsage(
  usage: Awaited<ReturnType<typeof runProviderCompletion>>["usage"],
  protocol: string
): number | undefined {
  const counts = providerTokenCounts(usage, protocol)
  if (counts.inputTokens === undefined || counts.outputTokens === undefined) return undefined
  const total = counts.inputTokens + counts.outputTokens
  return Number.isSafeInteger(total) ? total : undefined
}
