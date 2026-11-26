import { isConversationFolder, type ConversationFolder } from "./folders.js";
export interface GroupFolderLink {
  readonly revision: number | null;
  readonly folder: ConversationFolder | null;
}
export interface GroupFolderPage {
  readonly kind: "assistant.group-folders";
  readonly canPick: boolean;
  readonly folders: readonly ConversationFolder[];
  readonly link: GroupFolderLink;
}
export interface ReadGroupFoldersRequest {
  readonly conversationId: string;
}
export interface LinkGroupFolderRequest extends ReadGroupFoldersRequest {
  readonly folderId: string | null;
  readonly expectedRevision: number | null;
}
export type PickGroupFolderResult = {
  readonly kind: "assistant.group-folder-picked";
  readonly folder: ConversationFolder | null;
};
export type LinkGroupFolderResult = {
  readonly kind: "assistant.group-folder-linked" | "assistant.group-folder-link-conflict";
  readonly link: GroupFolderLink;
};
export interface GroupFoldersPort {
  read(request: ReadGroupFoldersRequest): Promise<GroupFolderPage>;
  pick(): Promise<PickGroupFolderResult>;
  link(request: LinkGroupFolderRequest): Promise<LinkGroupFolderResult>;
}
function row(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error("Invalid folder request");
  return value as Record<string, unknown>;
}
export function parseReadGroupFolders(value: unknown): ReadGroupFoldersRequest {
  const record = row(value, ["conversationId"]);
  if (
    typeof record.conversationId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,256}$/u.test(record.conversationId)
  )
    throw new Error("Invalid group identity");
  return { conversationId: record.conversationId };
}
export function parseLinkGroupFolder(value: unknown): LinkGroupFolderRequest {
  const record = row(value, ["conversationId", "folderId", "expectedRevision"]);
  const request = parseReadGroupFolders({ conversationId: record.conversationId });
  if (
    record.folderId !== null &&
    (typeof record.folderId !== "string" || !/^prj_[a-f0-9]{64}$/u.test(record.folderId))
  )
    throw new Error("Invalid folder identity");
  if (
    record.expectedRevision !== null &&
    (!Number.isSafeInteger(record.expectedRevision) || (record.expectedRevision as number) < 1)
  )
    throw new Error("Invalid folder revision");
  return {
    ...request,
    folderId: record.folderId as string | null,
    expectedRevision: record.expectedRevision as number | null,
  };
}
function isLink(value: unknown): value is GroupFolderLink {
  try {
    const record = row(value, ["revision", "folder"]);
    return (
      (record.revision === null ||
        (Number.isSafeInteger(record.revision) && (record.revision as number) > 0)) &&
      (record.folder === null || isConversationFolder(record.folder))
    );
  } catch {
    return false;
  }
}
export function isGroupFolderResult(
  value: unknown,
): value is GroupFolderPage | PickGroupFolderResult | LinkGroupFolderResult {
  try {
    if (value === null || typeof value !== "object" || !("kind" in value)) return false;
    if (value.kind === "assistant.group-folders") {
      const record = row(value, ["kind", "canPick", "folders", "link"]);
      return (
        typeof record.canPick === "boolean" &&
        Array.isArray(record.folders) &&
        record.folders.every(isConversationFolder) &&
        new Set(record.folders.map((folder) => folder.id)).size === record.folders.length &&
        isLink(record.link)
      );
    }
    if (value.kind === "assistant.group-folder-picked") {
      const record = row(value, ["kind", "folder"]);
      return record.folder === null || isConversationFolder(record.folder);
    }
    const record = row(value, ["kind", "link"]);
    return (
      (record.kind === "assistant.group-folder-linked" ||
        record.kind === "assistant.group-folder-link-conflict") &&
      isLink(record.link)
    );
  } catch {
    return false;
  }
}
export function createGroupFolders(port?: GroupFoldersPort): GroupFoldersPort {
  return {
    read: (request) => {
      if (!port) throw new Error("Projects are unavailable on this connection");
      return port.read(parseReadGroupFolders(request));
    },
    pick: () => {
      if (!port) throw new Error("This Host has no folder picker");
      return port.pick();
    },
    link: (request) => {
      if (!port) throw new Error("Projects are unavailable on this connection");
      return port.link(parseLinkGroupFolder(request));
    },
  };
}
