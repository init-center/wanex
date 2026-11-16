import { WanexMcpRuntimeClient, McpConnectionError, McpUnauthorizedError, type McpOAuthProvider } from "@wanex/mcp/client"
import { oauthTransportFetch } from "./oauth.js"
import {
  NativeChildSupervisor,
  NativeExecutionEnvironment,
  type ExecutionEnvironment,
  type ExecutionScope,
} from "@wanex/runtime/execution"
import type { SecretResolverPort } from "@wanex/runtime/secrets"
import { ToolRegistry } from "@wanex/runtime/tools"
import type { CoreStore } from "@wanex/storage"
import { loadLocalMcpServerDefinitions } from "./definition-store.js"
import type {
  LocalMcpComposition,
  LocalMcpFailureCategory,
  LocalMcpNamedValue,
  LocalMcpServerDefinition,
  LocalMcpServerStatus,
} from "./model.js"

const PREPARE_CONCURRENCY = 4

interface PreparedMcpMember {
  readonly capabilityRevision: string
  readonly client: WanexMcpRuntimeClient
  readonly scope?: ExecutionScope
  readonly registry: ToolRegistry
  readonly status: LocalMcpServerStatus
}
interface SharedMcpMember {
  readonly member: PreparedMcpMember
  owners: number
  readonly dispose: () => Promise<void>
}
const compositionEntries = new WeakMap<LocalMcpComposition, ReadonlyMap<string, string>>()
const compositionMembers = new WeakMap<LocalMcpComposition, readonly SharedMcpMember[]>()

export async function prepareLocalMcpComposition(options: {
  readonly storage: Pick<CoreStore, "listConfigEntries">
  readonly secretResolver: SecretResolverPort
  readonly serviceBin?: string
  readonly oauthProvider?: (definition: LocalMcpServerDefinition) => Promise<McpOAuthProvider | undefined>
  readonly reuse?: LocalMcpComposition
  readonly serverId?: string
  readonly expectedRevision?: number
}): Promise<LocalMcpComposition> {
  const loaded = await loadLocalMcpServerDefinitions(options.storage)
  const previous = options.reuse === undefined ? undefined : compositionMembers.get(options.reuse)
  if (options.serverId !== undefined && (!previous || !unchangedPeers(compositionEntries.get(options.reuse!), loaded.entryFingerprints, options.serverId) || !loaded.definitions.some(d => d.serverId === options.serverId && d.enabled) || loaded.revisions.get(options.serverId) !== options.expectedRevision))
    throw new Error("MCP configuration changed before scoped reconnect")
  const definitions = options.serverId === undefined ? loaded.definitions : loaded.definitions.filter(d => d.serverId === options.serverId)
  const enabledStdio = definitions.some(
    (definition) => definition.enabled && definition.transport.kind === "stdio"
  )
  const executionEnvironment = enabledStdio && options.serviceBin !== undefined
    ? new NativeExecutionEnvironment({
        environmentId: "native_assistant_mcp",
        strategy: {
          kind: "supervised",
          childSupervisor: new NativeChildSupervisor({
            serviceBin: options.serviceBin,
          }),
        },
        managedProcess: true,
      })
    : undefined
  const members: SharedMcpMember[] = []
  const statuses: LocalMcpServerStatus[] = options.serverId === undefined ? [...loaded.failures] : [...options.reuse!.status().filter(s => s.serverId !== options.serverId)]
  // Each live member owns the environment until its last composition releases it.
  let environmentOwners = 1
  const releaseEnvironment = async () => { if (--environmentOwners === 0) await executionEnvironment?.close() }

  try {
    const prepared = await mapWithConcurrency(
      definitions,
      PREPARE_CONCURRENCY,
      async (definition) => await prepareDefinition({
        definition,
        secretResolver: options.secretResolver,
        ...(options.oauthProvider === undefined ? {} : { oauthProvider: options.oauthProvider }),
        ...(executionEnvironment === undefined
          ? {}
          : { executionEnvironment }),
      })
    )
    // Give every successful preparation an owner before any registry work can fail.
    const fresh = prepared.flatMap(item => {
      if ("failure" in item) { statuses.push(item.status); return [] }
      environmentOwners++
      const shared: SharedMcpMember = { member: item, owners: 1, dispose: async () => {
        try { await disposeMember(item) } finally { await releaseEnvironment() }
      } }
      members.push(shared)
      return [shared]
    })
    const aggregate = new ToolRegistry()
    if (options.serverId !== undefined) {
      for (const shared of previous!) {
        if (shared.member.status.serverId === options.serverId) continue
        shared.owners++
        members.push(shared)
        mergeRegistry(aggregate, shared.member.registry)
      }
    }
    for (const shared of fresh) {
      try {
        mergeRegistry(aggregate, shared.member.registry)
        statuses.push(shared.member.status)
      } catch {
        members.splice(members.indexOf(shared), 1)
        await releaseMember(shared)
        statuses.push(failedStatus(shared.member.status, "tool_collision"))
      }
    }
    statuses.sort(compareStatus)
    const composition = createComposition({
      fingerprint: loaded.fingerprint,
      members,
      statuses,
      ...(aggregate.list().length === 0 ? {} : { tools: aggregate }),
    })
    compositionEntries.set(composition, loaded.entryFingerprints)
    return composition
  } catch (error) {
    await Promise.allSettled(members.map(releaseMember))
    throw error
  } finally {
    await releaseEnvironment()
  }
}

