import composerStyles from "./styles.module.css";
import { Combobox } from "@base-ui/react/combobox";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { Check, ChevronDown, Search } from "../icons/index.js";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  conversationModelLabels,
  type conversationModelEndpoints,
} from "../../application/conversation/endpoints.js";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { cx } from "../cx.js";
import { usePortalContainer } from "../primitives/portal.js";
import type { DispatchAction } from "../shared/action.js";
import styles from "./model-picker.module.css";
import { orderFloatingMenuEntries } from "../primitives/floating-menu.js";

interface ModelOption {
  readonly value: string;
  readonly label: string;
}

/** Searches only the already-configured conversation endpoints; selection uses their exact identity. */
export function ComposerModelPicker({
  snapshot,
  endpoints,
  busy,
  dispatch,
  openSettings,
  onSelect,
}: {
  readonly onSelect?: (endpointId: string) => void;
  readonly snapshot: Snapshot;
  readonly endpoints: ReturnType<typeof conversationModelEndpoints>;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly openSettings: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const container = usePortalContainer();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const cancelPointerOpen = useRef(false);
  const options = useMemo(() => {
    const labels = conversationModelLabels(endpoints);
    return endpoints.map((endpoint) => ({
      value: endpoint.id,
      label: labels.get(endpoint.id) ?? endpoint.model.id,
    }));
  }, [endpoints]);
  const items = useMemo(
    () =>
      Combobox.createItems(options, {
        getValue: (option) => option.value,
        getLabel: (option) => option.label,
      }),
    [options],
  );
  const available = !busy && options.length > 0;
  const selected = snapshot.view.settings.profile.activeModelEndpointId ?? null;

  useEffect(() => {
    if (!available) {
      setOpen(false);
      setQuery("");
    }
  }, [available]);

  if (options.length === 0)
    return (
      <button
        type="button"
        className={cx(composerStyles["model-picker"], composerStyles["is-setup"])}
        onClick={openSettings}
        data-ui-action="open-settings"
      >
        {t("connectModel")}
      </button>
    );

  return (
    <CSPProvider disableStyleElements>
      <Combobox.Root
        items={items}
        value={selected}
        disabled={busy}
        open={open && available}
        inputValue={query}
        onInputValueChange={setQuery}
        filter={(option, search) =>
          option.label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
        }
        onOpenChange={(next, details) => {
          if (next && cancelPointerOpen.current && details.event.type === "mousedown") {
            details.cancel();
            return;
          }
          if (
            !next &&
            details.reason === "none" &&
            details.event instanceof KeyboardEvent &&
            details.event.key === "Enter"
          ) {
            details.cancel();
            return;
          }
          if (!next && details.reason === "escape-key") trigger?.focus({ preventScroll: true });
          setOpen(next);
          if (!next) setQuery("");
        }}
        onValueChange={(endpointId, details) => {
          if (details.reason === "item-press") trigger?.focus({ preventScroll: true });
          if (
            endpointId === null ||
            endpointId === selected ||
            !endpoints.some((endpoint) => endpoint.id === endpointId)
          )
            return;
          if (onSelect) onSelect(endpointId);
          else void dispatch({ type: "set-active-model-endpoint", input: { endpointId } });
        }}
      >
        <Combobox.Trigger
          ref={setTrigger}
          className={composerStyles["model-picker"]}
          aria-label={t("model")}
          data-ui-model-selector
          onPointerDownCapture={() => {
            cancelPointerOpen.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Tab") {
              cancelPointerOpen.current = true;
              setOpen(false);
              setQuery("");
            }
          }}
          data-ui-active-endpoint={selected ?? ""}
          data-ui-model-endpoints={endpoints.map((endpoint) => endpoint.id).join(" ")}
        >
          <span>
            <Combobox.Value placeholder={t("chooseModel")} />
          </span>
          <ChevronDown size={14} aria-hidden="true" />
        </Combobox.Trigger>
        <Combobox.Portal container={container} keepMounted hidden={!open || !available} inert={!open || !available || undefined}>
          <Combobox.Positioner
            className={styles.positioner}
            side="top"
            align="end"
            sideOffset={8}
            collisionPadding={12}
          >
            <Combobox.Popup
              ref={node => orderFloatingMenuEntries(node)}
              className={styles.popup}
              aria-label={t("model")}
              data-ui-composer-model-popup
              finalFocus={false}
              onKeyDown={(event) => {
                if (event.key === "Escape") event.stopPropagation();
                if (event.key === "Enter") event.preventDefault();
                if (event.key === "Tab") {
                  event.stopPropagation();
                  setOpen(false);
                  setQuery("");
                  trigger?.focus({ preventScroll: true });
                  if (event.shiftKey) event.preventDefault();
                }
              }}
            >
              <div className={styles.search} data-ui-menu-entry>
                <Search size={16} aria-hidden="true"/>
                <Combobox.Input
                  className={styles.input}
                  data-ui-composer-model-search
                  aria-label={t("searchModels")}
                  placeholder={t("searchModels")}
                  autoComplete="off"
                  maxLength={256}
                  onKeyDownCapture={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229)
                      event.stopPropagation();
                  }}
                />
              </div>
              <Combobox.Empty className={styles.empty} data-ui-composer-model-empty>
                {t("noModels")}
              </Combobox.Empty>
              <Combobox.List className={styles.list}>
                {(option: ModelOption) => (
                  <Combobox.Item
                    key={option.value}
                    value={option.value}
                    className={styles.item}
                    data-ui-menu-entry
                    data-ui-endpoint={option.value}
                    title={option.label}
                  >
                    <span>{option.label}</span>
                    <Combobox.ItemIndicator className={styles.indicator}>
                      <Check size={14} aria-hidden="true" />
                    </Combobox.ItemIndicator>
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </CSPProvider>
  );
}
