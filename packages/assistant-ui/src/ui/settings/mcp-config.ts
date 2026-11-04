import type { McpServerDetail, McpProtocolPreference, McpRemoteTransportPreference } from "../../client/contracts.js";

export type McpDraftValue = { name: string; value: string; keep: boolean };
export type McpDraft = {
  serverId: string; revision: number | null; label: string; enabled: boolean;
  kind: "stdio" | "streamable_http"; mode: McpRemoteTransportPreference; protocolVersion: McpProtocolPreference;
  url: string; command: string; args: string[]; cwd: string; maxBufferBytes?: number;
  httpValues: McpDraftValue[]; stdioValues: McpDraftValue[]; oauth: boolean;
  connectTimeoutMs: number; requestTimeoutMs: number;
};
export const freshMcpDraft = (): McpDraft => ({
  serverId: `server-${crypto.randomUUID()}`, revision: null, label: "", enabled: true,
  kind: "streamable_http", mode: "auto", protocolVersion: "auto", url: "", command: "", args: [], cwd: "",
  httpValues: [], stdioValues: [], oauth: false, connectTimeoutMs: 10_000, requestTimeoutMs: 30_000,
});
export function editMcpDraft(detail: McpServerDetail): McpDraft {
  const transport = detail.transport;
  const values = (items: readonly { name: string }[]): McpDraftValue[] => items.map(item => ({ name: item.name, value: "", keep: true }));
  return { ...freshMcpDraft(), serverId: detail.serverId, revision: detail.revision, label: detail.label, enabled: detail.enabled,
    protocolVersion: detail.protocolVersion ?? "auto", kind: transport.kind, connectTimeoutMs: detail.connectTimeoutMs, requestTimeoutMs: detail.requestTimeoutMs,
    ...(transport.kind === "stdio" ? { command: transport.command, args: [...transport.args], cwd: transport.cwd, stdioValues: values(transport.environment), ...(transport.maxBufferBytes === undefined ? {} : { maxBufferBytes: transport.maxBufferBytes }) }
      : { url: transport.url, mode: transport.mode ?? "auto", oauth: transport.oauth === true, httpValues: values(transport.headers) }) };
}
export type McpConfigIssue = "syntax" | "size" | "object" | "unknown" | "value" | "duplicate" | "keep" | "incompatible";
export class McpConfigError extends Error {
  constructor(readonly code: McpConfigIssue, readonly field = "") { super(code); }
}
const fail = (code: McpConfigIssue, field = ""): never => { throw new McpConfigError(code, field); };
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const bytes = (s: string) => new TextEncoder().encode(s).byteLength;
const text = (v: unknown, field: string, max: number, empty = false): string => {
  if (typeof v !== "string" || v.includes("\0") || bytes(v) > max || !empty && !v.trim()) return fail("value", field);
  return v;
};
const keys = (v: Record<string, unknown>, allowed: string[], field: string) => {
  // Never reflect arbitrary key text or values into errors (JSON may contain secrets).
  if (Object.keys(v).some(k => !allowed.includes(k))) fail("unknown", field);
};
const limit = (v: unknown, fallback: number, min: number, max: number, field: string): number => {
  if (v === undefined) return fallback;
  if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > max) return fail("value", field);
  return v as number;
};
const protocol = (v: unknown): McpProtocolPreference => v === undefined ? "auto" : v === "auto" || v === "legacy" || v === "2026-07-28" ? v : fail("value", "protocolVersion");