async function prepareDefinition(options: {
  readonly definition: LocalMcpServerDefinition
  readonly oauthProvider?: (definition: LocalMcpServerDefinition) => Promise<McpOAuthProvider | undefined>
  readonly secretResolver: SecretResolverPort
  readonly executionEnvironment?: ExecutionEnvironment
}): Promise<PreparedMcpMember | {
  readonly failure: true
  readonly status: LocalMcpServerStatus
}> {
  const definition = options.definition
  const baseStatus = {
    serverId: definition.serverId,
    label: definition.label,
    transport: definition.transport.kind,
    toolCount: 0,
  } as const
  if (!definition.enabled) {
    return { failure: true, status: { ...baseStatus, state: "stopped" } }
  }
  let scope: ExecutionScope | undefined
  let client: WanexMcpRuntimeClient | undefined
  let stage: "credential" | "execution" | "connect" | "discover" = "credential"
  try {
    const transport = definition.transport
    if (transport.kind === "stdio") {
      const environment = await resolveNamedValues(
        transport.environment,
        options.secretResolver,
        definition.serverId
      )
      stage = "execution"
      if (options.executionEnvironment === undefined) {
        throw new Error("MCP stdio execution is unavailable")
      }
      scope = await options.executionEnvironment.bind({
        scopeId: `assistant_mcp_${definition.serverId}`,
        policy: {
          revision: 1,
          filesystem: {
            roots: [{ id: "mcp_cwd", effects: ["read"] }],
            maxReadBytes: 1,
            maxDirectoryEntries: 1,
          },
          process: {
            oneShot: false,
            managed: true,
            cleanup: "durable_supervisor",
            environmentVariables: transport.environment.map((value) => value.name),
          },
          network: "unrestricted",
          isolation: "none",
          pty: false,
        },
        fileSystemRoots: [{ id: "mcp_cwd", path: transport.cwd }],
      })
      stage = "connect"
      client = new WanexMcpRuntimeClient({
        id: definition.serverId,
        capabilityRevision: definition.capabilityRevision,
        namePrefix: definition.serverId,
        connectTimeoutMs: definition.connectTimeoutMs,
        requestTimeoutMs: definition.requestTimeoutMs,
        ...(definition.protocolVersion === undefined ? {} : { protocolVersion: definition.protocolVersion }),
        transport: {
          kind: "stdio",
          command: transport.command,
          args: transport.args,
          cwd: transport.cwd,
          execution: scope,
          ...(environment.size === 0
            ? {}
            : { env: Object.fromEntries(environment) }),
          ...(transport.maxBufferBytes === undefined
            ? {}
            : { maxBufferSize: transport.maxBufferBytes }),
        },
      })
    } else {
      const headers = await resolveNamedValues(
        transport.headers,
        options.secretResolver,
        definition.serverId
      )
      stage = "connect"
      const authProvider = transport.oauth ? await options.oauthProvider?.(definition) : undefined;
      if (transport.oauth && !authProvider) throw new McpUnauthorizedError();
      client = new WanexMcpRuntimeClient({
        id: definition.serverId,
        capabilityRevision: definition.capabilityRevision,
        namePrefix: definition.serverId,
        connectTimeoutMs: definition.connectTimeoutMs,
        requestTimeoutMs: definition.requestTimeoutMs,
        ...(definition.protocolVersion === undefined ? {} : { protocolVersion: definition.protocolVersion }),
        transport: {
          kind: "streamable_http",
          ...(transport.mode === undefined ? {} : { mode: transport.mode }),
          url: transport.url,
          ...(authProvider === undefined ? {} : { authProvider }),
          ...(authProvider === undefined ? {} : { fetch: oauthTransportFetch }),
          ...(headers.size === 0 ? {} : { headers: Object.fromEntries(headers) }),
        },
      })
    }
    await client.start()
    stage = "discover"
    const registry = await client.createRegistry()
    return {
      capabilityRevision: definition.capabilityRevision,
      client,
      ...(scope === undefined ? {} : { scope }),
      registry,
      status: {
        ...baseStatus,
        state: "ready",
        toolCount: registry.list().length,
        ...(client.status().connection ? { connection: client.status().connection! } : {}),
      },
    }
  } catch (error) {
    await client?.dispose().catch(() => undefined)
    await scope?.close().catch(() => undefined)
    return {
      failure: true,
      status: {
        ...baseStatus,
        state: "failed",
        failure: error instanceof McpUnauthorizedError ? "authentication_required" : error instanceof McpConnectionError ? error.category : failureForStage(stage),
      },
    }
  }
}

