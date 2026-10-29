import composerStyles from "./styles.module.css";
import { ArrowLeft, ChevronDown, FolderOpen, Plus, X } from "../icons/index.js";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { DispatchAction } from "../shared/action.js";
import { requestKey } from "../shared/request-key.js";

/** An editor inside the permission popover, rather than interactive menu items. */
export function WorkspaceFoldersPanel({ snapshot, busy, dispatch, onBack }: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly onBack: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const folders = snapshot.view.workspaceFolders;
  const titleId = useId();
  const descriptionId = useId();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const inFlight = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const actionFocus = useRef<HTMLElement | null>(null);
  const sessionId = folders.sessionId ?? snapshot.conversation.sessionId;
  const session = sessionId === undefined ? {} : { sessionId };
  const disabled = busy || pending;

  useLayoutEffect(() => {
    if (disabled || !actionFocus.current) return;
    const previous = actionFocus.current;
    actionFocus.current = null;
    const popup = panel.current?.closest<HTMLElement>('[data-ui-permission-menu]');
    // A new reader focus choice always wins over completion of an old request.
    if (document.activeElement !== popup) return;
    const target = previous.isConnected ? previous : panel.current?.querySelector<HTMLButtonElement>('[data-ui-folder-back]');
    target?.focus({ preventScroll: true });
  }, [disabled, folders.folders]);

  async function change(action: Parameters<DispatchAction>[0], target: string): Promise<void> {
    if (inFlight.current || busy) return;
    if (panel.current?.contains(document.activeElement)) {
      actionFocus.current = document.activeElement as HTMLElement;
      // Park focus before disabling controls, so the popover doesn't restore it later.
      panel.current.closest<HTMLElement>('[data-ui-permission-menu]')?.focus({ preventScroll: true });
    }
    inFlight.current = true;
    setPending(true);
    setFailure(undefined);
    let success = false;
    try { success = await dispatch(action); }
    catch { /* Keep the admitted value and present only safe, local copy. */ }
    finally {
      inFlight.current = false;
      setPending(false);
      if (!success) setFailure(target);
    }
  }

  return <section ref={panel} className={composerStyles["permission-folders-panel"]} aria-labelledby={titleId} aria-describedby={descriptionId} data-ui-permission-folders-menu>
    <header className={composerStyles["permission-folder-header"]}>
      <button type="button" className={composerStyles["permission-folder-back"]} onClick={onBack} aria-label={t("backToAccessModes")} data-ui-folder-back><ArrowLeft size={16} aria-hidden="true" /></button>
      <h2 id={titleId}>{t("folderPermissions")}</h2>
    </header>
    <p id={descriptionId} className={composerStyles["permission-folder-description"]}>{t("folderPermissionsScope")}</p>
    <div className={composerStyles["permission-folder-list"]} aria-busy={pending}>
      {folders.folders.length === 0 ? <p className={composerStyles["permission-folder-empty"]}>{t("noConversationFolders")}</p> : folders.folders.map(folder => <div
        key={folder.grantId}
        className={composerStyles["permission-folder-row"]}
        role="group"
        aria-label={folder.name}
        aria-describedby={`${titleId}-${folder.grantId}-path`}
        data-ui-workspace-folder={folder.access}
        data-ui-folder-row={folder.grantId}
      >
        <FolderOpen size={17} aria-hidden="true" />
        <span className={composerStyles["permission-folder-name"]} title={folder.name}>{folder.name}</span>
        <span id={`${titleId}-${folder.grantId}-path`} className={composerStyles["permission-folder-path"]} dir="ltr" data-ui-folder-path={folder.grantId}>{folder.displayPath}</span>
        <div className={composerStyles["permission-folder-access"]} data-ui-folder-access={folder.access} data-ui-folder-grant={folder.grantId}>
          <select name={`folder-access-${folder.grantId}`} aria-label={t("folderAccessLabel", { name: folder.name })} aria-describedby={`${titleId}-${folder.grantId}-path`} value={folder.access} disabled={disabled}
            data-ui-folder-select={folder.grantId}
            onChange={event => {
              const access = event.currentTarget.value;
              if ((access !== "read" && access !== "read_write") || access === folder.access) return;
              void change({ type: "set-workspace-folder-access", input: { ...session, grantId: folder.grantId, access, idempotencyKey: requestKey("folder-access") } }, folder.grantId);
            }}
          ><option value="read">{t("readOnly")}</option><option value="read_write">{t("canEdit")}</option></select>
          <ChevronDown size={13} aria-hidden="true" />
        </div>
        <button type="button" className={composerStyles["permission-folder-remove"]} disabled={disabled} title={t("removeFolderAccess")} aria-label={t("removeNamedFolderAccess", { name: folder.name })} aria-describedby={`${titleId}-${folder.grantId}-path`} data-ui-folder-remove={folder.grantId}
          onClick={() => void change({ type: "revoke-workspace-folder", input: { ...session, grantId: folder.grantId, idempotencyKey: requestKey("folder-remove") } }, folder.grantId)}><X size={15} aria-hidden="true" /></button>
        {failure !== folder.grantId ? null : <p className={composerStyles["permission-folder-error"]} role="alert">{t("folderChangeFailed")}</p>}
      </div>)}
    </div>
    {!folders.canPick ? null : <button type="button" className={composerStyles["permission-folder-add"]} disabled={disabled} data-ui-action="grant-workspace-folder"
      onClick={() => void change({ type: "grant-workspace-folder", input: { ...session, access: "read_write", idempotencyKey: requestKey("folder-add") } }, "add")}><Plus size={16} aria-hidden="true" />{t("addFolder")}</button>}
    {failure !== "add" ? null : <p className={composerStyles["permission-folder-error"]} role="alert">{t("folderChangeFailed")}</p>}
  </section>;
}
