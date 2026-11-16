import { Dialog } from "@base-ui/react/dialog";
import { usePortalContainer } from "../primitives/portal.js";
import type { NavigationSession, NavigationTeam, SessionNavigation } from "../../client/contracts.js";
import commandsStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { commandTitle } from "./presentation.js";
import { ArrowLeft, X } from "../icons/index.js";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  CommandPaletteItem,
  Snapshot,
} from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import {
  createCommandInputDraft,
  type CommandInputDraft,
} from "./input.js";

import { CommandCatalog, conversationChoices, filterCommands } from "./catalog.js";
import { CommandInput, CommandReview, CommandResult, CommandPending } from "./flow.js";

type CommandStage = "catalog" | "input" | "previewing" | "review" | "executing" | "result";

export function CommandPalette({
  snapshot,
  navigation,
  open,
  busy,
  dispatch,
  returnFocusRef,
  onClose,
}: {
  readonly snapshot: Snapshot;
  readonly navigation?: SessionNavigation;
  readonly open: boolean;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly returnFocusRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState<CommandStage>("catalog");
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [input, setInput] = useState<CommandInputDraft>();
  const drafts = useRef(new Map<string, { readonly schema: string; readonly value: CommandInputDraft }>());
  const scope = snapshot.conversation.sessionId ?? "new";
  const epoch = useRef(0);
  const selectedDefinition = useRef<string | undefined>(undefined);
  const [submittedInput, setSubmittedInput] = useState<unknown>();
  const [previewBaseline, setPreviewBaseline] = useState<number>();
  const [executionBaseline, setExecutionBaseline] = useState<number>();
  const [requestError, setRequestError] = useState<"previewFailed" | "executeFailed">();
  const operation = useRef<symbol | undefined>(undefined);
  const focusRequested = useRef(false);
  const dismissed = useRef(false);
  const portal = usePortalContainer();
  const sessions: readonly NavigationSession[] = navigation?.sessions ?? snapshot.view.recentSessions;
  const groups: readonly NavigationTeam[] = navigation?.groups ?? snapshot.team.conversations;
  const commands = snapshot.view.commandPalette.rows;
  const filtered = useMemo(() => filterCommands(commands, search, t), [commands, search, t]);
  const selected = commands.find((command) => command.id === selectedId);
  const preview = snapshot.view.commandPreview;
  const execution = snapshot.view.commandExecution;
  const currentPreview = preview.commandId === selectedId &&
      preview.updatedAt !== previewBaseline
    ? preview
    : undefined;
  const currentExecution = execution.commandId === selectedId &&
      execution.updatedAt !== executionBaseline
    ? execution
    : undefined;

  useLayoutEffect(() => {
    epoch.current++;
    dismissed.current = !open;
    if (!open) return;
    focusRequested.current = true;
    selectedDefinition.current = undefined;
    setStage("catalog");
    setSearch("");
    setActiveIndex(0);
    setSelectedId(undefined);
    setInput(undefined);
    setSubmittedInput(undefined);
    setPreviewBaseline(undefined);
    setExecutionBaseline(undefined);
    setRequestError(undefined);
  }, [open]);

  useEffect(() => () => { epoch.current++; operation.current = undefined; }, []);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || panel === null) return;
    const active = document.activeElement;
    if (!focusRequested.current && active instanceof HTMLElement && panel.contains(active) &&
      active.matches('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)')) return;
    focusRequested.current = false;
    const target = panel.querySelector<HTMLElement>(stage === "catalog" ? '[data-ui-command-search]' : stage === "input"
      ? '[data-ui-command-input] input:not([type="hidden"]):not(:disabled), [data-ui-command-input] button:not(:disabled)'
      : '[data-ui-command-preview] button:not(:disabled), [data-ui-command-execution] button:not(:disabled), [data-ui-command-pending]');
    (target ?? panel).focus({ preventScroll: true });
  }, [open, stage, selectedId, currentPreview !== undefined, currentExecution !== undefined]);

  useLayoutEffect(() => {
    if (selectedId === undefined || selectedDefinition.current === JSON.stringify([scope, selected?.id, selected?.input])) return;
    epoch.current++;
    selectedDefinition.current = undefined;
    focusRequested.current = true;
    setRequestError(undefined);
    setStage("catalog"); setSelectedId(undefined); setInput(undefined); setSubmittedInput(undefined);
  }, [scope, selectedId, selected]);


  function closeFromKeyboard(event: KeyboardEvent<HTMLElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }

  }

  function dismiss(): void {
    if (dismissed.current) return;
    dismissed.current = true;
    epoch.current++;
    onClose();
  }

  function selectCommand(command: CommandPaletteItem): void {
    if (!open || dismissed.current || busy || operation.current !== undefined) return;
    epoch.current++;
    selectedDefinition.current = JSON.stringify([scope, command.id, command.input]);
    setSelectedId(command.id);
    setPreviewBaseline(snapshot.view.commandPreview.updatedAt);
    setExecutionBaseline(snapshot.view.commandExecution.updatedAt);
    setRequestError(undefined);
    focusRequested.current = true;
    if (command.input.mode === "generated") {
      const saved = drafts.current.get(JSON.stringify([scope, command.id]));
      setInput(saved?.schema === JSON.stringify(command.input) ? saved.value : createCommandInputDraft(command.input.root));
      setStage("input");
      return;
    }
    if (command.input.mode === "unsupported") {
      setStage("input");
      return;
    }
    void previewCommand(command, undefined);
  }

  async function previewCommand(command: CommandPaletteItem, commandInput: unknown): Promise<void> {
    if (!open || dismissed.current || busy || operation.current !== undefined) return;
    const request = Symbol(); operation.current = request;
    const requestEpoch = epoch.current;
    setRequestError(undefined);
    setSubmittedInput(commandInput);
    setPreviewBaseline(snapshot.view.commandPreview.updatedAt);
    setStage("previewing");
    let accepted = false;
    try { accepted = await dispatch({
      type: "preview-command",
      input: {
        commandId: command.id,
        ...(commandInput === undefined ? {} : { input: commandInput }),
      },
    }); } catch { /* The palette reports its own safe feedback; no automatic retry. */ }
    finally { if (operation.current === request) operation.current = undefined; }
    if (requestEpoch === epoch.current) {
      setRequestError(accepted ? undefined : "previewFailed");
      setStage(accepted ? "review" : command.input.mode === "generated" ? "input" : "catalog");
    }
  }

  async function executeCommand(): Promise<void> {
    if (!open || dismissed.current || busy || operation.current !== undefined || selected === undefined || currentPreview?.state !== "runnable") return;
    const request = Symbol(); operation.current = request;
    const requestEpoch = epoch.current;
    setExecutionBaseline(snapshot.view.commandExecution.updatedAt);
    setStage("executing");
    setRequestError(undefined);
    let accepted = false;
    try { accepted = await dispatch({
      type: "execute-command",
      input: {
        commandId: selected.id,
        ...(submittedInput === undefined ? {} : { input: submittedInput }),
      },
    }); } catch { /* A failed acknowledgement never becomes an implicit replay. */ }
    finally { if (operation.current === request) operation.current = undefined; }
    if (requestEpoch === epoch.current) {
      setRequestError(accepted ? undefined : "executeFailed");
      setStage(accepted ? "result" : "review");
    }
  }

  function backToCatalog(): void {
    if (!open || dismissed.current || busy || operation.current !== undefined) return;
    epoch.current++;
    selectedDefinition.current = undefined;
    setStage("catalog");
    setSelectedId(undefined);
    setInput(undefined);
    setSubmittedInput(undefined);
    setRequestError(undefined);
    focusRequested.current = true;
  }

  return (
    <Dialog.Root open={open} onOpenChange={(value, detail) => {
      const event = detail.event;
      if (('isComposing' in event && event.isComposing === true) || ('keyCode' in event && event.keyCode === 229)) { detail.cancel(); return; }
      if (!value) dismiss();
    }}><Dialog.Portal container={portal}>
    <Dialog.Backdrop className={commandsStyles.backdrop}/>
    <Dialog.Popup render={<section/>}
      initialFocus={() => panelRef.current?.querySelector<HTMLInputElement>("[data-ui-command-search]") ?? false}
      finalFocus={() => returnFocusRef.current?.isConnected ? returnFocusRef.current : false}
      ref={panelRef}
      className={commandsStyles["command-palette"]}
      role="dialog"
      aria-modal="true"
      aria-label={t("commands")}
      data-ui-command-palette
      inert={!open}
      aria-busy={busy || stage === "previewing" || stage === "executing"}
      onKeyDown={closeFromKeyboard}
    >
      {stage !== "catalog" ? <header className={commandsStyles["command-header"]}>
        <button type="button" aria-label={t("backToCommands")} title={t("back")} disabled={busy || stage === "previewing" || stage === "executing"} onClick={backToCatalog}>
          <ArrowLeft size={18} />
        </button>
        <strong>{selected ? commandTitle(selected, t) : t("command")}</strong>
        <button type="button" aria-label={t("closeCommands")} title={t("close")} onClick={dismiss}>
          <X size={18} />
        </button>
      </header> : null}
      {stage === "catalog" ? (
        <CommandCatalog
          commands={filtered}
          conversations={conversationChoices(sessions, groups, search, dispatch, dismiss)}
          onClose={dismiss}
          search={search}
          activeIndex={activeIndex}
          setSearch={setSearch}
          setActiveIndex={setActiveIndex}
          selectCommand={selectCommand}
        />
      ) : selected === undefined ? null : stage === "input" ? (
        <CommandInput
          command={selected}
          value={input}
          busy={busy}
          onChange={value => {
            drafts.current.set(JSON.stringify([scope, selected.id]), { schema: JSON.stringify(selected.input), value });
            setInput(value);
          }}
          onSubmit={(value) => void previewCommand(selected, value)}
        />
      ) : stage === "previewing" ? (
        <CommandPending label={t("reviewingCommand")} />
      ) : stage === "review" ? (
        <CommandReview
          preview={currentPreview}
          busy={busy}
          execute={() => void executeCommand()}
          retry={() => void previewCommand(selected, submittedInput)}
        />
      ) : stage === "executing" ? (
        <CommandPending label={t("runningCommand")} />
      ) : (
        <CommandResult
          execution={currentExecution}
          activity={snapshot.view.executionActivity}
          busy={busy}
          retry={() => void executeCommand()}
          close={dismiss}
        />
      )}
      {requestError ? <p className={commandsStyles["command-error"]} role="alert" data-ui-command-error>{t(requestError)}</p> : null}
    </Dialog.Popup></Dialog.Portal></Dialog.Root>
  );
}
