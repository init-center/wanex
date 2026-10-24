import type { Shell, ModelEndpointReadModel } from "@wanex/assistant"
import type { ModelEndpoint, ModelReasoning } from "@wanex/protocol"
import type { CoreStore, ConfigEntryRecord } from "@wanex/storage"
import { modelEndpointConfigKey, modelEndpointFromJson, modelEndpointToJson, modelEndpointDigest } from "@wanex/runtime/provider"
import { modelReasoningState, modelReasoningStateKey, modelReasoningStateJson, reconcileModelReasoning, type WanexAppModelReasoningState } from "@wanex/app/provider-mutation"
import type { LocalModelCatalogResolver } from "./catalog/resolver.js"

export type ReasoningStorage = Pick<CoreStore, "getConfigEntry" | "compareAndApplyConfigMutations">
interface CapturedEndpoint { readonly endpoint: ModelEndpoint; readonly entry: ConfigEntryRecord; readonly stateEntry: ConfigEntryRecord | null; readonly state: WanexAppModelReasoningState }
export async function captureReasoningEndpoints(storage: ReasoningStorage, endpoints: readonly Pick<ModelEndpointReadModel, "id">[]): Promise<readonly CapturedEndpoint[]> {
  return await Promise.all(endpoints.map(async ({ id }) => {
    const [entry, stateEntry] = await Promise.all([storage.getConfigEntry(modelEndpointConfigKey(id)), storage.getConfigEntry(modelReasoningStateKey(id))])
    if (entry === null) throw new Error("model configuration changed during reasoning refresh")
    const endpoint = modelEndpointFromJson(entry.value)
    return { endpoint, entry, stateEntry, state: modelReasoningState(stateEntry?.value ?? null, endpoint) }
  }))
}
export async function commitReasoningRefresh(storage: ReasoningStorage, captured: readonly CapturedEndpoint[], resolve: (endpoint: ModelEndpoint, state: WanexAppModelReasoningState) => ModelReasoning | undefined): Promise<{ updated: number; resetSelections: number; manualPreserved: number }> {
  let updated = 0, resetSelections = 0, manualPreserved = 0
  const puts = captured.flatMap(record => {
    const { endpoint, state } = record
    if (endpoint.model.reasoning?.source === "custom") { manualPreserved++; return [] }
    const capability = resolve(endpoint, state)
    const { reasoningOptionId: _selection, ...base } = endpoint
    const { reasoning: _reasoning, ...model } = endpoint.model
    const requested: ModelEndpoint = { ...base, model: { ...model, ...(capability === undefined ? {} : { reasoning: capability, features: [...new Set([...model.features, "reasoning" as const])] }) } }
    const next = reconcileModelReasoning(endpoint, requested, state)
    if (modelEndpointDigest(next.endpoint) === modelEndpointDigest(endpoint) && JSON.stringify(modelReasoningStateJson(next.state)) === JSON.stringify(modelReasoningStateJson(state))) return []
    updated++
    if (endpoint.reasoningOptionId !== undefined && next.endpoint.reasoningOptionId === undefined) resetSelections++
    return [{ key: record.entry.key, value: modelEndpointToJson(next.endpoint) }, { key: modelReasoningStateKey(endpoint.id), value: modelReasoningStateJson(next.state) }]
  })
  if (puts.length === 0) {
    const current = await Promise.all(captured.flatMap(record => [storage.getConfigEntry(record.entry.key), storage.getConfigEntry(modelReasoningStateKey(record.endpoint.id))]));
    if (captured.some((record, i) => current[2 * i]?.revision !== record.entry.revision || (current[2 * i + 1]?.revision ?? null) !== (record.stateEntry?.revision ?? null))) throw new Error("model configuration changed during reasoning refresh");
    return { updated, resetSelections, manualPreserved };
  }
  // Mutating refreshes commit the endpoint and its notice in one native transaction.
  const result = await storage.compareAndApplyConfigMutations({
    conditions: captured.flatMap(record => [{ key: record.entry.key, expectedRevision: record.entry.revision }, { key: modelReasoningStateKey(record.endpoint.id), expectedRevision: record.stateEntry?.revision ?? null }]), puts, deletes: []
  })
  if (result.kind !== "applied") throw new Error("model configuration changed during reasoning refresh")
  return { updated, resetSelections, manualPreserved }
}
export function templateReasoning(resolver: Pick<LocalModelCatalogResolver, "resolveConversationModel">, state: Pick<WanexAppModelReasoningState, "template">): ModelReasoning | undefined {
  if (state.template === undefined) return undefined
  const capability = resolver.resolveConversationModel(state.template.providerId, state.template.modelId).reasoning
  return capability !== undefined && ["openai-effort", "deepseek-effort"].includes(capability.kind) ? capability : undefined
}
export async function refreshConfiguredReasoning(storage: ReasoningStorage, shell: Pick<Shell, "modelEndpoints">, resolver: LocalModelCatalogResolver): Promise<void> {
  const endpoints = (await shell.modelEndpoints.listModelEndpoints()).endpoints.filter(endpoint => endpoint.model.operations.includes("conversation") && (endpoint.reasoningTemplate !== undefined || ["openai", "anthropic", "deepseek"].includes(endpoint.connection.providerId) && endpoint.model.catalog.source !== "custom"))
  if (endpoints.length === 0) return
  const groups = new Map<string, typeof endpoints>()
  for (const endpoint of endpoints) groups.set(endpoint.connection.id, [...(groups.get(endpoint.connection.id) ?? []), endpoint])
  for (const group of groups.values()) {
  const captured = await captureReasoningEndpoints(storage, group)
  await commitReasoningRefresh(storage, captured, (endpoint, state) => {
    // Catalog refresh cannot replace a declaration made by this endpoint's provider.
    if (endpoint.model.reasoning?.source === "provider") return endpoint.model.reasoning
    if (state.template !== undefined) return templateReasoning(resolver, state)
    return resolver.resolveConversationModel(endpoint.connection.providerId as "openai" | "anthropic" | "deepseek", endpoint.model.id).reasoning
  })
  }
}
