import { screenStatus } from "../i18n/screen.js";
import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice,
  ScreenMessageError,
} from "../i18n/screen.js";
import type {
  AttachmentDraft,
  ConversationAttachmentsReadModel,
} from "@wanex/assistant";
import type {
  OverlayHandle,
  SelectItem,
  SelectListTheme,
  TUI,
} from "@earendil-works/pi-tui";
import type { TuiAttachmentHost } from "../model.js";
import {
  TuiConfirmationOverlay,
  TuiInputOverlay,
  TuiSelectOverlay,
} from "./components.js";
import type { TuiFullScreenClient } from "./types.js";

const ADD_ATTACHMENT_ITEM = "tui:add-attachment";

export interface TuiAttachmentManager {
  open(): void;
  close(): void;
  isOpen(): boolean;
}

export function createTuiAttachmentManager(options: {
  readonly tui: Pick<TUI, "showOverlay">;
  readonly theme: SelectListTheme;
  readonly client: Pick<
    TuiFullScreenClient,
    "removeConversationAttachment"
  >;
  readonly host?: TuiAttachmentHost;
  readonly canOpen: () => boolean;
  readonly sessionId: () => string | undefined;
  readonly attachments: () => ConversationAttachmentsReadModel
    | undefined;
  readonly perform: (action: () => Promise<void>) => Promise<void>;
  readonly refreshCanonical: () => Promise<void>;
  readonly accepted: (message: ScreenNotice) => void;
  readonly rejected: (message: ScreenNotice) => void;
},
  screen: ScreenLocalization = createScreenLocalization(),
): TuiAttachmentManager {
  let overlay: OverlayHandle | undefined;
  let active = false;
  let workflow = 0;

  return {
    open() {
      if (!options.canOpen() || active) return;
      active = true;
      const token = ++workflow;
      showManager(token);
    },
    close,
    isOpen: () => active,
  };

  function showManager(token: number): void {
    if (!isCurrent(token)) return;
    const attachments = options.attachments()?.attachments ?? [];
    const items: SelectItem[] = [
      ...(options.host === undefined
        ? []
        : [
          {
            value: ADD_ATTACHMENT_ITEM,
            get label() {
              return screen.t("addAttachment");
            },
            get description() {
              return screen.t("enterALocalFilePath");
            },
          },
        ]),
      ...attachments.map((attachment) => ({
        value: attachment.resourceId,
        get label() {
          return attachmentLabel(attachment, screen);
        },
        get description() {
          return screen.t("remove", {
            p0: screenStatus(attachment.previewKind, screen),
            p1: formatBytes(attachment.sizeBytes, screen),
          });
        },
      })),
    ];
    if (items.length === 0) {
      rejectAndClose(
        token,
        screen.message("noAttachmentPathHostIsAvailableAndNoDraftsArePrepared"),
      );
      return;
    }
    const byId = new Map(
      attachments.map((attachment) => [attachment.resourceId, attachment]),
    );
    showOverlay(
      new TuiSelectOverlay(
        () => screen.t("attachments"), items, {
        selectedIndex: 0,
        theme: options.theme,
        onCancel: close,
        onSelect(item) {
          if (item.value === ADD_ATTACHMENT_ITEM) {
            showPathInput(token);
            return;
          }
          const attachment = byId.get(item.value);
          if (attachment !== undefined) showRemoval(attachment, token);
        },
      },
        screen,
      ),
      token,
    );
  }

  function showPathInput(token: number): void {
    showOverlay(
      new TuiInputOverlay({
        get title() {
          return screen.t("addAttachment");
        },
        get description() {
          return screen.t(
            "theTrustedAssistantHostReadsAndPreparesThisFileTheRendererDoesNotRetainItsPath",
          );
        },
        onCancel: close,
        onSubmit(path) {
          if (path.trim().length === 0) return screen.message("pathMustNotBeEmpty");
          void addPath(path, token);
          return undefined;
        },
      },
        screen,
      ),
      token,
    );
  }

  async function addPath(path: string, token: number): Promise<void> {
    const host = options.host;
    if (host === undefined) {
      rejectAndClose(token, screen.message("attachmentPathInputIsUnavailable"));
      return;
    }
    hideOverlay();
    await options.perform(async () => {
      try {
        const sessionId = options.sessionId();
        const result = await host.attachPath({
          path,
          ...(sessionId === undefined ? {} : { sessionId }),
        });
        if (!isCurrent(token)) return;
        await options.refreshCanonical();
        if (!isCurrent(token)) return;
        finish(token);
        options.accepted(
          screen.defer(() =>
            result.label === undefined
              ? screen.t("attachmentPrepared")
              : screen.t("attachmentPreparedLabel", { p0: result.label }),
          ),
        );
      } catch (error) {
        rejectAndClose(token, safeErrorMessage(error));
      }
    });
  }

  function showRemoval(
    attachment: AttachmentDraft,
    token: number): void {
    showOverlay(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("removeLabel", {
            p0: attachmentLabel(attachment, screen),
          });
        },
        get details() {
          return [
            screen.t("kind", {
              p0: screenStatus(attachment.previewKind, screen),
            }),
            screen.t("size", {
              p0: formatBytes(attachment.sizeBytes, screen),
            }),
          ];
        },
        theme: options.theme,
        get confirmLabel() {
          return screen.t("removeAttachment");
        },
        onCancel: close,
        onConfirm() {
          void remove(attachment.resourceId, token);
        },
      },
        screen,
      ),
      token,
    );
  }

  async function remove(resourceId: string, token: number): Promise<void> {
    hideOverlay();
    await options.perform(async () => {
      try {
        const sessionId = options.sessionId();
        const envelope = await options.client.removeConversationAttachment({
          resourceId,
          ...(sessionId === undefined ? {} : { sessionId }),
        });
        if (!isCurrent(token)) return;
        if (!envelope.ok) {
          rejectAndClose(
            token,
            screen.message("removeConversationAttachmentFailed", {
              p0: envelope.error.message,
            }),
          );
          return;
        }
        await options.refreshCanonical();
        if (!isCurrent(token)) return;
        finish(token);
        options.accepted(
          screen.defer(() =>
            envelope.value.removed
              ? screen.t("attachmentRemoved")
              : screen.t("attachmentWasAlreadyAbsent"),
          ),
        );
      } catch (error) {
        rejectAndClose(token, safeErrorMessage(error));
      }
    });
  }

  function showOverlay(
    component: Parameters<TUI["showOverlay"]>[0],
    token: number,
  ): void {
    if (!isCurrent(token)) return;
    hideOverlay();
    overlay = options.tui.showOverlay(component, {
      width: "80%",
      minWidth: 36,
      maxHeight: "70%",
      margin: 1,
    });
  }

  function hideOverlay(): void {
    overlay?.hide();
    overlay = undefined;
  }

  function rejectAndClose(token: number, message: ScreenNotice): void {
    if (!isCurrent(token)) return;
    finish(token);
    options.rejected(message);
  }

  function finish(token: number): void {
    if (!isCurrent(token)) return;
    hideOverlay();
    active = false;
    workflow += 1;
  }

  function close(): void {
    hideOverlay();
    active = false;
    workflow += 1;
  }

  function isCurrent(token: number): boolean {
    return active && workflow === token;
  }
}

function attachmentLabel(attachment: AttachmentDraft,
  screen: ScreenLocalization = createScreenLocalization(),
): string {
  return (
    attachment.label ??
    screen.t("attachment", { p0: screenStatus(attachment.previewKind, screen) })
  );
}

function formatBytes(sizeBytes: number,
  screen: ScreenLocalization = createScreenLocalization(),
): string {
  if (sizeBytes < 1024) return `${screen.number(sizeBytes, { useGrouping: false })} B`;
  if (sizeBytes < 1024 * 1024) return `${screen.number(sizeBytes / 1024, { useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 1 })} KiB`;
  return `${screen.number(sizeBytes / (1024 * 1024), { useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 1 })} MiB`;
}

function safeErrorMessage(error: unknown): ScreenNotice {
  return error instanceof ScreenMessageError
    ? error.notice
    : error instanceof Error ? error.message : String(error);
}
