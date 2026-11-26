import { LinePresentationError, createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type { Terminal } from "@earendil-works/pi-tui"
import type { ModelEndpoint } from "@wanex/protocol"
import type {
  Shell,
  ShellOptions
} from "@wanex/assistant"
import {
  resolveCredentialEndpoints,
  unresolvedConversationModel
} from "@wanex/assistant"
import type {
  WanexAppProviderMutationCoordinator
} from "@wanex/app/provider-mutation"
import { wanexLocalCredentialPolicy } from "@wanex/local-credential-store"
import { normalizeModelEndpoint } from "@wanex/runtime/provider"
import type { SecretStorePort } from "@wanex/runtime/secrets"
import { collectTuiProviderSetup } from "./onboarding.js"
import {
  readTuiProviderCredential,
  readTuiProviderSetupInput
} from "./input.js"
import { terminalSingleLineText } from "../full-screen/terminal-text.js"
import { TuiTrustedTerminalReader } from "../host/terminal-reader.js"

const MAX_MODEL_ID_BYTES = 256
type ProviderList = Awaited<
  ReturnType<Shell["modelEndpoints"]["listModelEndpoints"]>
>
type ProviderEndpoint = ProviderList["endpoints"][number]

export interface TuiTrustedProviderHost
  extends NonNullable<ShellOptions["trustedProviderHost"]> {
  bindMutationCoordinator(
    coordinator: WanexAppProviderMutationCoordinator
  ): void | (() => void)
  manage(options: {
    readonly listModelEndpoints:
      Shell["modelEndpoints"]["listModelEndpoints"]
  }): Promise<void>
}

interface ProviderConnectionGroup {
  readonly connectionId: string
  readonly endpoints: readonly ProviderEndpoint[]
}

export function createTuiTrustedProviderHost(options: {
  readonly terminal: Terminal
  readonly signal?: AbortSignal
  readonly namespace: string
  readonly credentialStore: SecretStorePort
  readonly localization?: LineLocalization
}): TuiTrustedProviderHost {
  const localization = options.localization ?? createLineLocalization()
  let coordinator: WanexAppProviderMutationCoordinator | undefined
  let managing = false

  return {
    credentialStore: options.credentialStore,
    credentialPolicy: wanexLocalCredentialPolicy({
      namespace: options.namespace,
      scheme: options.credentialStore.scheme
    }),
    bindMutationCoordinator(value) {
      if (coordinator !== undefined) {
        throw new LinePresentationError("host_trustedProviderCoordinatorIsAlreadyBound")
      }
      coordinator = value
      return () => {
        if (coordinator === value) coordinator = undefined
      }
    },
    async requestInitialReplacement(endpoints) {
      const active = endpoints.endpoints.find((endpoint) => endpoint.active)
      const hasConfiguredSelection = active !== undefined &&
        (active.protocol.id === "fake" || active.credentialConfigured)
      const canSelectSavedModel = active === undefined &&
        endpoints.endpoints.some(endpoint => endpoint.credentialConfigured)
      if (hasConfiguredSelection || canSelectSavedModel) {
        return undefined
      }

      const input = await collectTuiProviderSetup({
        localization,
        terminal: options.terminal,
        ...(options.signal === undefined ? {} : { signal: options.signal })
      })
      const resolved = resolveSetup(input)
      return {
        connectionId: resolved.connectionId,
        credential: input.credential,
        modelEndpoints: [resolved.conversationEndpoint],
        makeActiveEndpointId: resolved.conversationEndpoint.id
      }
    },
    async manage(management) {
      if (managing) throw new LinePresentationError("host_providerManagementIsAlreadyActive")
      const mutation = coordinator
      if (mutation === undefined) {
        throw new LinePresentationError("host_trustedProviderCoordinatorIsNotBound")
      }
      managing = true
      const reader = new TuiTrustedTerminalReader({
        localization,
        terminal: options.terminal,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        cancellationMessage: "Provider management was cancelled",
        cancellationMessageKey: "host_providerManagementWasCancelled"
      })
      reader.start()
      try {
        options.terminal.setTitle(localization.t("host_wanexProviderManagement", { ns: "terminalLine" }))
        while (true) {
          options.terminal.clearScreen()
          const providers = await management.listModelEndpoints()
          renderProviders(reader, providers)
          reader.write([
            localization.t("host_1AddProvider", { ns: "terminalLine" }),
            localization.t("host_2RotateCredential", { ns: "terminalLine" }),
            localization.t("host_3EditModelID", { ns: "terminalLine" }),
            localization.t("host_4RemoveProvider", { ns: "terminalLine" }),
            localization.t("host_5BackToWanex", { ns: "terminalLine" }),
            ""
          ].join("\r\n"))
          const action = await readChoice(reader, localization.t("host_action15", { ns: "terminalLine" }), 5)
          if (action === 5) return
          try {
            if (action === 1) {
              await addProvider(reader, providers, mutation)
            } else {
              const group = await selectConnection(reader, providers)
              if (action === 2) {
                await rotateCredential(reader, group, mutation)
              } else if (action === 3) {
                await editModelId(reader, group, mutation)
              } else {
                await removeProvider(reader, group, mutation)
              }
            }
          } catch (error) {
            reader.write(localization.t("host_providerOperationFailed", { ns: "terminalLine", error: safeText(error instanceof LinePresentationError ? error.display(localization) : error) }))
          }
          await reader.readLine({
            prompt: localization.t("host_pressEnterToContinue", { ns: "terminalLine" }),
            maxBytes: 0,
            allowEmpty: true
          })
        }
      } finally {
        managing = false
        await reader.stop()
      }
    }
  }
}

async function addProvider(
  reader: TuiTrustedTerminalReader,
  providers: ProviderList,
  coordinator: WanexAppProviderMutationCoordinator
): Promise<void> {
  reader.write(reader.localization.t("host_addProvider", { ns: "terminalLine" }))
  const input = await readTuiProviderSetupInput(reader)
  const resolved = resolveSetup(input)
  if (providers.endpoints.some(
    (endpoint) => endpoint.connection.id === resolved.connectionId
  )) {
    throw new LinePresentationError("host_providerConnectionAlreadyExistsUseRotateOrEditInstead")
  }
  const credential = await readTuiProviderCredential(reader)
  reader.write(reader.localization.t("host_applyingProviderConfiguration", { ns: "terminalLine" }))
  await coordinator.replace({
    connectionId: resolved.connectionId,
    credential,
    modelEndpoints: [resolved.conversationEndpoint],
    activateByDefault: providers.endpoints.length === 0
  })
  reader.write(reader.localization.t("host_providerAdded", { ns: "terminalLine" }))
}

async function rotateCredential(
  reader: TuiTrustedTerminalReader,
  group: ProviderConnectionGroup,
  coordinator: WanexAppProviderMutationCoordinator
): Promise<void> {
  const credential = await readTuiProviderCredential(reader)
  reader.write(reader.localization.t("host_rotatingCredential", { ns: "terminalLine" }))
  await coordinator.replace({
    connectionId: group.connectionId,
    credential,
    modelEndpoints: reconstructEndpoints(group.endpoints),
    ...activeReplacement(group)
  })
  reader.write(reader.localization.t("host_credentialRotated", { ns: "terminalLine" }))
}

async function editModelId(
  reader: TuiTrustedTerminalReader,
  group: ProviderConnectionGroup,
  coordinator: WanexAppProviderMutationCoordinator
): Promise<void> {
  const endpoint = group.endpoints.length === 1
    ? group.endpoints[0]!
    : await selectEndpoint(reader, group.endpoints)
  const modelId = await reader.readLine({
    prompt: reader.localization.t("host_newModelIDFor", { ns: "terminalLine", id: safeText(endpoint.model.id) }),
    maxBytes: MAX_MODEL_ID_BYTES
  })
  const replacements = group.endpoints.map((candidate) =>
    reconstructEndpoint(
      candidate.id === endpoint.id
        ? { ...candidate, model: { ...candidate.model, id: modelId } }
        : candidate
    )
  )
  reader.write(reader.localization.t("host_applyingModelConfiguration", { ns: "terminalLine" }))
  await coordinator.replace({
    connectionId: group.connectionId,
    modelEndpoints: replacements,
    ...activeReplacement(group)
  })
  reader.write(reader.localization.t("host_modelIDUpdated", { ns: "terminalLine" }))
}

async function removeProvider(
  reader: TuiTrustedTerminalReader,
  group: ProviderConnectionGroup,
  coordinator: WanexAppProviderMutationCoordinator
): Promise<void> {
  const confirmation = await reader.readLine({
    prompt: reader.localization.t("host_typeREMOVEToDelete", { ns: "terminalLine", connectionId: safeText(group.connectionId) }),
    maxBytes: 6
  })
  if (confirmation !== "REMOVE") {
    reader.write(reader.localization.t("host_providerRemovalCancelled", { ns: "terminalLine" }))
    return
  }
  reader.write(reader.localization.t("host_removingProvider", { ns: "terminalLine" }))
  const result = await coordinator.remove({ connectionId: group.connectionId })
  reader.write(
    result.activeEndpointId === undefined
      ? reader.localization.t("host_providerRemovedSelectModel", { ns: "terminalLine" })
      : reader.localization.t("host_providerRemovedActiveModel", { ns: "terminalLine", activeEndpointId: safeText(result.activeEndpointId) })
  )
}

async function selectConnection(
  reader: TuiTrustedTerminalReader,
  providers: ProviderList
): Promise<ProviderConnectionGroup> {
  const groups = providerGroups(providers).filter((group) =>
    group.endpoints.some((endpoint) => endpoint.protocol.id !== "fake")
  )
  if (groups.length === 0) {
    throw new LinePresentationError("host_noManageableProviderConnectionIsConfigured")
  }
  reader.write("\r\n")
  groups.forEach((group, index) => {
    const active = group.endpoints.some((endpoint) => endpoint.active)
    const models = group.endpoints.map((endpoint) => endpoint.model.id).join(", ")
    reader.write(
      `  ${index + 1}. ${safeText(group.connectionId)}` +
      ` / ${safeText(models)}${active ? reader.localization.t("host_active", { ns: "terminalLine" }) : ""}\r\n`
    )
  })
  const choice = await readChoice(
    reader,
    reader.localization.t("host_provider1", { ns: "terminalLine", length: groups.length }),
    groups.length
  )
  return groups[choice - 1]!
}

async function selectEndpoint(
  reader: TuiTrustedTerminalReader,
  endpoints: readonly ProviderEndpoint[]
): Promise<ProviderEndpoint> {
  reader.write("\r\n")
  endpoints.forEach((endpoint, index) => {
    reader.write(
      `  ${index + 1}. ${safeText(endpoint.model.id)} (${safeText(endpoint.id)})\r\n`
    )
  })
  const choice = await readChoice(
    reader,
    reader.localization.t("host_model1", { ns: "terminalLine", length: endpoints.length }),
    endpoints.length
  )
  return endpoints[choice - 1]!
}

async function readChoice(
  reader: TuiTrustedTerminalReader,
  prompt: string,
  count: number
): Promise<number> {
  while (true) {
    const value = await reader.readLine({
      prompt,
      maxBytes: String(count).length
    })
    const choice = Number(value)
    if (Number.isInteger(choice) && choice >= 1 && choice <= count) {
      return choice
    }
    reader.write(reader.localization.t("host_chooseANumberFrom1To", { ns: "terminalLine", count: count }))
  }
}

function renderProviders(
  reader: TuiTrustedTerminalReader,
  providers: ProviderList
): void {
  reader.write(reader.localization.t("host_wanexProviderManagementConfiguredProviders", { ns: "terminalLine" }))
  if (providers.endpoints.length === 0) {
    reader.write(reader.localization.t("host_none", { ns: "terminalLine" }))
    return
  }
  for (const group of providerGroups(providers)) {
    reader.write(`  ${safeText(group.connectionId)}\r\n`)
    for (const endpoint of group.endpoints) {
      const status = [
        endpoint.active ? reader.localization.t("semantic_active", { ns: "terminalLine" }) : reader.localization.t("semantic_inactive", { ns: "terminalLine" }),
        endpoint.protocol.id === "fake"
          ? reader.localization.t("semantic_no_credential", { ns: "terminalLine" })
          : endpoint.credentialConfigured
            ? reader.localization.t("semantic_credential_configured", { ns: "terminalLine" })
            : reader.localization.t("semantic_credential_required", { ns: "terminalLine" })
      ].join(", ")
      reader.write(
        `    ${safeText(endpoint.connection.providerId)} / ` +
        `${safeText(endpoint.model.id)} [${status}]\r\n`
      )
    }
  }
}

function providerGroups(providers: ProviderList): readonly ProviderConnectionGroup[] {
  const groups = new Map<string, ProviderEndpoint[]>()
  for (const endpoint of providers.endpoints) {
    const current = groups.get(endpoint.connection.id) ?? []
    current.push(endpoint)
    groups.set(endpoint.connection.id, current)
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([connectionId, endpoints]) => ({
      connectionId,
      endpoints: endpoints.sort((left, right) => left.id.localeCompare(right.id))
    }))
}

function reconstructEndpoints(
  endpoints: readonly ProviderEndpoint[]
): readonly ModelEndpoint[] {
  return endpoints.map(reconstructEndpoint)
}

function reconstructEndpoint(endpoint: ProviderEndpoint): ModelEndpoint {
  return normalizeModelEndpoint({
    id: endpoint.id,
    connection: endpoint.connection,
    protocol: endpoint.protocol,
    model: endpoint.model
  })
}

function activeReplacement(group: ProviderConnectionGroup): {
  readonly makeActiveEndpointId?: string
  readonly activateByDefault: false
} {
  const active = group.endpoints.find((endpoint) => endpoint.active)
  return {
    ...(active === undefined ? {} : { makeActiveEndpointId: active.id }),
    activateByDefault: false
  }
}

function resolveSetup(input: Parameters<
  typeof resolveCredentialEndpoints
>[0]) {
  return resolveCredentialEndpoints(input, {
    resolveConversationModel(providerId, modelId) {
      return unresolvedConversationModel(providerId, modelId)
    }
  })
}

function safeText(value: unknown): string {
  const text = value instanceof Error ? value.message : String(value)
  return terminalSingleLineText(text, { maxWidth: 512, fallback: "unknown" })
}
