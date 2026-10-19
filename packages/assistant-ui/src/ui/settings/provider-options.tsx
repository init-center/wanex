import type { ReactNode } from "react";
import type { Provider, ProviderPresetId } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { classes } from "../classes.js";
import { ModelPicker } from "./model-picker.js";
import styles from "./provider-form.module.css";

export function ProviderOptions({ presetId, editing, disabled, imageModels, catalogAvailable, onDirty }: {
  readonly presetId: ProviderPresetId;
  readonly editing: Provider | undefined;
  readonly disabled: boolean;
  readonly imageModels: readonly string[];
  readonly catalogAvailable: boolean;
  readonly onDirty?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  if (presetId !== "openai" && presetId !== "openai-compatible") return null;
  const conversation = editing?.endpoints.find(endpoint => endpoint.model.operations.includes("conversation"));
  const image = editing?.endpoints.find(endpoint => endpoint.model.operations.includes("image.generate"));
  const custom = presetId === "openai-compatible";
  return <details className={`${classes("settings-advanced")} ${styles.optional}`} data-ui-provider-advanced>
    <summary>{t(custom ? "optionalModelCapabilities" : "optionalImageGeneration")}</summary>
    <div className={styles.optionalFields}>
      {custom ? <fieldset className={styles.group} disabled={disabled}>
        <legend>{t("modelCapabilities")}</legend>
        <p className={styles.hint}>{t("customCapabilitiesHint")}</p>
        <label className={styles.toggleRow}>
          <span>{t("acceptsImages")}</span>
          <input name="conversationInputImage" type="checkbox" role="switch"
            defaultChecked={conversation?.model.inputModalities.includes("image")} />
        </label>
        <label className={styles.toggleRow}>
          <span>{t("toolCalling")}</span>
          <input name="conversationToolCalling" type="checkbox" role="switch"
            defaultChecked={conversation?.model.features.includes("tool_calling")} />
        </label>
      </fieldset> : null}
      <div className={styles.imageSettings}>
        <p className={styles.hint}>{t(custom ? "customImageGenerationHint" : "imageGenerationHint")}</p>
        <ModelPicker name="imageGenerationModelId" label={t("imageModel")} optional
          models={imageModels.map(id => ({ id }))} initialValue={image?.model.id ?? ""}
          disabled={disabled} manualFallback={custom || !catalogAvailable} {...(onDirty ? { onReady: onDirty } : {})} />
        {custom ? <label className={styles.toggleRow}>
          <span>{t("referenceImages")}</span>
          <input name="imageGenerationAcceptsImages" type="checkbox" role="switch" disabled={disabled}
            defaultChecked={image?.model.inputModalities.includes("image")} />
        </label> : null}
      </div>
    </div>
  </details>;
}
