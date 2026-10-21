import { useAppTranslation } from "../../i18n/provider.js";
import { FolderLock, FolderOpen, X } from "lucide-react";
import type { ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { classes } from "../classes.js";
import type { DispatchAction } from "../shared/action.js";
import { requestKey } from "../shared/request-key.js";

/** Folders the user added to the current conversation. */
export function FolderTray({
  snapshot,
  busy,
  dispatch,
}: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const { folders } = snapshot.view.workspaceFolders;
  const permissions = snapshot.view.workspaceFolders.permissions;
  if (folders.length === 0) return null;
  const sessionId = snapshot.conversation.sessionId;
  return (
    <ul className={classes("folder-tray")} aria-label={t("conversationFolders")} data-ui-workspace-folders>
      {folders.map((folder) => (
        <li key={folder.grantId} className={classes("folder-chip")} data-ui-workspace-folder={folder.access}>
          {folder.access === "read" ? <FolderLock size={14} aria-hidden="true" /> : <FolderOpen size={14} aria-hidden="true" />}
          <span className={classes("folder-chip-name")}>{folder.name}</span>
          <small>{t(folder.access === "read" ? "readOnly" : permissions?.preset === "read_only" ? "folderWriteUnavailable" : "canEdit")}</small>
          <button
            type="button"
            aria-label={t(folder.access === "read" ? "allowFolderEdits" : "lockFolderReadOnly", { name: folder.name })}
            title={t(folder.access === "read" ? "allowFolderEdits" : "lockFolderReadOnly", { name: folder.name })}
            disabled={busy}
            data-ui-folder-access={folder.access === "read" ? "locked" : "inherit"}
            onClick={() => void dispatch({
              type: "set-workspace-folder-access",
              input: {
                ...(sessionId === undefined ? {} : { sessionId }),
                grantId: folder.grantId,
                access: folder.access === "read" ? "read_write" : "read",
                idempotencyKey: requestKey("folder-access"),
              },
            })}
          >
            {folder.access === "read" ? <FolderOpen size={13} aria-hidden="true" /> : <FolderLock size={13} aria-hidden="true" />}
          </button>
          <button
            type="button"
            aria-label={t("removeNamedFolder", { name: folder.name })}
            title={t("removeFolder")}
            disabled={busy}
            onClick={() => void dispatch({
              type: "revoke-workspace-folder",
              input: {
                ...(sessionId === undefined ? {} : { sessionId }),
                grantId: folder.grantId,
                idempotencyKey: requestKey("folder-remove"),
              },
            })}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
