// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { SkillLibraryPort } from "@wanex/assistant/skills";
import type { McpSettingsClient, McpServerList } from "../src/client/contracts.js";
import { SkillsSection } from "../src/ui/settings/skills.js";
import { McpSection } from "../src/ui/settings/mcp.js";
import { chooseOption } from "./support/select.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { validSkillResult, validMcpDetail, validMcpCatalog, validAuthStart } from "../src/client/capability-validation.js";

const roots: Root[] = [];
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => { await act(async () => { for (const root of roots.splice(0)) root.unmount(); }); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function mount(node: ReactNode) { const host = document.createElement("div"); document.body.append(host); const root = createRoot(host); roots.push(root); await act(async () => root.render(node)); return root; }
async function click(label: string) { const node = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === label); if (!node) throw new Error(`Missing button ${label}`); await act(async () => node.click()); }
async function input(selector: string, value: string) { await act(async () => { const node = document.querySelector<HTMLInputElement>(selector)!; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; setter.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true })); }); }
const servers: McpServerList = { kind: "assistant-host.mcp-servers", servers: [{ serverId: "notes", label: "Notes", enabled: true, configurationState: "valid", runtimeState: "ready", toolCount: 1, revision: 1 }] };
function mcp(overrides: Partial<McpSettingsClient> = {}): McpSettingsClient {
  return { listServers: vi.fn(async () => servers), stageCredential: vi.fn<NonNullable<McpSettingsClient["stageCredential"]>>(async () => ({ kind: "assistant-host.mcp-credential-setup", setupId: "setup_12345678", expiresAt: 100 })), saveServer: vi.fn<NonNullable<McpSettingsClient["saveServer"]>>(async () => ({ kind: "applied", serverId: "notes", reloadOutcome: "unchanged", servers })), updateServer: vi.fn(), setServerEnabled: vi.fn(), removeServer: vi.fn(), reloadServers: vi.fn(),
    readDetail: vi.fn<NonNullable<McpSettingsClient["readDetail"]>>(async () => ({ serverId: "notes", revision: 1, label: "Notes", enabled: true, connectTimeoutMs: 10000, requestTimeoutMs: 30000, transport: { kind: "streamable_http", url: "https://notes.example/mcp", headers: [{ name: "authorization", source: { kind: "keep" } }] } })),
    catalog: vi.fn(async () => ({ capabilities: { tools: true, resources: true, prompts: true }, tools: [{ name: "lookup", inputSchema: { type: "object" } }], resources: [{ name: "Release notes", uri: "memo://notes" }], prompts: [{ name: "review", arguments: [{ name: "topic", required: true }] }] })), previewResource: vi.fn(async () => ({ text: "Read-only preview", truncated: false })), previewPrompt: vi.fn(async () => ({ text: "Review the release", truncated: false })), ...overrides };
}
it("imports only after review, guards a pending preview and confirms the exact replacement revision", async () => {
  const preview = { token: "preview", name: "review-code", description: "Review", instructions: "Rules", files: ["SKILL.md"], byteLength: 5 };
  let saved = false;
  const library: SkillLibraryPort = { list: vi.fn<SkillLibraryPort["list"]>(async () => ({ skills: saved ? [{ id: "skill_review", name: "review-code", description: "Review", scope: "personal", path: "/library/SKILL.md", revision: 3, enabled: true }] : [], projects: [] })), detail: vi.fn(), preview: vi.fn(async () => preview), import: vi.fn<SkillLibraryPort["import"]>(async request => { if (request.expectedRevision === null) { saved = true; return { kind: "skill.conflict" }; } return { kind: "skill.saved" }; }), setEnabled: vi.fn(), remove: vi.fn() };
  const guard: import("../src/ui/settings/assistants.js").SettingsNavigationGuard = { current: undefined };
  await mount(<AppLanguageProvider locale="en"><SkillsSection library={library} navigationGuard={guard}/></AppLanguageProvider>);
  const transfer = new DataTransfer(); transfer.items.add(new File(["Rules"], "SKILL.md"));
  await act(async () => { const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!; picker.files = transfer.files; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Review skill"));
  expect(library.import).not.toHaveBeenCalled();
  const next = vi.fn(); await act(async () => guard.current!(next));
  expect(next).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('[role="alertdialog"] button')!.click());
  await click("Import");
  expect(library.import).toHaveBeenCalledExactlyOnceWith({ token: "preview", expectedRevision: null });
  await click("Replace skill");
  expect(library.import).toHaveBeenLastCalledWith({ token: "preview", expectedRevision: 3 });
});
const skill = { id: "skill-review", name: "review-code", description: "Review", scope: "personal" as const, path: "/library/SKILL.md", revision: 3, enabled: true };
function skillLibrary(overrides: Partial<SkillLibraryPort> = {}): SkillLibraryPort {
  return { list: vi.fn(async () => ({ skills: [skill], projects: [] })), detail: vi.fn(async () => ({ ...skill, instructions: "Rules", files: ["SKILL.md"] })), preview: vi.fn(), import: vi.fn(), setEnabled: vi.fn(), remove: vi.fn(), ...overrides };
}
it("keeps the skill list mounted and retries the failed detail without refreshing the list", async () => {
  const library = skillLibrary({ detail: vi.fn<SkillLibraryPort["detail"]>().mockRejectedValueOnce(new Error("private error")).mockResolvedValue({ ...skill, instructions: "Rules", files: ["SKILL.md"] }) });
  await mount(<AppLanguageProvider locale="en"><SkillsSection library={library} navigationGuard={{ current: undefined }}/></AppLanguageProvider>);
  const row = document.querySelector('[data-ui-skill-id]');
  await act(async () => (row as HTMLButtonElement).click());
  expect(document.body.textContent).toContain("This skill could not be loaded.");
  expect(document.body.textContent).not.toContain("private error");
  expect(document.querySelector('[data-ui-skill-id]')).toBe(row);
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-detail-retry]')!.click());
  expect(library.detail).toHaveBeenCalledTimes(2);
  expect(library.list).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("Rules");
});
it("discards a previous skill library's late detail on Client replacement", async () => {
  let finish!: (value: Awaited<ReturnType<SkillLibraryPort["detail"]>>) => void;
  const previous = skillLibrary({ detail: vi.fn<SkillLibraryPort["detail"]>(() => new Promise(resolve => { finish = resolve; })) });
  const current = skillLibrary({ list: vi.fn(async () => ({ skills: [{ ...skill, name: "Current library" }], projects: [] })) });
  const view = (library: SkillLibraryPort) => <AppLanguageProvider locale="en"><SkillsSection library={library} navigationGuard={{ current: undefined }}/></AppLanguageProvider>;
  const root = await mount(view(previous));
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-id]')!.click());
  await act(async () => root.render(view(current)));
  await act(async () => finish({ ...skill, instructions: "Private old instructions", files: [] }));
  expect(document.querySelector('[data-ui-skill-dialog]')).toBeNull();
  expect(document.body.textContent).toContain("Current library");
  expect(document.body.textContent).not.toContain("Private old instructions");
});
it("joins repeated skill toggles and never repeats an acknowledged change after readback failure", async () => {
  let finish!: (value: { kind: "skill.saved" }) => void;
  const library = skillLibrary({ setEnabled: vi.fn<SkillLibraryPort["setEnabled"]>(() => new Promise(resolve => { finish = resolve; })) });
  await mount(<AppLanguageProvider locale="en"><SkillsSection library={library} navigationGuard={{ current: undefined }}/></AppLanguageProvider>);
  const toggle = document.querySelector<HTMLInputElement>('input[role="switch"]')!;
  await act(async () => { toggle.click(); toggle.click(); });
  expect(library.setEnabled).toHaveBeenCalledExactlyOnceWith({ id: skill.id, enabled: false, expectedRevision: 3 });
  vi.mocked(library.list).mockRejectedValueOnce(new Error("readback failed"));
  await act(async () => finish({ kind: "skill.saved" }));
  expect(document.body.textContent).toContain("Skills could not be loaded.");
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-list-retry]')!.click());
  expect(library.setEnabled).toHaveBeenCalledTimes(1);
  expect(library.list).toHaveBeenCalledTimes(3);
});
it("requires a fresh read and a separate confirm after a skill removal conflict", async () => {
  const library = skillLibrary({ remove: vi.fn<SkillLibraryPort["remove"]>().mockResolvedValueOnce({ kind: "skill.conflict" }).mockResolvedValue({ kind: "skill.saved" }) });
  await mount(<AppLanguageProvider locale="en"><SkillsSection library={library} navigationGuard={{ current: undefined }}/></AppLanguageProvider>);
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-id]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-remove]')!.click());
  const confirm = () => document.querySelector<HTMLButtonElement>('[data-ui-settings-confirm-action="skill-remove"]')!;
  await act(async () => confirm().click());
  expect(confirm().disabled).toBe(true);
  vi.mocked(library.detail).mockResolvedValueOnce({ ...skill, revision: 8, instructions: "Updated rules", files: ["SKILL.md"] });
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-remove-refresh]')!.click());
  expect(library.remove).toHaveBeenCalledTimes(1);
  await act(async () => confirm().click());
  expect(library.remove).toHaveBeenLastCalledWith({ id: skill.id, expectedRevision: 8 });
});
it("retains saved credentials and both transport drafts through a bilingual edit without staging a secret", async () => {
  const settings = mcp();
  const view = (locale: "en" | "zh-CN") => <AppLanguageProvider locale={locale}><McpSection settings={settings}/></AppLanguageProvider>;
  const root = await mount(view("en"));
  await click("Notes1 tool");
  await click("Edit connection");
  await input('input[name="label"]', "Updated notes");
  const field = document.querySelector('input[name="label"]');
  await act(async () => root.render(view("zh-CN")));
  expect(document.querySelector('input[name="label"]')).toBe(field);
  expect((field as HTMLInputElement).value).toBe("Updated notes");
  await act(async () => document.querySelector<HTMLFormElement>("[data-ui-mcp-form]")!.requestSubmit());
  expect(settings.stageCredential).not.toHaveBeenCalled();
  expect(settings.saveServer).toHaveBeenCalledExactlyOnceWith({ serverId: "notes", expectedRevision: 1, label: "Updated notes", enabled: true, connectTimeoutMs: 10000, requestTimeoutMs: 30000, transport: { kind: "streamable_http", url: "https://notes.example/mcp", oauth: false, headers: [{ name: "authorization", source: { kind: "keep" } }] } });
});
it("keeps resources out of the draft and adopts a prompt only after an explicit click", async () => {
  const settings = mcp(), adopt = vi.fn();
  await mount(<AppLanguageProvider locale="en"><McpSection settings={settings} onUseDraft={adopt}/></AppLanguageProvider>);
  await click("Notes1 tool"); await click("Resources"); await click("Preview");
  expect(settings.previewResource).toHaveBeenCalledExactlyOnceWith({ serverId: "notes", uri: "memo://notes" });
  expect(adopt).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("Use as draft");
  await click("Prompts"); await click("Preview");
  await input('input[maxlength="16384"]', "release");
  await act(async () => document.querySelector<HTMLFormElement>('form')!.requestSubmit());
  expect(settings.previewPrompt).toHaveBeenCalledExactlyOnceWith({ serverId: "notes", name: "review", arguments: { topic: "release" } });
  expect(adopt).not.toHaveBeenCalled(); await click("Use as draft");
  expect(adopt).toHaveBeenCalledExactlyOnceWith("Review the release");
  expect(settings.saveServer).not.toHaveBeenCalled();
});
it("cancels the exact OAuth attempt when opening the external browser fails", async () => {
  const base = mcp();
  const settings = mcp({ readDetail: vi.fn<NonNullable<McpSettingsClient["readDetail"]>>(async () => ({ ...(await base.readDetail!({ serverId: "notes" })), transport: { kind: "streamable_http", url: "https://notes.example/mcp", oauth: true, headers: [] } })), beginAuth: vi.fn(async () => ({ state: "state-123", authorizationUrl: "https://notes.example/auth" })), cancelAuth: vi.fn(async () => {}), authStatus: vi.fn<NonNullable<McpSettingsClient["authStatus"]>>(async () => ({ status: "pending" })) });
  await mount(<AppLanguageProvider locale="en"><McpSection settings={settings} openExternalUrl={async () => { throw new Error("cannot open"); }}/></AppLanguageProvider>);
  await click("Notes1 tool"); await click("Sign in with browser");
  expect(settings.cancelAuth).toHaveBeenCalledWith({ state: "state-123" });
  expect(document.body.textContent).toContain("Sign-in failed");
});

