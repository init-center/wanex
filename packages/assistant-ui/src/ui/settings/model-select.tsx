import { Combobox } from "@base-ui/react/combobox";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { Check, ChevronDown } from "../icons/index.js";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePortalContainer } from "../primitives/portal.js";
import selectStyles from "../primitives/select.module.css";
import styles from "./model-select.module.css";

interface SearchableOption { readonly value: string; readonly label: string }

export function ModelSelect({ name, label, options, value, placeholder, searchLabel, emptyLabel, disabled, onValueChange, variant = "field" }: {
  readonly variant?: "field" | "compact";
  readonly name: string;
  readonly label: string;
  readonly options: readonly SearchableOption[];
  readonly value: string;
  readonly placeholder: string;
  readonly searchLabel: string;
  readonly emptyLabel: string;
  readonly disabled: boolean;
  readonly onValueChange: (value: string) => void;
}): ReactNode {
  const shellContainer = usePortalContainer();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const cancelPointerOpen = useRef(false);
  // This field belongs to Settings' page focus boundary, not a generic dialog.
  const container = trigger?.closest<HTMLElement>('[data-ui-settings-panel]') ?? shellContainer;
  const items = useMemo(() => Combobox.createItems(options, {
    getValue: option => option.value, getLabel: option => option.label,
  }), [options]);
  useEffect(() => {
    if (disabled) { setOpen(false); setQuery(""); }
  }, [disabled]);

  return <CSPProvider disableStyleElements>
    <Combobox.Root name={name} items={items} value={value || null} disabled={disabled}
      open={open && !disabled} inputValue={query} onInputValueChange={setQuery}
      onOpenChange={(next, details) => {
        // Base UI schedules pointer opens for the next frame. A Tab before
        // that frame supersedes the request, even while open is still false.
        if (next && cancelPointerOpen.current && details.event.type === "mousedown") { details.cancel(); return; }
        if (!next && details.reason === "none" && details.event instanceof KeyboardEvent && details.event.key === "Enter") {
          details.cancel();
          return;
        }
        if (!next && details.reason === "escape-key") trigger?.focus({ preventScroll: true });
        setOpen(next);
        if (!next) setQuery("");
      }}
      onValueChange={(next, details) => {
        onValueChange(next ?? "");
        if (details.reason === "item-press") trigger?.focus({ preventScroll: true });
      }}
      filter={(option, search) => option.label.toLowerCase().includes(search.trim().toLowerCase())}>
      <Combobox.Trigger ref={setTrigger} className={selectStyles.trigger} aria-label={label}
        onPointerDownCapture={() => { cancelPointerOpen.current = false; }}
        onKeyDown={event => {
          if (event.key === "Tab") { cancelPointerOpen.current = true; setOpen(false); setQuery(""); }
        }}
        data-ui-field={variant === "field" ? "" : undefined} data-variant={variant} data-ui-select={name} data-placeholder={value ? undefined : ""}>
        <span className={selectStyles.value}><Combobox.Value placeholder={placeholder} /></span>
        <ChevronDown className={selectStyles.icon} size={14} aria-hidden="true" />
      </Combobox.Trigger>
      {/* Keep input registration stable; HTML hidden excludes the closed popup from tab order. */}
      <Combobox.Portal container={container} keepMounted hidden={!open || disabled} inert={!open || disabled || undefined}>
        <Combobox.Positioner className={styles.positioner} align="start" sideOffset={5} collisionPadding={12}>
          <Combobox.Popup className={styles.popup} aria-label={label} finalFocus={false}
            onKeyDown={event => {
              if (event.key === "Escape") event.stopPropagation();
              if (event.key === "Tab") {
                event.stopPropagation();
                setOpen(false);
                setQuery("");
                trigger?.focus({ preventScroll: true });
                if (event.shiftKey) event.preventDefault();
              }
              if (event.key === "Enter") event.preventDefault();
            }}>
            <div className={styles.search}>
              <Combobox.Input data-ui-field data-ui-model-search className={styles.input} aria-label={searchLabel}
                placeholder={searchLabel} autoComplete="off" maxLength={256}
                onKeyDownCapture={event => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) event.stopPropagation();
                }} />
            </div>
            <Combobox.Empty className={styles.empty}><span>{emptyLabel}</span></Combobox.Empty>
            <Combobox.List className={styles.list}>
              {(option: SearchableOption) => <Combobox.Item key={option.value} value={option.value}
                className={styles.item} data-ui-select-option={option.value} title={option.label}>
                <span>{option.label}</span>
                <Combobox.ItemIndicator className={styles.indicator}><Check size={14} aria-hidden="true" /></Combobox.ItemIndicator>
              </Combobox.Item>}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  </CSPProvider>;
}
