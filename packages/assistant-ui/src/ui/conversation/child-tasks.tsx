import { StatusGlyph } from "../primitives/status-glyph.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import type { ConversationTask } from "@wanex/assistant";
import { AssistantAvatar } from "../assistant-avatar/index.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ChevronDown,
} from "../icons/index.js";
import { ConversationRichText } from "./content.js";
import styles from "./child-tasks.module.css";

export function ChildTasks({ tasks }: { readonly tasks: readonly ConversationTask[] }) {
  const { t } = useAppTranslation("conversation");
  if (!tasks.length) return null;
  return (
    <ul className={styles["tasks"]} aria-label={t("childTasks")} data-ui-child-tasks>
      {tasks.map((task) => {
        const heading = (
          <>
            <AssistantAvatar identity={task.id} size={20} motion={task.state === "running" ? "working" : "static"} />
            <StatusGlyph state={task.state === "succeeded" ? "done" : task.state === "failed" || task.state === "interrupted" ? "failed" : task.state === "queued" ? "pending" : task.state === "cancelled" ? "stopped" : task.state === "waiting" ? "waiting" : "working"} />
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
              <Disclosure className={styles["task"]}>
                <DisclosureTrigger className={styles["heading"]}>{heading}</DisclosureTrigger>
                <div className={styles["result"]} data-ui-child-task-result>
                  <ConversationRichText source={task.text} />
                  {task.truncated ? <p className={styles["note"]}>{t("childTruncated")}</p> : null}
                </div>
              </Disclosure>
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
