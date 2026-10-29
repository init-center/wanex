import commandsStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import type { TFunction } from "i18next";
import { commandTitle, commandCategory } from "./presentation.js";
import { ArrowLeft, Check, Command, Search, X } from "../icons/index.js";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  CommandPaletteItem,
  Snapshot,
} from "../../application/model.js";
import { validateCommandInputDraftWithMessages, type CommandInputDraftIssue } from "../../application/commands/input/validation.js";
import { cx } from "../cx.js";
import type { DispatchAction } from "../shared/action.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";
import {
  CommandInputFields,
  CommandInputIssues,
  createCommandInputDraft,
  type CommandInputDraft,
} from "./input.js";

type CommandStage = "catalog" | "input" | "previewing" | "review" | "executing" | "result";

export function CommandPalette({
  snapshot,
  open,
  busy,
  dispatch,
  returnFocusRef,
  onClose,
}: {
  readonly snapshot: Snapshot;
  readonly open: boolean;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly returnFocusRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  const panelRef = useRef<HTMLElement | null>(null);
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
  const focusBoundary = useFocusBoundary({
    active: open,
    containerRef: panelRef,
    returnFocusRef,
    initialFocusSelector: "[data-ui-command-search]",
  });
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

  useEffect(() => {
    if (open) return;
    epoch.current++;
    selectedDefinition.current = undefined;
    setStage("catalog");
    setSearch("");
    setActiveIndex(0);
    setSelectedId(undefined);
    setInput(undefined);
    setSubmittedInput(undefined);
    setPreviewBaseline(undefined);
    setExecutionBaseline(undefined);
  }, [open]);

  useEffect(() => {
    if (selectedId === undefined || selectedDefinition.current === JSON.stringify([scope, selected?.id, selected?.input])) return;
    epoch.current++;
    selectedDefinition.current = undefined;
    setStage("catalog"); setSelectedId(undefined); setInput(undefined); setSubmittedInput(undefined);
  }, [scope, selectedId, selected]);

  useEffect(() => {
    setActiveIndex((current) => Math.min(current, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    if (!open) return;
    function closeFromOutside(event: PointerEvent): void {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target)) {
        onClose();
      }
    }
    document.addEventListener("pointerdown", closeFromOutside);
    return () => document.removeEventListener("pointerdown", closeFromOutside);
  }, [onClose, open]);

  if (!open) return null;

  function closeFromKeyboard(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    focusBoundary.handleKeyDown(event);
  }

  function selectCommand(command: CommandPaletteItem): void {
    epoch.current++;
    selectedDefinition.current = JSON.stringify([scope, command.id, command.input]);
    setSelectedId(command.id);
    setPreviewBaseline(snapshot.view.commandPreview.updatedAt);
    setExecutionBaseline(snapshot.view.commandExecution.updatedAt);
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
    const requestEpoch = epoch.current;
    setSubmittedInput(commandInput);
    setPreviewBaseline(snapshot.view.commandPreview.updatedAt);
    setStage("previewing");
    const accepted = await dispatch({
      type: "preview-command",
      input: {
        commandId: command.id,
        ...(commandInput === undefined ? {} : { input: commandInput }),
      },
    });
    if (requestEpoch === epoch.current) setStage(accepted ? "review" : command.input.mode === "generated" ? "input" : "catalog");
  }

  async function executeCommand(): Promise<void> {
    if (selected === undefined || currentPreview?.state !== "runnable") return;
    const requestEpoch = epoch.current;
    setExecutionBaseline(snapshot.view.commandExecution.updatedAt);
    setStage("executing");
    const accepted = await dispatch({
      type: "execute-command",
      input: {
        commandId: selected.id,
        ...(submittedInput === undefined ? {} : { input: submittedInput }),
      },
    });
    if (requestEpoch === epoch.current) setStage(accepted ? "result" : "review");
  }

  function backToCatalog(): void {
    epoch.current++;
    selectedDefinition.current = undefined;
    setStage("catalog");
    setSelectedId(undefined);
    setInput(undefined);
    setSubmittedInput(undefined);
  }

  return (
    <section
      ref={panelRef}
      className={commandsStyles["command-palette"]}
      role="dialog"
      aria-modal="false"
      aria-label={t("commands")}
      data-ui-command-palette
      onKeyDown={closeFromKeyboard}
    >
      <header className={commandsStyles["command-header"]}>
        {stage === "catalog" ? <Command size={16} /> : (
          <button type="button" aria-label={t("backToCommands")} title={t("back")} onClick={backToCatalog}>
            <ArrowLeft size={15} />
          </button>
        )}
        <strong>{stage === "catalog" ? t("commands") : selected?.title ?? t("command")}</strong>
        <button type="button" aria-label={t("closeCommands")} title={t("close")} onClick={onClose}>
          <X size={15} />
        </button>
      </header>
      {stage === "catalog" ? (
        <CommandCatalog
          commands={filtered}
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
          command={selected}
          preview={currentPreview}
          busy={busy}
          execute={() => void executeCommand()}
          retry={() => void previewCommand(selected, submittedInput)}
        />
      ) : stage === "executing" ? (
        <CommandPending label={t("runningCommand")} />
      ) : (
        <CommandResult
          command={selected}
          execution={currentExecution}
          activity={snapshot.view.executionActivity}
          busy={busy}
          retry={() => void executeCommand()}
          close={onClose}
        />
      )}
    </section>
  );
}

function CommandCatalog({
  commands,
  search,
  activeIndex,
  setSearch,
  setActiveIndex,
  selectCommand,
}: {
  readonly commands: readonly CommandPaletteItem[];
  readonly search: string;
  readonly activeIndex: number;
  readonly setSearch: (value: string) => void;
  readonly setActiveIndex: (value: number) => void;
  readonly selectCommand: (command: CommandPaletteItem) => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  const listId = useId();
  function navigate(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((activeIndex + offset + commands.length) % Math.max(1, commands.length));
      return;
    }
    if (event.key === "Enter" && commands[activeIndex] !== undefined) {
      event.preventDefault();
      selectCommand(commands[activeIndex] as CommandPaletteItem);
    }
  }
  return (
    <div className={commandsStyles["command-catalog"]}>
      <label className={commandsStyles["command-search"]} data-ui-field-container>
        <Search size={14} />
        <span className={sharedStyles["sr-only"]}>{t("searchCommands")}</span>
        <input
          data-ui-command-search
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={commands.length > 0}
          aria-controls={commands.length === 0 ? undefined : listId}
          aria-activedescendant={commands[activeIndex] === undefined ? undefined : `${listId}-${activeIndex}`}
          value={search}
          placeholder={t("searchCommands")}
          autoComplete="off"
          onChange={(event) => {
            setSearch(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={navigate}
        />
      </label>
      {commands.length === 0 ? (
        <p className={commandsStyles["command-empty"]}>{t("noMatchingCommands")}</p>
      ) : (
        <ul id={listId} role="listbox" aria-label={t("availableCommands")}>
          {commands.map((command, index) => (
            <li key={command.id} role="presentation">
              <button
                type="button"
                role="option"
                id={`${listId}-${index}`}
                tabIndex={-1}
                aria-selected={index === activeIndex}
                className={index === activeIndex ? commandsStyles["is-active"] : ""}
                data-ui-command={command.id}
                onPointerMove={() => setActiveIndex(index)}
                onClick={() => selectCommand(command)}
              >
                <span><strong>{commandTitle(command, t)}</strong><small>/{command.name}</small></span>
                {command.category === undefined ? null : <em>{commandCategory(command, t)}</em>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CommandInput({
  command,
  value,
  busy,
  onChange,
  onSubmit,
}: {
  readonly command: CommandPaletteItem;
  readonly value: CommandInputDraft;
  readonly busy: boolean;
  readonly onChange: (value: CommandInputDraft) => void;
  readonly onSubmit: (value: unknown) => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  const [issues, setIssues] = useState<readonly CommandInputDraftIssue[]>([]);
  if (command.input.mode === "unsupported") {
    return <p className={commandsStyles["command-unavailable"]} role="status">{t(command.input.reason === "open_object" ? "unsupportedOpen" : "unsupportedBounds")}</p>;
  }
  if (command.input.mode !== "generated") return null;
  const root = command.input.root;
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    const nextIssues = validateCommandInputDraftWithMessages(root, value);
    setIssues(nextIssues);
    if (nextIssues.length > 0) return;
    onSubmit(value);
  }
  return (
    <form className={commandsStyles["command-input"]} data-ui-command-input onSubmit={submit}>
      <CommandInputFields
        control={root}
        value={value}
        onChange={(next) => {
          setIssues([]);
          onChange(next);
        }}
      />
      <CommandInputIssues issues={issues} />
      <footer><button type="submit" disabled={busy}>{t("review")}</button></footer>
    </form>
  );
}

function CommandReview({
  command,
  preview,
  busy,
  execute,
  retry,
}: {
  readonly command: CommandPaletteItem;
  readonly preview: Snapshot["view"]["commandPreview"] | undefined;
  readonly busy: boolean;
  readonly execute: () => void;
  readonly retry: () => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  if (preview === undefined) return <CommandPending label={t("reviewingCommand")} />;
  const runnable = preview.state === "runnable";
  return (
    <div className={commandsStyles["command-review"]} data-ui-command-preview={preview.state}>
      <div className={runnable ? cx(commandsStyles["command-verdict"], commandsStyles["is-ready"]) : cx(commandsStyles["command-verdict"], commandsStyles["is-rejected"])}>
        {runnable ? <Check size={16} /> : <X size={16} />}
        <span><strong>{commandTitle(command, t)}</strong><small>{runnable ? t("commandRunnable") : preview.message}</small></span>
      </div>
      {preview.inputValidation === undefined ? null : (
        <ul>{preview.inputValidation.issues.map((issue, index) => (
          <li key={`${issue.path}:${index}`}>{issue.path} {issue.message}</li>
        ))}</ul>
      )}
      <footer>
        <button type="button" disabled={busy} onClick={runnable ? execute : retry}>
          {runnable ? t("execute") : t("reviewAgain")}
        </button>
      </footer>
    </div>
  );
}

function CommandResult({
  command,
  execution,
  activity,
  busy,
  retry,
  close,
}: {
  readonly command: CommandPaletteItem;
  readonly execution: Snapshot["view"]["commandExecution"] | undefined;
  readonly activity: Snapshot["view"]["executionActivity"];
  readonly busy: boolean;
  readonly retry: () => void;
  readonly close: () => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  if (execution === undefined) return <CommandPending label={t("runningCommand")} />;
  const trackedActivity = execution.state === "submitted" &&
      execution.references.some((reference) =>
        reference.kind === "job" &&
        activity.reference?.kind === "job" &&
        reference.id === activity.reference.id
      )
    ? activity
    : undefined;
  const state = trackedActivity?.state ?? execution.state;
  const pending = state === "submitted" ||
    state === "running" ||
    state === "waiting" ||
    state === "retrying";
  const completed = state === "completed" || state === "succeeded";
  const retryable = state === "rejected" || state === "failed" || state === "cancelled";
  const message = trackedActivity?.messageCode === undefined
    ? trackedActivity?.message ?? execution.message
    : t(`execution.${trackedActivity.messageCode}`);
  return (
    <div className={commandsStyles["command-review"]} data-ui-command-execution={state}>
      <div className={completed
    ? cx(commandsStyles["command-verdict"], commandsStyles["is-ready"]) : pending
    ? cx(commandsStyles["command-verdict"], commandsStyles["is-pending"]) : cx(commandsStyles["command-verdict"], commandsStyles["is-rejected"])}>
        {completed
          ? <Check size={16} />
          : pending
            ? <span className={sharedStyles["spinner"]} data-ui-spinner />
            : <X size={16} />}
        <span><strong>{commandTitle(command, t)}</strong><small>{message}</small></span>
      </div>
      <footer>
        <button type="button" disabled={busy} onClick={retryable ? retry : close}>
          {retryable ? t("tryAgain") : completed ? t("done") : t("close")}
        </button>
      </footer>
    </div>
  );
}

function CommandPending({ label }: { readonly label: string }): ReactNode {
  return <p className={commandsStyles["command-pending"]} role="status"><span className={sharedStyles["spinner"]} data-ui-spinner />{label}</p>;
}

function filterCommands(
  commands: readonly CommandPaletteItem[],
  search: string,
  t: TFunction<"commands">,
): readonly CommandPaletteItem[] {
  const query = search.trim().toLocaleLowerCase();
  if (query.length === 0) return commands;
  return commands.filter((command) => [
    command.title,
    commandTitle(command, t),
    command.name,
    command.category ?? "",
    commandCategory(command, t) ?? "",
  ].some((value) => value.toLocaleLowerCase().includes(query)));
}
