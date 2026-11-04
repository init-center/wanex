import { expect, it } from "vite-plus/test";
import { editMcpDraft, freshMcpDraft, parseMcpJson, serializeMcpJson } from "../src/ui/settings/mcp-config.js";
import { validMcpServerList } from "../src/client/capability-validation.js";

it("roundtrips exact stdio arguments and empty values without shell splitting or process execution", () => {
  const args = ["", "with spaces", '"quotes"', "a\nb", "中文 🐈", "$(not-a-shell)", "a\\b"];
  const original = { ...freshMcpDraft(), label: "Local", kind: "stdio" as const, command: "node", args, cwd: "/work", stdioValues: [{ name: "EMPTY", value: "", keep: false }] };
  const [entry] = parseMcpJson(serializeMcpJson([original]), freshMcpDraft());
  expect(entry?.error).toBeUndefined();
  expect(entry?.draft).toMatchObject({ command: "node", args, cwd: "/work", stdioValues: original.stdioValues });
});

it("imports common named, wrapped, OpenCode and single-server formats", () => {
  for (const config of [ { mcpServers: { local: { command: "npx", args: ["-y", "server"] } } }, { mcp: { local: { type: "local", command: ["npx", "-y", "server"], environment: { KEY: "private" }, enabled: false } } }, { local: { type: "stdio", command: "npx", args: ["-y", "server"] } }, { command: "npx", args: ["-y", "server"] } ]) {
    const entries = parseMcpJson(JSON.stringify(config), { ...freshMcpDraft(), label: "local" });
    expect(entries[0]?.draft).toMatchObject({ command: "npx", args: ["-y", "server"] });
    expect(entries[0]?.error).toBeUndefined();
  }
});

it("shows per-entry import errors and never silently drops unsupported fields", () => {
  const entries = parseMcpJson(JSON.stringify({ mcpServers: { good: { url: "https://example.com/mcp", protocolVersion: "2026-07-28" }, bad: { command: "node", privateSecretField: "secret" } } }), freshMcpDraft());
  expect(entries[0]?.draft).toMatchObject({ mode: "auto", protocolVersion: "2026-07-28" });
  expect(entries[1]?.error).toMatchObject({ code: "unknown", field: "server" });
  expect(JSON.stringify(entries[1]?.error)).not.toContain("secret");
});

it("edits exact saved credential slots using markers without returning their values", () => {
  const baseline = editMcpDraft({ serverId: "notes", revision: 3, label: "Notes", enabled: true, connectTimeoutMs: 1000, requestTimeoutMs: 2000, transport: { kind: "streamable_http", url: "https://example.com/mcp", mode: "streamable_http", headers: [{ name: "authorization", source: { kind: "keep" } }] } });
  const json = serializeMcpJson([baseline]);
  expect(JSON.parse(json).mcpServers.Notes.headers).toEqual({ authorization: { keep: true } });
  expect(parseMcpJson(json, baseline)[0]?.draft).toMatchObject({ serverId: "notes", revision: 3, httpValues: [{ name: "authorization", value: "", keep: true }] });
  expect(parseMcpJson(json, freshMcpDraft())[0]?.error).toMatchObject({ code: "keep" });
  expect(parseMcpJson(json.replace('"authorization"', '"other"'), baseline)[0]?.error).toMatchObject({ code: "keep" });
  expect(() => parseMcpJson(JSON.stringify({ mcpServers: { a: { url: "https://example.com" }, b: { url: "https://example.com" } } }), baseline)).toThrow();
});

it.each([
  { type: "sse", url: "https://example.com", protocolVersion: "2026-07-28" },
  { type: "stdio", command: "node", url: "https://example.com" },
  { url: "https://user:password@example.com" },
  { url: "file:///tmp/private" },
  { url: "https://example.com", headers: { Authorization: "one", authorization: "two" } },
  { url: "https://example.com", headers: { authorization: "a\rb" } },
  { url: "https://example.com", oauth: true, headers: { authorization: "private" } },
  { command: "node", args: ["x\0y"] },
  { command: ["node"], args: [] },
])("rejects malformed or incompatible configurations %j", input => {
  expect(parseMcpJson(JSON.stringify({ server: input }), freshMcpDraft())[0]?.error).toBeDefined();
});

it("rejects duplicate or incomplete form slots before converting them to JSON maps", () => {
  for (const httpValues of [[{ name: "authorization", value: "a", keep: false }, { name: "Authorization", value: "b", keep: false }], [{ name: "", value: "secret", keep: false }]]) {
    expect(() => serializeMcpJson([{ ...freshMcpDraft(), httpValues }])).toThrow();
  }
  expect(() => parseMcpJson(" ".repeat(262145), freshMcpDraft())).toThrow();
});

it("accepts only safe connection summaries and rejects secret-bearing extensions", () => {
  const server = { serverId: "notes", configurationState: "valid", runtimeState: "ready", toolCount: 1, connection: { transport: "sse", protocolVersion: "2025-03-26" } };
  const valid = { kind: "assistant-host.mcp-servers", servers: [server] };
  expect(validMcpServerList(valid)).toBe(true);
  expect(validMcpServerList({ ...valid, servers: [{ ...server, connection: { ...server.connection, headers: { authorization: "secret" } } }] })).toBe(false);
  expect(validMcpServerList({ ...valid, servers: [{ ...server, connection: { ...server.connection, protocolVersion: "<script>" } }] })).toBe(false);
});
