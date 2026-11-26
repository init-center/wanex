import { Combobox } from "@base-ui/react/combobox";
import { Popover } from "@base-ui/react/popover";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  isAssistantLibrary,
  summarizeAssistant,
  type AssistantSummary,
} from "@wanex/assistant/assistants";
import { useAppTranslation } from "../../i18n/provider.js";
import { Assistant, Check, ChevronDown, Search } from "../icons/index.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { usePortalContainer } from "../primitives/portal.js";
import type { DispatchActionResult } from "../shared/action.js";
import composer from "./styles.module.css";
import popup from "./model-picker.module.css";
import { orderFloatingMenuEntries } from "../primitives/floating-menu.js";

interface Option {
  readonly value: string;
  readonly label: string;
  readonly assistant: AssistantSummary | null;
}

export function ComposerAssistantPicker({
  selected,
  busy,
  dispatch,
  onChange,
}: {
  readonly selected: AssistantSummary | null;
  readonly busy: boolean;
  readonly dispatch: DispatchActionResult;
  readonly onChange: (assistant: AssistantSummary | null) => void;
}): ReactNode {
  const { t } = useAppTranslation("assistants");
  const container = usePortalContainer();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [profiles, setProfiles] = useState<readonly AssistantSummary[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const trigger = useRef<HTMLButtonElement>(null);
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  useEffect(() => {
    if (!open) return;
    let active = true;
    setState("loading");
    void dispatchRef
      .current({ type: "list-assistants" })
      .then((result) => {
        if (!active) return;
        if (
          result?.ok &&
          result.output?.kind === "web.assistant-library" &&
          isAssistantLibrary(result.output.result)
        ) {
          setProfiles(
            result.output.result.assistants
              .filter((profile) => !profile.archived)
              .map(summarizeAssistant),
          );
          setState("ready");
        } else setState("failed");
      })
      .catch(() => {
        if (active) setState("failed");
      });
    return () => {
      active = false;
    };
  }, [open]);
  useEffect(() => {
    if (busy) {
      setOpen(false);
      setQuery("");
    }
  }, [busy]);
  const options = useMemo<readonly Option[]>(
    () => [
      { value: "default", label: t("generalAssistant"), assistant: null },
      ...profiles.map((assistant) => ({ value: assistant.id, label: assistant.name, assistant })),
    ],
    [profiles, t],
  );
  const items = useMemo(
    () =>
      Combobox.createItems(options, {
        getValue: (item) => item.value,
        getLabel: (item) => item.label,
      }),
    [options],
  );
  return (
    <CSPProvider disableStyleElements>
      <Popover.Root
        open={open && !busy}
        modal={false}
        onOpenChange={(next, details) => {
          if (!next && details.reason === "escape-key")
            trigger.current?.focus({ preventScroll: true });
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        {/* Popover.Viewport keeps the trigger-facing edge anchored as async results
          resize. The inline Combobox owns search and list keyboard interaction. */}
        <Combobox.Root
          inline
          items={items}
          value={selected?.id ?? "default"}
          open={open && !busy}
          inputValue={query}
          disabled={busy}
          onInputValueChange={setQuery}
          filter={(option, search) =>
            `${option.label} ${option.assistant?.description ?? ""}`
              .toLocaleLowerCase()
              .includes(search.trim().toLocaleLowerCase())
          }
          onOpenChange={(next, details) => {
            if (
              !next &&
              details.reason === "none" &&
              details.event instanceof KeyboardEvent &&
              details.event.key === "Enter"
            ) {
              details.cancel();
              return;
            }
            if (!next && details.reason === "escape-key")
              trigger.current?.focus({ preventScroll: true });
            setOpen(next);
            if (!next) setQuery("");
          }}
          onValueChange={(id, details) => {
            const option = options.find((option) => option.value === id);
            if (!option) return;
            if (details.reason === "item-press") trigger.current?.focus({ preventScroll: true });
            onChange(option.assistant);
            setOpen(false);
            setQuery("");
          }}
        >
          <Popover.Trigger
            ref={trigger}
            disabled={busy}
            className={composer["model-picker"]}
            data-ui-assistant-selector
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              setOpen(true);
            }}
            aria-label={t("chooseAssistant")}
            title={selected?.name ?? t("generalAssistant")}
          >
            {selected ? (
              <AssistantAvatar
                identity={selected.id}
                avatarId={selected.avatarId}
                size={20}
              />
            ) : (
              <Assistant size={17} aria-hidden="true" />
            )}
            <span>{selected?.name ?? t("generalAssistant")}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </Popover.Trigger>
          <Popover.Portal container={container} keepMounted hidden={!open || busy} inert={!open || busy || undefined}>
            <Popover.Positioner
              className={popup.positioner}
              positionMethod="fixed"
              side="top"
              align="start"
              sideOffset={8}
              collisionPadding={12}
            >
              <Popover.Popup
                ref={node => orderFloatingMenuEntries(node)}
                className={popup.popup}
                finalFocus={false}
                aria-label={t("chooseAssistant")}
                data-ui-assistant-popup
                onKeyDown={(event) => {
                  if (event.key === "Escape") event.stopPropagation();
                  if (event.key === "Enter") event.preventDefault();
                  if (event.key === "Tab") {
                    event.stopPropagation();
                    setOpen(false);
                    setQuery("");
                    trigger.current?.focus({ preventScroll: true });
                    if (event.shiftKey) event.preventDefault();
                  }
                }}
              >
                <Popover.Viewport className={popup.viewport}>
                  <div className={popup.search} data-ui-menu-entry>
                    <Search size={16} aria-hidden="true"/>
                    <Combobox.Input
                      className={popup.input}
                      aria-label={t("search")}
                      placeholder={t("search")}
                      maxLength={256}
                      autoComplete="off"
                      onKeyDownCapture={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229)
                          event.stopPropagation();
                      }}
                    />
                  </div>
                  <div className={popup.label} data-ui-menu-entry>{t("assistants")}</div>
                  {state === "loading" ? (
                    <p className={popup.empty} role="status">
                      {t("loading")}
                    </p>
                  ) : state === "failed" ? (
                    <p className={popup.empty} role="alert">
                      {t("loadFailed")}
                    </p>
                  ) : null}
                  <Combobox.Empty className={popup.empty}>{t("noMatches")}</Combobox.Empty>
                  <Combobox.List className={popup.list}>
                    {(option: Option) => (
                      <Combobox.Item
                        key={option.value}
                        value={option.value}
                        className={popup.item}
                        data-ui-menu-entry
                        data-ui-assistant-option={option.value}
                        title={option.assistant?.description ? `${option.label} · ${option.assistant.description}` : option.label}
                        aria-description={option.assistant?.description || undefined}
                      >
                        <span className={composer["assistant-option"]}>
                          {option.assistant ? (
                            <AssistantAvatar
                              identity={option.assistant.id}
                              avatarId={option.assistant.avatarId}
                              size={24}
                            />
                          ) : (
                            <Assistant size={24} aria-hidden="true" />
                          )}
                          <span>
                            <strong>{option.label}</strong>
                          </span>
                        </span>
                        <Combobox.ItemIndicator className={popup.indicator}>
                          <Check size={14} aria-hidden="true" />
                        </Combobox.ItemIndicator>
                      </Combobox.Item>
                    )}
                  </Combobox.List>
                </Popover.Viewport>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Combobox.Root>
      </Popover.Root>
    </CSPProvider>
  );
}
