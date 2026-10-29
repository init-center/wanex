import { documentStyleNonce } from "./style-nonce.js";
import * as Selection from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "../icons/index.js";
import { useState, type ComponentProps, type ReactNode } from "react";
import { usePortalContainer } from "./portal.js";
import styles from "./select.module.css";
import { useAppTranslation } from "../../i18n/provider.js";

interface SelectOption {
  readonly icon?: ReactNode;
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export function Select({
  label,
  options,
  placeholder,
  variant = "field",
  ...props
}: Pick<
  ComponentProps<typeof Selection.Root>,
  "name" | "value" | "defaultValue" | "onValueChange" | "disabled" | "required"
> & {
  readonly label: string;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly variant?: "field" | "compact";
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const nonce = documentStyleNonce();
  const shellContainer = usePortalContainer();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  // Keep nested choices inside their dialog's focus and outside-click boundary.
  const container = trigger?.closest<HTMLElement>('[role="dialog"]') ?? shellContainer;
  return (
    <Selection.Root {...props}>
      <Selection.Trigger
        ref={setTrigger}
        className={styles.trigger}
        data-variant={variant}
        data-ui-field={variant === "field" ? "" : undefined}
        aria-label={label}
        data-ui-select={props.name}
      >
        <span className={styles.value}>
          {options.find((option) => option.value === props.value)?.icon}
          <Selection.Value placeholder={placeholder ?? t("selectOption")} />
        </span>
        <Selection.Icon className={styles.icon}>
          <ChevronDown size={14} />
        </Selection.Icon>
      </Selection.Trigger>
      <Selection.Portal container={container}>
        <Selection.Content
          className={styles.content}
          position="popper"
          sideOffset={5}
          collisionPadding={12}
          onEscapeKeyDown={(event) => event.stopPropagation()}
          onKeyDownCapture={(event) => {
            if (event.currentTarget.dataset.state === "closed") {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          <Selection.ScrollUpButton className={styles.scroll}>
            <ChevronUp size={14} />
          </Selection.ScrollUpButton>
          <Selection.Viewport
            {...(nonce === undefined ? {} : { nonce })}
            className={styles.viewport}
          >
            {options.map((option) => (
              <Selection.Item
                key={option.value}
                value={option.value}
                className={styles.item}
                textValue={option.label}
                data-ui-select-option={option.value}
                {...(option.disabled === undefined ? {} : { disabled: option.disabled })}
              >
                {option.icon}
                <Selection.ItemText>{option.label}</Selection.ItemText>
                <Selection.ItemIndicator className={styles.indicator}>
                  <Check size={14} />
                </Selection.ItemIndicator>
              </Selection.Item>
            ))}
          </Selection.Viewport>
          <Selection.ScrollDownButton className={styles.scroll}>
            <ChevronDown size={14} />
          </Selection.ScrollDownButton>
        </Selection.Content>
      </Selection.Portal>
    </Selection.Root>
  );
}
