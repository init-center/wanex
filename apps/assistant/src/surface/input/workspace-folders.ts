import type {
  GrantWorkspaceFolderRequest,
  ListWorkspaceFoldersRequest,
  RegrantWorkspaceFolderRequest,
  RevokeWorkspaceFolderRequest,
  SearchWorkspaceFilesRequest,
  SetWorkspaceFolderAccessRequest,
  WorkspaceFolderAccess,
} from "../../workspace-folders.js";
import { record, requiredString, SurfaceValidationError } from "./common.js";
import type { ConfigureWorkspacePermissionsRequest } from "../../workspace-permissions.js";

const FIELDS = {
  list: new Set(["sessionId"]),
  searchFiles: new Set(["sessionId", "query", "limit"]),
  grant: new Set(["sessionId", "access", "idempotencyKey"]),
  regrant: new Set(["sessionId", "recentRef", "idempotencyKey"]),
  setAccess: new Set(["sessionId", "grantId", "access", "idempotencyKey"]),
  revoke: new Set(["sessionId", "grantId", "idempotencyKey"]),
} as const;

export function parseConfigureWorkspacePermissions(
  value: unknown,
): ConfigureWorkspacePermissionsRequest {
  const input = strict(
    value,
    "workspace permissions",
    new Set(["sessionId", "hostId", "expectedRevision", "preset", "confirmFullAccess"]),
  );
  if (
    input.expectedRevision !== null &&
    (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 0)
  )
    throw new SurfaceValidationError("workspace permissions revision is invalid");
  if (
    input.preset !== "read_only" &&
    input.preset !== "workspace_edit" &&
    input.preset !== "full_access"
  )
    throw new SurfaceValidationError("workspace permission preset is invalid");
  if (input.confirmFullAccess !== undefined && typeof input.confirmFullAccess !== "boolean")
    throw new SurfaceValidationError("full access confirmation is invalid");
  return {
    ...optionalSession(input),
    hostId: requiredString(input, "hostId"),
    expectedRevision: input.expectedRevision as number | null,
    preset: input.preset,
    ...(input.confirmFullAccess === undefined
      ? {}
      : { confirmFullAccess: input.confirmFullAccess as boolean }),
  };
}

export function parseListWorkspaceFolders(value: unknown): ListWorkspaceFoldersRequest {
  if (value === undefined) return {};
  const input = strict(value, "workspace folder list", FIELDS.list);
  return optionalSession(input);
}

export function parseSearchWorkspaceFiles(value: unknown): SearchWorkspaceFilesRequest {
  const input = strict(value, "workspace file search", FIELDS.searchFiles);
  if (typeof input.query !== "string" || input.query.length > 256 || input.query.includes("\0")) {
    throw new SurfaceValidationError("workspace file search query is invalid");
  }
  if (
    input.limit !== undefined &&
    (typeof input.limit !== "number" || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 50)
  ) {
    throw new SurfaceValidationError("workspace file search limit is invalid");
  }
  return {
    ...optionalSession(input),
    query: input.query,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  };
}

export function parseGrantWorkspaceFolder(value: unknown): GrantWorkspaceFolderRequest {
  const input = strict(value, "workspace folder grant", FIELDS.grant);
  return {
    ...optionalSession(input),
    access: access(input.access),
    idempotencyKey: requiredString(input, "idempotencyKey"),
  };
}

export function parseRegrantWorkspaceFolder(value: unknown): RegrantWorkspaceFolderRequest {
  const input = strict(value, "workspace folder regrant", FIELDS.regrant);
  return {
    ...optionalSession(input),
    recentRef: requiredString(input, "recentRef"),
    idempotencyKey: requiredString(input, "idempotencyKey"),
  };
}

export function parseRevokeWorkspaceFolder(value: unknown): RevokeWorkspaceFolderRequest {
  const input = strict(value, "workspace folder removal", FIELDS.revoke);
  return {
    ...optionalSession(input),
    grantId: requiredString(input, "grantId"),
    idempotencyKey: requiredString(input, "idempotencyKey"),
  };
}

export function parseSetWorkspaceFolderAccess(value: unknown): SetWorkspaceFolderAccessRequest {
  const input = strict(value, "workspace folder access", FIELDS.setAccess);
  return {
    ...optionalSession(input),
    grantId: requiredString(input, "grantId"),
    access: access(input.access),
    idempotencyKey: requiredString(input, "idempotencyKey"),
  };
}

function strict(
  value: unknown,
  label: string,
  allowed: ReadonlySet<string>,
): Record<string, unknown> {
  const input = record(value, label);
  const unknownField = Object.keys(input).find((key) => !allowed.has(key));
  if (unknownField !== undefined)
    throw new SurfaceValidationError(`${label} does not accept ${unknownField}`);
  return input;
}

function optionalSession(input: Record<string, unknown>): { readonly sessionId?: string } {
  return input.sessionId === undefined ? {} : { sessionId: requiredString(input, "sessionId") };
}

function access(value: unknown): WorkspaceFolderAccess {
  if (value !== "read" && value !== "read_write")
    throw new SurfaceValidationError("workspace folder access must be read or read_write");
  return value;
}
