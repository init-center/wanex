import { Pencil, Search } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import type { ProviderModelList } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ModelSelect } from "./model-select.js";
import styles from "./model-picker.module.css";

export function ModelPicker({ models, initialValue, disabled, manualFallback, onReady }: {
  readonly models: ProviderModelList["models"];
  readonly initialValue: string;
  readonly disabled: boolean;
  readonly manualFallback: boolean;
  readonly onReady: (ready: boolean) => void;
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
    <div className={styles.picker} data-ui-model-picker="conversationModelId" title={value || undefined}>
      <span>{t("model")}</span>
      {manual ? (
        <input ref={manualInput} name="conversationModelId" required maxLength={256}
          aria-label={t("modelId")} defaultValue={value} disabled={disabled}
          onChange={event => setValue(event.target.value)} />
      ) : (
        <>
          <ModelSelect name="conversationModelId" label={t("model")} value={value}
            placeholder={t("chooseModel")} options={options}
            searchLabel={t("searchModels")} emptyLabel={t("noMatchingModels")}
            disabled={disabled || options.length === 0}
            onValueChange={next => { setValue(next); onReady(next.length > 0); }} />
          {options.length === 0 ? <small>{t("modelsEmpty")}</small> : null}
        </>
      )}
      <button type="button" className={styles.manual} disabled={disabled}
        data-ui-action={manual ? "select-model-id" : "enter-model-id"}
        onClick={() => {
          if (manual) setValue(manualInput.current?.value.trim() ?? value);
          setManual(!manual);
          onReady(!manual || (manualInput.current?.value.trim() ?? value).length > 0);
        }}>
        {manual ? <Search size={13} aria-hidden="true" /> : <Pencil size={13} aria-hidden="true" />}
        {t(manual ? "chooseFromModels" : "enterModelId")}
      </button>
    </div>
  );
}
