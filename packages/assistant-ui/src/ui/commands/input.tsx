import commandsStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { Minus, Plus } from "../icons/index.js";
import type { ReactNode } from "react";
import type {
  CommandInputControl,
  CommandInputObjectControl,
} from "../../application/model.js";
import { Select } from "../primitives/select.js";
import type { TFunction } from "i18next";
import type { CommandInputDraftIssue } from "../../application/commands/input/validation.js";

export type CommandInputDraft = unknown;

export function commandInputLabel(control: Pick<CommandInputControl, "label" | "labelMessage">, t: TFunction<"commands">): string {
  return control.labelMessage === undefined ? control.label : t(`labels.${control.labelMessage}`);
}

export function commandInputIssueText(issue: CommandInputDraftIssue, t: TFunction<"commands">): string {
  const message = issue.presentation;
  if (message === undefined) return issue.message;
  if (message.code === "additionalProperty") return t("validation.additionalProperty");
  const label = commandInputLabel({ label: message.params.label, ...(message.labelMessage === undefined ? {} : { labelMessage: message.labelMessage }) }, t);
  switch (message.code) {
    case "minProperties": case "maxProperties": case "minItems": case "maxItems": case "minLength": case "maxLength":
    case "minimum": case "maximum": case "exclusiveMinimum": case "exclusiveMaximum":
      return t(`validation.${message.code}`, { label, limit: message.params.limit });
    default:
      return t(`validation.${message.code}`, { label });
  }
}

export function CommandInputIssues({ issues }: { readonly issues: readonly CommandInputDraftIssue[] }): ReactNode {
  const { t } = useAppTranslation("commands");
  if (issues.length === 0) return null;
  return (
    <ul className={commandsStyles["command-input-errors"]} role="alert" data-ui-command-input-errors>
      {issues.map((issue, index) => <li key={`${issue.path}:${index}`}>{commandInputIssueText(issue, t)}</li>)}
    </ul>
  );
}

export function createCommandInputDraft(
  control: CommandInputControl,
): CommandInputDraft {
  const explicitDefault = control.defaultHint === undefined
    ? undefined
    : parseDefault(control.defaultHint);
  if (explicitDefault !== undefined) return explicitDefault;
  switch (control.kind) {
    case "object":
      return Object.fromEntries(control.properties.flatMap((property) =>
        property.required || property.defaultHint !== undefined
          ? [[controlName(property), createCommandInputDraft(property)]]
          : []
      ));
    case "array":
      return Array.from(
        { length: control.minItems },
        () => createCommandInputDraft(control.item),
      );
    case "string":
      return control.options?.[0] ?? "";
    case "number":
    case "integer":
      return control.options?.[0] ?? "";
    case "boolean":
      return control.options?.[0] ?? false;
  }
}

export function CommandInputFields({
  control,
  value,
  onChange,
}: {
  readonly control: CommandInputObjectControl;
  readonly value: CommandInputDraft;
  readonly onChange: (value: CommandInputDraft) => void;
}): ReactNode {
  const object = inputObject(value);
  return (
    <div className={commandsStyles["command-fields"]} data-ui-command-fields>
      {control.properties.map((property) => {
        const name = controlName(property);
        const present = Object.hasOwn(object, name);
        return (
          <CommandField
            key={property.path}
            control={property}
            value={object[name]}
            present={present}
            onPresenceChange={(included) => {
              const next = { ...object };
              if (included) next[name] = createCommandInputDraft(property);
              else delete next[name];
              onChange(next);
            }}
            onChange={(nextValue) => onChange({ ...object, [name]: nextValue })}
          />
        );
      })}
    </div>
  );
}

