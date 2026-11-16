import { useState, type FormEvent, type ReactNode } from "react";
import type { CommandPaletteItem, Snapshot } from "../../application/model.js";
import { validateCommandInputDraftWithMessages, type CommandInputDraftIssue } from "../../application/commands/input/validation.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Check, X } from "../icons/index.js";
import { cx } from "../cx.js";
import { CommandInputFields, CommandInputIssues, type CommandInputDraft } from "./input.js";
import commandsStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";

export function CommandInput({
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
      <div className={commandsStyles["command-body"]}>
        <CommandInputFields
          control={root}
          value={value}
          onChange={(next) => {
            setIssues([]);
            onChange(next);
          }}
        />
        <CommandInputIssues issues={issues} />
      </div>
      <footer><button type="submit" disabled={busy}>{t("review")}</button></footer>
    </form>
  );
}

export function CommandReview({
  preview,
  busy,
  execute,
  retry,
}: {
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
      <div className={commandsStyles["command-body"]}>
        <div className={runnable ? cx(commandsStyles["command-verdict"], commandsStyles["is-ready"]) : cx(commandsStyles["command-verdict"], commandsStyles["is-rejected"])}>
          {runnable ? <Check size={16} /> : <X size={16} />}
          <span><small>{runnable ? t("commandRunnable") : preview.message}</small></span>
        </div>
        {preview.inputValidation === undefined ? null : (
          <ul>{preview.inputValidation.issues.map((issue, index) => (
            <li key={`${issue.path}:${index}`}>{issue.path} {issue.message}</li>
          ))}</ul>
        )}
      </div>
      <footer>
        <button type="button" disabled={busy} onClick={runnable ? execute : retry}>
          {runnable ? t("execute") : t("reviewAgain")}
        </button>
      </footer>
    </div>
  );
}

export function CommandResult({
  execution,
  activity,
  busy,
  retry,
  close,
}: {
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
      <div className={commandsStyles["command-body"]}>
        <div className={completed
      ? cx(commandsStyles["command-verdict"], commandsStyles["is-ready"]) : pending
      ? cx(commandsStyles["command-verdict"], commandsStyles["is-pending"]) : cx(commandsStyles["command-verdict"], commandsStyles["is-rejected"])}>
          {completed
            ? <Check size={16} />
            : pending
              ? <span className={sharedStyles["spinner"]} data-ui-spinner />
              : <X size={16} />}
          <span><small>{message}</small></span>
        </div>
      </div>
      <footer>
        <button type="button" disabled={busy} onClick={retryable ? retry : close}>
          {retryable ? t("tryAgain") : completed ? t("done") : t("close")}
        </button>
      </footer>
    </div>
  );
}

export function CommandPending({ label }: { readonly label: string }): ReactNode {
  return <p className={commandsStyles["command-pending"]} role="status" tabIndex={-1} data-ui-command-pending><span className={sharedStyles["spinner"]} data-ui-spinner />{label}</p>;
}
