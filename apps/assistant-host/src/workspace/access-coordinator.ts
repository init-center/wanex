import { realpath, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, isAbsolute, relative, resolve, sep } from "node:path"
import type { WorkspaceApprovalScopeRequest } from "@wanex/assistant"
import type {
  JsonValue,
  ResolveToolExecutionApprovalReceipt,
  ResolveToolExecutionApprovalRequest,
  ToolExecutionRecord
} from "@wanex/protocol"
import type { CoreStore } from "@wanex/storage"
import {
  createToolRuntimeBinding,
  type ToolPermissionDecision,
  type ToolPermissionPolicy,
  type ToolPermissionRequest,
  type ToolInvocation,
  type ToolDefinition
} from "@wanex/runtime/tools"
import type { RuntimeHostToolApprovalContinuation } from "@wanex/runtime/host"
import type { RootIdentity, WorkspaceFileEffect } from "./model.js"
import { contains, digest, json, opaque } from "./store.js"
import type { WorkspacePermissions } from "./permissions.js"
import type { WorkspaceGeneration } from "./model.js"
import {
  type WorkspaceAccessGrantRecord,
  type WorkspaceAccessStore
} from "./access.js"
import { workspaceInput, requiredWorkspaceString } from "./input.js"

export const WORKSPACE_ACCESS_TOOL = "workspace_request_access"
export const WORKSPACE_ACCESS_IMPLEMENTATION =
  "wanex.assistant.workspace.access"

const AUTHORIZATION_PREFIX = "workspace-access:"
const DEFAULT_TURN_EXPIRY_MS = 30 * 60 * 1_000
const DEFAULT_SESSION_EXPIRY_MS = 24 * 60 * 60 * 1_000

export interface WorkspaceAccessCoordinatorOptions {
  readonly hostId: string
  readonly storage: CoreStore
  readonly accessStore: WorkspaceAccessStore
  readonly basePolicy: ToolPermissionPolicy
  readonly permissions?: WorkspacePermissions
}

export interface WorkspaceAccessRequestInput {
  readonly path: string
  readonly effects: readonly WorkspaceFileEffect[]
  readonly scope: "turn" | "session"
  readonly reason: string
}

export class WorkspaceAccessCoordinator {
  readonly #hostId: string
  readonly #storage: CoreStore
  readonly #accessStore: WorkspaceAccessStore
  readonly #basePolicy: ToolPermissionPolicy
  readonly #policy: ToolPermissionPolicy
  readonly #continuation: RuntimeHostToolApprovalContinuation
  readonly #permissions: WorkspacePermissions | undefined