export interface McpJsonEntry { name: string; draft?: McpDraft; error?: McpConfigError }
/** Presentation-only normalization. Every mutation still passes Host validation/CAS and SecretStore staging. */
export function parseMcpJson(source: string, baseline: McpDraft): McpJsonEntry[] {
  if (bytes(source) > 256 * 1024) fail("size");
  let parsed: unknown;
  try { parsed = JSON.parse(source); } catch { return fail("syntax"); }
  if (!record(parsed)) return fail("object");
  let servers: Record<string, unknown>;
  if ("mcpServers" in parsed || "mcp" in parsed) {
    const wrapper = "mcpServers" in parsed ? "mcpServers" : "mcp";
    keys(parsed, [wrapper], "root");
    if (!record(parsed[wrapper])) return fail("object", wrapper);
    servers = parsed[wrapper];
  } else if ("command" in parsed || "url" in parsed || "type" in parsed) {
    if (!baseline.label.trim()) return fail("value", "name");
    servers = { [baseline.label]: parsed };
  } else servers = parsed;
  const entries = Object.entries(servers);
  if (!entries.length || entries.length > 32 || baseline.revision !== null && entries.length !== 1) return fail("size");
  return entries.map(([name, config]) => {
    try {
      text(name, "name", 256);
      if (name !== name.trim()) return fail("value", "name");
      return { name, draft: decode(config, name, baseline) };
    } catch (error) { return { name: name.slice(0, 256), error: error instanceof McpConfigError ? error : new McpConfigError("value") }; }
  });
}
function decode(input: unknown, name: string, baseline: McpDraft): McpDraft {
  if (!record(input)) return fail("object", "server");
  keys(input, ["type", "command", "args", "cwd", "env", "environment", "url", "headers", "oauth", "protocolVersion", "timeoutMs", "timeout", "connectTimeoutMs", "requestTimeoutMs", "enabled", "disabled", "mode", "maxBufferBytes"], "server");
  const t = input.type ?? (input.command !== undefined ? "stdio" : "http");
  if (!["stdio", "local", "http", "remote", "streamableHttp", "streamable_http", "sse"].includes(String(t))) return fail("value", "type");
  const local = t === "stdio" || t === "local";
  if (local && (input.url !== undefined || input.headers !== undefined || input.oauth !== undefined || input.mode !== undefined)
    || !local && ["command", "args", "cwd", "env", "environment", "maxBufferBytes"].some(k => input[k] !== undefined)) return fail("incompatible", "type");
  if (input.enabled !== undefined && typeof input.enabled !== "boolean" || input.disabled !== undefined && typeof input.disabled !== "boolean" || input.enabled !== undefined && input.disabled !== undefined) return fail("value", "enabled");
  if (input.timeoutMs !== undefined && input.timeout !== undefined) return fail("duplicate", "timeoutMs");
  const d = { ...freshMcpDraft(), ...(baseline.revision === null ? {} : { serverId: baseline.serverId, revision: baseline.revision }), label: name,
    enabled: input.enabled === undefined ? input.disabled !== true : input.enabled as boolean, kind: local ? "stdio" as const : "streamable_http" as const,
    protocolVersion: protocol(input.protocolVersion), connectTimeoutMs: limit(input.connectTimeoutMs, 10_000, 10, 120_000, "connectTimeoutMs"),
    requestTimeoutMs: limit(input.requestTimeoutMs ?? input.timeoutMs ?? input.timeout, 30_000, 10, 120_000, "requestTimeoutMs") };
  if (local) {
    const command = Array.isArray(input.command) ? input.command : undefined;
    if (command && (input.args !== undefined || command.length < 1)) return fail("value", "command");
    d.command = text(command ? command[0] : input.command, "command", 8192);
    const args = command ? command.slice(1) : input.args ?? [];
    if (!Array.isArray(args) || args.length > 64) return fail("value", "args");
    d.args = args.map(v => text(v, "args", 8192, true));
    d.cwd = input.cwd === undefined ? "" : text(input.cwd, "cwd", 8192);
    if (input.env !== undefined && input.environment !== undefined) return fail("duplicate", "env");
    d.stdioValues = decodeValues(input.env ?? input.environment, "env", baseline.kind === "stdio" ? baseline.stdioValues : [], baseline.revision !== null);
    if (input.maxBufferBytes !== undefined) d.maxBufferBytes = limit(input.maxBufferBytes, 0, 1024, 10 * 1024 * 1024, "maxBufferBytes");
  } else {
    d.url = text(input.url, "url", 8192);
    try { const url = new URL(d.url); if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) return fail("value", "url"); } catch { return fail("value", "url"); }
    d.mode = t === "sse" ? "sse" : t === "streamableHttp" || t === "streamable_http" ? "streamable_http" : "auto";
    if (input.mode !== undefined) {
      if (!["auto", "streamable_http", "sse"].includes(String(input.mode))) return fail("value", "mode");
      if (t === "sse" && input.mode !== "sse") return fail("incompatible", "mode");
      d.mode = input.mode as McpRemoteTransportPreference;
    }
    if (input.oauth !== undefined && typeof input.oauth !== "boolean") return fail("value", "oauth");
    d.oauth = input.oauth === true;
    d.httpValues = decodeValues(input.headers, "headers", baseline.kind === "streamable_http" ? baseline.httpValues : [], baseline.revision !== null);
    if (d.oauth && d.httpValues.some(v => v.name === "authorization")) return fail("incompatible", "oauth");
    if (d.mode === "sse" && d.protocolVersion === "2026-07-28") return fail("incompatible", "protocolVersion");
  }
  return d;
}
function decodeValues(value: unknown, field: "env" | "headers", saved: McpDraftValue[], editing: boolean): McpDraftValue[] {
  if (value === undefined) return [];
  if (!record(value) || Object.keys(value).length > 64) return fail("value", field);
  const names = new Set<string>();
  return Object.entries(value).map(([key, v]) => {
    const name = field === "headers" ? key.toLowerCase() : key;
    if (!(field === "env" ? /^[A-Za-z_][A-Za-z0-9_]*$/u : /^[!#$%&'*+.^_`|~0-9a-z-]+$/u).test(name) || name.length > 256) return fail("value", field);
    if (names.has(name)) return fail("duplicate", field);
    names.add(name);
    if (record(v) && Object.keys(v).length === 1 && v.keep === true) {
      if (!editing || !saved.some(s => s.name === name && s.keep)) return fail("keep", field);
      return { name, value: "", keep: true };
    }
    const content = text(v, field, 16_384, true);
    if (field === "headers" && /[\r\n]/u.test(content)) return fail("value", field);
    return { name, value: content, keep: false };
  });
}
export function serializeMcpJson(drafts: readonly McpDraft[]): string {
  // Check array slots before converting to JSON maps: Object.fromEntries would
  // otherwise silently overwrite duplicate keys or drop incomplete form rows.
  const values = (v: McpDraftValue[], headers = false) => {
    const names = v.map(s => headers ? s.name.toLowerCase() : s.name);
    if (names.some(n => !n)) fail("value", headers ? "headers" : "env");
    if (new Set(names).size !== names.length) fail("duplicate", headers ? "headers" : "env");
    return Object.fromEntries(v.map((s, i) => [names[i]!, s.keep && !s.value ? { keep: true } : s.value]));
  };
  return JSON.stringify({ mcpServers: Object.fromEntries(drafts.map(d => [d.label || "my-mcp-server", {
    ...(d.kind === "stdio" ? { type: "stdio", command: d.command, args: d.args, ...(d.cwd ? { cwd: d.cwd } : {}), ...(d.stdioValues.length ? { env: values(d.stdioValues) } : {}), ...(d.maxBufferBytes === undefined ? {} : { maxBufferBytes: d.maxBufferBytes }) }
      : { type: d.mode === "sse" ? "sse" : "http", url: d.url, ...(d.mode === "streamable_http" ? { mode: d.mode } : {}), ...(d.httpValues.length ? { headers: values(d.httpValues, true) } : {}), ...(d.oauth ? { oauth: true } : {}) }),
    ...(d.protocolVersion !== "auto" ? { protocolVersion: d.protocolVersion } : {}),
    ...(d.enabled ? {} : { enabled: false }),
    connectTimeoutMs: d.connectTimeoutMs, requestTimeoutMs: d.requestTimeoutMs,
  }])) }, null, 2);
}
