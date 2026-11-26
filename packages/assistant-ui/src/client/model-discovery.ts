import type {
  DiscoveredLocalProviderServer,
  DiscoveredLocalProviderServerId,
  ProviderModelList,
} from "./contracts.js";

export class ProviderModelDiscoveryError extends Error {
  constructor(readonly code: string) {
    super("Provider models could not be loaded");
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function modelId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value);
}

export function modelSuggestions(value: unknown): Readonly<Record<string, readonly string[]>> {
  if (!record(value) || Object.keys(value).length > 32) throw new Error("Invalid model catalog response");
  const entries = Object.entries(value).map(([provider, models]) => {
    if (!modelId(provider) || !Array.isArray(models) || models.length > 512 || !models.every(modelId)) {
      throw new Error("Invalid model catalog response");
    }
    return [provider, [...new Set(models)]];
  });
  return Object.fromEntries(entries);
}

export function providerModelList(value: unknown): ProviderModelList {
  if (!record(value) || value.kind !== "assistant-host.provider-model-list" || value.source !== "provider" ||
      !Array.isArray(value.models) || value.models.length > 512) throw new ProviderModelDiscoveryError("malformed_response");
  const seen = new Set<string>();
  const models: { id: string; name?: string }[] = [];
  for (const model of value.models) {
    if (!record(model) || !modelId(model.id) ||
        (model.name !== undefined && (typeof model.name !== "string" || model.name.length > 256 || /[\u0000-\u001f\u007f]/u.test(model.name)))) {
      throw new ProviderModelDiscoveryError("malformed_response");
    }
    if (!seen.has(model.id)) {
      seen.add(model.id);
      models.push({ id: model.id, ...(typeof model.name === "string" ? { name: model.name } : {}) });
    }
  }
  return { kind: value.kind, source: value.source, models };
}

export function reasoningTemplates(value: unknown): readonly import("./contracts.js").ReasoningTemplate[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1024) throw new Error("Invalid reasoning templates");
  const seen = new Set<string>();
  return value.map(item => {
    if (!record(item) || (item.providerId !== "openai" && item.providerId !== "deepseek") || !modelId(item.modelId)) throw new Error("Invalid reasoning template");
    const id = `${item.providerId}:${item.modelId}`;
    if (seen.has(id)) throw new Error("Duplicate reasoning template");
    seen.add(id);
    return { providerId: item.providerId, modelId: item.modelId };
  });
}

const LOCAL_SERVER_IDS = new Set<DiscoveredLocalProviderServerId>(["ollama", "lm-studio", "vllm"]);

export function discoveredLocalProviderServers(value: unknown): readonly DiscoveredLocalProviderServer[] {
  if (!Array.isArray(value) || value.length > 16) {
    throw new Error("Invalid local provider servers response");
  }
  const seen = new Set<string>();
  const servers: DiscoveredLocalProviderServer[] = [];
  for (const item of value) {
    if (
      !record(item) ||
      typeof item.id !== "string" ||
      !LOCAL_SERVER_IDS.has(item.id as DiscoveredLocalProviderServerId) ||
      seen.has(item.id) ||
      typeof item.label !== "string" ||
      item.label.trim().length === 0 ||
      item.label.length > 64 ||
      typeof item.baseUrl !== "string" ||
      !item.baseUrl.startsWith("http://127.0.0.1:") ||
      item.baseUrl.length > 256 ||
      !Array.isArray(item.models) ||
      item.models.length > 128 ||
      !item.models.every(modelId)
    ) {
      throw new Error("Invalid local provider server entry");
    }
    seen.add(item.id);
    servers.push({
      id: item.id as DiscoveredLocalProviderServerId,
      label: item.label,
      baseUrl: item.baseUrl,
      models: [...new Set(item.models)],
    });
  }
  return servers;
}
