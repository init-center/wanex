import type { CoreStore } from "@wanex/storage"
import type { SecretStorePort } from "@wanex/runtime/secrets"
import type { WanexLocalCredentialPolicy } from "@wanex/local-credential-store"
import {
  decodeLocalMcpServerEntry,
} from "../codec.js"
import { localMcpServerKey } from "../identity.js"
import type { LocalMcpManagementPort } from "../management.js"
import type {
  LocalMcpNamedValue,
  LocalMcpServerDefinition,
  LocalMcpTransportDefinition,
} from "../model.js"
import {
  createLocalMcpCredentialCoordinator,
  type LocalMcpCredentialCoordinator,
} from "./credentials.js"
import type {
  LocalMcpSettingsNamedValueInput,
  LocalMcpSettingsPort,
  LocalMcpSettingsSaveServerRequest,
  LocalMcpSettingsTransportInput,
} from "./model.js"

export function createLocalMcpSettings(options: {
  readonly storage: Pick<
    CoreStore,
    | "applyConfigMutations"
    | "compareAndApplyConfigMutations"
    | "getConfig"
    | "getConfigEntry"
    | "listConfigEntries"
  >
  readonly oauth?: import("../oauth.js").McpOAuthController
  readonly controller?: import("../generation-controller.js").LocalMcpGenerationController
  readonly management: LocalMcpManagementPort
  readonly credentialStore: SecretStorePort
  readonly credentialPolicy: WanexLocalCredentialPolicy
  readonly defaultWorkingDirectory?: (serverId: string) => Promise<string>
  readonly createSetupId?: () => string
  readonly createRevisionId?: () => string
  readonly now?: () => number
}): LocalMcpSettingsPort {
  const credentials = createLocalMcpCredentialCoordinator(options)
  let tail: Promise<unknown> = Promise.resolve()
  const serialize = async <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation, operation)
    tail = result.then(() => undefined, () => undefined)
    return await result
  }

  async function connectedRevision(serverId: string) {
    const entry = await options.storage.getConfigEntry(localMcpServerKey(serverId));
    if (!entry) throw new Error("MCP server unavailable");
    const definition = decodeLocalMcpServerEntry(entry);
    if (!definition.enabled) throw new Error("MCP server is disabled");
    return definition.capabilityRevision;
  }
  return {
    readServers: async () => { await options.oauth?.reconcile(); return await options.management.readServers(); },
    async beginAuth(request) { if (!options.oauth) throw new Error("OAuth unavailable"); return options.oauth.begin(request); },
    async authStatus(request) { if (!options.oauth) throw new Error("OAuth unavailable"); return options.oauth.status(request); },
    async waitAuth(request, signal) { if (!options.oauth) throw new Error("OAuth unavailable"); return options.oauth.wait(request, signal); },
    async cancelAuth(request) { await options.oauth?.cancel(request); },
    async readDetail(request) {
      const entry = await options.storage.getConfigEntry(localMcpServerKey(request.serverId));
      if (!entry) throw new Error("MCP server unavailable");
      const definition = decodeLocalMcpServerEntry(entry), transport = definition.transport;
      const names = (values: readonly LocalMcpNamedValue[]) => values.map(v => ({ name: v.name, source: { kind: "keep" as const } }));
      return { serverId: definition.serverId, revision: entry.revision, label: definition.label, enabled: definition.enabled, connectTimeoutMs: definition.connectTimeoutMs, requestTimeoutMs: definition.requestTimeoutMs,
        ...(definition.protocolVersion === undefined ? {} : { protocolVersion: definition.protocolVersion }),
        transport: transport.kind === "stdio" ? { ...transport, environment: names(transport.environment) } : { kind: transport.kind, url: transport.url, ...(transport.mode === undefined ? {} : { mode: transport.mode }), ...(transport.oauth === undefined ? {} : { oauth: transport.oauth }), headers: names(transport.headers) } };
    },
    async catalog(request) { if (!options.controller?.catalog) throw new Error("MCP catalog unavailable"); return options.controller.catalog(request.serverId, await connectedRevision(request.serverId)); },
    async previewResource(request) { if (!options.controller?.previewResource) throw new Error("MCP resource unavailable"); return options.controller.previewResource(request.serverId, request.uri, await connectedRevision(request.serverId)); },
    async previewPrompt(request) { if (!options.controller?.previewPrompt) throw new Error("MCP prompt unavailable"); return options.controller.previewPrompt(request.serverId, request.name, request.arguments, await connectedRevision(request.serverId)); },
    stageCredential: async (request) => await serialize(
      async () => await credentials.stageCredential(request)
    ),
    saveServer: async (request) => await serialize(async () => {
      await credentials.reconcile()
      const existing = await options.storage.getConfigEntry(localMcpServerKey(request.serverId));
      const previous = existing && existing.revision === request.expectedRevision ? decodeLocalMcpServerEntry(existing) : undefined;
      const resolvedRequest = request.transport.kind === "stdio" && !request.transport.cwd
        ? { ...request, transport: { ...request.transport, cwd: await options.defaultWorkingDirectory?.(request.serverId) ?? "" } }
        : request
      const prepared = await prepareDefinition(resolvedRequest, credentials, options.createRevisionId, previous)
      const current = await options.storage.getConfigEntry(
        localMcpServerKey(prepared.definition.serverId)
      )
      const retiredSecretRefs = current === null
        ? []
        : credentialRefsFromEntry(current, options.credentialPolicy)
      await credentials.beginMutation({
        serverId: prepared.definition.serverId,
        setupIds: prepared.setups.map((setup) => setup.setupId),
        stagedSecretRefs: prepared.setups.map((setup) => setup.secretRef),
        retiredSecretRefs,
      })
      let result
      try {
        result = await options.management.saveServer({
          definition: prepared.definition,
          expectedRevision: request.expectedRevision,
        })
      } catch (error) {
        const cleanup = await credentials.reconcile().catch(() => ({
          credentialCleanupPending: true,
        }))
        if (cleanup.credentialCleanupPending) {
          throw new AggregateError(
            [error],
            "MCP server save failed and credential cleanup is pending"
          )
        }
        throw error
      }
      const cleanup = await credentials.reconcile().catch(() => ({
        credentialCleanupPending: true,
      }))
      await options.oauth?.reconcile();
      return { ...result, ...cleanup }
    }),
    updateServer: async (request) => await serialize(async () => {
      const cleanup = await credentials.reconcile()
      const key = localMcpServerKey(request.serverId)
      const current = await options.storage.getConfigEntry(key)
      if (current === null) {
        throw new Error(`MCP server is not configured: ${request.serverId}`)
      }
      const definition = decodeLocalMcpServerEntry(current)
      const result = await options.management.saveServer({
        definition: { ...definition, label: request.label },
        expectedRevision: request.expectedRevision,
      })
      await options.oauth?.reconcile();
      return { ...result, ...cleanup }
    }),
    setServerEnabled: async (request) => await serialize(async () => {
      await credentials.reconcile()
      const result = await options.management.setServerEnabled(request);
      await options.oauth?.reconcile();
      return result
    }),
    removeServer: async (request) => await serialize(async () => {
      await credentials.reconcile()
      const current = await options.storage.getConfigEntry(
        localMcpServerKey(request.serverId)
      )
      const retiredSecretRefs = current === null
        ? []
        : credentialRefsFromEntry(current, options.credentialPolicy)
      await credentials.beginMutation({
        serverId: request.serverId,
        setupIds: [],
        stagedSecretRefs: [],
        retiredSecretRefs,
      })
      let result
      try {
        result = await options.management.removeServer(request)
      } catch (error) {
        const cleanup = await credentials.reconcile().catch(() => ({
          credentialCleanupPending: true,
        }))
        if (cleanup.credentialCleanupPending) {
          throw new AggregateError(
            [error],
            "MCP server removal failed and credential cleanup is pending"
          )
        }
        throw error
      }
      const cleanup = await credentials.reconcile().catch(() => ({
        credentialCleanupPending: true,
      }))
      await options.oauth?.reconcile();
      return { ...result, ...cleanup }
    }),
    reloadServers: async (request) => await serialize(async () => {
      await credentials.reconcile()
      return await options.management.reloadServers(request)
    }),
    reconcileCredentials: async () => await serialize(
      async () => await credentials.reconcile()
    ),
  }
}

