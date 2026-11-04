import { Combobox } from "@base-ui/react/combobox";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  isAssistantLibrary,
  summarizeAssistant,
  type AssistantSummary,
} from "@wanex/assistant/assistants";
import { useAppTranslation } from "../../i18n/provider.js";
import { Assistant, Check, ChevronDown } from "../icons/index.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { usePortalContainer } from "../primitives/portal.js";
import type { DispatchActionResult } from "../shared/action.js";
import composer from "./styles.module.css";
import popup from "./model-picker.module.css";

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
      <Combobox.Root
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
        }}
      >
        <Combobox.Trigger
          ref={trigger}
          className={composer["model-picker"]}
          data-ui-assistant-selector
          aria-label={t("chooseAssistant")}
          title={selected?.name ?? t("generalAssistant")}
        >
          {selected ? (
            <AssistantAvatar
              identity={selected.id}
              avatarId={selected.avatarId}
              size={24}
              motion="static"
            />
          ) : (
            <Assistant size={17} aria-hidden="true" />
          )}
          <span>{selected?.name ?? t("generalAssistant")}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </Combobox.Trigger>
        <Combobox.Portal container={container} keepMounted hidden={!open || busy}>
          <Combobox.Positioner
            className={popup.positioner}
            side="top"
            align="start"
            sideOffset={8}
            collisionPadding={12}
          >
            <Combobox.Popup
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
              <div className={popup.search}>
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
                    data-ui-assistant-option={option.value}
                  >
                    <span className={composer["assistant-option"]}>
                      {option.assistant ? (
                        <AssistantAvatar
                          identity={option.assistant.id}
                          avatarId={option.assistant.avatarId}
                          size={32}
                          motion="static"
                        />
                      ) : (
                        <Assistant size={20} aria-hidden="true" />
                      )}
                      <span>
                        <strong>{option.label}</strong>
                        {option.assistant?.description ? (
                          <small>{option.assistant.description}</small>
                        ) : null}
                      </span>
                    </span>
                    <Combobox.ItemIndicator>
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
