import { Select as Selection } from "@base-ui/react/select";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { Check, ChevronDown } from "../icons/index.js";
import { useState, type ReactNode } from "react";
import { usePortalContainer } from "./portal.js";
import styles from "./select.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { orderFloatingMenuEntries } from "./floating-menu.js";

export interface SelectOption {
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
  active = false,
  align = "start",
  side = "bottom",
  triggerProps,
  onValueChange,
  ...props
}: {
  readonly label: string;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly variant?: "field" | "compact" | "numeric" | "pill";
  readonly active?: boolean;
  readonly align?: "start" | "center" | "end";
  readonly side?: "top" | "bottom";
  readonly triggerProps?: Readonly<Record<string, string | undefined>>;
  readonly name?: string;
  readonly value?: string;
  readonly defaultValue?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly onValueChange?: (value: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const shell = usePortalContainer();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const container = trigger?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? shell;
  return (
    <CSPProvider disableStyleElements>
      <Selection.Root
        {...props}
        items={options}
        onValueChange={(value, detail) => {
          // Base UI's form notification is not a second user selection. An owner
          // may refresh its items synchronously; replaying that old input value would
          // undo the accepted choice. Real autofill still uses input/change events.
          if (detail.event.type === "base-ui") {
            detail.cancel();
            return;
          }
          if (value !== null) onValueChange?.(value);
        }}
      >
        <Selection.Trigger
          ref={setTrigger}
          className={styles.trigger}
          data-variant={variant}
          data-active={active ? "true" : undefined}
          data-ui-field={variant === "field" ? "" : undefined}
          aria-label={label}
          data-ui-select={props.name}
          {...triggerProps}
        >
          <span className={styles.value}>
            {options.find((option) => option.value === props.value)?.icon}
            <Selection.Value placeholder={placeholder ?? t("selectOption")} />
          </span>
          <Selection.Icon className={styles.icon}>
            <ChevronDown size={variant === "pill" ? 13 : 14} />
          </Selection.Icon>
        </Selection.Trigger>
        <Selection.Portal container={container}>
          <Selection.Positioner
            alignItemWithTrigger={false}
            align={align}
            side={side}
            sideOffset={5}
            collisionPadding={12}
            className={styles.positioner}
          >
            <Selection.Popup
              data-variant={variant}
              data-ui-select-popup
              ref={(node) => orderFloatingMenuEntries(node)}
              className={styles.content}
              onKeyDown={(event) => {
                if (event.key === "Escape") event.stopPropagation();
              }}
            >
              <Selection.List className={styles.viewport}>
                {options.map((option) => (
                  <Selection.Item
                    key={option.value}
                    value={option.value}
                    label={option.label}
                    className={styles.item}
                    data-ui-menu-entry
                    data-ui-select-option={option.value}
                    disabled={option.disabled}
                  >
                    {option.icon}
                    <Selection.ItemText>{option.label}</Selection.ItemText>
                    <Selection.ItemIndicator className={styles.indicator}>
                      <Check size={14} />
                    </Selection.ItemIndicator>
                  </Selection.Item>
                ))}
              </Selection.List>
            </Selection.Popup>
          </Selection.Positioner>
        </Selection.Portal>
      </Selection.Root>
    </CSPProvider>
  );
}
