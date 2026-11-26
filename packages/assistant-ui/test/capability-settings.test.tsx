// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { SkillLibraryPort } from "@wanex/assistant/skills";
import type { McpSettingsClient, McpServerList } from "../src/client/contracts.js";
import { AssistantCapabilities } from "../src/ui/settings/assistant-capabilities.js";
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
  const library: SkillLibraryPort = { list: vi.fn<SkillLibraryPort["list"]>(async () => ({ skills: saved ? [{ id: "skill_review", name: "review-code", description: "Review", scope: "personal", path: "/library/SKILL.md", revision: 3, enabled: true }] : [], folders: [] })), detail: vi.fn(), preview: vi.fn(async () => preview), import: vi.fn<SkillLibraryPort["import"]>(async request => { if (request.expectedRevision === null) { saved = true; return { kind: "skill.conflict" }; } return { kind: "skill.saved" }; }), setEnabled: vi.fn(), remove: vi.fn() };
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
  return { list: vi.fn(async () => ({ skills: [skill], folders: [] })), detail: vi.fn(async () => ({ ...skill, instructions: "Rules", files: ["SKILL.md"] })), preview: vi.fn(), import: vi.fn(), setEnabled: vi.fn(), remove: vi.fn(), ...overrides };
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
  const current = skillLibrary({ list: vi.fn(async () => ({ skills: [{ ...skill, name: "Current library" }], folders: [] })) });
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
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-menu]')!.click());
  const toggle = document.querySelector<HTMLButtonElement>('[data-ui-skill-toggle]')!;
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

