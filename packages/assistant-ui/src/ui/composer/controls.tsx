import { useAppTranslation } from "../../i18n/provider.js";
import {
  Bot,
  ChevronDown,
  Command,
  FilePlus2,
  FolderLock,
  FolderOpen,
  History,
  Paperclip,
  Plus,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { useRef, type ReactNode } from "react";
import {
  conversationModelEndpoints,
  conversationModelLabels,
} from "../../application/conversation/endpoints.js";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { classes } from "../classes.js";
import { formatResourceSize } from "../resources/card.js";
import { ResourceImagePreview } from "../resources/preview.js";
import type { DispatchAction } from "../shared/action.js";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from "../primitives/menu.js";
import { requestKey } from "../shared/request-key.js";
import { IconButton } from "../shared/icon-button.js";
import type { ControlsTranslator } from "../../i18n/controls.js";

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
  const describedBy = imagesDescribedByLabel(snapshot.view, t);
  if (attachments.length === 0) return null;
  return (
    <ol className={classes("attachment-tray")} aria-label={t("attachments")}>
      {attachments.map((attachment) => (
        <li
          key={attachment.resourceId}
          className={classes("attachment")}
          data-ui-attachment={attachment.resourceId}
          data-ui-resource-id={attachment.resourceId}
        >
          {attachment.previewKind === "image" ? (
            <ResourceImagePreview
              client={client}
              resourceId={attachment.resourceId}
              sha256={attachment.sha256}
              label={attachment.label ?? t("imageAttachment")}
              {...(snapshot.conversation.sessionId === undefined
                ? {}
                : { sessionId: snapshot.conversation.sessionId })}
            />
          ) : (
            <span className={classes("attachment-icon")}><FilePlus2 size={16} /></span>
          )}
          <span className={classes("attachment-copy")}>
            <strong>{attachment.label ?? t(`attachmentKind.${attachment.resourceKind}`)}</strong>
            <small>
              {attachment.mediaType ?? attachment.resourceKind} · {formatResourceSize(attachment.sizeBytes)}
              {attachment.resourceKind === "image" && describedBy !== undefined
                ? <span data-ui-attachment-described> · {t("describedBy", { name: describedBy })}</span>
                : null}
            </small>
          </span>
          <IconButton
            label={t("removeAttachment", { name: attachment.label ?? t("unnamedAttachment") })}
            qa="remove-conversation-attachment"
            disabled={busy}
            onClick={() => void dispatch({
              type: "remove-conversation-attachment",
              input: {
                resourceId: attachment.resourceId,
                ...(snapshot.conversation.sessionId === undefined
                  ? {}
                  : { sessionId: snapshot.conversation.sessionId }),
              },
            })}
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
 * workflow buttons: the composer shows a single entry point and the menu says
 * what each item does.
 */
export function ComposerAddMenu({
  snapshot,
  busy,
  folderBusy,
  uploadFiles,
  openWorkflows,
  openCommands,
  dispatch,
  stopResponse,
  stopDisabled,
}: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly folderBusy: boolean;
  readonly uploadFiles: (files: readonly File[]) => Promise<void>;
  readonly openWorkflows: () => void;
  readonly openCommands: (returnTarget: HTMLElement | null) => void;
  readonly dispatch: DispatchAction;
  readonly stopResponse?: () => void;
  readonly stopDisabled?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const state = snapshot.view;
  const describedBy = imagesDescribedByLabel(state, t);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const folders = state.workspaceFolders;
  const sessionId = snapshot.conversation.sessionId;
  const session = sessionId === undefined ? {} : { sessionId };
  const canAttach = state.conversationAttachmentCanUpload && !busy;
  const canAddFolder = folders.available && folders.canPick;
  const hasFolderSection = canAddFolder || (folders.available && folders.recent.length > 0);
  const commandsReady = state.commandPalette.state === "ready" && state.commandPalette.rows.length > 0;

  function grant(access: "read" | "read_write"): void {
    void dispatch({
      type: "grant-workspace-folder",
      input: { ...session, access, idempotencyKey: requestKey("folder-add") },
    });
  }

  return (
    <>
      <input
        ref={fileInput}
        className={classes("sr-only")}
        data-ui-attachment-input
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        accept={state.conversationAttachmentAccept}
        disabled={!canAttach}
        onChange={(event) => {
          const files = event.currentTarget.files;
          if (files !== null) void uploadFiles(Array.from(files));
          event.currentTarget.value = "";
        }}
      />
      <Menu>
        <MenuTrigger asChild>
          <button
            ref={trigger}
            type="button"
            className={classes("icon-button")}
            data-ui-action="open-add-menu"
            aria-label={t("add")}
            title={t("addMenu")}
            disabled={busy}
          >
            <Plus size={18} />
          </button>
        </MenuTrigger>
        <MenuContent label={t("add")} data-ui-add-menu>
          {stopResponse === undefined ? null : <MenuItem icon={<Square size={16}/>} title={t("stopResponse")} data-ui-action="stop-current-response-menu" disabled={stopDisabled === true} onSelect={stopResponse} />}
          <MenuItem
            icon={<Paperclip size={16} />}
            title={t("addFiles")}
            description={!canAttach
              ? attachmentInputMessage(state, t)
              : describedBy === undefined
                ? t("attachNextMessage")
                : t("imagesDescribedBy", { name: describedBy })}
            disabled={!canAttach}
            data-ui-action="add-attachment"
            onSelect={() => fileInput.current?.click()}
          />
          {hasFolderSection ? (
            <>
              <MenuSeparator />
              {canAddFolder ? (
                <>
                  <MenuItem
                    icon={<FolderOpen size={16} />}
                    title={t("addFolder")}
                    description={t("folderReadWrite")}
                    disabled={folderBusy || folders.permissions?.preset === "read_only"}
                    data-ui-action="grant-workspace-folder"
                    onSelect={() => grant("read_write")}
                  />
                  <MenuItem
                    icon={<FolderLock size={16} />}
                    title={t("addReadOnlyFolder")}
                    description={t("folderReadOnly")}
                    disabled={folderBusy}
                    data-ui-action="grant-workspace-folder-read"
                    onSelect={() => grant("read")}
                  />
                </>
              ) : null}
              {folders.recent.length === 0 ? null : (
                <>
                  <MenuLabel>{t("recentFolders")}</MenuLabel>
                  {folders.recent.map((folder) => (
                    <MenuItem
                      key={folder.recentRef}
                      icon={<History size={16} />}
                      title={folder.name}
                      description={t(folder.access === "read" ? "readOnly" : "canEdit")}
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
          <MenuItem
            icon={<Command size={16} />}
            title={t("commands")}
            description={t("extensionAction")}
            disabled={!commandsReady}
            data-ui-action="open-commands"
            onSelect={() => openCommands(trigger.current)}
          />
          <MenuItem
            icon={<Sparkles size={16} />}
            title={t("workflows")}
            description={t("workflowDescription")}
            data-ui-action="open-workflows"
            onSelect={openWorkflows}
          />
        </MenuContent>
      </Menu>
    </>
  );
}

/** Trailing model control; configuring a model is always one click away. */
export function ComposerModelPicker({
  snapshot,
  endpoints,
  busy,
  dispatch,
  openSettings,
}: {
  readonly snapshot: Snapshot;
  readonly endpoints: ReturnType<typeof conversationModelEndpoints>;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly openSettings: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const state = snapshot.view;
  if (endpoints.length === 0) {
    return (
      <button type="button" className={classes("model-picker is-setup")} onClick={openSettings} data-ui-action="open-settings">
        <Bot size={15} aria-hidden="true" /> {t("connectModel")}
      </button>
    );
  }
  const labels = conversationModelLabels(endpoints);
  const active = endpoints.find((endpoint) => endpoint.id === state.settings.profile.activeModelEndpointId);
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          className={classes("model-picker")}
          data-ui-model-selector
          data-ui-active-endpoint={state.settings.profile.activeModelEndpointId ?? ""}
          data-ui-model-endpoints={endpoints.map((endpoint) => endpoint.id).join(" ")}
          aria-label={t("model")}
          disabled={busy}
        >
          <span>{active === undefined ? t("chooseModel") : labels.get(active.id)}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </MenuTrigger>
      <MenuContent label={t("model")} align="end">
        <MenuRadioGroup
          value={state.settings.profile.activeModelEndpointId ?? ""}
          onValueChange={(endpointId) => void dispatch({
            type: "set-active-model-endpoint",
            input: { endpointId },
          })}
        >
          {endpoints.map((endpoint) => (
            <MenuRadioItem key={endpoint.id} value={endpoint.id} title={labels.get(endpoint.id) ?? endpoint.model.id} data-ui-endpoint={endpoint.id} />
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
