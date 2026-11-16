// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { McpServerList, McpSettingsClient } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { McpEditor } from "../src/ui/settings/mcp-editor.js";
import { freshMcpDraft, type McpDraft } from "../src/ui/settings/mcp-config.js";

let root: Root;
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
const empty: McpServerList = { kind: "assistant-host.mcp-servers", servers: [] };
async function mount(settings: McpSettingsClient, initial: McpDraft = freshMcpDraft()) {
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const saved = vi.fn(), dirty = vi.fn();
  await act(async () => root.render(<StrictMode><AppLanguageProvider locale="en"><McpEditor initial={initial} settings={settings} servers={empty} onDirty={dirty} onBusy={vi.fn()} onCancel={vi.fn()} onSaved={saved}/></AppLanguageProvider></StrictMode>));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "JSON")!.click());
  return { saved, dirty };
}
async function json(value: unknown) { await act(async () => { const field = document.querySelector<HTMLTextAreaElement>('textarea[name="mcpJson"]')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, JSON.stringify(value)); field.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function submit() { await act(async () => document.querySelector<HTMLFormElement>("form")!.requestSubmit()); }
function settings() { return { listServers: vi.fn(), stageCredential: vi.fn(async () => ({ kind: "assistant-host.mcp-credential-setup" as const, setupId: "setup_1234567890", expiresAt: 1 })), saveServer: vi.fn<McpSettingsClient["saveServer"]>(), updateServer: vi.fn(), setServerEnabled: vi.fn(), removeServer: vi.fn(), reloadServers: vi.fn() }; }

it("previews without effects, keeps partial successes, and retries only unsaved servers", async () => {
  const client = settings();
  client.saveServer.mockImplementationOnce(async r => ({ kind: "applied", serverId: r.serverId, reloadOutcome: "published", servers: { ...empty, servers: [{ serverId: r.serverId, label: r.label, configurationState: "valid", runtimeState: "ready", toolCount: 0 }] } }))
    .mockRejectedValueOnce(new Error("private failure"))
    .mockImplementationOnce(async r => ({ kind: "applied", serverId: r.serverId, reloadOutcome: "published", servers: empty }));
  const { saved } = await mount(client);
  await json({ mcpServers: { first: { url: "https://one.example/mcp", headers: { authorization: "private" } }, second: { command: "node", args: ["a b", "", "中文\nsecond line"], env: { EMPTY: "" }, enabled: false } } });
  expect(client.saveServer).not.toHaveBeenCalled(); expect(client.stageCredential).not.toHaveBeenCalled();
  await submit();
  expect(client.saveServer).toHaveBeenCalledTimes(2);
  expect(saved).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Saved");
  expect(document.body.textContent).not.toContain("private failure");
  await submit();
  expect(client.saveServer).toHaveBeenCalledTimes(3);
  expect(client.saveServer.mock.calls.map(([r]) => r.label)).toEqual(["first", "second", "second"]);
  expect(client.saveServer.mock.calls[2]![0]).toMatchObject({ transport: { args: ["a b", "", "中文\nsecond line"], environment: [{ name: "EMPTY", source: { kind: "empty" } }] } });
  expect(client.stageCredential).toHaveBeenCalledTimes(1);
  expect(saved).toHaveBeenCalledTimes(1);
});

it("blocks double submission while a staged credential is pending", async () => {
  const client = settings();
  let complete!: (v: Awaited<ReturnType<McpSettingsClient["stageCredential"]>>) => void;
  client.stageCredential.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  client.saveServer.mockImplementation(async r => ({ kind: "applied", serverId: r.serverId, reloadOutcome: "published", servers: empty }));
  await mount(client);
  await json({ mcpServers: { one: { url: "https://one.example/mcp", headers: { authorization: "private" } } } });
  await submit(); await submit();
  expect(client.stageCredential).toHaveBeenCalledTimes(1);
  expect(client.saveServer).not.toHaveBeenCalled();
  await act(async () => complete({ kind: "assistant-host.mcp-credential-setup", setupId: "setup_1234567890", expiresAt: 1 }));
  expect(client.saveServer).toHaveBeenCalledTimes(1);
});

it("requests a name for a pasted single connection and saves it through the same form contract", async () => {
  const client = settings();
  client.saveServer.mockImplementation(async r => ({ kind: "applied", serverId: r.serverId, reloadOutcome: "published", servers: empty }));
  await mount(client);
  await json({ command: "node", args: ["one two", "", "中文\n第二行"], enabled: false });
  const name = document.querySelector<HTMLInputElement>('input[name="label"]')!;
  expect(name).not.toBeNull();
  expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Local notes"); name.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Form")!.click());
  expect(document.querySelector<HTMLTextAreaElement>('textarea[name="arg-2"]')!.value).toBe("中文\n第二行");
  await submit();
  expect(client.saveServer).toHaveBeenCalledTimes(1);
  expect(client.saveServer.mock.calls[0]![0]).toMatchObject({ label: "Local notes", enabled: false, transport: { command: "node", args: ["one two", "", "中文\n第二行"] } });
});

