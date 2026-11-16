import type { ReactNode } from "react";
import type { WorkspaceChangeReadModel } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";
import { lineDiff } from "./line-diff.js";
import styles from "./file-diff.module.css";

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
    <figure className={styles["diff"]} data-ui-diff-file={path}>
      <figcaption>
        <code>{path}</code>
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
        {rows.map((row, index) =>
          row.kind === "gap" ? (
            <div key={index} className={styles["diff-gap"]} role="row">
              <span role="cell">{t("unchangedLines", { count: row.hidden })}</span>
            </div>
          ) : (
            <div
              key={index}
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
              <span className={styles["diff-text"]} role="cell">
                {row.text}
              </span>
            </div>
          ),
        )}
      </div>
      {truncated ? (
        <p className={styles["diff-empty"]}>{t("diffShortened")}</p>
      ) : null}
    </figure>
  );
}