  constructor(options: WorkspaceAccessCoordinatorOptions) {
    this.#hostId = opaque(options.hostId)
    this.#storage = options.storage
    this.#accessStore = options.accessStore
    this.#basePolicy = options.basePolicy
    this.#permissions = options.permissions
    this.#policy = {
      snapshot: () => createToolRuntimeBinding({
        implementationId: "wanex.assistant.workspace.access-policy",
        implementationRevision: "2",
        configuration: { base: json(options.basePolicy.snapshot()), ...(options.permissions === undefined ? {} : { ceilingDigest: options.permissions.ceilingDigest }) }
      }),
      authorize: async (request) => await this.authorize(request)
    }
    this.#continuation = {
      afterDecision: async (request) => await this.afterDecision(request)
    }
  }

  get policy(): ToolPermissionPolicy {
    return this.#policy
  }

  get hostId(): string {
    return this.#hostId
  }

  get continuation(): RuntimeHostToolApprovalContinuation {
    return this.#continuation
  }

  async authorize(
    request: ToolPermissionRequest
  ): Promise<ToolPermissionDecision> {
    // A Host may deliberately omit Workspace from scheduled or inherited work.
    // Its explicitly composed non-file tools retain their original policy.
    if (this.#permissions !== undefined && !request.descriptor.name.startsWith("workspace_") && !await this.hasWorkspaceBinding(request)) return await this.#basePolicy.authorize(request)
    if (request.descriptor.name !== WORKSPACE_ACCESS_TOOL || this.#permissions === undefined) return await this.authorizeWithin(request)
    const admitted = await this.admitted(request)
    return await this.#permissions.run(request.sessionId, () => this.authorizeWithin(request), admitted.map(item => item.sessionId))
  }

  private async authorizeWithin(request: ToolPermissionRequest): Promise<ToolPermissionDecision> {
    const effective = await this.effective(request)
    if (effective?.preset === "read_only" && request.descriptor.risk === "mutating" && request.descriptor.name !== WORKSPACE_ACCESS_TOOL) {
      return { status: "deny", reason: "workspace_read_only" }
    }
    if (request.descriptor.name !== WORKSPACE_ACCESS_TOOL) {
      return await this.#basePolicy.authorize(request)
    }
    const input = parseWorkspaceAccessRequestInput(request.call.input)
    if (effective?.preset === "read_only" && input.effects.some((effect) => effect !== "read")) return { status: "deny", reason: "workspace_read_only" }
    const requestId = workspaceAccessRequestId({
      hostId: this.#hostId,
      sessionId: request.sessionId,
      turnId: request.turnId,
      inputId: request.inputId,
      toolCallId: request.call.toolCallId,
      input
    })
    // Preserve admitted requests. New editing approvals disclose the complete
    // directory capability needed for atomic replacement and artifact cleanup.
    const existingRequest = await this.#accessStore.getRequest(requestId)
    const effects = existingRequest?.root.effects ?? (input.effects.some(effect => effect !== "read")
      ? ["read", "write", "create", "remove"] as const : input.effects)
    const root = await inspectWorkspaceRoot(input.path, effects)
    const now = Date.now()
    const accessRequest = await this.#accessStore.createRequest({
      id: requestId,
      hostId: this.#hostId,
      principalId: request.principalId,
      sessionId: request.sessionId,
      turnId: request.turnId,
      attemptId: request.attemptId,
      scope: input.scope,
      root,
      reason: input.reason,
      idempotencyKey: requestId,
      ...(existingRequest !== null
        ? existingRequest.expiresAt === undefined ? {} : { expiresAt: existingRequest.expiresAt }
        : { expiresAt: now + (input.scope === "turn" ? DEFAULT_TURN_EXPIRY_MS : DEFAULT_SESSION_EXPIRY_MS) }),
      now
    })
    const reusable = await this.reusableGrant(request, root, root.effects, input.scope)
    const revoked = (await this.#accessStore.listGrants({ sessionId: request.sessionId, state: "revoked" })).some((grant) => grant.root.path === root.path)
    const automatic = effective?.preset === "full_access" && !revoked && await this.withinFullAccessCeiling(root)
    if (reusable !== undefined || automatic) {
      await this.#accessStore.decideRequest({ requestId, expectedRevision: accessRequest.revision, actorId: `${this.#hostId}:${reusable === undefined ? "automatic-full-access" : "existing-grant"}`, decision: "approve", ...(reusable === undefined ? {} : { reuseGrantId: reusable.id }), reason: reusable === undefined ? "automatic full access inside the Host ceiling" : "existing exact directory authority", idempotencyKey: `reuse:${requestId}`, now })
      return { status: "allow", reason: reusable === undefined ? "workspace_full_access_ceiling" : "workspace_existing_grant" }
    }
    return {
      status: "approval_required",
      reason: "workspace_access_requires_user_approval",
      presentation: {
        summary: `Allow access to a workspace directory (${input.scope})?`,
        details: [
          { label: "Directory", value: displayDirectory(root.path) },
          { label: "Effects", value: root.effects.join(", ") },
          { label: "Reason", value: accessRequest.reason },
          { label: "Scope", value: accessRequest.scope }
        ]
      },
      authorizationRef: authorizationRef(accessRequest.id)
    }
  }

  async runTool<T>(generation: WorkspaceGeneration, tool: ToolDefinition, invocation: ToolInvocation, action: () => Promise<T>): Promise<T> {
    const admitted = this.#permissions === undefined ? undefined : await this.admitted(invocation)
    const execute = async () => {
      if (invocation.signal?.aborted) throw new Error("workspace operation cancelled")
      if (this.#permissions !== undefined && generation.permissions === undefined) throw new Error("workspace generation predates permission binding; start a new operation")
      const effective = this.#permissions === undefined ? undefined : await this.#permissions.effectiveMany(invocation.sessionId, admitted!)
      if (effective?.preset === "read_only" && tool.risk === "mutating" && tool.name !== WORKSPACE_ACCESS_TOOL) throw new Error("workspace is read only")
      if (invocation.signal?.aborted) throw new Error("workspace operation cancelled")
      return await action()
    }
    return this.#permissions === undefined ? await execute() : await this.#permissions.run(invocation.sessionId, execute, admitted?.map(item => item.sessionId))
  }

  async assertMutation(invocation: Pick<ToolInvocation, "sessionId" | "turnId">): Promise<void> {
    if ((await this.effective(invocation))?.preset === "read_only") throw new Error("workspace is read only")
  }

  async runApproval<T>(request: WorkspaceApprovalScopeRequest, action: () => Promise<T>): Promise<T> {
    const sourceExecution = await this.#storage.getToolExecution(request.executionId)
    if (sourceExecution === null || sourceExecution.sessionId !== request.sessionId) throw new Error("workspace approval is not part of this conversation")
    const admitted = this.#permissions === undefined || !await this.hasWorkspaceBinding(sourceExecution) ? undefined : await this.admitted(sourceExecution)
    if (request.scope !== undefined && this.#permissions !== undefined && admitted === undefined) throw new Error("scoped workspace approval requires a bound generation")
    const execute = async () => {
      const execution = await this.#storage.getToolExecution(request.executionId)
      if (execution === null || execution.sessionId !== request.sessionId || execution.state !== "approval_required" || execution.approvalRevision !== request.expectedApprovalRevision) throw new Error("workspace approval is no longer current")
      const requestId = authorizationRequestId(execution)
      if (request.scope !== undefined) {
        if (requestId === undefined || request.decision !== "approve_once") throw new Error("approval scope only applies to directory access")
        await this.#accessStore.setApprovalScope({ requestId, scope: request.scope })
      }
      if (requestId !== undefined && request.decision === "approve_once") {
        const access = await this.#accessStore.getRequest(requestId)
        if (access === null) throw new Error("workspace access request is missing")
        if (access.expiresAt !== undefined && access.expiresAt <= Date.now()) throw new Error("workspace access request expired")
        const effective = await this.effective(execution)
        if (effective?.preset === "read_only" && access.root.effects.some((effect) => effect !== "read")) throw new Error("workspace is read only")
      }
      return await action()
    }
    return this.#permissions === undefined ? await execute() : await this.#permissions.run(request.sessionId, execute, admitted?.map(item => item.sessionId))
  }

  async runMutation<T>(invocation: Pick<ToolInvocation, "sessionId" | "turnId">, action: () => Promise<T>): Promise<T> {
    const admitted = this.#permissions === undefined ? undefined : await this.admitted(invocation)
    const execute = async () => { await this.assertMutation(invocation); return await action() }
    return this.#permissions === undefined ? await execute() : await this.#permissions.run(invocation.sessionId, execute, admitted?.map(item => item.sessionId))
  }

  private async admitted(invocation: Pick<ToolInvocation, "sessionId" | "turnId">) {
    const turn = await this.#storage.getSessionTurn(invocation.turnId)
    const keys = turn?.executionBinding.admissionConditions?.filter(({ key }) => key.startsWith(`assistant.workspace.${this.#hostId}.generation.`)) ?? []
    if (keys.length !== 1) throw new Error("workspace permissions require a bound generation")
    const entry = await this.#storage.getConfigEntry(keys[0]!.key)
    if (entry === null || !entry.key.endsWith(digest(entry.value))) throw new Error("workspace permission generation is missing or corrupt")
    const generation = entry.value as unknown as WorkspaceGeneration
    if (generation.permissions === undefined) throw new Error("workspace generation predates permission binding; start a new operation")
    opaque(generation.permissions.sessionId)
    const snapshots = await this.#permissions!.boundSnapshots(turn!.executionBinding.admissionConditions, generation.permissions)
    if (!snapshots.some(item => item.sessionId === invocation.sessionId)) throw new Error("workspace permission binding does not include this Session")
    return snapshots
  }

  private async hasWorkspaceBinding(invocation: Pick<ToolInvocation, "sessionId" | "turnId">): Promise<boolean> {
    const turn = await this.#storage.getSessionTurn(invocation.turnId)
    if (turn === null) throw new Error("tool permission Turn is missing")
    return turn.executionBinding.admissionConditions?.some(item => item.key.startsWith(`assistant.workspace.${this.#hostId}.generation.`)) === true
  }

  private async effective(invocation: Pick<ToolInvocation, "sessionId" | "turnId">) {
    if (this.#permissions === undefined) return undefined
    return await this.#permissions.effectiveMany(invocation.sessionId, await this.admitted(invocation))
  }

  private async withinFullAccessCeiling(root: RootIdentity): Promise<boolean> {
    for (const configured of this.#permissions?.fullAccessRoots ?? []) {
      const ceiling = await inspectWorkspaceRoot(configured.path, ["read"])
      if (ceiling.path !== configured.path || ceiling.device !== configured.device || ceiling.inode !== configured.inode) throw new Error("full-access ceiling identity changed")
      if (contains(ceiling.path, root.path)) return true
    }
    return false
  }

  private async reusableGrant(invocation: Pick<ToolInvocation, "principalId" | "sessionId" | "turnId">, root: RootIdentity, effects: readonly WorkspaceFileEffect[], scope: "turn" | "session"): Promise<WorkspaceAccessGrantRecord | undefined> {
    for (const grant of await this.#accessStore.listGrants({ sessionId: invocation.sessionId, state: "active" })) {
      if (grant.root.path !== root.path || grant.root.device !== root.device || grant.root.inode !== root.inode) continue
      if (scope === "session" && grant.scope !== "session") continue
      try { await this.requireGrant(invocation, grant.id, effects); return grant } catch { /* Another subject, expired or narrower authority is not reusable. */ }
    }
    return undefined
  }

  async afterDecision(request: {
    readonly request: ResolveToolExecutionApprovalRequest
    readonly execution: ToolExecutionRecord
    readonly receipt: ResolveToolExecutionApprovalReceipt
  }): Promise<void> {
    const requestId = authorizationRequestId(request.execution)
    if (requestId === undefined) return
    const accessRequest = await this.#accessStore.getRequest(requestId)
    if (accessRequest === null) {
      throw new Error("workspace access request for approved Tool is missing")
    }
    const decision =
      request.receipt.approvalDecision.decision === "approve_once"
        ? accessRequest.expiresAt !== undefined && accessRequest.expiresAt <= request.execution.updatedAt ? "cancel" : "approve"
        : "deny"
    await this.#accessStore.decideRequest({
      requestId,
      expectedRevision: accessRequest.revision,
      actorId: request.request.principalId,
      decision,
      reason: request.request.reason,
      idempotencyKey: request.request.idempotencyKey,
      now: request.execution.updatedAt
    })
  }

  async reconcile(): Promise<void> {
    const executions = [
      ...(await this.#storage.listToolExecutions({
        state: "approved",
        limit: 1_000
      })),
      ...(await this.#storage.listToolExecutions({
        state: "denied",
        limit: 1_000
      }))
    ]
    for (const execution of executions) {
      const requestId = authorizationRequestId(execution)
      if (requestId === undefined) continue
      const accessRequest = await this.#accessStore.getRequest(requestId)
      if (accessRequest === null || accessRequest.state !== "pending") continue
      await this.#accessStore.decideRequest({
        requestId,
        expectedRevision: accessRequest.revision,
        actorId: execution.principalId,
        decision: execution.state === "approved" ? accessRequest.expiresAt !== undefined && accessRequest.expiresAt <= execution.updatedAt ? "cancel" : "approve" : "deny",
        reason: "reconciled from the persisted Tool approval decision",
        idempotencyKey: `reconcile:${execution.id}:${execution.approvalRevision}`,
        now: execution.updatedAt
      })
    }
  }

  async requireGrant(
    invocation: Pick<
      ToolInvocation,
      "principalId" | "sessionId" | "turnId"
    >,
    grantId: string,
    effects: readonly WorkspaceFileEffect[]
  ): Promise<RootIdentity> {
    const effective = await this.effective(invocation)
    if (effective?.preset === "read_only" && effects.some((effect) => effect !== "read")) throw new Error("workspace is read only")
    const grant = await this.#accessStore.getGrant(opaque(grantId))
    if (grant === null) throw new Error("workspace access grant is missing")
    validateGrantSubject(grant, invocation)
    if (grant.state !== "active") {
      throw new Error(`workspace access grant is ${grant.state}`)
    }
    if (grant.expiresAt !== undefined && grant.expiresAt <= Date.now()) {
      throw new Error("workspace access grant has expired")
    }
    if (effects.some((effect) => !grant.effects.includes(effect))) {
      throw new Error("workspace access grant does not include the requested effect")
    }
    const currentPath = await realpath(grant.root.path).catch(() => undefined)
    if (currentPath !== grant.root.path) {
      throw new Error("workspace access directory identity changed")
    }
    const current = await stat(currentPath, { bigint: true }).catch(() => undefined)
    if (
      current === undefined ||
      !current.isDirectory() ||
      String(current.dev) !== grant.root.device ||
      String(current.ino) !== grant.root.inode
    ) {
      throw new Error("workspace access directory identity changed")
    }
    return grant.root
  }

  /**
   * Resolves an absolute read target against active conversation grants. Under
   * full access, the Host creates an exact temporary grant when the target is
   * inside its configured ceiling, without presenting a manual approval step.
   */
  async readRootForPath(
    invocation: Pick<ToolInvocation, "principalId" | "sessionId" | "turnId" | "attemptId" | "inputId" | "toolCallId">,
    path: string
  ): Promise<RootIdentity | undefined> {
    if (!isAbsolute(path)) return undefined
    const candidate = await realpath(resolve(path)).catch(() => resolve(path))
    for (const grant of await this.#accessStore.listGrants({ sessionId: invocation.sessionId, state: "active" })) {
      if (grant.expiresAt !== undefined && grant.expiresAt <= Date.now()) continue
      if (!contains(grant.root.path, candidate)) continue
      const root = await this.requireGrant(invocation, grant.id, ["read"])
      if (contains(root.path, candidate)) return root
    }
    const effective = await this.effective(invocation)
    if (effective?.preset !== "full_access") return undefined
    const metadata = await stat(candidate).catch(() => undefined)
    const directory = metadata?.isDirectory() ? candidate : dirname(candidate)
    const root = await inspectWorkspaceRoot(directory, ["read"])
    const revoked = (await this.#accessStore.listGrants({ sessionId: invocation.sessionId, state: "revoked" })).some((grant) => grant.root.path === root.path)
    if (revoked || !await this.withinFullAccessCeiling(root)) return undefined
    const input: WorkspaceAccessRequestInput = {
      path: root.path,
      effects: ["read"],
      scope: "session",
      reason: "Automatic read access inside the selected full-access Host ceiling"
    }
    const requestId = workspaceAccessRequestId({
      hostId: this.#hostId,
      sessionId: invocation.sessionId,
      turnId: invocation.turnId,
      inputId: invocation.inputId,
      toolCallId: invocation.toolCallId,
      input
    })
    const now = Date.now()
    const request = await this.#accessStore.createRequest({
      id: requestId,
      hostId: this.#hostId,
      principalId: invocation.principalId,
      sessionId: invocation.sessionId,
      turnId: invocation.turnId,
      attemptId: invocation.attemptId,
      scope: input.scope,
      root,
      reason: input.reason,
      idempotencyKey: requestId,
      expiresAt: now + DEFAULT_SESSION_EXPIRY_MS,
      now
    })
    await this.#accessStore.decideRequest({
      requestId,
      expectedRevision: request.revision,
      actorId: `${this.#hostId}:automatic-full-access`,
      decision: "approve",
      reason: "automatic full access inside the Host ceiling",
      idempotencyKey: `automatic:${requestId}`,
      now
    })
    return root
  }
}