async function resolveNamedValues(
  values: readonly LocalMcpNamedValue[],
  secretResolver: SecretResolverPort,
  serverId: string
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>()
  for (const value of values) {
    if (value.source.kind === "literal") {
      resolved.set(value.name, value.source.value)
      continue
    }
    const secret = await secretResolver.resolve(value.source.ref, {
      credentialId: `mcp:${serverId}:${value.name}`,
    })
    try {
      resolved.set(value.name, secret.reveal())
    } finally {
      secret.dispose()
    }
  }
  return resolved
}

function mergeRegistry(target: ToolRegistry, source: ToolRegistry): void {
  const descriptors = source.list()
  for (const descriptor of descriptors) {
    if (target.get(descriptor.name) !== undefined) {
      throw new Error(`MCP Tool name is duplicated: ${descriptor.name}`)
    }
  }
  for (const descriptor of descriptors) {
    const definition = source.get(descriptor.name)
    if (definition === undefined) {
      throw new Error(`MCP registry changed during composition: ${descriptor.name}`)
    }
    target.register(definition)
  }
}

function createComposition(options: {
  readonly fingerprint: string
  readonly members: readonly SharedMcpMember[]
  readonly statuses: readonly LocalMcpServerStatus[]
  readonly tools?: ToolRegistry
}): LocalMcpComposition {
  let disposePromise: Promise<void> | undefined
  let disposed = false
  const statuses = freezeStatuses(options.statuses)
  const stoppedStatuses = freezeStatuses(statuses.map((status) => {
    if (status.state !== "ready") return status
    const stopped = { ...status, state: "stopped" as const }
    delete stopped.connection
    return stopped
  }))
  function member(serverId: string, revision?: string) {
    if (disposed) throw new Error("MCP composition is disposed");
    const entry = options.members.map(m => m.member).find(m => m.status.serverId === serverId && m.client.status().started);
    if (!entry || revision !== undefined && entry.capabilityRevision !== revision) throw new Error("MCP server configuration is not connected");
    return entry;
  }
  const composition: LocalMcpComposition = {
    fingerprint: options.fingerprint,
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    status: () => disposed ? stoppedStatuses : statuses,
    async catalog(serverId, revision) { return await member(serverId, revision).client.readCatalog(); },
    async previewResource(serverId, uri, revision) { return await member(serverId, revision).client.previewResource(uri); },
    async previewPrompt(serverId, name, args, revision) { return await member(serverId, revision).client.previewPrompt(name, args); },
    dispose() {
      disposePromise ??= disposeComposition(options).then(() => {
        disposed = true
      })
      return disposePromise
    },
  }
  compositionMembers.set(composition, options.members)
  return composition
}

function freezeStatuses(
  statuses: readonly LocalMcpServerStatus[]
): readonly LocalMcpServerStatus[] {
  return Object.freeze(statuses.map((status) => Object.freeze({ ...status })))
}

async function disposeComposition(options: {
  readonly members: readonly SharedMcpMember[]
}): Promise<void> {
  const memberResults = await Promise.allSettled(
    options.members.map(releaseMember)
  )
  const memberFailure = memberResults.find(
    (result): result is PromiseRejectedResult => result.status === "rejected"
  )
  if (memberFailure !== undefined) throw memberFailure.reason
}

async function releaseMember(shared: SharedMcpMember): Promise<void> {
  if (--shared.owners === 0) await shared.dispose()
}

async function disposeMember(member: PreparedMcpMember): Promise<void> {
  let failure: unknown
  try {
    await member.client.dispose()
  } catch (error) {
    failure = error
  }
  try {
    await member.scope?.close()
  } catch (error) {
    failure ??= error
  }
  if (failure !== undefined) throw failure
}

function failedStatus(
  status: LocalMcpServerStatus,
  failure: LocalMcpFailureCategory
): LocalMcpServerStatus {
  return { ...status, state: "failed", toolCount: 0, failure }
}

function failureForStage(
  stage: "credential" | "execution" | "connect" | "discover"
): LocalMcpFailureCategory {
  switch (stage) {
    case "credential": return "credential_unavailable"
    case "execution": return "execution_unavailable"
    case "connect": return "connect_failed"
    case "discover": return "discovery_failed"
  }
}

function compareStatus(
  left: LocalMcpServerStatus,
  right: LocalMcpServerStatus
): number {
  return (left.serverId ?? "\uffff").localeCompare(right.serverId ?? "\uffff")
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  concurrency: number,
  map: (value: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(values.length)
  let next = 0
  const workers = Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (true) {
        const index = next
        next += 1
        if (index >= values.length) return
        results[index] = await map(values[index]!)
      }
    }
  )
  await Promise.all(workers)
  return results
}

function unchangedPeers(previous: ReadonlyMap<string, string> | undefined, next: ReadonlyMap<string, string>, target: string): boolean {
  if (!previous) return false
  const keys = new Set([...previous.keys(), ...next.keys()])
  return [...keys].every(key => key === target || previous.get(key) === next.get(key))
}
