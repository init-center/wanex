import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { WorkspaceChangeReadModel } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  buildSplitDiffRows,
  collapseDiffRows,
  countDiffStats,
  lineDiffFull,
  type DiffLineRow,
} from "./line-diff.js";
import { highlightCodeLine, languageForPath, useHighlightEngine } from "./markdown-code.js";
import { useOpenWorkbenchFile } from "../workbench/open-file-context.js";
import { FolderOpen } from "../icons/index.js";
import styles from "./file-diff.module.css";

function DiffCodeText({
  text,
  language,
  className,
}: {
  readonly text: string;
  readonly language: string | undefined;
  readonly className: string;
}): ReactNode {
  const engine = useHighlightEngine(language !== undefined);
  const html = useMemo(() => highlightCodeLine(text, language, engine), [text, language, engine]);
  if (html === undefined) {
    return (
      <span className={className} role="cell">
        {text}
      </span>
    );
  }
  return (
    <span
      className={className}
      role="cell"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function SplitDiffSide({
  cell,
  side,
  language,
}: {
  readonly cell: DiffLineRow | undefined;
  readonly side: "left" | "right";
  readonly language: string | undefined;
}): ReactNode {
  if (!cell) {
    return (
      <div className={styles["diff-split-cell"]} data-ui-diff-kind="empty" aria-hidden="true">
        <span className={styles["diff-no"]} />
        <span className={styles["diff-sign"]} />
        <span className={styles["diff-text"]} />
      </div>
    );
  }
  const lineNo = side === "left" ? cell.oldNo : cell.newNo;
  const sign = cell.kind === "add" ? "+" : cell.kind === "del" ? "−" : "";
  return (
    <div className={styles["diff-split-cell"]} data-ui-diff-kind={cell.kind}>
      <span className={styles["diff-no"]} aria-hidden="true">
        {lineNo}
      </span>
      <span className={styles["diff-sign"]} aria-hidden="true">
        {sign}
      </span>
      <DiffCodeText text={cell.text} language={language} className={styles["diff-text"]} />
    </div>
  );
}

export function FileDiffView({
  path,
  label,
  before,
  after,
  folderName,
  allowWorkbenchOpen = true,
}: {
  readonly path: string;
  readonly label?: string;
  readonly before: WorkspaceChangeReadModel["files"][number]["before"];
  readonly after: WorkspaceChangeReadModel["files"][number]["after"];
  readonly folderName?: string;
  readonly allowWorkbenchOpen?: boolean;
}): ReactNode {
  const openWorkbenchFile = useOpenWorkbenchFile();
  const { t: workbenchT } = useAppTranslation("workbench");
  const fullRows = useMemo(() => lineDiffFull(before?.text, after?.text), [before?.text, after?.text]);
  const stats = useMemo(() => countDiffStats(fullRows), [fullRows]);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const [mode, setMode] = useState<"unified" | "split">("unified");
  useEffect(() => {
    setExpanded((current) => (current.size === 0 ? current : new Set()));
  }, [path, before?.text, after?.text]);
  const rows = useMemo(() => collapseDiffRows(fullRows, expanded), [fullRows, expanded]);
  const splitRows = useMemo(
    () => (mode === "split" ? buildSplitDiffRows(rows) : []),
    [mode, rows],
  );
  const language = useMemo(() => languageForPath(path), [path]);
  const { t } = useAppTranslation("operations");
  const truncated = before?.truncated === true || after?.truncated === true;
  const hasChanges = stats.added > 0 || stats.deleted > 0;
  return (
    <figure className={styles["diff"]} data-ui-diff-file={path} data-ui-diff-mode={mode}>
      <figcaption>
        <code>{path}</code>
        {hasChanges ? (
          <span className={styles["diff-stats"]} data-ui-diff-stats>
            {stats.added > 0 ? <span className={styles["diff-stat-add"]}>+{stats.added}</span> : null}
            {stats.deleted > 0 ? <span className={styles["diff-stat-del"]}>−{stats.deleted}</span> : null}
          </span>
        ) : null}
        <span className={styles["diff-header-end"]}>
          {label ? <span className={styles["diff-label"]}>{label}</span> : null}
          {allowWorkbenchOpen && openWorkbenchFile && after !== undefined ? (
            <button
              type="button"
              className={styles["diff-open-btn"]}
              data-ui-open-in-workbench={path}
              aria-label={workbenchT("openInWorkbench")}
              title={workbenchT("openInWorkbench")}
              onClick={() =>
                openWorkbenchFile({
                  relativePath: path,
                  ...(folderName === undefined ? {} : { folderName }),
                })
              }
            >
              <FolderOpen size={13} aria-hidden="true" />
            </button>
          ) : null}
          {rows.length > 0 && hasChanges ? (
            <button
              type="button"
              className={styles["diff-mode-toggle"]}
              data-ui-diff-toggle
              aria-pressed={mode === "split"}
              aria-label={t(mode === "split" ? "diffSwitchToUnified" : "diffSwitchToSplit")}
              onClick={() => setMode((current) => (current === "unified" ? "split" : "unified"))}
            >
              {t(mode === "split" ? "diffUnified" : "diffSplit")}
            </button>
          ) : null}
        </span>
        {truncated ? <span className={styles["diff-truncation"]}>{t("diffShortened")}</span> : null}
      </figcaption>
      <div
        className={styles["diff-body"]}
        role="table"
        tabIndex={0}
        aria-label={t("diffLabel", { path })}
      >
        {rows.length === 0 ? (
          <div role="row">
            <p className={styles["diff-empty"]} role="cell">
              {t("diffEmpty")}
            </p>
          </div>
        ) : null}
        {mode === "unified"
          ? rows.map((row, index) =>
              row.kind === "gap" ? (
                <div key={`gap:${row.startIndex}`} className={styles["diff-gap"]} role="row">
                  <div role="cell" style={{ display: "contents" }}>
                    <button
                      type="button"
                      className={styles["diff-gap-button"]}
                      data-ui-diff-gap={row.startIndex}
                      onClick={() => setExpanded((current) => new Set([...current, row.startIndex]))}
                    >
                      {t("unchangedLines", { count: row.hidden })}
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  key={`${row.kind}:${row.oldNo ?? ""}:${row.newNo ?? ""}:${index}`}
                  className={styles["diff-row"]}
                  data-ui-diff-kind={row.kind}
                  role="row"
                >
                  <span className={styles["diff-no"]} aria-hidden="true">
                    {row.kind === "add" ? row.newNo : row.oldNo}
                  </span>
                  <span className={styles["diff-sign"]} aria-hidden="true">
                    {row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}
                  </span>
                  <DiffCodeText text={row.text} language={language} className={styles["diff-text"]} />
                </div>
              ),
            )
          : splitRows.map((row, index) =>
              row.kind === "gap" ? (
                <div key={`gap:${row.startIndex}`} className={styles["diff-gap"]} role="row">
                  <div role="cell" style={{ display: "contents" }}>
                    <button
                      type="button"
                      className={styles["diff-gap-button"]}
                      data-ui-diff-gap={row.startIndex}
                      onClick={() => setExpanded((current) => new Set([...current, row.startIndex]))}
                    >
                      {t("unchangedLines", { count: row.hidden })}
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  key={`pair:${row.left?.oldNo ?? ""}:${row.right?.newNo ?? ""}:${index}`}
                  className={styles["diff-split-row"]}
                  role="row"
                >
                  <SplitDiffSide cell={row.left} side="left" language={language} />
                  <SplitDiffSide cell={row.right} side="right" language={language} />
                </div>
              ),
            )}
      </div>
    </figure>
  );
}
