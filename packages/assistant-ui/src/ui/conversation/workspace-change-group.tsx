import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { useId, useState, type ComponentProps } from "react";
import { FileDiff, ChevronRight } from "../icons/index.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { changeGroupResultKey, useOpenResult } from "../resources/results.js";
import { WorkspaceChangeCard } from "./workspace-change.js";
import { groupFilePaths, groupHasCompleteFiles, type WorkspaceChangeGroup } from "./workspace-change-groups.js";
import styles from "./workspace-change.module.css";

type Props = Omit<ComponentProps<typeof WorkspaceChangeCard>, "change" | "initiallyExpanded"> & { readonly group: WorkspaceChangeGroup };
export function WorkspaceChangeGroupCard({ group, ...props }: Props) {
  const { t } = useAppTranslation("changes");
  const openResult = useOpenResult();
  const [open, setOpen] = useState(false);
  const id = useId();
  const paths = groupFilePaths(group);
  const complete = groupHasCompleteFiles(group);
  const undone = group.changes.filter(change => change.status === "undone").length;
  return <section data-ui-workspace-change-group>
    <button type="button" className={styles["change-group-trigger"]}
      aria-expanded={openResult ? undefined : open} aria-controls={openResult ? undefined : id}
      title={paths.join("\n")} onClick={() => {
        if (openResult && props.sessionId) {
          const key = changeGroupResultKey(props.sessionId, group.groupRef);
          openResult(key, { key, sessionId: props.sessionId, changeGroup: group });
        } else setOpen(value => !value);
      }}>
      <FileDiff size={16} aria-hidden="true" />
      <span className={styles["change-group-name"]}>{paths.length === 1 && complete ? paths[0] : complete ? t("changedFiles", { count: paths.length }) : t("changed")}</span>

      {undone > 0 ? <span>{t(undone === group.changes.length ? "statuses.undone" : "partiallyUndone")}</span> : null}
      <ChevronRight size={14} aria-hidden="true" />
    </button>
    {open && !openResult ? <div id={id}><WorkspaceChangeGroupDetails group={group} {...props} /></div> : null}
  </section>;
}
export function WorkspaceChangeGroupDetails({ group, ...props }: Props) {
  const { t } = useAppTranslation("changes");
  const [openHistory, setOpenHistory] = useState<{ readonly groupRef: string; readonly open: boolean }>();
  const historyOpen = openHistory?.groupRef === group.groupRef && openHistory.open;
  const observed = group.changes.filter(change => change.changeKind === "observed");
  const transactions = group.changes.filter(change => change.changeKind !== "observed");
  return <div className={styles["change-group-details"]}>
    {observed.map(change => <WorkspaceChangeCard key={change.changeRef} {...props} change={change} initiallyExpanded />)}
    {observed.length && transactions.length ? <Disclosure
      className={styles["change-history"]}
      open={historyOpen}
      onOpenChange={(open) => setOpenHistory({ groupRef: group.groupRef, open })}
    >
      <DisclosureTrigger>{t("history")}</DisclosureTrigger>
      {[...transactions].reverse().map(change => <WorkspaceChangeCard key={change.changeRef} {...props} change={change} />)}
    </Disclosure> : observed.length ? null : [...transactions].reverse().map(change => <WorkspaceChangeCard key={change.changeRef} {...props} change={change} initiallyExpanded={transactions.length === 1} />)}
  </div>;
}