it("ignores a previous Client's late list and removes its unsaved credential draft", async () => {
  let finish!: (value: McpServerList) => void;
  const previous = mcp({ listServers: vi.fn<McpSettingsClient["listServers"]>(() => new Promise(resolve => { finish = resolve; })) });
  const current = mcp({ listServers: vi.fn(async () => ({ ...servers, servers: [{ ...servers.servers[0]!, label: "Current client" }] })) });
  const view = (settings: McpSettingsClient) => <AppLanguageProvider locale="en"><McpSection settings={settings}/></AppLanguageProvider>;
  const root = await mount(view(previous));
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-mcp-add]')!.click());
  await input('input[name="label"]', "Private old draft");
  await act(async () => root.render(view(current)));
  await act(async () => finish(servers));
  expect(document.body.textContent).toContain("Current client");
  expect(document.body.textContent).not.toContain("Private old draft");
  expect(document.querySelector('[data-ui-mcp-form]')).toBeNull();
  expect(previous.stageCredential).not.toHaveBeenCalled();
  expect(previous.saveServer).not.toHaveBeenCalled();
});

it("joins repeated enable gestures and preserves the exact server revision", async () => {
  let finish!: (value: Awaited<ReturnType<McpSettingsClient["setServerEnabled"]>>) => void;
  const settings = mcp({ setServerEnabled: vi.fn<McpSettingsClient["setServerEnabled"]>(() => new Promise(resolve => { finish = resolve; })) });
  await mount(<AppLanguageProvider locale="en"><McpSection settings={settings}/></AppLanguageProvider>);
  const toggle = document.querySelector<HTMLInputElement>('input[role="switch"]')!;
  await act(async () => { toggle.click(); toggle.click(); });
  expect(settings.setServerEnabled).toHaveBeenCalledExactlyOnceWith({ serverId: "notes", expectedRevision: 1, enabled: false });
  await act(async () => finish({ kind: "applied", serverId: "notes", enabled: false, reloadOutcome: "published", servers: { ...servers, servers: [{ ...servers.servers[0]!, enabled: false, revision: 2 }] } }));
  expect(toggle.checked).toBe(false);
});
it("rejects secret-bearing or malformed capability responses before rendering", () => {
  expect(validSkillResult("list", { skills: [{ id: "x" }], projects: [] })).toBe(false);
  expect(validMcpDetail({ serverId: "x", revision: 1, transport: { headers: [{ source: { kind: "secret", value: "private" } }] } })).toBe(false);
  expect(validMcpCatalog({ capabilities: { tools: true, resources: false, prompts: false }, tools: [{ name: "x", inputSchema: "malformed" }], resources: [], prompts: [] })).toBe(false);
  expect(validAuthStart({ state: "a".repeat(43), authorizationUrl: "javascript:alert(1)" })).toBe(false);
});

