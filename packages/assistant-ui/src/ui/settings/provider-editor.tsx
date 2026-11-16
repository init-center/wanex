import { Switch } from "../primitives/switch.js";
import { Download, LoaderCircle } from "../icons/index.js";
import { useLayoutEffect, type FormEvent, type ReactNode, type Ref } from "react";
import type { Provider, ProviderModelList, ProviderPresetId } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ProviderMark } from "./provider-mark.js";
import { ModelPicker } from "./model-picker.js";
import { ProviderOptions } from "./provider-options.js";
import { providerLabels, conversationEndpoint } from "./provider-summary.js";
import styles from "./provider-form.module.css";
import buttons from "../primitives/styles.module.css";

export function ProviderEditor({ formRef, generation, presetId, editing, busy, blocked,
  providersReady, dirty, modelReady, models, imageModels, reasoningTemplates, catalogAvailable, catalogLoading,
  catalogFailed, canDiscover, supportsDiscovery, discovering, discoveryFeedback, offerDefaultChoice, feedback,
  onPreset, onModelReady, onFormReady, onChange, onSubmit, onDiscover, onCancel, onDirty,
}: {
  readonly formRef: Ref<HTMLFormElement>;
  readonly generation: number;
  readonly presetId: ProviderPresetId;
  readonly editing: Provider | undefined;
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly providersReady: boolean;
  readonly dirty: boolean;
  readonly modelReady: boolean;
  readonly models: ProviderModelList["models"];
  readonly reasoningTemplates?: readonly import("../../client/contracts.js").ReasoningTemplate[];
  readonly imageModels: readonly string[];
  readonly catalogAvailable: boolean;
  readonly catalogLoading: boolean;
  readonly catalogFailed: boolean;
  readonly canDiscover: boolean;
  readonly supportsDiscovery: boolean;
  readonly discovering: boolean;
  readonly discoveryFeedback: ReactNode;
  readonly feedback?: ReactNode;
  readonly offerDefaultChoice: boolean;
  readonly onPreset: (value: ProviderPresetId) => void;
  readonly onModelReady: (ready: boolean) => void;
  readonly onChange: (event: FormEvent<HTMLFormElement>) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onDiscover: () => void;
  readonly onCancel: (() => void) | undefined;
  readonly onDirty: () => void;
  readonly onFormReady: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  useLayoutEffect(() => { onFormReady(); }, [onFormReady]);
  const disabled = busy || blocked;
  return <form key={generation} ref={formRef} className={styles.form}
    data-ui-provider-form data-ui-provider-saving={busy ? "true" : "false"}
    onChange={onChange} onSubmit={onSubmit} autoComplete="off">
    <fieldset className={styles.group} disabled={disabled}>
      <legend className={styles.visuallyHidden}>{t("connectionDetails")}</legend>
      {editing ? null : <div className={styles.presetField}>
        <span>{t("provider")}</span>
        <div className={styles.presets} role="radiogroup" aria-label={t("provider")}>
          {Object.entries(providerLabels).map(([value, label], index, entries) => <button key={value} type="button" role="radio" aria-checked={value === presetId}
            tabIndex={value === presetId ? 0 : -1} disabled={disabled} data-ui-provider-preset={value}
            onClick={() => onPreset(value as ProviderPresetId)} onKeyDown={event => {
              if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1 : (index + (["ArrowLeft", "ArrowUp"].includes(event.key) ? entries.length - 1 : 1)) % entries.length;
              onPreset(entries[next]![0] as ProviderPresetId);
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
            }}><span className={styles.presetIcon}><ProviderMark presetId={value as ProviderPresetId}/></span>{value === "openai-compatible" ? t("customProviderShort") : label}</button>)}
        </div>
      </div>}
      {presetId === "openai-compatible" ? <label>
        <span>{t("baseUrl")}</span>
        <input data-ui-field name="baseUrl" type="url" required maxLength={2048} defaultValue={editing?.baseUrl ?? ""} />
      </label> : null}
      <label>
        <span>{editing ? t("newApiKey") : t("apiKey")}</span>
        <span className={styles.keyRow}><input data-ui-field name="credential" type="password" required={!editing || !editing.credentialConfigured}
          maxLength={16384} autoComplete="new-password" />
          {supportsDiscovery ? <button type="button" className={buttons.button} data-ui-action="discover-models" disabled={disabled || !canDiscover || discovering} onClick={onDiscover}>
            {discovering ? <LoaderCircle className={styles.spinning} size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
            {t(discovering ? "loadingProviderModels" : "loadProviderModels")}</button> : null}</span>
        <small className={styles.hint}>{t(editing?.credentialConfigured ? "savedKeyRetained" : "secureStorage")}</small>
      </label>
    </fieldset>
    <fieldset className={styles.group} disabled={disabled}>
      <legend>{t("conversationModel")}</legend>
      <ModelPicker key={`${presetId}:${editing?.connectionId ?? "new"}:${generation}`} hideLabel
        models={models} initialValue={conversationEndpoint(editing)?.model.id ?? ""} disabled={disabled}
        manualFallback={!catalogAvailable} onReady={onModelReady} />
      {catalogLoading || catalogFailed || discoveryFeedback ? <div className={styles.discovery}>
        {catalogLoading ? <small role="status">{t("loadingModelCatalog")}</small> : catalogFailed
          ? <small>{t("modelCatalogUnavailable")}</small> : null}
        {discoveryFeedback}
      </div> : null}
    </fieldset>
    <ProviderOptions {...(reasoningTemplates === undefined ? {} : { reasoningTemplates })} presetId={presetId} editing={editing} disabled={disabled} imageModels={imageModels}
      catalogAvailable={catalogAvailable} onDirty={onDirty} />
    {offerDefaultChoice ? <label className={styles.toggleRow}>
      <span><strong>{t("makeDefaultModel")}</strong><small>{t("defaultModelHint")}</small></span>
      <Switch name="makeConversationActive" disabled={disabled} defaultChecked={false} />
    </label> : <input name="makeConversationActive" type="hidden" value="on" />}
    <div className={styles.editorActions} data-ui-form-actions>
      {feedback ? <div className={styles.formFeedback} role="alert">{feedback}</div> : null}
      <button type="submit" className={buttons.button} data-variant="primary" disabled={disabled || !modelReady || !providersReady || Boolean(editing && !dirty)}>
        {busy ? t("saving") : editing ? t("saveChanges") : t("addProvider")}
      </button>
      {onCancel ? <button type="button" className={buttons.button} data-variant="quiet" disabled={disabled} data-ui-action="cancel-provider-edit" onClick={onCancel}>{t("cancel")}</button> : null}
    </div>
  </form>;
}
