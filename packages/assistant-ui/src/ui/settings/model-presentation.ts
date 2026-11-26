import { PROVIDER_CONNECTION_PRESETS } from "@wanex/assistant/provider-configuration";
import type { ProviderModelConfiguration, ModelPurpose } from "@wanex/assistant/provider-configuration";
import type { Provider, ProviderPresetId } from "../../client/contracts.js";
import type { TFunction } from "i18next";
export const providerPresets: readonly ProviderPresetId[] = ["openai", "anthropic", "deepseek", "google", "volcengine", "openrouter", "openai-compatible"];
export function presetName(preset: ProviderPresetId, t: TFunction<"settings">): string {
  return preset === "openai-compatible" ? t("customProvider") : preset === "volcengine" ? t("volcengineProvider") : PROVIDER_CONNECTION_PRESETS[preset].label;
}
export function providerName(provider: Provider, t: TFunction<"settings">): string {
  return provider.presetId ? presetName(provider.presetId, t) : provider.providerId;
}
export function modelName(model: ProviderModelConfiguration): string { return model.overrides?.displayName ?? model.catalogModel.id; }
export function modelReasoning(model: ProviderModelConfiguration) { return model.overrides?.reasoning !== undefined ? model.overrides.reasoning : model.providerReasoning !== undefined ? model.providerReasoning : model.catalogModel.reasoning; }
export function modelFlags(model: ProviderModelConfiguration) {
  const facts = model.catalogModel;
  const reasoning = modelReasoning(model);
  return { vision: model.overrides?.vision ?? facts.inputModalities.includes("image"),
    tools: model.overrides?.toolCalling ?? facts.features.includes("tool_calling"),
    reasoning: reasoning ? reasoning.kind !== "disabled" : model.overrides?.reasoning === undefined && model.providerReasoning === undefined && facts.features.includes("reasoning"),
    images: facts.operations.includes("image.generate") };
}
export function eligiblePurpose(model: ProviderModelConfiguration, purpose: ModelPurpose): boolean {
  if (!model.enabled) return false;
  if (purpose === "image-generation") return modelFlags(model).images;
  return model.catalogModel.operations.includes("conversation") && (purpose !== "vision" || modelFlags(model).vision);
}