function CommandField({
  control,
  value,
  present,
  onPresenceChange,
  onChange,
}: {
  readonly control: CommandInputControl;
  readonly value: unknown;
  readonly present: boolean;
  readonly onPresenceChange: (present: boolean) => void;
  readonly onChange: (value: unknown) => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  return (
    <div className={commandsStyles["command-field"]} data-ui-command-field={control.path}>
      {control.required ? null : (
        <label className={commandsStyles["command-field-presence"]}>
          <input
            type="checkbox"
            checked={present}
            onChange={(event) => onPresenceChange(event.target.checked)}
          />
          <span>{t("include", { label: commandInputLabel(control, t) })}</span>
        </label>
      )}
      {!present ? null : (
        <CommandControl control={control} value={value} onChange={onChange} />
      )}
    </div>
  );
}

function CommandControl({
  control,
  value,
  onChange,
}: {
  readonly control: CommandInputControl;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  if (control.kind === "object") {
    return (
      <fieldset className={commandsStyles["command-object"]}>
        <legend>{commandInputLabel(control, t)}</legend>
        {control.description === undefined ? null : <p>{control.description}</p>}
        <CommandInputFields control={control} value={value} onChange={onChange} />
      </fieldset>
    );
  }
  if (control.kind === "array") {
    const items = Array.isArray(value) ? value : [];
    return (
      <fieldset className={commandsStyles["command-array"]}>
        <legend>{commandInputLabel(control, t)}</legend>
        {control.description === undefined ? null : <p>{control.description}</p>}
        <ol>
          {items.map((item, index) => (
            <li key={`${control.path}:${index}`}>
              <CommandControl
                control={control.item}
                value={item}
                onChange={(nextItem) => onChange(items.map((current, currentIndex) =>
                  currentIndex === index ? nextItem : current
                ))}
              />
              <button
                type="button"
                className={commandsStyles["command-array-action"]}
                aria-label={t("removeArrayItem", { label: commandInputLabel(control, t), count: index + 1 })}
                title={t("removeItem")}
                disabled={items.length <= control.minItems}
                onClick={() => onChange(items.filter((_, currentIndex) => currentIndex !== index))}
              >
                <Minus size={14} />
              </button>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className={commandsStyles["command-array-add"]}
          disabled={items.length >= control.maxItems}
          onClick={() => onChange([...items, createCommandInputDraft(control.item)])}
        >
          <Plus size={14} /> {t("addItem")}
        </button>
      </fieldset>
    );
  }
  if (control.kind === "boolean") {
    if (control.options !== undefined) {
      return (
        <ScalarLabel control={control}>
          <Select
            label={commandInputLabel(control, t)}
            value={String(value)}
            required={control.required}
            onValueChange={(next) => onChange(next === "true")}
            options={control.options.map((option) => ({ value: String(option), label: t(option ? "true" : "false") }))}
          />
        </ScalarLabel>
      );
    }
    return (
      <label className={commandsStyles["command-boolean"]}>
        <input
          type="checkbox"
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{commandInputLabel(control, t)}</span>
        {control.description === undefined ? null : <small>{control.description}</small>}
      </label>
    );
  }
  if (control.kind === "string" && control.options !== undefined) {
    return (
      <ScalarLabel control={control}>
        <Select
          label={commandInputLabel(control, t)}
          value={control.options.includes(value as string) ? String(control.options.indexOf(value as string)) : ""}
          required={control.required}
          onValueChange={(next) => onChange(control.options![Number(next)])}
          options={control.options.map((option, index) => ({ value: String(index), label: option === "" ? t("emptyValue") : option }))}
        />
      </ScalarLabel>
    );
  }
  if ((control.kind === "number" || control.kind === "integer") && control.options !== undefined) {
    return (
      <ScalarLabel control={control}>
        <Select
          label={commandInputLabel(control, t)}
          value={String(value)}
          required={control.required}
          onValueChange={(next) => onChange(Number(next))}
          options={control.options.map((option) => ({ value: String(option), label: String(option) }))}
        />
      </ScalarLabel>
    );
  }
  if (control.kind === "string") {
    return (
      <ScalarLabel control={control}>
        <input
          data-ui-field
          value={typeof value === "string" ? value : ""}
          required={control.required}
          minLength={control.minLength}
          maxLength={control.maxLength}
          onChange={(event) => onChange(event.target.value)}
        />
      </ScalarLabel>
    );
  }
  return (
    <ScalarLabel control={control}>
      <input
        data-ui-field
        type="number"
        value={typeof value === "number" ? value : ""}
        required={control.required}
        step={control.kind === "integer" ? 1 : "any"}
        min={control.minimum ?? control.exclusiveMinimum}
        max={control.maximum ?? control.exclusiveMaximum}
        onChange={(event) => onChange(
          event.target.value === "" ? "" : Number(event.target.value)
        )}
      />
    </ScalarLabel>
  );
}

function ScalarLabel({
  control,
  children,
}: {
  readonly control: Exclude<CommandInputControl, { readonly kind: "object" | "array" }>;
  readonly children: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  return (
    <label className={commandsStyles["command-scalar"]}>
      <span>{commandInputLabel(control, t)}</span>
      {children}
      {control.description === undefined ? null : <small>{control.description}</small>}
    </label>
  );
}

function inputObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function controlName(control: CommandInputControl): string {
  const segment = control.path.split("/").at(-1) ?? "";
  return segment.replaceAll("~1", "/").replaceAll("~0", "~");
}

function parseDefault(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}
