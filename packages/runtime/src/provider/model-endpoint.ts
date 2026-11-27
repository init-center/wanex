import { validateModelReasoningSelection } from "@wanex/protocol"
import { createHash } from "node:crypto"
import type {
  JsonValue,
  ModelDescriptor,
  ModelEndpoint,
  ModelEndpointExecutionBinding,
  ProviderConnection,
  ProviderProtocolDescriptor
} from "@wanex/protocol"
import type { CoreStore } from "@wanex/storage"
import type { SecretResolverPort } from "../secrets/index.js"
import { AnthropicAdapter } from "./adapters/anthropic.js"
import { GeminiAdapter } from "./adapters/gemini.js"
import { FakeProviderAdapter } from "./adapters/fake.js"
import { OpenAICompatibleAdapter } from "./adapters/openai-compatible.js"
import { OpenAIResponsesAdapter } from "./adapters/openai-responses.js"
import { assertConversationModelSupported, normalizeModelDescriptor } from "./model-descriptor.js"
import type { ProviderAdapter } from "./types.js"

export interface ModelEndpointSummary {
  readonly reasoningOptionId?: string
  readonly id: string
  readonly connection: Omit<ProviderConnection, "secretRef">
  readonly protocol: ProviderProtocolDescriptor
  readonly model: ModelDescriptor
  readonly credentialConfigured: boolean
}

export function modelEndpointConfigKey(endpointId: string): string {
  return `model.endpoint.${requireNonEmpty(endpointId, "model endpoint id")}`
}

export function modelEndpointToJson(endpoint: ModelEndpoint): JsonValue {
  return serializeNormalizedModelEndpoint(normalizeModelEndpoint(endpoint))
}

function serializeNormalizedModelEndpoint(normalized: ModelEndpoint): JsonValue {
  return {
    id: normalized.id,
    ...(normalized.reasoningOptionId === undefined ? {} : { reasoningOptionId: normalized.reasoningOptionId }),
    connection: {
      id: normalized.connection.id,
      providerId: normalized.connection.providerId,
      ...(normalized.connection.baseUrl === undefined
        ? {}
        : { baseUrl: normalized.connection.baseUrl }),
      ...(normalized.connection.secretRef === undefined
        ? {}
        : { secretRef: normalized.connection.secretRef })
    },
    protocol: {
      id: normalized.protocol.id,
      ...(normalized.protocol.version === undefined
        ? {}
        : { version: normalized.protocol.version })
    },
    model: modelDescriptorToJson(normalized.model)
  }
}

function digestNormalizedModelEndpoint(normalized: ModelEndpoint): string {
  return createHash("sha256")
    .update(stableJson(serializeNormalizedModelEndpoint(normalized)))
    .digest("hex")
}

export function modelEndpointFromJson(value: JsonValue): ModelEndpoint {
  const endpoint = expectRecord(value, "model endpoint")
  return normalizeModelEndpoint({
    id: expectString(endpoint.id, "model endpoint id"),
    ...(endpoint.reasoningOptionId === undefined ? {} : { reasoningOptionId: expectString(endpoint.reasoningOptionId, "reasoning option") }),
    connection: providerConnectionFromJson(endpoint.connection),
    protocol: providerProtocolFromJson(endpoint.protocol),
    model: modelDescriptorFromJson(endpoint.model)
  })
}

export function normalizeModelEndpoint(endpoint: ModelEndpoint): ModelEndpoint {
  validateModelReasoningSelection(endpoint.model, endpoint.protocol.id, endpoint.reasoningOptionId)
  return {
    ...(endpoint.reasoningOptionId === undefined ? {} : { reasoningOptionId: endpoint.reasoningOptionId }),
    id: requireNonEmpty(endpoint.id, "model endpoint id"),
    connection: normalizeProviderConnection(endpoint.connection),
    protocol: {
      id: requireNonEmpty(endpoint.protocol.id, "provider protocol id"),
      ...(endpoint.protocol.version === undefined
        ? {}
        : {
            version: requireNonEmpty(
              endpoint.protocol.version,
              "provider protocol version"
            )
          })
    },
    model: normalizeModelDescriptor(endpoint.model)
  }
}

export function normalizeProviderConnection(connection: ProviderConnection): ProviderConnection {
  return {
    id: requireNonEmpty(connection.id, "provider connection id"),
    providerId: requireNonEmpty(connection.providerId, "provider connection providerId"),
    ...(connection.baseUrl === undefined ? {} : {
      baseUrl: requireNonEmpty(connection.baseUrl, "provider connection baseUrl").replace(/\/+$/, "")
    }),
    ...(connection.secretRef === undefined ? {} : { secretRef: normalizeSecretRef(connection.secretRef) })
  }
}

