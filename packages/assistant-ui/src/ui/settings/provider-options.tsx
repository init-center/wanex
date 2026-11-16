import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { Switch } from "../primitives/switch.js";
import settingsStyles from "./styles.module.css";
import { useState, type ReactNode } from "react";
import type { Provider, ProviderPresetId } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Select } from "../primitives/select.js";
import { ModelPicker } from "./model-picker.js";
import styles from "./provider-form.module.css";

export function ProviderOptions({ presetId, editing, disabled, imageModels, catalogAvailable, onDirty, reasoningTemplates = [] }: {
  readonly reasoningTemplates?: readonly import("../../client/contracts.js").ReasoningTemplate[];
  readonly presetId: ProviderPresetId;
  readonly editing: Provider | undefined;
  readonly disabled: boolean;
  readonly imageModels: readonly string[];
  readonly catalogAvailable: boolean;
  readonly onDirty?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const initialReasoning = editing?.endpoints.find(endpoint => endpoint.model.operations.includes("conversation"))?.model.reasoning;
  const [reasoningMode, setReasoningMode] = useState(initialReasoning?.source !== "custom" ? "automatic" : initialReasoning.kind === "disabled" ? "none" : initialReasoning.kind);
  const reference = editing?.endpoints.find(endpoint => endpoint.model.operations.includes("conversation"))?.reasoningTemplate;
  const [template, setTemplate] = useState(reference === undefined ? "none" : `${reference.providerId}:${reference.modelId}`);
  const templates = reasoningTemplates.map(item => ({ value: `${item.providerId}:${item.modelId}`, label: `${item.providerId === "openai" ? "OpenAI" : "DeepSeek"} · ${item.modelId}` }));
  if (template !== "none" && !templates.some(option => option.value === template)) templates.push({ value: template, label: template });
  if (presetId !== "openai" && presetId !== "openai-compatible") return null;
  const conversation = editing?.endpoints.find(endpoint => endpoint.model.operations.includes("conversation"));
  const image = editing?.endpoints.find(endpoint => endpoint.model.operations.includes("image.generate"));
  const custom = presetId === "openai-compatible";
  return <Disclosure className={`${settingsStyles["settings-advanced"]} ${styles.optional}`} data-ui-provider-advanced>
    <DisclosureTrigger disabled={disabled}>{t(custom ? "optionalModelCapabilities" : "optionalImageGeneration")}</DisclosureTrigger>
    <div className={styles.optionalFields}>
      {custom ? <fieldset className={styles.group} disabled={disabled}>
        <legend>{t("modelCapabilities")}</legend>
        <p className={styles.hint}>{t("customCapabilitiesHint")}</p>
        <label className={styles.toggleRow}>
          <span>{t("acceptsImages")}</span>
          <Switch name="conversationInputImage"
            defaultChecked={conversation?.model.inputModalities.includes("image")} />
        </label>
        <label className={styles.toggleRow}>
          <span>{t("toolCalling")}</span>
          <Switch name="conversationToolCalling"
            defaultChecked={conversation?.model.features.includes("tool_calling")} />
        </label>
        <label><span>{t("reasoningTemplate")}</span>
          <Select name="conversationReasoningTemplate" label={t("reasoningTemplate")} value={template} onValueChange={value => { setTemplate(value); onDirty?.(); }} disabled={disabled}
            options={[{ value: "none", label: t("reasoningNoTemplate") }, ...templates]} />
          <small className={styles.hint}>{t("reasoningTemplateHint")}</small>
        </label>
        <label><span>{t("reasoningParameters")}</span>
          <Select name="conversationReasoningKind" label={t("reasoningParameters")} value={reasoningMode} onValueChange={value => { setReasoningMode(value); onDirty?.(); }} disabled={disabled}
            options={[{ value: "automatic", label: t("reasoningAutomatic") }, { value: "none", label: t("reasoningUnavailable") }, { value: "openai-effort", label: "OpenAI reasoning_effort" }, { value: "deepseek-effort", label: "DeepSeek thinking + reasoning_effort" }]} />
        </label>
        {reasoningMode === "openai-effort" || reasoningMode === "deepseek-effort" ? <label>
          <span>{t("reasoningSupportedValues")}</span>
          <input data-ui-field name="conversationReasoningValues" type="text" maxLength={1024} required disabled={disabled}
            placeholder="low, medium, high" defaultValue={conversation?.model.reasoning?.options.map(option => option.value).join(", ") ?? ""} />
          <small className={styles.hint}>{t("reasoningDeclarationHint")}</small>
        </label> : null}
      </fieldset> : null}
      <div className={styles.imageSettings}>
        <p className={styles.hint}>{t(custom ? "customImageGenerationHint" : "imageGenerationHint")}</p>
        <ModelPicker name="imageGenerationModelId" label={t("imageModel")} optional
          models={imageModels.map(id => ({ id }))} initialValue={image?.model.id ?? ""}
          disabled={disabled} manualFallback={custom || !catalogAvailable} {...(onDirty ? { onReady: onDirty } : {})} />
        {custom ? <label className={styles.toggleRow}>
          <span>{t("referenceImages")}</span>
          <Switch name="imageGenerationAcceptsImages" disabled={disabled}
            defaultChecked={image?.model.inputModalities.includes("image")} />
        </label> : null}
      </div>
    </div>
  </Disclosure>;
}
