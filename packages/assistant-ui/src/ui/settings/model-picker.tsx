import { Pencil, Search } from "../icons/index.js";
import { useRef, useState, type ReactNode } from "react";
import type { ProviderModelList } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ModelSelect } from "./model-select.js";
import styles from "./model-picker.module.css";

export function ModelPicker({ models, initialValue, disabled, manualFallback, onReady, name = "conversationModelId", label, optional = false, hideLabel = false }: {
  readonly models: ProviderModelList["models"];
  readonly initialValue: string;
  readonly disabled: boolean;
  readonly manualFallback: boolean;
  readonly onReady?: (ready: boolean) => void;
  readonly name?: string;
  readonly label?: string;
  readonly optional?: boolean;
  readonly hideLabel?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const [value, setValue] = useState(initialValue);
  const [manual, setManual] = useState(manualFallback);
  const manualInput = useRef<HTMLInputElement>(null);
  const candidates = new Map(models.map(model => [model.id, model]));
  if (value && !candidates.has(value)) candidates.set(value, { id: value });
  const options = [...candidates.values()].map(model => ({ value: model.id,
    label: model.name && model.name !== model.id ? `${model.name} · ${model.id}` : model.id }));

  return (
    <div className={styles.picker} data-ui-model-picker={name} title={value || undefined}>
      {hideLabel ? null : <span>{label ?? t("model")}</span>}
      {manual ? (
        <input data-ui-field ref={manualInput} name={name} required={!optional} maxLength={256}
          aria-label={label ?? t("modelId")} defaultValue={value} disabled={disabled}
          placeholder={optional ? t("notConfigured") : undefined}
          onChange={event => { setValue(event.target.value); onReady?.(optional || event.target.value.trim().length > 0); }} />
      ) : (
        <>
          <ModelSelect name={name} label={label ?? t("model")} value={value}
            placeholder={t(optional ? "notConfigured" : "chooseModel")} options={options}
            searchLabel={t("searchModels")} emptyLabel={t("noMatchingModels")}
            disabled={disabled || options.length === 0}
            onValueChange={next => { setValue(next); onReady?.(optional || next.length > 0); }} />
          {options.length === 0 ? <small>{t(optional ? "imageModelsUnavailable" : "modelsEmpty")}</small> : null}
        </>
      )}
      <div className={styles.tools}>
      <button type="button" className={styles.manual} disabled={disabled}
        data-ui-action={name === "conversationModelId" ? (manual ? "select-model-id" : "enter-model-id") : (manual ? "select-image-model-id" : "enter-image-model-id")}
        onClick={() => {
          if (manual) setValue(manualInput.current?.value.trim() ?? value);
          setManual(!manual);
          onReady?.(optional || !manual || (manualInput.current?.value.trim() ?? value).length > 0);
        }}>
        {manual ? <Search size={13} aria-hidden="true" /> : <Pencil size={13} aria-hidden="true" />}
        {t(manual ? "chooseFromModels" : "enterModelId")}
      </button>
      {optional && value ? <button type="button" className={styles.manual} disabled={disabled}
        data-ui-action="clear-image-model" onClick={() => {
          if (manualInput.current) manualInput.current.value = "";
          setValue("");
          onReady?.(true);
        }}>{t("removeImageModel")}</button> : null}
      </div>
    </div>
  );
}
