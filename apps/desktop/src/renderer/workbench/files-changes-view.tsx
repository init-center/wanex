import type { ReactNode } from "react";
import {
  AtSign,
  Check,
  ExternalLink,
  GitPullRequest,
  Minus,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from "@wanex/assistant-ui/icons";
import { FileDiffView, useAppTranslation } from "@wanex/assistant-ui/client";
import type {
  WorkspaceGitCommitResult,
  WorkspaceGitDiff,
  WorkspaceGitEntry,
  WorkspaceGitStatus,
} from "../../workbench/bridge.js";
import { formatGitActionPrompt } from "./files-model.js";

export interface SelectedGitEntry {
  readonly path: string;
  readonly staged: boolean;
  readonly untracked: boolean;
}

export function FilesChangesView({
  gitStatus,
  stagedEntries,
  unstagedEntries,
  selectedGit,
  gitDiff,
  loadingDiff,
  gitBusy,
  commitMessage,
  commitError,
  commitResult,
  pendingDiscardPath,
  onCommitMessageChange,
  onSubmitCommit,
  onMutateStaging,
  onSelectDiscardPath,
  onConfirmDiscard,
  onLoadDiff,
  onAdopt,
  onRevealPath,
}: {
  readonly gitStatus?: WorkspaceGitStatus;
  readonly stagedEntries: readonly WorkspaceGitEntry[];
  readonly unstagedEntries: readonly WorkspaceGitEntry[];
  readonly selectedGit?: SelectedGitEntry;
  readonly gitDiff?: WorkspaceGitDiff;
  readonly loadingDiff: boolean;
  readonly gitBusy: boolean;
  readonly commitMessage: string;
  readonly commitError?: string;
  readonly commitResult?: WorkspaceGitCommitResult;
  readonly pendingDiscardPath?: string;
  readonly onCommitMessageChange: (value: string) => void;
  readonly onSubmitCommit: () => void;
  readonly onMutateStaging: (
    action: "files-git-stage" | "files-git-unstage",
    paths?: readonly string[],
  ) => void;
  readonly onSelectDiscardPath: (path?: string) => void;
  readonly onConfirmDiscard: (path: string) => void;
  readonly onLoadDiff: (entry: SelectedGitEntry) => void;
  readonly onAdopt: (text: string) => void;
  readonly onRevealPath: (relativePath: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("workbench");

  return (
    <div className="workbench-files-split">
      <div className="workbench-files-sidebar">
        {!gitStatus?.isGitRepo ? (
          <p className="workbench-files-empty">{t("noGitRepo")}</p>
        ) : (
          <>
            {gitStatus.branch ? (
              <div className="workbench-git-branch">
                <GitPullRequest size={13} aria-hidden="true" />
                <span>{gitStatus.branch}</span>
                {gitStatus.ahead > 0 ? <small>↑{gitStatus.ahead}</small> : null}
                {gitStatus.behind > 0 ? <small>↓{gitStatus.behind}</small> : null}
              </div>
            ) : null}
            {commitResult ? (
              <p className="workbench-git-notice" role="status" data-ui-git-commit-success>
                {t("commitSuccess", { hash: commitResult.hash })}
              </p>
            ) : null}
            {commitError ? (
              <p className="workbench-git-error" role="alert" data-ui-git-commit-error>
                {t("commitFailed", { message: commitError })}
              </p>
            ) : null}
            {stagedEntries.length > 0 ? (
              <form
                className="workbench-git-commit-box"
                onSubmit={(event) => {
                  event.preventDefault();
                  onSubmitCommit();
                }}
              >
                <textarea
                  rows={2}
                  value={commitMessage}
                  onChange={(event) => onCommitMessageChange(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                      event.preventDefault();
                      onSubmitCommit();
                    }
                  }}
                  placeholder={t("commitPlaceholder")}
                  aria-label={t("commitPlaceholder")}
                  maxLength={4096}
                  disabled={gitBusy}
                  data-ui-git-commit-message
                />
                <button
                  type="submit"
                  className="workbench-git-commit-btn"
                  data-ui-git-commit-submit
                  disabled={gitBusy || commitMessage.trim().length === 0}
                >
                  <Check size={13} aria-hidden="true" />
                  <span>{gitBusy ? t("committing") : t("commitStaged")}</span>
                </button>
              </form>
            ) : null}
            {gitStatus.entries.length === 0 ? (
              <p className="workbench-files-empty">{t("cleanWorkingTree")}</p>
            ) : (
              <>
                <div className="workbench-git-actions">
                  <button
                    type="button"
                    className="workbench-git-action"
                    data-ui-git-review
                    onClick={() =>
                      onAdopt(
                        formatGitActionPrompt(
                          t("reviewChangesPrompt"),
                          gitStatus.entries,
                          gitDiff,
                        ),
                      )
                    }
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    <span>{t("reviewChanges")}</span>
                  </button>
                  <button
                    type="button"
                    className="workbench-git-action"
                    data-ui-git-commit
                    onClick={() =>
                      onAdopt(
                        formatGitActionPrompt(
                          t("draftCommitPrompt"),
                          gitStatus.entries,
                          gitDiff,
                        ),
                      )
                    }
                  >
                    <GitPullRequest size={12} aria-hidden="true" />
                    <span>{t("draftCommit")}</span>
                  </button>
                </div>
                {stagedEntries.length > 0 ? (
                  <section className="workbench-git-group" data-ui-git-group="staged">
                    <div className="workbench-git-group-head">
                      <span>{t("stagedChanges", { count: stagedEntries.length })}</span>
                      <button
                        type="button"
                        className="workbench-git-mini-btn"
                        data-ui-git-unstage-all
                        disabled={gitBusy}
                        aria-label={t("unstageAll")}
                        title={t("unstageAll")}
                        onClick={() => onMutateStaging("files-git-unstage")}
                      >
                        <Minus size={12} aria-hidden="true" />
                      </button>
                    </div>
                    {stagedEntries.map((entry) => {
                      const active = selectedGit?.path === entry.path && selectedGit.staged;
                      const badge = entry.indexStatus.trim() || "M";
                      return (
                        <div key={`staged:${entry.path}`} className="workbench-git-row">
                          <button
                            type="button"
                            className="workbench-tree-row"
                            data-active={active || undefined}
                            data-ui-git-entry={entry.path}
                            data-ui-git-staged="true"
                            onClick={() =>
                              onLoadDiff({
                                path: entry.path,
                                staged: true,
                                untracked: false,
                              })
                            }
                          >
                            <span className="workbench-git-status" data-status={badge}>
                              {badge}
                            </span>
                            <span className="workbench-tree-name" title={entry.path}>
                              {entry.path}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="workbench-git-mini-btn"
                            data-ui-git-unstage={entry.path}
                            disabled={gitBusy}
                            aria-label={t("unstageFile")}
                            title={t("unstageFile")}
                            onClick={() => onMutateStaging("files-git-unstage", [entry.path])}
                          >
                            <Minus size={12} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </section>
                ) : null}
                {unstagedEntries.length > 0 ? (
                  <section className="workbench-git-group" data-ui-git-group="changes">
                    <div className="workbench-git-group-head">
                      <span>{t("unstagedChanges", { count: unstagedEntries.length })}</span>
                      <button
                        type="button"
                        className="workbench-git-mini-btn"
                        data-ui-git-stage-all
                        disabled={gitBusy}
                        aria-label={t("stageAll")}
                        title={t("stageAll")}
                        onClick={() => onMutateStaging("files-git-stage")}
                      >
                        <Plus size={12} aria-hidden="true" />
                      </button>
                    </div>
                    {unstagedEntries.map((entry) => {
                      const active = selectedGit?.path === entry.path && !selectedGit.staged;
                      const badge = entry.untracked ? "?" : entry.workTreeStatus.trim() || "M";
                      const confirmingDiscard = pendingDiscardPath === entry.path;
                      return (
                        <div key={`changes:${entry.path}`} className="workbench-git-row">
                          <button
                            type="button"
                            className="workbench-tree-row"
                            data-active={active || undefined}
                            data-ui-git-entry={entry.path}
                            onClick={() =>
                              onLoadDiff({
                                path: entry.path,
                                staged: false,
                                untracked: entry.untracked,
                              })
                            }
                          >
                            <span className="workbench-git-status" data-status={badge}>
                              {badge}
                            </span>
                            <span className="workbench-tree-name" title={entry.path}>
                              {entry.path}
                            </span>
                          </button>
                          {confirmingDiscard ? (
                            <span className="workbench-git-discard-confirm">
                              <button
                                type="button"
                                className="workbench-git-discard-btn"
                                data-ui-git-discard-confirm={entry.path}
                                disabled={gitBusy}
                                onClick={() => onConfirmDiscard(entry.path)}
                              >
                                {t("confirmDiscardFile")}
                              </button>
                              <button
                                type="button"
                                className="workbench-git-mini-btn"
                                data-ui-git-discard-cancel={entry.path}
                                disabled={gitBusy}
                                aria-label={t("cancelDiscard")}
                                title={t("cancelDiscard")}
                                onClick={() => onSelectDiscardPath(undefined)}
                              >
                                <X size={12} aria-hidden="true" />
                              </button>
                            </span>
                          ) : (
                            <>
                              {!entry.untracked ? (
                                <button
                                  type="button"
                                  className="workbench-git-mini-btn"
                                  data-ui-git-discard={entry.path}
                                  disabled={gitBusy}
                                  aria-label={t("discardFile")}
                                  title={t("discardFile")}
                                  onClick={() => onSelectDiscardPath(entry.path)}
                                >
                                  <RotateCcw size={12} aria-hidden="true" />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="workbench-git-mini-btn"
                                data-ui-git-stage={entry.path}
                                disabled={gitBusy}
                                aria-label={t("stageFile")}
                                title={t("stageFile")}
                                onClick={() => onMutateStaging("files-git-stage", [entry.path])}
                              >
                                <Plus size={12} aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </section>
                ) : null}
              </>
            )}
          </>
        )}
      </div>
      <div className="workbench-files-viewer">
        {loadingDiff ? (
          <p className="workbench-files-empty" role="status">
            …
          </p>
        ) : !gitDiff ? (
          <p className="workbench-files-empty">{t("selectFileHint")}</p>
        ) : (
          <>
            <div className="workbench-files-meta">
              <span title={gitDiff.relativePath}>{gitDiff.relativePath}</span>
              <div className="workbench-files-actions">
                {selectedGit && !selectedGit.untracked ? (
                  <div className="workbench-files-modes">
                    <button
                      type="button"
                      aria-selected={!gitDiff.staged}
                      onClick={() => onLoadDiff({ ...selectedGit, staged: false })}
                    >
                      {t("unstaged")}
                    </button>
                    <button
                      type="button"
                      aria-selected={gitDiff.staged}
                      onClick={() => onLoadDiff({ ...selectedGit, staged: true })}
                    >
                      {t("staged")}
                    </button>
                  </div>
                ) : null}
                <button
                  type="button"
                  className="workbench-files-meta-btn"
                  data-ui-files-mention
                  aria-label={t("mentionInChat")}
                  title={t("mentionInChat")}
                  onClick={() => onAdopt(`@${gitDiff.relativePath} `)}
                >
                  <AtSign size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="workbench-files-meta-btn"
                  data-ui-files-reveal
                  aria-label={t("revealInFinder")}
                  title={t("revealInFinder")}
                  onClick={() => onRevealPath(gitDiff.relativePath)}
                >
                  <ExternalLink size={13} aria-hidden="true" />
                </button>
              </div>
            </div>
            {gitDiff.empty ? (
              <p className="workbench-files-empty">{t("diffEmpty")}</p>
            ) : gitDiff.beforeText !== undefined || gitDiff.afterText !== undefined ? (
              <div className="workbench-git-diff-rich" data-ui-git-diff>
                <FileDiffView
                  path={gitDiff.relativePath}
                  allowWorkbenchOpen={false}
                  before={{
                    text: gitDiff.beforeText ?? "",
                    truncated: gitDiff.beforeTruncated === true,
                  }}
                  after={{
                    text: gitDiff.afterText ?? "",
                    truncated: gitDiff.afterTruncated === true,
                  }}
                />
              </div>
            ) : (
              <pre className="workbench-git-diff" data-ui-git-diff>
                {gitDiff.diff.split(/\r?\n/u).map((line, index) => {
                  const kind =
                    line.startsWith("+++") || line.startsWith("---")
                      ? "meta"
                      : line.startsWith("@@")
                        ? "hunk"
                        : line.startsWith("+")
                          ? "add"
                          : line.startsWith("-")
                            ? "del"
                            : "ctx";
                  return (
                    <div key={index} className="workbench-git-diff-line" data-kind={kind}>
                      {line || " "}
                    </div>
                  );
                })}
              </pre>
            )}
          </>
        )}
      </div>
    </div>
  );
}