export function parseWorkspaceAccessRequestInput(
  value: JsonValue
): WorkspaceAccessRequestInput {
  const input = workspaceInput(value)
  const path = requiredWorkspaceString(input, "path")
  if (!isAbsolute(path)) throw new Error("workspace access path must be absolute")
  const effectsValue = input.effects
  if (!Array.isArray(effectsValue) || effectsValue.length === 0) {
    throw new Error("workspace access effects are required")
  }
  const allowed = new Set<WorkspaceFileEffect>([
    "read",
    "write",
    "create",
    "remove"
  ])
  const effects = effectsValue.map((effect) => {
    if (typeof effect !== "string" || !allowed.has(effect as WorkspaceFileEffect)) {
      throw new Error("workspace access effect is invalid")
    }
    return effect as WorkspaceFileEffect
  })
  if (new Set(effects).size !== effects.length || !effects.includes("read")) {
    throw new Error("workspace access effects must include unique read")
  }
  const scopeValue = input.scope
  const scope = scopeValue === undefined ? "turn" : scopeValue
  if (scope !== "turn" && scope !== "session") {
    throw new Error("workspace access scope is invalid")
  }
  const reason =
    input.reason === undefined
      ? "The assistant requested access to this workspace directory."
      : requiredWorkspaceString(input, "reason")
  return {
    path,
    effects: (['read', 'write', 'create', 'remove'] as const).filter((effect) =>
      effects.includes(effect)
    ),
    scope,
    reason
  }
}