it("changes skill scope through one selector and leaves it unchanged when project selection is cancelled", async () => {
  const library: SkillLibraryPort = { list: vi.fn(async () => ({ skills: [], projects: [{ id: "project-docs", name: "Docs", path: "/work/docs" }] })), detail: vi.fn(), preview: vi.fn(), import: vi.fn(), setEnabled: vi.fn(), remove: vi.fn() };
  const pickProject = vi.fn(async () => undefined);
  await mount(<AppLanguageProvider locale="en"><SkillsSection library={library} navigationGuard={{ current: undefined }} pickProject={pickProject}/></AppLanguageProvider>);
  const scope = () => document.querySelector<HTMLButtonElement>('[data-ui-select="skillScope"]')!;
  expect(document.querySelector('input[type="search"]')).toBeNull();
  await chooseOption(scope(), "project:project-docs");
  expect(library.list).toHaveBeenLastCalledWith({ projectId: "project-docs" });
  const reads = vi.mocked(library.list).mock.calls.length;
  await chooseOption(scope(), "pick");
  expect(pickProject).toHaveBeenCalledTimes(1);
  expect(scope().textContent).toContain("Docs");
  expect(library.list).toHaveBeenCalledTimes(reads);
  await chooseOption(scope(), "personal");
  expect(library.list).toHaveBeenLastCalledWith({});
});