export function providerConnectionToJson(connection: ProviderConnection): JsonValue {
  return { ...normalizeProviderConnection(connection) }
}

export function providerConnectionDigest(connection: ProviderConnection): string {
  return createHash("sha256").update(stableJson(providerConnectionToJson(connection))).digest("hex")
}

export function modelEndpointDigest(endpoint: ModelEndpoint): string {
  return digestNormalizedModelEndpoint(normalizeModelEndpoint(endpoint))
}

export function modelEndpointExecutionBinding(
  endpoint: ModelEndpoint
): ModelEndpointExecutionBinding {
  const normalized = normalizeModelEndpoint(endpoint)
  return {
    endpointId: normalized.id,
    ...(normalized.reasoningOptionId === undefined ? {} : { reasoningOptionId: normalized.reasoningOptionId }),
    endpointDigest: digestNormalizedModelEndpoint(normalized),
    connection: normalized.connection,
    protocol: normalized.protocol,
    model: normalized.model
  }
}

export function modelEndpointFromExecutionBinding(
  binding: ModelEndpointExecutionBinding
): ModelEndpoint {
  const endpoint = normalizeModelEndpoint({
    id: binding.endpointId,
    ...(binding.reasoningOptionId === undefined ? {} : { reasoningOptionId: binding.reasoningOptionId }),
    connection: binding.connection,
    protocol: binding.protocol,
    model: binding.model
  })
  if (digestNormalizedModelEndpoint(endpoint) !== binding.endpointDigest) {
    throw new Error("model endpoint execution binding digest is invalid")
  }
  return endpoint
}

export async function providerFromModelEndpoint(
  endpoint: ModelEndpoint,
  secretResolver?: SecretResolverPort
): Promise<ProviderAdapter> {
  const normalized = normalizeModelEndpoint(endpoint)
  if (normalized.protocol.id === "fake") {
    return new FakeProviderAdapter({
      providerId: normalized.connection.providerId,
      model: normalized.model,
      responseText: `Fake response from ${normalized.model.id}`
    })
  }
  const baseUrl = requireConnectionField(normalized, "baseUrl")
  assertConversationModelSupported(normalized.protocol.id, normalized.model)
  const secretRef = requireConnectionField(normalized, "secretRef")
  if (secretResolver === undefined) {
    throw new Error(`${normalized.protocol.id} model endpoint requires secret resolver`)
  }
  const secret = await secretResolver.resolve(secretRef, {
    modelEndpointId: normalized.id
  })
  try {
    const apiKey = secret.reveal()
    switch (normalized.protocol.id) {
      case "gemini-generate-content":
        return new GeminiAdapter({ providerId: normalized.connection.providerId, model: normalized.model, baseUrl, apiKey, ...(normalized.reasoningOptionId === undefined ? {} : { reasoningOptionId: normalized.reasoningOptionId }) })
      case "openai-chat-completions":
        return new OpenAICompatibleAdapter({
          providerId: normalized.connection.providerId,
          model: normalized.model,
          baseUrl,
          apiKey,
          ...(normalized.reasoningOptionId === undefined ? {} : { reasoningOptionId: normalized.reasoningOptionId })
        })
      case "openai-responses":
        return new OpenAIResponsesAdapter({
          providerId: normalized.connection.providerId,
          model: normalized.model,
          baseUrl,
          apiKey,
          ...(normalized.reasoningOptionId === undefined ? {} : { reasoningOptionId: normalized.reasoningOptionId })
        })
      case "anthropic-messages":
        return new AnthropicAdapter({
          providerId: normalized.connection.providerId,
          model: normalized.model,
          baseUrl,
          apiKey,
          ...(normalized.reasoningOptionId === undefined ? {} : { reasoningOptionId: normalized.reasoningOptionId }),
          ...(normalized.protocol.version === undefined
            ? {}
            : { protocolVersion: normalized.protocol.version })
        })
      default:
        throw new Error(
          `unsupported conversation provider protocol: ${normalized.protocol.id}`
        )
    }
  } finally {
    secret.dispose()
  }
}

export async function readModelEndpoint(
  storage: CoreStore,
  endpointId: string
): Promise<ModelEndpoint | null> {
  const value = await storage.getConfig(modelEndpointConfigKey(endpointId))
  return value === null ? null : modelEndpointFromJson(value)
}