export function workspaceAccessRequestId(input: {
  readonly hostId: string
  readonly sessionId: string
  readonly turnId: string
  readonly inputId: string
  readonly toolCallId: string
  readonly input: WorkspaceAccessRequestInput
}): string {
  return `waccess_${digest(input).slice(0, 56)}`
}

export function authorizationRef(requestId: string): string {
  return `${AUTHORIZATION_PREFIX}${opaque(requestId)}`
}

export function workspaceAccessRequestIdFromInvocation(
  hostId: string,
  invocation: Pick<
    ToolInvocation,
    "sessionId" | "turnId" | "inputId" | "toolCallId"
  >,
  input: WorkspaceAccessRequestInput
): string {
  return workspaceAccessRequestId({
    hostId,
    sessionId: invocation.sessionId,
    turnId: invocation.turnId,
    inputId: invocation.inputId,
    toolCallId: invocation.toolCallId,
    input
  })
}

function authorizationRequestId(
  execution: Pick<ToolExecutionRecord, "permission">
): string | undefined {
  if (
    execution.permission === null ||
    typeof execution.permission !== "object" ||
    Array.isArray(execution.permission)
  ) {
    return undefined
  }
  const value = execution.permission as { authorizationRef?: JsonValue }
  if (typeof value.authorizationRef !== "string") return undefined
  if (!value.authorizationRef.startsWith(AUTHORIZATION_PREFIX)) return undefined
  const requestId = value.authorizationRef.slice(AUTHORIZATION_PREFIX.length)
  if (!/^waccess_[A-Za-z0-9]{1,56}$/u.test(requestId)) {
    throw new Error("workspace access authorization reference is invalid")
  }
  return requestId
}

