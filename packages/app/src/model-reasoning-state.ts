import type { JsonValue, ModelEndpoint } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";

export interface WanexAppReasoningTemplate {
  readonly providerId: "openai" | "deepseek";
  readonly modelId: string;
}
export interface WanexAppReasoningNotice {
  readonly previousOptionId: string;
  readonly reason: "option_removed" | "capability_removed" | "value_changed";
}
export interface WanexAppModelReasoningState {
  readonly modelId: string;
  readonly protocolId: string;
  readonly template?: WanexAppReasoningTemplate;
  readonly notice?: WanexAppReasoningNotice;
}
export function modelReasoningStateKey(endpointId: string): string {
  return `wanex-app.modelEndpoint.reasoningState.${endpointId}`;
}
export function normalizeReasoningTemplate(value: unknown): WanexAppReasoningTemplate {
  const source = object(value, ["providerId", "modelId"]);
  if ((source.providerId !== "openai" && source.providerId !== "deepseek") || typeof source.modelId !== "string" || !source.modelId.trim() || source.modelId.length > 256 || source.modelId.trim() !== source.modelId) throw new Error("invalid reasoning template");
  return { providerId: source.providerId, modelId: source.modelId };
}
export function modelReasoningState(value: JsonValue | null, endpoint: ModelEndpoint): WanexAppModelReasoningState {
  const empty = { modelId: endpoint.model.id, protocolId: endpoint.protocol.id };
  if (value === null) return empty;
  const source = object(value, ["modelId", "protocolId", "template", "notice"]);
  if (source.modelId !== endpoint.model.id || source.protocolId !== endpoint.protocol.id) return empty;
  const template = source.template === undefined ? undefined : normalizeReasoningTemplate(source.template);
  let notice: WanexAppReasoningNotice | undefined;
  if (source.notice !== undefined) {
    const raw = object(source.notice, ["previousOptionId", "reason"]);
    if (typeof raw.previousOptionId !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(raw.previousOptionId) || !["option_removed", "capability_removed", "value_changed"].includes(String(raw.reason))) throw new Error("invalid reasoning change notice");
    notice = { previousOptionId: raw.previousOptionId, reason: raw.reason as WanexAppReasoningNotice["reason"] };
  }
  return { ...empty, ...(template === undefined ? {} : { template }), ...(notice === undefined ? {} : { notice }) };
}
export function reconcileModelReasoning(previous: ModelEndpoint | undefined, requested: ModelEndpoint, state: WanexAppModelReasoningState, template?: WanexAppReasoningTemplate | null): { endpoint: ModelEndpoint; state: WanexAppModelReasoningState } {
  const sameModel = previous?.model.id === requested.model.id && previous.protocol.id === requested.protocol.id;
  let nextState = sameModel ? state : { modelId: requested.model.id, protocolId: requested.protocol.id };
  if (template !== undefined) { const { template: _old, ...rest } = nextState; nextState = { ...rest, ...(template === null ? {} : { template: normalizeReasoningTemplate(template) }) }; }
  if (requested.reasoningOptionId !== undefined && requested.reasoningOptionId !== previous?.reasoningOptionId) { const { notice: _notice, ...rest } = nextState; return { endpoint: requested, state: rest }; }
  const selected = sameModel ? previous?.reasoningOptionId : undefined;
  if (selected === undefined) return { endpoint: requested, state: nextState };
  const before = previous?.model.reasoning;
  const after = requested.model.reasoning;
  const oldOption = before?.options.find(option => option.id === selected);
  const newOption = after?.options.find(option => option.id === selected);
  if (newOption !== undefined && oldOption?.value === newOption.value && before?.kind === after?.kind) return { endpoint: { ...requested, reasoningOptionId: selected }, state: nextState };
  const { reasoningOptionId: _selection, ...endpoint } = requested;
  return { endpoint, state: { ...nextState, notice: { previousOptionId: selected, reason: after === undefined || after.options.length === 0 ? "capability_removed" : newOption === undefined ? "option_removed" : "value_changed" } } };
}
export function modelReasoningStateJson(state: WanexAppModelReasoningState): JsonValue {
  return structuredClone(state) as unknown as JsonValue;
}
export async function readModelReasoningState(storage: Pick<CoreStore, "getConfig">, endpoint: ModelEndpoint): Promise<WanexAppModelReasoningState> {
  return modelReasoningState(await storage.getConfig(modelReasoningStateKey(endpoint.id)), endpoint);
}
function object(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new Error("invalid model reasoning state");
  return value as Record<string, unknown>;
}
