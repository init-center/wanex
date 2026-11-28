import type {
  ComposerSkill,
  SkillLibraryReadModel,
  SkillSummary,
  SkillDetail,
  SkillImportPreview,
  SkillMutationResult,
} from "@wanex/assistant/skills";
import type { McpCatalog, McpContentPreview, McpServerDetail, McpServerList } from "./contracts.js";
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length <= max && !v.includes("\0");
const optionalText = (v: unknown, max: number) => v === undefined || text(v, max);
const revision = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 1;
const strings = (v: unknown, count: number, length: number): v is string[] =>
  Array.isArray(v) && v.length <= count && v.every((item) => text(item, length));
const only = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).every((key) => keys.includes(key));
function validSkill(v: unknown): v is SkillSummary {
  return (
    record(v) &&
    text(v.id, 128) &&
    text(v.name, 64) &&
    text(v.description, 8192) &&
    text(v.path, 8192) &&
    typeof v.enabled === "boolean" &&
    revision(v.revision) &&
    (((v.scope === "personal" || v.scope === "shared" || v.scope === "builtin") &&
      v.folderId === undefined) ||
      (v.scope === "folder" && text(v.folderId, 128)))
  );
}
export function validSkillResult(
  operation: string,
  v: unknown,
): v is
  | { readonly skills: readonly ComposerSkill[] }
  | SkillLibraryReadModel
  | SkillDetail
  | SkillImportPreview
  | SkillMutationResult {
  if (!record(v)) return false;
  if (["import", "setEnabled", "remove"].includes(operation))
    return v.kind === "skill.saved" || v.kind === "skill.conflict";
  if (operation === "composer")
    return (
      Array.isArray(v.skills) &&
      v.skills.length <= 768 &&
      v.skills.every(
        (s) =>
          record(s) &&
          typeof s.id === "string" &&
          /^skill_[0-9a-f]{64}$/u.test(s.id) &&
          typeof s.hash === "string" &&
          /^[0-9a-f]{64}$/u.test(s.hash) &&
          text(s.name, 64) &&
          text(s.description, 8192) &&
          optionalText(s.source, 4096),
      )
    );
  if (operation === "list")
    return (
      (v.retainedImports === undefined ||
        (Array.isArray(v.retainedImports) &&
          v.retainedImports.length <= 512 &&
          v.retainedImports.every(
            (item) =>
              record(item) &&
              text(item.name, 64) &&
              text(item.folderId, 128) &&
              text(item.path, 8192),
          ))) &&
      Array.isArray(v.skills) &&
      v.skills.length <= 768 &&
      v.skills.every(validSkill) &&
      Array.isArray(v.folders) &&
      v.folders.length <= 1000 &&
      v.folders.every(
        (p) => record(p) && text(p.id, 128) && text(p.name, 4096) && text(p.path, 4096),
      )
    );
  if (operation === "detail")
    return (
      validSkill(v) &&
      text(v.instructions, 65536) &&
      strings(v.files, v.scope === "shared" ? 1024 : 128, 512)
    );
  return (
    operation === "preview" &&
    text(v.token, 128) &&
    text(v.name, 64) &&
    text(v.description, 8192) &&
    text(v.instructions, 65536) &&
    strings(v.files, 128, 512) &&
    Number.isSafeInteger(v.byteLength) &&
    (v.byteLength as number) >= 0 &&
    (v.byteLength as number) <= 2 * 1024 * 1024
  );
}
export function validMcpDetail(v: unknown): v is McpServerDetail {
  if (
    !record(v) ||
    !text(v.serverId, 64) ||
    !revision(v.revision) ||
    !text(v.label, 256) ||
    typeof v.enabled !== "boolean" ||
    !Number.isSafeInteger(v.connectTimeoutMs) ||
    !Number.isSafeInteger(v.requestTimeoutMs) ||
    !record(v.transport)
  )
    return false;
  if (
    v.protocolVersion !== undefined &&
    !["auto", "legacy", "2026-07-28"].includes(String(v.protocolVersion))
  )
    return false;
  const t = v.transport;
  // Keep strict slot.source validation so credential secrets can never appear in read models.
  const slots = (values: unknown) =>
    Array.isArray(values) &&
    values.length <= 128 &&
    values.every(
      (slot) =>
        record(slot) &&
        only(slot, ["name", "source"]) &&
        text(slot.name, 256) &&
        record(slot.source) &&
        only(slot.source, ["kind"]) &&
        slot.source.kind === "keep",
    );
  return t.kind === "streamable_http"
    ? (t.mode === undefined || ["auto", "streamable_http", "sse"].includes(String(t.mode))) &&
        text(t.url, 8192) &&
        (t.oauth === undefined || typeof t.oauth === "boolean") &&
        slots(t.headers)
    : t.kind === "stdio" &&
        text(t.command, 4096) &&
        strings(t.args, 128, 16384) &&
        text(t.cwd, 4096) &&
        slots(t.environment) &&
        (t.maxBufferBytes === undefined || Number.isSafeInteger(t.maxBufferBytes));
}
export function validMcpServerList(v: unknown): v is McpServerList {
  if (
    !record(v) ||
    v.kind !== "assistant-host.mcp-servers" ||
    !Array.isArray(v.servers) ||
    v.servers.length > 256
  )
    return false;
  // Keep strict summary keys so raw connection fields (command/args/cwd/url/headers/env/secrets) can never leak in server lists.
  return v.servers.every(
    (s) =>
      record(s) &&
      only(s, [
        "serverId",
        "label",
        "enabled",
        "transport",
        "configurationState",
        "configurationFailure",
        "runtimeState",
        "toolCount",
        "revision",
        "credentialState",
        "runtimeFailure",
        "connection",
      ]) &&
      optionalText(s.serverId, 64) &&
      optionalText(s.label, 256) &&
      (s.enabled === undefined || typeof s.enabled === "boolean") &&
      (s.transport === undefined || s.transport === "stdio" || s.transport === "streamable_http") &&
      ["valid", "invalid", "rejected", "absent"].includes(String(s.configurationState)) &&
      ["ready", "degraded", "failed", "stopped", "absent"].includes(String(s.runtimeState)) &&
      Number.isSafeInteger(s.toolCount) &&
      (s.toolCount as number) >= 0 &&
      (s.revision === undefined || revision(s.revision)) &&
      optionalText(s.configurationFailure, 128) &&
      optionalText(s.runtimeFailure, 128) &&
      (s.credentialState === undefined ||
        ["not_required", "configured", "unavailable"].includes(String(s.credentialState))) &&
      // Keep strict connection shape so headers/credentials can never leak through connection metadata.
      (s.connection === undefined ||
        (record(s.connection) &&
          only(s.connection, ["transport", "protocolVersion"]) &&
          ["stdio", "streamable_http", "sse"].includes(String(s.connection.transport)) &&
          typeof s.connection.protocolVersion === "string" &&
          /^\d{4}-\d{2}-\d{2}$/u.test(s.connection.protocolVersion))),
  );
}
export function validMcpCatalog(v: unknown): v is McpCatalog {
  if (!record(v) || !record(v.capabilities) || JSON.stringify(v).length > 524288) return false;
  const capabilities = v.capabilities;
  if (!["tools", "resources", "prompts"].every((key) => typeof capabilities[key] === "boolean"))
    return false;
  const list = (items: unknown, validate: (item: Record<string, unknown>) => boolean) =>
    Array.isArray(items) &&
    items.length <= 256 &&
    items.every(
      (item) =>
        record(item) &&
        text(item.name, 256) &&
        optionalText(item.description, 8192) &&
        validate(item),
    );
  return (
    list(v.tools, (item) => optionalText(item.title, 512) && record(item.inputSchema)) &&
    list(v.resources, (item) => text(item.uri, 4096) && optionalText(item.mimeType, 256)) &&
    list(
      v.prompts,
      (item) =>
        Array.isArray(item.arguments) &&
        item.arguments.length <= 32 &&
        item.arguments.every(
          (arg) =>
            record(arg) &&
            text(arg.name, 256) &&
            optionalText(arg.description, 2048) &&
            typeof arg.required === "boolean",
        ),
    )
  );
}
export function validMcpPreview(v: unknown): v is McpContentPreview {
  return (
    record(v) &&
    typeof v.text === "string" &&
    v.text.length <= 131072 &&
    typeof v.truncated === "boolean"
  );
}
export function validAuthStart(v: unknown): v is { state: string; authorizationUrl: string } {
  if (
    !record(v) ||
    !text(v.state, 64) ||
    !/^[a-zA-Z0-9_-]{32,64}$/u.test(v.state) ||
    !text(v.authorizationUrl, 16384)
  )
    return false;
  try {
    const url = new URL(v.authorizationUrl);
    return (
      !url.username &&
      !url.password &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
