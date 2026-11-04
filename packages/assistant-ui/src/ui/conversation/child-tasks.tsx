import type { ConversationTask } from "@wanex/assistant";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ChevronDown,
  CircleCheck,
  CircleAlert,
  Clock3,
  Atom,
  CircleMinus,
} from "../icons/index.js";
import { ConversationRichText } from "./content.js";
import styles from "./child-tasks.module.css";

export function ChildTasks({ tasks }: { readonly tasks: readonly ConversationTask[] }) {
  const { t } = useAppTranslation("conversation");
  if (!tasks.length) return null;
  return (
    <ul className={styles["tasks"]} aria-label={t("childTasks")} data-ui-child-tasks>
      {tasks.map((task) => {
        const Icon =
          task.state === "succeeded"
            ? CircleCheck
            : task.state === "cancelled"
              ? CircleMinus
              : task.state === "failed" || task.state === "interrupted"
                ? CircleAlert
                : task.state === "queued"
                  ? Clock3
                  : Atom;
        const heading = (
          <>
            <Icon size={16} aria-hidden="true" />
            <span className={styles["name"]}>{task.name}</span>
            <span className={styles["state"]} role="status">
              {t(`childStates.${task.state}`)}
            </span>
            {task.text ? (
              <ChevronDown size={14} className={styles["arrow"]} aria-hidden="true" />
            ) : null}
          </>
        );
        return (
          <li key={task.id} data-ui-child-task data-ui-child-task-state={task.state}>
            {task.text ? (
              <details className={styles["task"]}>
                <summary className={styles["heading"]}>{heading}</summary>
                <div className={styles["result"]} data-ui-child-task-result>
                  <ConversationRichText source={task.text} />
                  {task.truncated ? <p className={styles["note"]}>{t("childTruncated")}</p> : null}
                </div>
              </details>
            ) : (
              <div className={styles["task"]}>
                <div className={styles["heading"]}>{heading}</div>
                {task.state === "failed" || task.state === "interrupted" ? (
                  <p className={styles["note"]}>
                    {t(task.state === "interrupted" ? "childInterrupted" : "childFailed")}
                  </p>
                ) : null}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