export async function requireModelEndpoint(
  storage: CoreStore,
  endpointId: string
): Promise<ModelEndpoint> {
  const endpoint = await readModelEndpoint(storage, endpointId)
  if (endpoint === null) {
    throw new Error(`model endpoint not found: ${endpointId}`)
  }
  return endpoint
}

export async function writeModelEndpoint(
  storage: CoreStore,
  endpoint: ModelEndpoint
): Promise<void> {
  const normalized = normalizeModelEndpoint(endpoint)
  await storage.putConfig(
    modelEndpointConfigKey(normalized.id),
    serializeNormalizedModelEndpoint(normalized)
  )
}

export async function resolveModelEndpoint(
  storage: CoreStore,
  endpointId: string,
  secretResolver?: SecretResolverPort
): Promise<ProviderAdapter> {
  return await providerFromModelEndpoint(
    await requireModelEndpoint(storage, endpointId),
    secretResolver
  )
}

export function summarizeModelEndpoint(
  endpoint: ModelEndpoint
): ModelEndpointSummary {
  const normalized = normalizeModelEndpoint(endpoint)
  return {
    id: normalized.id,
    ...(normalized.reasoningOptionId === undefined ? {} : { reasoningOptionId: normalized.reasoningOptionId }),
    connection: {
      id: normalized.connection.id,
      providerId: normalized.connection.providerId,
      ...(normalized.connection.baseUrl === undefined
        ? {}
        : { baseUrl: normalized.connection.baseUrl })
    },
    protocol: normalized.protocol,
    model: normalized.model,
    credentialConfigured: normalized.connection.secretRef !== undefined
  }
}

export function modelDescriptorToJson(model: ModelDescriptor): JsonValue {
  return {
    id: model.id,
    operations: [...model.operations],
    inputModalities: [...model.inputModalities],
    outputModalities: [...model.outputModalities],
    features: [...model.features],
    ...(model.reasoning === undefined ? {} : { reasoning: { ...(model.reasoning.source === undefined ? {} : { source: model.reasoning.source }), kind: model.reasoning.kind, options: model.reasoning.options.map(option => ({ ...option })) } }),
    ...(model.generationOptions === undefined ? {} : {
      generationOptions: model.generationOptions.map((option) => ({
        ...option, ...(option.type === "string" ? { enum: [...option.enum] } : {})
      }))
    }),
    ...(model.limits === undefined ? {} : { limits: { ...model.limits } }),
    ...(model.behavior === undefined
      ? {}
      : { behavior: { ...model.behavior } }),
    catalog: { ...model.catalog }
  }
}
function modelDescriptorFromJson(value: JsonValue | undefined): ModelDescriptor {
  return normalizeModelDescriptor(value)
}


export function providerConnectionFromJson(value: JsonValue | undefined): ProviderConnection {
  const connection = expectRecord(value, "provider connection")
  return normalizeProviderConnection({
    id: expectString(connection.id, "provider connection id"),
    providerId: expectString(
      connection.providerId,
      "provider connection providerId"
    ),
    ...(connection.baseUrl === undefined
      ? {}
      : { baseUrl: expectString(connection.baseUrl, "provider connection baseUrl") }),
    ...(connection.secretRef === undefined
      ? {}
      : { secretRef: expectString(connection.secretRef, "provider connection secretRef") })
  })
}

function providerProtocolFromJson(
  value: JsonValue | undefined
): ProviderProtocolDescriptor {
  const protocol = expectRecord(value, "provider protocol")
  return {
    id: expectString(protocol.id, "provider protocol id"),
    ...(protocol.version === undefined
      ? {}
      : { version: expectString(protocol.version, "provider protocol version") })
  }
}

function requireConnectionField(
  endpoint: ModelEndpoint,
  field: "baseUrl" | "secretRef"
): string {
  const value = endpoint.connection[field]
  if (value === undefined || value.length === 0) {
    throw new Error(`${endpoint.protocol.id} model endpoint requires ${field}`)
  }
  return value
}

function expectRecord(
  value: JsonValue | undefined,
  label: string
): Record<string, JsonValue> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as Record<string, JsonValue>
}

function expectString(value: JsonValue | undefined, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} must be a string`)
  }
  return value
}

function normalizeSecretRef(ref: string): string {
  const normalized = requireNonEmpty(ref, "provider connection secretRef")
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(normalized)) {
    throw new Error(`provider connection secretRef must include a URI scheme: ${ref}`)
  }
  return normalized
}

function requireNonEmpty(value: string, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must not be empty`)
  }
  return value.trim()
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`
  return `{${Object.keys(value as Record<string, unknown>)
    .sort()
    .map(
      (key) =>
        `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`
    )
    .join(",")}}`
}