async function prepareDefinition(
  request: LocalMcpSettingsSaveServerRequest,
  credentials: LocalMcpCredentialCoordinator,
  createRevisionId: (() => string) | undefined,
  previous?: LocalMcpServerDefinition
): Promise<{
  readonly definition: LocalMcpServerDefinition
  readonly setups: readonly { readonly setupId: string; readonly secretRef: string }[]
}> {
  const setups: { readonly setupId: string; readonly secretRef: string }[] = []
  const transport = await prepareTransport(
    request.serverId,
    request.transport,
    credentials,
    setups,
    previous?.transport
  )
  const revision = (createRevisionId ?? (() => globalThis.crypto.randomUUID()))()
  const definition: LocalMcpServerDefinition = {
    kind: "assistant-host.mcp-server",
    serverId: request.serverId,
    label: request.label,
    enabled: request.enabled,
    capabilityRevision: `settings-${revision}`,
    connectTimeoutMs: request.connectTimeoutMs,
    requestTimeoutMs: request.requestTimeoutMs,
    ...(request.protocolVersion === undefined ? {} : { protocolVersion: request.protocolVersion }),
    transport,
  }
  return { definition, setups: Object.freeze(setups) }
}

async function prepareTransport(
  serverId: string,
  transport: LocalMcpSettingsTransportInput,
  credentials: LocalMcpCredentialCoordinator,
  setups: { setupId: string; secretRef: string }[],
  previous?: LocalMcpTransportDefinition
): Promise<LocalMcpTransportDefinition> {
  if (transport.kind === "stdio") {
    return {
      kind: "stdio",
      command: transport.command,
      args: transport.args,
      cwd: transport.cwd,
      environment: await prepareNamedValues(
        serverId,
        transport.kind,
        transport.environment,
        credentials,
        setups,
        previous?.kind === "stdio" ? previous.environment : []
      ),
      ...(transport.maxBufferBytes === undefined
        ? {}
        : { maxBufferBytes: transport.maxBufferBytes }),
    }
  }
  return {
    kind: "streamable_http",
    url: transport.url,
    ...(transport.mode === undefined ? {} : { mode: transport.mode }),
    ...(transport.oauth === undefined ? {} : { oauth: transport.oauth }),
    headers: await prepareNamedValues(
      serverId,
      transport.kind,
      transport.headers,
      credentials,
      setups,
      previous?.kind === "streamable_http" ? previous.headers : []
    ),
  }
}

