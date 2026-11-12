import { changeResultKey, useOpenResult } from "../resources/results.js";
import { ConversationRichText } from "./markdown.js";
import workspaceChangeStyles from "./workspace-change.module.css";
import {
  AlertTriangle,
  ChevronDown,
  FileDiff,
  FilePlus2,
  FileX2,
  LoaderCircle,
} from "../icons/index.js";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type {
  WorkspaceChangeConflict,
  WorkspaceChangeReadModel,
  WorkspaceChangeSummary,
} from "@wanex/assistant";
import type { Action, Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { cx } from "../cx.js";
import { requestKey } from "../shared/request-key.js";
import { lineDiff } from "./line-diff.js";
import { useAppTranslation } from "../../i18n/provider.js";

type ChangeAction = Extract<
  Action,
  {
    readonly type:
      | "read-workspace-change"
      | "decide-workspace-change"
      | "apply-workspace-change"
      | "undo-workspace-change"
      | "reapply-workspace-change";
  }
>;

type Tone = "ok" | "warn" | "danger" | "neutral";

function statusTone(status: WorkspaceChangeSummary["status"]): Tone {
  if (status === "applied") return "ok";
  if (status === "conflicted" || status === "failed") return "danger";
  if (status === "proposed" || status === "needs_attention") return "warn";
  return "neutral";
}

/** What the assistant changed, with review and apply controls when it is a proposal. */
export function WorkspaceChangeCard({
  change,
  sessionId,
  client,
  onSnapshot,
  onError,
  initiallyExpanded = false,
}: {
  readonly initiallyExpanded?: boolean;
  readonly change: WorkspaceChangeSummary;
  readonly sessionId?: string;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("changes");
  const openResult = useOpenResult();
  const [showDocument, setShowDocument] = useState(false);
  const [detail, setDetail] = useState<WorkspaceChangeReadModel>();
  const [conflicts, setConflicts] = useState<readonly WorkspaceChangeConflict[]>([]);
  const [open, setOpen] = useState(initiallyExpanded);
  const [pending, setPending] = useState<ChangeAction["type"]>();
  const [readError, setReadError] = useState<string>();
  const detailsId = useId();
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const owner = useRef({ active: false, pending: false });
  const busy = pending !== undefined;
  // A result from this card wins only until the transcript delivers a newer summary.
  const [local, setLocal] = useState<{
    readonly base: WorkspaceChangeSummary;
    readonly value: WorkspaceChangeSummary;
  }>();
  const summary = local?.base === change ? local.value : change;

  useEffect(() => {
    const current = { active: true, pending: false };
    owner.current = current;
    setShowDocument(false);
    setDetail(undefined);
    setConflicts([]);
    setOpen(initiallyExpanded);
    setPending(undefined);
    setReadError(undefined);
    setLocal(undefined);
    return () => {
      current.active = false;
    };
  }, [client, sessionId, change.changeRef, change.available]);

  async function run(action: ChangeAction): Promise<void> {
    const current = owner.current;
    if (!current.active || current.pending || !ready) return;
    current.pending = true;
    setPending(action.type);
    const reading = action.type === "read-workspace-change";
    if (reading) setReadError(undefined);
    const reportError = (message: string): void => {
      if (reading) setReadError(message);
      else onError(message);
    };
    try {
      const result = await client.dispatchAction(action, {
        requestId: requestKey("workspace-change"),
      });
      if (!current.active) return;
      onSnapshot(result.snapshot);
      if (!result.ok) {
        reportError(result.message);
        return;
      }
      const output = result.output;
      if (output?.kind !== "web.workspace-change-action") {
        if (reading) reportError(t("previewMissing"));
        return;
      }
      const outcome = output.result;
      if (
        reading &&
        (outcome.kind !== "assistant.workspace-change" || outcome.changeRef !== change.changeRef)
      ) {
        reportError(t("previewMismatch"));
        return;
      }
      if (outcome.kind === "assistant.workspace-change") {
        if (reading) {
          setDetail(outcome);
          if (initiallyExpanded && outcome.changeKind !== "observed" && "files" in outcome && "totalFileCount" in outcome)
            setShowDocument(
              (outcome as WorkspaceChangeReadModel).files.some(
                (file) =>
                  /\.(md|markdown)$/i.test(file.path) &&
                  file.after?.text !== undefined &&
                  !file.after.truncated,
              ),
            );
        }
        setLocal({
          base: change,
          value: { ...outcome, files: outcome.files.map(({ path, kind }) => ({ path, kind })) },
        });
      } else if (outcome.kind === "assistant.workspace-change-mutation") {
        setConflicts(outcome.conflicts);
        setLocal({ base: change, value: outcome.change });
      }
    } catch (reason) {
      if (current.active) reportError(reason instanceof Error ? reason.message : t("failed"));
    } finally {
      current.pending = false;
      if (current.active) setPending(undefined);
    }
  }

  const ready = sessionId !== undefined && summary.available;
  const input = (): { sessionId: string; changeRef: string } => ({
    sessionId: sessionId ?? "",
    changeRef: summary.changeRef,
  });
  useEffect(() => {
    if (initiallyExpanded && ready) void read();
  }, [initiallyExpanded, client, sessionId, change.changeRef, change.available]);
  const toggleReview = (): void => {
    if (openResult && sessionId) {
      const key = changeResultKey(sessionId, change);
      openResult(key, { key, sessionId, change: summary });
      return;
    }
    const next = !open;
    setOpen(next);
    if (next && detail === undefined && readError === undefined) void read();
  };
  const read = (): Promise<void> => run({ type: "read-workspace-change", input: input() });
  const decide = (decision: "approve" | "reject"): void =>
    void run({
      type: "decide-workspace-change",
      input: { ...input(), decision, idempotencyKey: requestKey("change-decision") },
    });
  const mutate = (
    type: "apply-workspace-change" | "undo-workspace-change" | "reapply-workspace-change",
  ): void =>
    void run({ type, input: { ...input(), idempotencyKey: requestKey("change-mutation") } });

  const tone = statusTone(summary.status);
  const settled = summary.status === "observed" || summary.status === "applied" || summary.status === "undone";
  const fileCount = summary.totalFileCount;
  return (
    <section
      className={cx(
        workspaceChangeStyles["workspace-change"],
        settled && !open && workspaceChangeStyles["is-settled"],
        initiallyExpanded && workspaceChangeStyles["is-reader"],
      )}
      data-ui-workspace-change={summary.changeKind}
      data-tone={tone}
    >
      <header className={workspaceChangeStyles["workspace-change-header"]}>
        {initiallyExpanded ? (
          <span className={workspaceChangeStyles["workspace-change-title"]}>
            {t("files", { count: fileCount })}
          </span>
        ) : (
          <>
            <span className={workspaceChangeStyles["workspace-change-icon"]} aria-hidden="true">
              <FileDiff size={16} />
            </span>
            <div className={workspaceChangeStyles["workspace-change-title"]}>
              <strong>
                {summary.title ?? (summary.totalFileCount === 1 ? summary.files[0]?.path : undefined) ?? t(summary.changeKind === "proposal" ? "proposed" : "changed")}
              </strong>
              <span>
                {summary.folder} · {summary.totalFileCount === 1 && summary.files[0] ? t(`kinds.${summary.files[0].kind}`) : t("files", { count: fileCount })}
              </span>
            </div>
          </>
        )}
        {summary.changeKind === "observed" ? null : <span className={workspaceChangeStyles["workspace-change-status"]} data-tone={tone}>
          {t(`statuses.${summary.status}`)}
        </span>}
      </header>

      {!summary.available ? (
        <p className={workspaceChangeStyles["workspace-change-note"]} role="status">
          {t("unavailable")}
        </p>
      ) : null}
      {summary.observationPartial ? <p className={workspaceChangeStyles["workspace-change-more"]}>{t("observationPartial")}</p> : null}
      {summary.incomplete ? (
        <p className={workspaceChangeStyles["workspace-change-note"]} role="status">
          {t("incomplete")}
        </p>
      ) : null}

      {conflicts.length === 0 ? null : (
        <div
          className={workspaceChangeStyles["workspace-change-conflicts"]}
          role="alert"
          data-ui-workspace-conflicts
        >
          <strong>
            <AlertTriangle size={14} aria-hidden="true" /> {t("conflict")}
          </strong>
          <ul>
            {conflicts.map((conflict) => (
              <li key={conflict.path}>
                <code>{conflict.path}</code>
                <span>{conflict.reason.replaceAll("_", " ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open && ready && detail !== undefined ? null : (
        <ul className={workspaceChangeStyles["workspace-change-files"]} aria-label={t("fileList")}>
          {summary.files.map((file) => (
            <li key={file.path}>
              {file.kind === "create" ? (
                <FilePlus2 size={13} aria-hidden="true" />
              ) : file.kind === "delete" ? (
                <FileX2 size={13} aria-hidden="true" />
              ) : (
                <FileDiff size={13} aria-hidden="true" />
              )}
              <code>{file.path}</code>
            </li>
          ))}
          {fileCount > summary.files.length ? (
            <li className={workspaceChangeStyles["workspace-change-more"]}>
              {t("more", { count: fileCount - summary.files.length })}
            </li>
          ) : null}
        </ul>
      )}

      {open && ready ? (
        <div
          ref={detailsRef}
          id={detailsId}
          tabIndex={-1}
          role="region"
          aria-label={t("preview")}
          className={workspaceChangeStyles["workspace-change-detail"]}
          data-ui-workspace-review-state={
            pending === "read-workspace-change"
              ? "loading"
              : readError !== undefined
                ? "error"
                : detail === undefined
                  ? "idle"
                  : "ready"
          }
        >
          {pending === "read-workspace-change" ? (
            <p className={workspaceChangeStyles["workspace-review-loading"]} role="status">
              <LoaderCircle size={14} aria-hidden="true" /> {t("loading")}
            </p>
          ) : null}
          {readError === undefined ? null : (
            <div className={workspaceChangeStyles["workspace-review-error"]} role="alert">
              <span>{readError}</span>
              <button
                type="button"
                disabled={busy}
                onClick={(event) => {
                  if (document.activeElement === event.currentTarget) detailsRef.current?.focus();
                  void read();
                }}
              >
                {t("tryAgain")}
              </button>
            </div>
          )}
          {initiallyExpanded && summary.changeKind !== "observed" &&
          detail?.files.some(
            (file) =>
              /\.(md|markdown)$/i.test(file.path) &&
              file.after?.text !== undefined &&
              !file.after.truncated,
          ) ? (
            <div className={workspaceChangeStyles["document-tabs"]}>
              <button
                type="button"
                aria-pressed={showDocument}
                onClick={() => setShowDocument(true)}
              >
                {t("documentPreview")}
              </button>
              <button
                type="button"
                aria-pressed={!showDocument}
                onClick={() => setShowDocument(false)}
              >
                {t("fileChanges")}
              </button>
              <span>{t("savedVersion")}</span>
            </div>
          ) : null}
          {detail?.files.map((file) =>
            showDocument &&
            /\.(md|markdown)$/i.test(file.path) &&
            file.after?.text !== undefined &&
            !file.after.truncated ? (
              <section key={file.path} data-ui-result-document>
                <h3>{file.path}</h3>
                <ConversationRichText source={file.after.text} />
              </section>
            ) : (
              <FileDiffView
                key={file.path}
                path={file.path}
                before={file.before}
                after={file.after}
              />
            ),
          )}
        </div>
      ) : null}

      <footer className={workspaceChangeStyles["workspace-change-actions"]}>
        {initiallyExpanded ? null : (
          <button
            type="button"
            data-variant="quiet"
            aria-expanded={open && ready}
            aria-controls={open && ready ? detailsId : undefined}
            disabled={(busy && pending !== "read-workspace-change") || !ready}
            onClick={toggleReview}
          >
            {t(open ? "hide" : "review")}
            <ChevronDown size={14} aria-hidden="true" data-open={open} />
          </button>
        )}
        <span className={workspaceChangeStyles["workspace-change-spacer"]} />
        {summary.actions.includes("reject") ? (
          <button
            type="button"
            data-variant="quiet"
            disabled={busy || !ready}
            onClick={() => decide("reject")}
          >
            {t("reject")}
          </button>
        ) : null}
        {summary.actions.includes("undo") ? (
          <button
            type="button"
            data-variant="quiet"
            disabled={busy || !ready}
            onClick={() => mutate("undo-workspace-change")}
          >
            {t("undo")}
          </button>
        ) : null}
        {summary.actions.includes("approve") ? (
          <button
            type="button"
            data-variant="primary"
            disabled={busy || !ready}
            onClick={() => decide("approve")}
          >
            {t("approve")}
          </button>
        ) : null}
        {summary.actions.includes("apply") ? (
          <button
            type="button"
            data-variant="primary"
            disabled={busy || !ready}
            onClick={() => mutate("apply-workspace-change")}
          >
            {t("apply")}
          </button>
        ) : null}
        {summary.actions.includes("reapply") ? (
          <button
            type="button"
            data-variant="primary"
            disabled={busy || !ready}
            onClick={() => mutate("reapply-workspace-change")}
          >
            {t("reapply")}
          </button>
        ) : null}
      </footer>
    </section>
  );
}

export function FileDiffView({
  path,
  before,
  after,
}: {
  readonly path: string;
  readonly before: WorkspaceChangeReadModel["files"][number]["before"];
  readonly after: WorkspaceChangeReadModel["files"][number]["after"];
}): ReactNode {
  const rows = lineDiff(before?.text, after?.text);
  const { t } = useAppTranslation("operations");
  const truncated = before?.truncated === true || after?.truncated === true;
  return (
    <figure className={workspaceChangeStyles["diff"]} data-ui-diff-file={path}>
      <figcaption>
        <code>{path}</code>
      </figcaption>
      <div
        className={workspaceChangeStyles["diff-body"]}
        role="table"
        tabIndex={0}
        aria-label={t("diffLabel", { path })}
      >
        {rows.length === 0 ? (
          <div role="row">
            <p className={workspaceChangeStyles["diff-empty"]} role="cell">
              {t("diffEmpty")}
            </p>
          </div>
        ) : null}
        {rows.map((row, index) =>
          row.kind === "gap" ? (
            <div key={index} className={workspaceChangeStyles["diff-gap"]} role="row">
              <span role="cell">{t("unchangedLines", { count: row.hidden })}</span>
            </div>
          ) : (
            <div
              key={index}
              className={workspaceChangeStyles["diff-row"]}
              data-ui-diff-kind={row.kind}
              role="row"
            >
              <span className={workspaceChangeStyles["diff-no"]} aria-hidden="true">
                {row.kind === "add" ? row.newNo : row.oldNo}
              </span>
              <span className={workspaceChangeStyles["diff-sign"]} aria-hidden="true">
                {row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}
              </span>
              <span className={workspaceChangeStyles["diff-text"]} role="cell">
                {row.text}
              </span>
            </div>
          ),
        )}
      </div>
      {truncated ? (
        <p className={workspaceChangeStyles["diff-empty"]}>{t("diffShortened")}</p>
      ) : null}
    </figure>
  );
}
