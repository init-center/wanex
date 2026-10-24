import { Download, LoaderCircle } from "lucide-react";
import type { FormEvent, ReactNode, Ref } from "react";
import type { Provider, ProviderModelList, ProviderPresetId } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { classes } from "../classes.js";
import { Select } from "../primitives/select.js";
import { ModelPicker } from "./model-picker.js";
import { ProviderOptions } from "./provider-options.js";
import { providerLabels, conversationEndpoint } from "./provider-summary.js";
import styles from "./provider-form.module.css";

export function ProviderEditor({ formRef, generation, presetId, editing, busy, blocked, onboarding,
  providersReady, dirty, modelReady, models, imageModels, reasoningTemplates, catalogAvailable, catalogLoading,
  catalogFailed, hasDiscoveredModels, canDiscover, discovering, discoveryFeedback, offerDefaultChoice,
  onPreset, onModelReady, onChange, onSubmit, onDiscover, onCancel, onDirty,
}: {
  readonly formRef: Ref<HTMLFormElement>;
  readonly generation: number;
  readonly presetId: ProviderPresetId;
  readonly editing: Provider | undefined;
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly onboarding: boolean;
  readonly providersReady: boolean;
  readonly dirty: boolean;
  readonly modelReady: boolean;
  readonly models: ProviderModelList["models"];
  readonly reasoningTemplates?: readonly import("../../client/contracts.js").ReasoningTemplate[];
  readonly imageModels: readonly string[];
  readonly catalogAvailable: boolean;
  readonly catalogLoading: boolean;
  readonly catalogFailed: boolean;
  readonly hasDiscoveredModels: boolean;
  readonly canDiscover: boolean;
  readonly discovering: boolean;
  readonly discoveryFeedback: ReactNode;
  readonly offerDefaultChoice: boolean;
  readonly onPreset: (value: ProviderPresetId) => void;
  readonly onModelReady: (ready: boolean) => void;
  readonly onChange: (event: FormEvent<HTMLFormElement>) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onDiscover: () => void;
  readonly onCancel: (() => void) | undefined;
  readonly onDirty: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const disabled = busy || blocked;
  return <form key={generation} ref={formRef} className={`${classes("settings-form")} ${styles.form}`}
    data-ui-provider-form data-ui-provider-saving={busy ? "true" : "false"}
    onChange={onChange} onSubmit={onSubmit} autoComplete="off">
    <fieldset className={styles.group} disabled={disabled}>
      <legend className={styles.visuallyHidden}>{t("connectionDetails")}</legend>
      {editing ? null : <label>
        <span>{t("provider")}</span>
        <Select name="presetId" label={t("provider")} value={presetId} disabled={disabled}
          onValueChange={value => onPreset(value as ProviderPresetId)}
          options={Object.entries(providerLabels).map(([value, label]) => ({ value,
            label: value === "openai-compatible" ? t("customProvider") : label }))} />
      </label>}
      {presetId === "openai-compatible" ? <label>
        <span>{t("baseUrl")}</span>
        <input name="baseUrl" type="url" required maxLength={2048} defaultValue={editing?.baseUrl ?? ""} />
      </label> : null}
      <label>
        <span>{editing ? t("newApiKey") : t("apiKey")}</span>
        <input name="credential" type="password" required={!editing || !editing.credentialConfigured}
          data-ui-initial-focus={onboarding ? "true" : undefined} maxLength={16384} autoComplete="new-password" />
        <small className={styles.hint}>{t(editing?.credentialConfigured ? "savedKeyRetained" : "secureStorage")}</small>
      </label>
    </fieldset>
    <fieldset className={styles.group} disabled={disabled}>
      <legend>{t("conversationModel")}</legend>
      <ModelPicker key={`${presetId}:${editing?.connectionId ?? "new"}:${generation}`} hideLabel
        models={models} initialValue={conversationEndpoint(editing)?.model.id ?? ""} disabled={disabled}
        manualFallback={!catalogAvailable} onReady={onModelReady} />
      <div className={styles.discovery}>
        {canDiscover ? <button type="button" className={styles.quietButton} data-ui-action="discover-models"
          disabled={disabled || discovering} onClick={onDiscover}>
          {discovering ? <LoaderCircle className={styles.spinning} size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
          {t(discovering ? "loadingProviderModels" : "loadProviderModels")}
        </button> : null}
        {catalogLoading ? <small role="status">{t("loadingModelCatalog")}</small> : catalogFailed
          ? <small>{t("modelCatalogUnavailable")}</small>
          : <small>{t(hasDiscoveredModels ? "providerModelSource" : "catalogModelSource")}</small>}
        {discoveryFeedback}
      </div>
    </fieldset>
    <ProviderOptions {...(reasoningTemplates === undefined ? {} : { reasoningTemplates })} presetId={presetId} editing={editing} disabled={disabled} imageModels={imageModels}
      catalogAvailable={catalogAvailable} onDirty={onDirty} />
    {offerDefaultChoice ? <label className={styles.toggleRow}>
      <span><strong>{t("makeDefaultModel")}</strong><small>{t("defaultModelHint")}</small></span>
      <input name="makeConversationActive" type="checkbox" role="switch" disabled={disabled} defaultChecked={false} />
    </label> : <input name="makeConversationActive" type="hidden" value="on" />}
    <div className={styles.editorActions}>
      <button type="submit" className={styles.primaryButton} disabled={disabled || !modelReady || !providersReady || Boolean(editing && !dirty)}>
        {busy ? t("saving") : editing ? t("saveChanges") : t(onboarding ? "connect" : "addProvider")}
      </button>
      {onCancel ? <button type="button" className={styles.quietButton} disabled={disabled} data-ui-action="cancel-provider-edit" onClick={onCancel}>{t("cancel")}</button> : null}
    </div>
  </form>;
}