async function prepareNamedValues(
  serverId: string,
  transport: "stdio" | "streamable_http",
  values: readonly LocalMcpSettingsNamedValueInput[],
  credentials: LocalMcpCredentialCoordinator,
  setups: { setupId: string; secretRef: string }[],
  previous: readonly LocalMcpNamedValue[]
): Promise<LocalMcpNamedValue[]> {
  return await Promise.all(values.map(async (value) => {
    if (value.source.kind === "empty") return { name: value.name, source: { kind: "literal" as const, value: "" } };
    if (value.source.kind === "keep") {
      const old = previous.find(v => v.name === value.name);
      if (!old) throw new Error("MCP saved credential slot unavailable");
      return old;
    }
    const setup = await credentials.resolveSetup({
      setupId: value.source.setupId,
      serverId,
      transport,
      name: value.name,
    })
    if (setups.some((candidate) => candidate.setupId === setup.setupId)) {
      throw new Error("MCP credential setup cannot be used more than once")
    }
    setups.push(setup)
    return {
      name: value.name,
      source: { kind: "credential", ref: setup.secretRef },
    }
  }))
}

function credentialRefsFromEntry(
  entry: Parameters<typeof decodeLocalMcpServerEntry>[0],
  policy: WanexLocalCredentialPolicy
): readonly string[] {
  let definition: LocalMcpServerDefinition
  try {
    definition = decodeLocalMcpServerEntry(entry)
  } catch {
    return []
  }
  const values = definition.transport.kind === "stdio"
    ? definition.transport.environment
    : definition.transport.headers
  return [...new Set(values.flatMap((value) =>
    value.source.kind === "credential" && policy.ownsRef(value.source.ref)
      ? [value.source.ref]
      : []
  ))].sort()
}