it("keeps a conflicting JSON draft and requires explicit review before using the current revision", async () => {
  const client = { ...settings(), readDetail: vi.fn<NonNullable<McpSettingsClient["readDetail"]>>() };
  const initial = { ...freshMcpDraft(), serverId: "existing", revision: 1, label: "Notes", url: "https://old.example/mcp" };
  client.saveServer.mockResolvedValueOnce({ kind: "conflict", serverId: "existing", expectedRevision: 1, currentRevision: 3, reloadOutcome: "unchanged", servers: empty })
    .mockResolvedValueOnce({ kind: "applied", serverId: "existing", reloadOutcome: "published", servers: empty });
  client.readDetail.mockRejectedValueOnce(new Error("private-read-error")).mockResolvedValueOnce({ serverId: "existing", revision: 3, label: "Notes", enabled: true, connectTimeoutMs: 10000, requestTimeoutMs: 30000, transport: { kind: "streamable_http", url: "https://current.example/mcp", headers: [{ name: "authorization", source: { kind: "keep" } }] } });
  await mount(client, initial);
  await json({ mcpServers: { Notes: { url: "https://draft.example/mcp" } } });
  await submit();
  const field = document.querySelector<HTMLTextAreaElement>('textarea[name="mcpJson"]')!;
  const original = field.value;
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === text)!;
  expect(document.querySelector('button[type="submit"]')).toBeNull();
  await submit(); expect(client.saveServer).toHaveBeenCalledTimes(1);
  await act(async () => button("Review saved configuration").click());
  expect(field.value).toBe(original); expect(document.body.textContent).not.toContain("private-read-error");
  await act(async () => button("Review saved configuration").click());
  expect(document.querySelector('[data-ui-mcp-conflict-review]')!.textContent).toContain("https://current.example/mcp");
  expect(field.value).toBe(original);
  expect(client.saveServer).toHaveBeenCalledTimes(1);
  await act(async () => button("Use this revision").click());
  await submit();
  expect(client.saveServer).toHaveBeenLastCalledWith(expect.objectContaining({ serverId: "existing", expectedRevision: 3, transport: expect.objectContaining({ url: "https://draft.example/mcp" }) }));
  expect(client.stageCredential).not.toHaveBeenCalled();
});

it("does not start a save after credential staging returns to an unmounted editor", async () => {
  const client = settings();
  let finish!: (value: Awaited<ReturnType<McpSettingsClient["stageCredential"]>>) => void;
  client.stageCredential.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await mount(client);
  await json({ mcpServers: { Notes: { url: "https://notes.example/mcp", headers: { authorization: "private-secret" } } } });
  await submit();
  await act(async () => root.unmount());
  await act(async () => finish({ kind: "assistant-host.mcp-credential-setup", setupId: "setup_1234567890", expiresAt: 1 }));
  expect(client.saveServer).not.toHaveBeenCalled();
});
