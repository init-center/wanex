import composerStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Check,
  Command,
  FolderOpen,
  History,
  Paperclip,
  Plus,
  ListChecks,
  ScanEye,
  Target,
  MessageCircleQuestion,
  X,
} from "../icons/index.js";
import { useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { FilePaper } from "../resources/presentation.js";
import { formatResourceSize } from "../resources/card.js";
import { ResourceImagePreview } from "../resources/preview.js";
import type { DispatchAction } from "../shared/action.js";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "../primitives/menu.js";
import { requestKey } from "../shared/request-key.js";
import { IconButton } from "../shared/icon-button.js";
import type { ControlsTranslator } from "../../i18n/controls.js";
import { useAttachmentMotion } from "./use-attachment-motion.js";
import { useScreenCapture } from "./capture-context.js";

export { ComposerReasoningPicker, ComposerReasoningNotice } from "./reasoning-picker.js";
export { ComposerModelPicker } from "./model-picker.js";

export function attachmentInputMessage(view: Snapshot["view"], t: ControlsTranslator): string {
  return view.conversationAttachmentMessageCode === undefined
    ? view.conversationAttachmentMessage
    : t(`attachmentGate.${view.conversationAttachmentMessageCode}`);
}

export function imagesDescribedByLabel(view: Snapshot["view"], t: ControlsTranslator): string | undefined {
  return view.conversationImagesDescribedByMessage === "anotherModel"
    ? t("anotherModel")
    : view.conversationImagesDescribedBy;
}

export function AttachmentTray({
  snapshot,
  client,
  busy,
  dispatch,
}: {
  readonly snapshot: Snapshot;
  readonly client: Client;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const attachments = snapshot.view.conversationAttachments;
  const sessionId = snapshot.conversation?.sessionId;
  const scopeKey =
    snapshot.view.selection?.kind === "team"
      ? `team:${snapshot.view.selection.conversationId}`
      : sessionId;
  const { rows, root, focusOwner } = useAttachmentMotion(attachments, scopeKey, client);
  const describedBy = imagesDescribedByLabel(snapshot.view, t);
  if (rows.length === 0) return null;
  return (
    <ol ref={root} className={composerStyles["attachment-tray"]} aria-label={t("attachments")}>
      {rows.map(({ attachment, exiting }) => (
        <li
          key={attachment.resourceId}
          className={composerStyles["attachment"]}
          data-ui-attachment={attachment.resourceId}
          data-ui-resource-id={attachment.resourceId}
          data-ui-attachment-exiting={exiting ? "" : undefined}
          inert={exiting}
          aria-hidden={exiting || undefined}
        >
          {attachment.previewKind === "image" ? (
            <ResourceImagePreview
              compact
              client={client}
              resourceId={attachment.resourceId}
              sha256={attachment.sha256}
              label={attachment.label ?? t("imageAttachment")}
              {...(sessionId === undefined ? {} : { sessionId })}
            />
          ) : (
            <FilePaper resource={attachment}/>
          )}
          <span className={composerStyles["attachment-copy"]}>
            <strong title={attachment.label ?? t(`attachmentKind.${attachment.resourceKind}`)}>{attachment.label ?? t(`attachmentKind.${attachment.resourceKind}`)}</strong>
            <small className={sharedStyles["sr-only"]}>
              {attachment.mediaType ?? attachment.resourceKind} · {formatResourceSize(attachment.sizeBytes)}
              {attachment.resourceKind === "image" && describedBy !== undefined
                ? <span data-ui-attachment-described> · {t("describedBy", { name: describedBy })}</span>
                : null}
            </small>
          </span>
          <IconButton
            label={t("removeAttachment", { name: attachment.label ?? t("unnamedAttachment") })}
            qa="remove-conversation-attachment"
            disabled={busy || exiting}
            onClick={event => { focusOwner.current = event.currentTarget; void dispatch({
              type: "remove-conversation-attachment",
              input: {
                resourceId: attachment.resourceId,
                ...(sessionId === undefined ? {} : { sessionId }),
              },
            }); }}
          >
            <X size={15} />
          </IconButton>
        </li>
      ))}
    </ol>
  );
}
/**
 * One "Add" menu replaces the separate attachment, folder, command and
 * task buttons: the composer shows a single entry point and the menu says
 * what each item does.
 */
export function ComposerAddMenu({
  snapshot,
  busy,
  folderBusy,
  addFolder,
  uploadFiles,
  togglePlan,
  planning,
  modeBusy,
  openGoal,
  openAside,
  openCommands,
  dispatch,
}: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly folderBusy: boolean;
  readonly addFolder: () => void;
  readonly uploadFiles: (files: readonly File[]) => Promise<void>;
  readonly togglePlan: () => void;
  readonly planning: boolean;
  readonly modeBusy: boolean;
  readonly openGoal: () => void;
  readonly openAside: () => void;
  readonly openCommands: (returnTarget: HTMLElement | null) => void;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const screenCapture = useScreenCapture();
  const [capturingScreen, setCapturingScreen] = useState(false);
  const state = snapshot.view;
  const describedBy = imagesDescribedByLabel(state, t);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panelOwnsFocus = useRef(false);
  const folders = state.workspaceFolders;
  const sessionId = snapshot.conversation.sessionId;
  const session = sessionId === undefined ? {} : { sessionId };
  const canAttach = state.conversationAttachmentCanUpload && !busy;
  const attachmentDescription = !canAttach ? attachmentInputMessage(state, t)
    : describedBy === undefined ? undefined : t("imagesDescribedBy", { name: describedBy });
  const canAddFolder = folders.available && folders.canPick;
  const hasFolderSection = canAddFolder || (folders.available && folders.recent.length > 0);
  const commandsReady = state.commandPalette.state === "ready" && state.commandPalette.rows.length > 0;

  return (
    <>
      <input
        ref={fileInput}
        className={sharedStyles["sr-only"]}
        data-ui-attachment-input
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        accept={state.conversationAttachmentAccept}
        disabled={!canAttach}
        onChange={(event) => {
          const files = event.currentTarget.files;
          if (files !== null && files.length > 0) void uploadFiles(Array.from(files));
          event.currentTarget.value = "";
        }}
      />
      <Menu modal={false}>
        <MenuTrigger>
          <button
            ref={trigger}
            type="button"
            className={sharedStyles["icon-button"]} data-ui-icon-button
            data-ui-action="open-add-menu"
            aria-label={t("add")}
            title={t("addMenu")}
            disabled={busy}
          >
            <Plus size={18} />
          </button>
        </MenuTrigger>
        <MenuContent label={t("add")} data-ui-add-menu finalFocus={() => {
          const restore = !panelOwnsFocus.current;
          panelOwnsFocus.current = false;
          return restore;
        }}>
          <MenuItem
            icon={<Paperclip size={16} />}
            title={t("addFiles")}
            {...(attachmentDescription === undefined ? {} : { description: attachmentDescription })}
            disabled={!canAttach}
            data-ui-action="add-attachment"
            onSelect={() => fileInput.current?.click()}
          />
          {screenCapture === undefined ? null : (
            <MenuItem
              icon={<ScanEye size={16} />}
              title={t("captureScreen")}
              description={attachmentDescription ?? t("captureScreenDescription")}
              disabled={!canAttach || capturingScreen}
              data-ui-action="capture-screen"
              onSelect={() => {
                if (capturingScreen || !canAttach) return;
                setCapturingScreen(true);
                void screenCapture
                  .captureScreenRegion()
                  .then((result) => {
                    if (result.kind === "captured") {
                      return uploadFiles([result.file]);
                    }
                    return undefined;
                  })
                  .finally(() => {
                    setCapturingScreen(false);
                  });
              }}
            />
          )}
          {hasFolderSection ? (
            <>
              {canAddFolder ? (
                <MenuItem
                  icon={<FolderOpen size={16} />}
                  title={t("addFolder")}
                  description={t("folderScope")}
                  disabled={folderBusy}
                  data-ui-action="grant-workspace-folder"
                  onSelect={addFolder}
                />
              ) : null}
              {folders.recent.length === 0 ? null : (
                <>
                  <MenuLabel>{t("recentFolders")}</MenuLabel>
                  {folders.recent.map((folder) => (
                    <MenuItem
                      key={folder.recentRef}
                      icon={<History size={16} />}
                      title={folder.name}
                      description={t(folder.access === "read_write" && folders.permissions?.preset === "read_only" ? "folderWriteUnavailable" : folder.access === "read" ? "readOnly" : "canEdit")}
                      disabled={folderBusy}
                      data-ui-action="regrant-workspace-folder"
                      onSelect={() => void dispatch({
                        type: "regrant-workspace-folder",
                        input: { ...session, recentRef: folder.recentRef, idempotencyKey: requestKey("folder-reuse") },
                      })}
                    />
                  ))}
                </>
              )}
            </>
          ) : null}
          <MenuSeparator />
          {commandsReady ? <MenuItem
            icon={<Command size={16} />}
            title={t("commands")}
            data-ui-action="open-commands"
            onSelect={() => { panelOwnsFocus.current = true; openCommands(trigger.current); }}
          /> : null}
          <MenuItem icon={<ListChecks size={16} />} title={t("planMode")} trailing={planning ? <Check size={14} /> : undefined} data-ui-action="toggle-plan-mode" disabled={modeBusy} onSelect={() => { panelOwnsFocus.current = true; togglePlan(); }} />
          <MenuItem icon={<Target size={16} />} title={t("setGoal")} data-ui-action="open-goal" disabled={modeBusy} onSelect={() => { panelOwnsFocus.current = true; openGoal(); }} />
          {snapshot.conversation.sessionId === undefined ? null : <MenuItem icon={<MessageCircleQuestion size={16} />} title={t("temporaryQuestion")} data-ui-action="open-aside" onSelect={() => { panelOwnsFocus.current = true; openAside(); }} />}
        </MenuContent>
      </Menu>
    </>
  );
}
