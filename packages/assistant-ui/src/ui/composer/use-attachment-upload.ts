import { useLayoutEffect, useMemo, useState } from "react";
import { MAX_CONVERSATION_ATTACHMENT_BYTES } from "@wanex/assistant/attachments";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import type { ControlsTranslator } from "../../i18n/controls.js";

export type AttachmentUploadMessage =
  | { readonly key: "uploadUnavailable" | "uploadFailed" }
  | { readonly key: "uploadTooLarge"; readonly bytes: number }
  | { readonly key: `attachmentGate.${NonNullable<Snapshot["view"]["conversationAttachmentMessageCode"]>}` }
  | { readonly text: string };

export function attachmentUploadMessageText(message: AttachmentUploadMessage, t: ControlsTranslator): string {
  if ("text" in message) return message.text;
  return message.key === "uploadTooLarge"
    ? t(message.key, { bytes: message.bytes })
    : t(message.key);
}

class AttachmentSizeError extends Error {
  constructor(readonly bytes: number) {
    super(`Attachment exceeds ${bytes} bytes`);
  }
}

interface UploadScope {
  active: boolean;
  operation: object | undefined;
}

export function useAttachmentUpload({
  client,
  sessionId,
  canUpload,
  unavailableMessage,
  unavailableDisplayMessage,
  beginRequest,
  onSnapshot,
  onError,
  onErrorMessage,
}: {
  readonly client: Client;
  readonly sessionId?: string;
  readonly canUpload: boolean;
  readonly unavailableMessage: string;
  readonly unavailableDisplayMessage?: AttachmentUploadMessage;
  readonly beginRequest: () => number;
  readonly onSnapshot: (snapshot: Snapshot, generation: number) => void;
  readonly onError: (message: string | undefined) => void;
  /** Optional display evidence; keep keys in UI state so old errors follow language changes. */
  readonly onErrorMessage?: (message: AttachmentUploadMessage | undefined) => void;
}): {
  readonly uploading: boolean;
  readonly isUploading: () => boolean;
  readonly uploadFiles: (files: readonly File[]) => Promise<void>;
} {
  const scope = useMemo<UploadScope>(() => ({
    active: false,
    operation: undefined,
  }), [canUpload, client, sessionId]);
  const [busyScope, setBusyScope] = useState<UploadScope>();

  useLayoutEffect(() => {
    scope.active = true;
    return () => {
      scope.active = false;
      scope.operation = undefined;
    };
  }, [scope]);

  const isUploading = (): boolean => scope.active && scope.operation !== undefined;

  function reportError(message: string | undefined, display?: AttachmentUploadMessage): void {
    onError(message);
    onErrorMessage?.(display ?? (message === undefined ? undefined : { text: message }));
  }

  async function uploadFiles(files: readonly File[]): Promise<void> {
    if (files.length === 0 || !scope.active || isUploading()) return;
    if (!canUpload) {
      reportError(unavailableMessage, unavailableDisplayMessage);
      return;
    }
    const upload = client.uploadAttachment;
    if (upload === undefined) {
      reportError("Attachment upload is unavailable in this host", { key: "uploadUnavailable" });
      return;
    }
    const operation = {};
    scope.operation = operation;
    setBusyScope(scope);
    reportError(undefined);
    const isCurrent = (): boolean => scope.active && scope.operation === operation;
    try {
      for (const file of files) {
        if (!isCurrent()) return;
        if (file.size > MAX_CONVERSATION_ATTACHMENT_BYTES) {
          throw new AttachmentSizeError(MAX_CONVERSATION_ATTACHMENT_BYTES);
        }
        const content = new Uint8Array(await file.arrayBuffer());
        // File reads and Host writes are separate awaits: never start the write
        // after its view/target has gone away, or publish a completed old write.
        if (!isCurrent()) return;
        const generation = beginRequest();
        const result = await upload.call(client, {
          content,
          mediaType: file.type.length === 0 ? "application/octet-stream" : file.type,
          label: file.name,
          ...(sessionId === undefined ? {} : { sessionId }),
        });
        if (!isCurrent()) return;
        onSnapshot(result.snapshot, generation);
      }
    } catch (reason) {
      if (isCurrent()) {
        reportError(reason instanceof Error ? reason.message : "Attachment upload failed",
          reason instanceof AttachmentSizeError ? { key: "uploadTooLarge", bytes: reason.bytes }
            : reason instanceof Error ? { text: reason.message } : { key: "uploadFailed" });
      }
    } finally {
      if (isCurrent()) {
        scope.operation = undefined;
        setBusyScope((current) => current === scope ? undefined : current);
      }
    }
  }

  return { uploading: busyScope === scope && isUploading(), isUploading, uploadFiles };
}