export async function inspectWorkspaceRoot(
  path: string,
  effects: readonly WorkspaceFileEffect[]
): Promise<RootIdentity> {
  const canonical = await realpath(path)
  const metadata = await stat(canonical, { bigint: true })
  if (!metadata.isDirectory()) throw new Error("workspace access path is not a directory")
  return {
    id: `access_${digest(canonical).slice(0, 40)}`,
    path: canonical,
    effects,
    device: String(metadata.dev),
    inode: String(metadata.ino)
  }
}

function validateGrantSubject(
  grant: WorkspaceAccessGrantRecord,
  invocation: Pick<ToolInvocation, "principalId" | "sessionId" | "turnId">
): void {
  // A folder the user granted belongs to the conversation, so every Turn in that
  // Session (chat, plan, goal) may use it; model-requested grants stay principal-bound.
  const principalBound = grant.requestId !== undefined
  if (
    (principalBound && grant.principalId !== invocation.principalId) ||
    grant.sessionId !== invocation.sessionId ||
    (grant.scope === "turn" && grant.turnId !== invocation.turnId)
  ) {
    throw new Error("workspace access grant does not belong to this invocation")
  }
}

function displayDirectory(path: string): string {
  const home = resolve(homedir())
  const child = relative(home, path)
  if (child === "") return "~"
  if (!isAbsolute(child) && child !== ".." && !child.startsWith(`..${sep}`)) {
    return `~/${child.split(sep).join("/")}`
  }
  return path
}
