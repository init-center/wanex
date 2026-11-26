import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Project, Plus } from "../icons/index.js";
import { isGroupFolderResult, type GroupFolderPage } from "@wanex/assistant/group-folders";
import type { Action } from "../../application/model.js";
import type { DispatchActionResult } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Select } from "../primitives/select.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import buttons from "../primitives/styles.module.css";
import styles from "./styles.module.css";

export function GroupFolder({
  conversationId,
  dispatch,
}: {
  readonly conversationId: string;
  readonly dispatch: DispatchActionResult;
}): ReactNode {
  const { t } = useAppTranslation("assistants");
  const [page, setPage] = useState<GroupFolderPage>();
  const [editing, setEditing] = useState(false),
    [unlink, setUnlink] = useState(false);
  const [selected, setSelected] = useState("none"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<"projectFailed" | "projectConflict">();
  const live = useRef(true),
    locked = useRef(false),
    dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  async function run(action: Action): Promise<void> {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const response = await dispatchRef.current(action);
      if (!live.current) return;
      if (
        !response?.ok ||
        response.output?.kind !== "web.group-folders" ||
        !isGroupFolderResult(response.output.result)
      ) {
        setError("projectFailed");
        return;
      }
      const result = response.output.result;
      if (result.kind === "assistant.group-folders") {
        setPage(result);
        setSelected(result.link.folder?.id ?? "none");
      } else if (result.kind === "assistant.group-folder-picked") {
        if (result.folder) {
          const project = result.folder;
          setPage((current) =>
            current
              ? {
                  ...current,
                  folders: [project, ...current.folders.filter((item) => item.id !== project.id)],
                }
              : current,
          );
          setSelected(project.id);
        }
      } else {
        setPage((current) => (current ? { ...current, link: result.link } : current));
        setUnlink(false);
        if (result.kind === "assistant.group-folder-link-conflict") setError("projectConflict");
        else {
          setEditing(false);
          setSelected(result.link.folder?.id ?? "none");
        }
      }
    } catch {
      if (live.current) setError("projectFailed");
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  }
  useEffect(() => {
    live.current = true;
    void run({ type: "read-group-folders", input: { conversationId } });
    return () => {
      live.current = false;
    };
  }, [conversationId]);
  const link = (folderId: string | null) =>
    void run({
      type: "link-group-folder",
      input: { conversationId, folderId, expectedRevision: page?.link.revision ?? null },
    });
  return (
    <section data-ui-group-project>
      <button
        type="button"
        className={styles["team-setting-row"]}
        disabled={busy || !page}
        aria-expanded={editing}
        onClick={() => {
          setSelected(page?.link.folder?.id ?? "none");
          setEditing((value) => !value);
        }}
      >
        <Project size={17} aria-hidden="true" />
        <span>
          <span>{page?.link.folder?.name ?? t("linkDirectory")}</span>
          {page?.link.folder ? (
            <small>{page.link.folder.displayPath}</small>
          ) : !page && !error ? (
            <small>{t("projectLoading")}</small>
          ) : null}
        </span>
        <ChevronRight size={15} aria-hidden="true" />
      </button>
      {editing && page ? (
        <div className={styles["team-project-editor"]}>
          <Select
            label={t("project")}
            value={selected}
            disabled={busy}
            onValueChange={setSelected}
            options={[
              { value: "none", label: t("chooseDirectory") },
              ...page.folders.map((project) => ({
                value: project.id,
                label: project.displayPath,
              })),
            ]}
          />
          {page.canPick ? (
            <button
              className={buttons.button}
              data-size="compact"
              type="button"
              disabled={busy}
              onClick={() => void run({ type: "pick-group-folder" })}
            >
              <Plus size={15} />
              {t("chooseDirectory")}
            </button>
          ) : (
            <p className={styles["team-member-hint"]}>{t("pickerUnavailable")}</p>
          )}
          <p className={styles["team-member-hint"]}>{t("projectHint")}</p>
          <div className={styles["team-project-actions"]}>
            {page.link.folder ? (
              <button
                type="button"
                className={buttons.button}
                data-variant="quiet"
                data-size="compact"
                disabled={busy}
                onClick={() => setUnlink(true)}
              >
                {t("unlinkGroupFolder")}
              </button>
            ) : null}
            <button
              type="button"
              className={buttons.button}
              data-variant="quiet"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              className={buttons.button}
              data-variant="primary"
              disabled={busy || selected === "none"}
              onClick={() => link(selected)}
            >
              {t("linkGroupFolder")}
            </button>
          </div>
        </div>
      ) : null}
      {error && !unlink ? (
        <p role="alert">
          {t(error)}{" "}
          <button
            type="button"
            className={buttons.button}
            data-size="compact"
            disabled={busy}
            onClick={() => void run({ type: "read-group-folders", input: { conversationId } })}
          >
            {t("retry")}
          </button>
        </p>
      ) : null}
        <ConfirmDialog
          open={unlink}
          title={t("unlinkGroupFolder")}
          description={t("unlinkGroupFolderHint")}
          confirmLabel={t("unlinkGroupFolder")}
          cancelLabel={t("cancel")}
          busy={busy}
          error={error === undefined ? undefined : t(error)}
          onConfirm={() => link(null)}
          onCancel={() => { setUnlink(false); setError(undefined); }}
        />
    </section>
  );
}