it("completes browser OAuth via event-driven waitAuth without polling timers", async () => {
  vi.useFakeTimers();
  try {
    const base = mcp();
    let resolveWait!: (value: { readonly status: "complete" | "failed" | "cancelled" }) => void;
    let capturedSignal: AbortSignal | undefined;
    const waitAuth = vi.fn<NonNullable<McpSettingsClient["waitAuth"]>>(
      (_req, opts) =>
        new Promise((resolve) => {
          capturedSignal = opts?.signal;
          resolveWait = resolve;
        }),
    );
    const settings = mcp({
      readDetail: vi.fn<NonNullable<McpSettingsClient["readDetail"]>>(async () => ({
        ...(await base.readDetail!({ serverId: "notes" })),
        transport: { kind: "streamable_http", url: "https://notes.example/mcp", oauth: true, headers: [] },
      })),
      beginAuth: vi.fn(async () => ({ state: "state-wait-1", authorizationUrl: "https://notes.example/auth" })),
      waitAuth,
      cancelAuth: vi.fn(async () => {}),
    });
    await mount(<AppLanguageProvider locale="en"><McpSection settings={settings} openExternalUrl={async () => {}}/></AppLanguageProvider>);
    await click("Notes1 tool");
    await click("Sign in with browser");
    expect(waitAuth).toHaveBeenCalledTimes(1);
    expect(capturedSignal?.aborted).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(waitAuth).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveWait({ status: "complete" });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(settings.listServers).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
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
  expect(validSkillResult("list", { skills: [{ id: "x" }], folders: [] })).toBe(false);
  expect(validMcpDetail({ serverId: "x", revision: 1, transport: { headers: [{ source: { kind: "secret", value: "private" } }] } })).toBe(false);
  expect(validMcpCatalog({ capabilities: { tools: true, resources: false, prompts: false }, tools: [{ name: "x", inputSchema: "malformed" }], resources: [], prompts: [] })).toBe(false);
  expect(validAuthStart({ state: "a".repeat(43), authorizationUrl: "javascript:alert(1)" })).toBe(false);
});

it("groups skills by source, hides empty folders and searches across sources without rereading", async () => {
  const folders = [{ id: "docs", name: "docs", path: "/work/wanex/docs" }, { id: "other", name: "docs", path: "/work/website/docs" }, { id: "empty", name: "Empty", path: "/work/empty" }];
  const skills = [skill, { ...skill, id: "builtin", scope: "builtin" as const }, ...folders.slice(0, 2).map(folder => ({ ...skill, id: folder.id, scope: "folder" as const, folderId: folder.id, path: `${folder.path}/.agents/skills/review/SKILL.md` }))];
  const library = skillLibrary({ list: vi.fn(async () => ({ skills, folders })) });
  await mount(<AppLanguageProvider locale="en"><SkillsSection library={library} navigationGuard={{ current: undefined }}/></AppLanguageProvider>);
  expect([...document.querySelectorAll('[data-ui-skill-source] h3')].map(node => node.textContent)).toEqual(["My skills", "Built-in", "wanex/docs", "website/docs"]);
  expect(document.querySelectorAll('[data-ui-skill-row]')).toHaveLength(4);
  expect(document.body.textContent).not.toContain("In conversation folders");
  expect(document.body.textContent).not.toContain("Empty");
  await input('input[type="search"]', 'website');
  expect(document.querySelectorAll('[data-ui-skill-row]')).toHaveLength(1);
  expect(document.querySelector('[data-ui-skill-id="other"]')).not.toBeNull();
  await input('input[type="search"]', 'no match');
  expect(document.querySelectorAll('[data-ui-skill-source]')).toHaveLength(0);
  expect(document.body.textContent).toContain("No matching skills");
  expect(library.list).toHaveBeenCalledTimes(1);
});
it("keeps an empty skill library concise even when authorized folders exist", async () => {
  const library = skillLibrary({ list: vi.fn(async () => ({ skills: [], folders: [{ id: "docs", name: "Docs", path: "/work/docs" }] })) });
  await mount(<AppLanguageProvider locale="zh-CN"><SkillsSection library={library} navigationGuard={{ current: undefined }}/></AppLanguageProvider>);
  expect(document.body.textContent).toContain("暂无技能");
  expect(document.querySelectorAll('[data-ui-skill-source]')).toHaveLength(0);
  expect(document.body.textContent).not.toContain(".agents/skills");
  expect(document.querySelector('[data-ui-skill-create]')).not.toBeNull();
  expect(document.querySelector('[data-ui-skill-add]')).not.toBeNull();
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

it("keeps directory menu actions source-bound and offers no removal", async () => {
  const folderSkill = { ...skill, id: "directory-review", scope: "folder" as const, folderId: "docs" };
  const library = skillLibrary({ list: vi.fn(async () => ({ skills: [folderSkill], folders: [{ id: "docs", name: "Docs", path: "/work/docs" }] })), setEnabled: vi.fn(async () => ({ kind: "skill.saved" as const })) });
  await mount(<AppLanguageProvider locale="en"><SkillsSection library={library} navigationGuard={{ current: undefined }}/></AppLanguageProvider>);
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-menu]')!.click());
  expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("Remove");
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-toggle]')!.click());
  expect(library.setEnabled).toHaveBeenCalledExactlyOnceWith({ id: folderSkill.id, folderId: "docs", enabled: false, expectedRevision: 3 });
  expect(library.remove).not.toHaveBeenCalled();
});
it("disambiguates assistant skill choices by source and retains the exact allowlist", async () => {
  const library = skillLibrary({ list: vi.fn(async () => ({ skills: [skill, { ...skill, id: "folder-review", scope: "folder" as const, folderId: "docs" }], folders: [{ id: "docs", name: "Docs", path: "/work/docs" }] })) });
  const onChange = vi.fn();
  const definition = { name: "Reviewer", description: "Review changes", identity: "", workingRules: "", access: "read_only" as const, skills: { mode: "selected" as const, ids: [skill.id] } };
  await mount(<AppLanguageProvider locale="zh-CN"><AssistantCapabilities client={{ skillLibrary: library }} definition={definition} disabled={false} onChange={onChange}/></AppLanguageProvider>);
  expect([...document.querySelectorAll('[data-ui-assistant-skill-source] h3')].map(node => node.textContent)).toEqual(["我的技能", "Docs"]);
  expect(document.body.textContent).not.toContain("自动使用");
  await act(async () => document.querySelector<HTMLInputElement>('[data-ui-assistant-skill-source="folder:docs"] input')!.click());
  expect(onChange).toHaveBeenLastCalledWith({ ...definition, skills: { mode: "selected", ids: [skill.id, "folder-review"] } });
  await click("全部");
  expect(onChange).toHaveBeenLastCalledWith({ ...definition, skills: { mode: "automatic" } });
});


it("groups shared user skills with personal skills and hides destructive actions", async () => {
  const shared = { ...skill, id: "shared-review", scope: "shared" as const };
  expect(validSkillResult("list", { skills: [shared], folders: [] })).toBe(true);
  expect(validSkillResult("detail", { ...shared, instructions: "Review", files: Array.from({ length: 200 }, (_, i) => `references/${i}.md`) })).toBe(true);
  const library = skillLibrary({ list: vi.fn(async () => ({ skills: [shared], folders: [] })) });
  await mount(<AppLanguageProvider locale="zh-CN"><SkillsSection library={library} navigationGuard={{ current: undefined }}/></AppLanguageProvider>);
  expect(document.querySelector('[data-ui-skill-source="personal"] h3')?.textContent).toBe("我的技能");
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-skill-menu]')!.click());
  expect(document.querySelector('[role="menu"]')?.textContent).toContain("停用");
  expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("移除");
});
