import { changeResultKey, useOpenResult } from "../resources/results.js";
import { ConversationRichText } from "./markdown.js";
import workspaceChangeStyles from "./workspace-change.module.css";
import {
  AlertTriangle,
  ChevronDown,
  FileDiff,
  FilePlus2,
  FileX2,
  FolderOpen,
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
import { FileDiffView } from "./file-diff.js";
import { useOpenWorkbenchFile } from "../workbench/open-file-context.js";
import primitives from "../primitives/styles.module.css";
import { Segmented } from "../primitives/segmented.js";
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
  const { t: workbenchT } = useAppTranslation("workbench");
  const openResult = useOpenResult();
  const openWorkbenchFile = useOpenWorkbenchFile();
  const [showDocument, setShowDocument] = useState(false);
  const [detail, setDetail] = useState<WorkspaceChangeReadModel>();
  const [conflicts, setConflicts] = useState<readonly WorkspaceChangeConflict[]>([]);
  const [open, setOpen] = useState(initiallyExpanded);
  const [pending, setPending] = useState<ChangeAction["type"]>();
  const [readError, setReadError] = useState<string>();
  const [mutationError, setMutationError] = useState<string>();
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
    setMutationError(undefined);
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
    else setMutationError(undefined);
    const reportError = (message: string): void => {
      if (reading) setReadError(message);
      else if (initiallyExpanded || open) setMutationError(message);
      else onError(message);
    };
    try {
      const result = await client.dispatchAction(action, {
        requestId: requestKey("workspace-change"),
      });
      if (!current.active) return;
      // Preview evidence belongs to this reader. Adopting its aggregate snapshot
      // can strip lazy summaries, remount the group and trigger another preview.
      if (!reading) onSnapshot(result.snapshot);
      if (!result.ok) {
        reportError(t(reading ? "previewFailed" : "mutationUnconfirmed"));
        return;
      }
      const output = result.output;
      if (output?.kind !== "web.workspace-change-action") {
        reportError(t(reading ? "previewMissing" : "mutationUnconfirmed"));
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
    } catch {
      if (current.active) reportError(t(reading ? "previewFailed" : "mutationUnconfirmed"));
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

  const conflictText = (reason: string): string => {
    switch (reason) {
      case "missing_base": return t("conflicts.missingBase");
      case "base_hash_mismatch": return t("conflicts.contentChanged");
      case "already_exists": return t("conflicts.alreadyExists");
      case "missing_file": return t("conflicts.missingFile");
      case "file_attributes_changed": return t("conflicts.attributesChanged");
      case "undo_target_changed": return t("conflicts.undoTargetChanged");
      default: return t("conflicts.changed");
    }
  };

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
                <span>{conflictText(conflict.reason)}</span>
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
              {openWorkbenchFile && file.kind !== "delete" ? (
                <button
                  type="button"
                  className={workspaceChangeStyles["workspace-file-open"]}
                  data-ui-open-in-workbench={file.path}
                  aria-label={workbenchT("openInWorkbench")}
                  title={workbenchT("openInWorkbench")}
                  onClick={() =>
                    openWorkbenchFile({ relativePath: file.path, folderName: summary.folder })
                  }
                >
                  <FolderOpen size={13} aria-hidden="true" />
                </button>
              ) : null}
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
                className={primitives.button}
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
              <Segmented label={t("preview")} value={showDocument ? "preview" : "changes"}
                options={[{ value: "preview", label: t("documentPreview") }, { value: "changes", label: t("fileChanges") }]}
                onChange={value => setShowDocument(value === "preview")} />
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
                folderName={summary.folder}
                before={file.before}
                after={file.after}
              />
            ),
          )}
        </div>
      ) : null}

      {mutationError ? <p className={workspaceChangeStyles["workspace-review-error"]} role="alert" data-ui-workspace-mutation-error>{mutationError}</p> : null}
      <footer className={workspaceChangeStyles["workspace-change-actions"]}>
        {initiallyExpanded ? null : (
          <button
            className={primitives.button}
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
            className={primitives.button}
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
            className={primitives.button}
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
            className={primitives.button}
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
            className={primitives.button}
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
            className={primitives.button}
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