it("preserves HTTP and local-process drafts while switching the shared transport selector", async () => {
  const settings = mcp();
  await mount(<AppLanguageProvider locale="en"><McpSection settings={settings}/></AppLanguageProvider>);
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-mcp-add]')!.click());
  await input('input[name="url"]', "https://notes.example/mcp");
  await chooseOption(document.querySelector<HTMLButtonElement>('[data-ui-select="authentication"]')!, "headers");
  await input('input[aria-label="Value"]', "draft-secret");
  await chooseOption(document.querySelector<HTMLButtonElement>('[data-ui-select="authentication"]')!, "none");
  await chooseOption(document.querySelector<HTMLButtonElement>('[data-ui-select="authentication"]')!, "headers");
  const transport = () => document.querySelector<HTMLButtonElement>('[data-ui-select="transport"]')!;
  await chooseOption(transport(), "stdio");
  await input('input[name="command"]', "notes-server");
  await input('input[name="cwd"]', "/work/notes");
  await chooseOption(transport(), "streamable_http");
  expect(document.querySelector<HTMLInputElement>('input[name="url"]')!.value).toBe("https://notes.example/mcp");
  expect(document.querySelector<HTMLInputElement>('input[aria-label="Value"]')!.value).toBe("draft-secret");
  await chooseOption(transport(), "stdio");
  expect(document.querySelector<HTMLInputElement>('input[name="command"]')!.value).toBe("notes-server");
  expect(document.querySelector<HTMLInputElement>('input[name="cwd"]')!.value).toBe("/work/notes");
  expect(settings.saveServer).not.toHaveBeenCalled();
  expect(settings.stageCredential).not.toHaveBeenCalled();
});
