import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vite-plus/test";
import type { OperationDetailBlock, OperationDetailReadModel } from "@wanex/assistant";
import type { ActionResult, Snapshot } from "../src/application/model.js";
import type { Client } from "../src/client/contracts.js";
import { OperationDetailContext, OperationDetails, useOperationAccessKey } from "../src/ui/conversation/operation-details.js";
import { ToolActivity, type ConversationToolPart } from "../src/ui/conversation/tool-activity.js";
import { operationNotices } from "../src/ui/conversation/operation-notices.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { en } from "../src/i18n/en.js";
import { zhCN } from "../src/i18n/zh-CN.js";

let host: HTMLDivElement, root: Root;
const tool: ConversationToolPart = { key: "tool", type: "tool", name: "workspace_read_text", state: "succeeded", detailRef: "ref",
  activityMessages: { summary: { code: "read_file" }, detailBody: "operation", details: [] },
  presentation: { action: "read", summary: "Read file", targets: ["note.txt"], details: [{ label: "Outcome", value: "Completed" }] } };
const model = (blocks: readonly OperationDetailBlock[], detailRef = "ref"): OperationDetailReadModel => ({ kind: "assistant.operation-detail", detailRef, revision: "1", blocks });
const response = (value: OperationDetailReadModel): ActionResult => ({ ok: true, action: "read-operation-detail", snapshot: {} as Snapshot, output: { kind: "web.operation-detail", result: value } });
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function client(dispatchAction: Client["dispatchAction"]): Client { return { dispatchAction, readSnapshot: async () => { throw new Error("unexpected snapshot read"); } }; }
async function render(value: Client, active = true, sessionId = "session", accessKey = "access", prefetch = false, presented = active) {
  await act(async () => root.render(<OperationDetailContext.Provider value={{ client: value, sessionId, accessKey }}><OperationDetails tool={tool} active={active} presented={presented} prefetch={prefetch} /></OperationDetailContext.Provider>));
}

it("retains only an admitted body during exit without reading, and removes it when hidden or access changes", async () => {
  const dispatch = vi.fn(async () => response(model([{ type: "text", title: "Captured", text: "AUTHORIZED_EXIT_BODY", truncated: false }])));
  const value = client(dispatch);
  await render(value);
  await render(value, false, "session", "access", false, true);
  expect(host.textContent).toContain("AUTHORIZED_EXIT_BODY");
  expect(dispatch).toHaveBeenCalledTimes(1);
  await render(value, false, "session", "access", false, false);
  expect(host.textContent).toBe("");
  await render(value, true);
  expect(host.textContent).toContain("AUTHORIZED_EXIT_BODY");
  expect(dispatch).toHaveBeenCalledTimes(1);
  await render(value, false, "session", "revoked", false, true);
  expect(host.textContent).toBe("");
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it("renders captured text as inert code and copies the original text without Markdown interpretation", async () => {
  const text = "```\n<img src=x onerror=alert(1)>\n<script>literal</script>\n```";
  const write = vi.fn(async () => {}); vi.spyOn(navigator.clipboard, "writeText").mockImplementation(write);
  const dispatch = vi.fn(async () => response(model([{ type: "text", title: "Returned file content", text, truncated: false }])));
  await render(client(dispatch));
  expect(host.querySelector("pre code")?.textContent).toBe(text);
  expect(host.querySelector("script, img")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-ui-copy-code]")!.click());
  expect(write).toHaveBeenCalledWith(text);
  expect(dispatch.mock.calls).toHaveLength(1);
});
it("distinguishes an empty folder list, a directory and unavailable details without a technical fallback", async () => {
  await render(client(async () => response(model([{ type: "folders", entries: [], truncated: false }]))));
  expect(host.textContent).toBe("No folders have been added to this conversation.");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await render(client(async () => response(model([{ type: "folders", entries: [], truncated: true }]))));
  expect(host.textContent).toBe("Folder names are unavailable.");
  await render(client(async () => response(model([{ type: "folders", entries: [{ name: "<script>project</script>" }], truncated: true }]))));
  expect(host.textContent).toContain("<script>project</script>");
  expect(host.textContent).toContain("Additional folders are not shown.");
  expect(host.querySelector("script")).toBeNull();
  await render(client(async () => response(model([]))));
  expect(host.textContent).toBe("No additional details are available for this operation.");
  await render(client(async () => response(model([{ type: "notice", code: "details_unavailable" }]))));
  expect(host.textContent).toBe("Details for this operation are unavailable.");
});
it("explains a proven input rejection without blaming access and never promises no effects for other outcomes", async () => {
  await render(client(async () => response(model([{ type: "notice", code: "target_directory_invalid" }]))));
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not determine which directory to change. No files were changed by this call.");
  expect(host.textContent).not.toMatch(/rootId|grantId|authorized directory reference/);
  expect(host.querySelector("button")).toBeNull();
  for (const [code, value] of Object.entries(operationNotices)) if (!["target_directory_invalid", "directory_edit_required"].includes(code)) expect(value.message).not.toMatch(/No files were changed|safe to retry/);
  await render(client(async () => response(model([{ type: "notice", code: "recovery_required" }]))));
  expect(host.textContent).toBe("The result of this operation is uncertain. Review recovery before trying again.");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
it("ignores late results after collapse, permission changes and session replacement", async () => {
  const pending: ((result: ActionResult) => void)[] = [];
  const dispatch = vi.fn((_action: Parameters<Client["dispatchAction"]>[0]) => new Promise<ActionResult>(resolve => pending.push(resolve)));
  const value = client(dispatch);
  await render(value, false); expect(dispatch).not.toHaveBeenCalled();
  await render(value); expect(dispatch).toHaveBeenCalledTimes(1);
  await render(value, false);
  await act(async () => pending[0]!(response(model([{ type: "text", title: "Text", text: "STALE_COLLAPSE", truncated: false }]))));
  expect(host.textContent).not.toContain("STALE");
  await render(value); await render(value, true, "session", "revoked");
  await act(async () => pending[1]!(response(model([{ type: "text", title: "Text", text: "STALE_ACCESS", truncated: false }]))));
  expect(host.textContent).not.toContain("STALE");
  await render(value, true, "other");
  await act(async () => pending[2]!(response(model([{ type: "text", title: "Text", text: "STALE_SESSION", truncated: false }]))));
  expect(host.textContent).not.toContain("STALE");
  expect(dispatch.mock.calls[3]?.[0]).toEqual({ type: "read-operation-detail", input: { sessionId: "other", detailRef: "ref" } });
});
it("rejects a mismatched detail identity and retries only the read, never the original operation", async () => {
  const dispatch = vi.fn().mockResolvedValueOnce(response(model([], "other"))).mockResolvedValueOnce(response(model([{ type: "list", title: "Directory entries", entries: [], truncated: false }])));
  await render(client(dispatch));
  expect(host.querySelector('[data-ui-operation-detail="failed"]')).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Retry loading details"]')!.click());
  expect(host.textContent).toContain("Directory is empty");
  expect(dispatch.mock.calls.every(([action]) => action.type === "read-operation-detail")).toBe(true);
});
it("clears cached bodies when protected presentation disappears even if the folder snapshot is unchanged", async () => {
  const pending: ((result: ActionResult) => void)[] = [];
  const dispatch = vi.fn<Client["dispatchAction"]>()
    .mockResolvedValueOnce(response(model([{ type: "text", title: "Captured", text: "PREVIOUS_AUTHORIZED_BODY", truncated: false }])))
    .mockImplementationOnce(() => new Promise(resolve => pending.push(resolve)));
  const value = client(dispatch);
  const authorized = { ...tool, activityMessages: { ...tool.activityMessages!, details: [
    { label: { type: "message" as const, message: { code: "file_bytes" as const } }, value: { type: "number" as const, value: 24 } },
  ] } };
  const show = async (current: ConversationToolPart) => act(async () => root.render(
    <OperationDetailContext.Provider value={{ client: value, sessionId: "session", accessKey: "unchanged-folder-snapshot" }}>
      <ToolActivity tools={[current]} />
    </OperationDetailContext.Provider>,
  ));
  await show(authorized);
  const details = host.querySelector<HTMLElement>("[data-ui-disclosure]")!;
  await act(async () => { setDisclosureOpen(details, true);  });
  expect(host.textContent).toContain("PREVIOUS_AUTHORIZED_BODY");
  await show(tool);
  expect(host.querySelector("[data-ui-disclosure]")).toBe(details);
  expect(disclosureOpen(details)).toBe(true);
  expect(host.textContent).not.toContain("PREVIOUS_AUTHORIZED_BODY");
  expect(dispatch).toHaveBeenCalledTimes(2);
  await act(async () => pending[0]!({ ok: false, action: "read-operation-detail", message: "Details unavailable", snapshot: {} as Snapshot }));
  expect(host.querySelector('[data-ui-operation-detail="failed"]')).not.toBeNull();
  expect(host.textContent).not.toContain("PREVIOUS_AUTHORIZED_BODY");
  expect(dispatch.mock.calls.every(([action]) => action.type === "read-operation-detail")).toBe(true);
});
it("isolates a replacement client even when its Session and detail reference have the same names", async () => {
  await render(client(async () => response(model([{ type: "text", title: "Text", text: "FIRST_CONNECTION", truncated: false }]))));
  expect(host.textContent).toContain("FIRST_CONNECTION");
  let complete!: (result: ActionResult) => void;
  const next = client(() => new Promise(resolve => { complete = resolve; }));
  await render(next);
  expect(host.textContent).not.toContain("FIRST_CONNECTION");
  await act(async () => complete(response(model([{ type: "text", title: "Text", text: "SECOND_CONNECTION", truncated: false }]))));
  expect(host.textContent).toContain("SECOND_CONNECTION");
});
it("renders command exit status, honest truncation and historical diffs without mutation controls", async () => {
  const dispatch = vi.fn(async () => response(model([
    { type: "command", command: "tail -25 output.log", cwd: ".", output: "done", exitCode: 0, durationMs: 1200, truncated: true },
    { type: "changes", change: { status: "applied", totalFileCount: 2, files: [{ path: "note.txt", kind: "update", before: { text: "old", truncated: false }, after: { text: "new", truncated: true } }] } },
  ])));
  await render(client(dispatch));
  expect(host.textContent).toMatch(/tail -25 output.log/);
  expect(host.textContent).toMatch(/Exit 0.*1.2s.*Output truncated/);
  expect(host.querySelector('[data-ui-diff-file="note.txt"]')?.textContent).toMatch(/shortened.*old.*new/);
  expect(host.textContent).toContain("Additional files are not shown");
  expect(host.textContent).not.toMatch(/Undo|Apply changes|Approve/);
});
it("lazily loads only the visible open step and retains reader choices when a single becomes a group", async () => {
  const dispatch = vi.fn(async () => response(model([{ type: "text", title: "Text", text: "captured", truncated: false }]))), value = client(dispatch);
  const show = async (tools: readonly ConversationToolPart[], visible = true) => act(async () => root.render(<OperationDetailContext.Provider value={{ client: value, sessionId: "session", accessKey: "access" }}><ToolActivity tools={tools} visible={visible} /></OperationDetailContext.Provider>));
  await show([tool]); expect(dispatch).not.toHaveBeenCalled();
  await act(async () => { const details = host.querySelector<HTMLElement>("[data-ui-disclosure]")!; setDisclosureOpen(details, true);  });
  expect(dispatch).toHaveBeenCalledTimes(1);
  await show([tool, { ...tool, key: "second", detailRef: "second" }]);
  expect(disclosureOpen(host.querySelector('[data-ui-tool-key="tool"] [data-ui-disclosure]'))).toBe(true);
  expect(dispatch).toHaveBeenCalledTimes(1);
  await show([tool], false); expect(host.querySelector("[data-ui-operation-detail]")).toBeNull();
  await show([tool]); expect(dispatch).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("captured");
});

it("prefetches only after reader intent and opens the cached detail instantly", async () => {
  const dispatch = vi.fn(async () => response(model([{ type: "text", title: "Text", text: "prefetched", truncated: false }])));
  const value = client(dispatch);
  await render(value, false, "session", "access", true);
  expect(dispatch).toHaveBeenCalledTimes(1);
  await render(value);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[data-ui-operation-detail="ready"]')?.textContent).toContain("prefetched");
});
it("shares authorized image delivery with the viewer and releases it on unmount", async () => {
  const prepare = vi.fn(async () => ({ kind: "web.resource-delivery" as const, resourceId: "image", sha256: "a".repeat(64), resourceKind: "image" as const, mediaType: "image/png", sizeBytes: 10, purpose: "preview" as const, url: "/authorized.png", expiresAt: 100 }));
  const release = vi.fn(async () => {});
  const value: Client = { ...client(async () => response(model([{ type: "image", resourceId: "image", sha256: "a".repeat(64), label: "Captured image" }]))), prepareResourceDelivery: prepare, releaseResourceDelivery: release };
  await render(value);
  expect(prepare).toHaveBeenCalledWith({ sessionId: "session", resourceId: "image", sha256: "a".repeat(64), purpose: "preview" });
  expect(host.querySelector("button button")).toBeNull();
  await act(async () => host.querySelector("img")!.dispatchEvent(new Event("load")));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Enlarge Captured image"]')!.click());
  expect(host.querySelector("dialog")?.open).toBe(true);
  expect(prepare).toHaveBeenCalledTimes(1);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close image"]')!.click());
  expect(release).not.toHaveBeenCalled();
  await render(value, false); expect(release).toHaveBeenCalledTimes(1);
});

it("translates open read-only details without refetching, replacing the reader or releasing image authority", async () => {
  const dispatch = vi.fn(async () => response(model([
    { type: "text", title: "Captured title", text: "<script>原始 bytes</script>", truncated: true },
    { type: "command", command: "cat 文件.txt", cwd: ".", output: "RAW_OUTPUT", exitCode: 0, durationMs: 1200, truncated: false },
    { type: "changes", change: { status: "applied", totalFileCount: 1, files: [{ path: "文件.txt", kind: "create", after: { text: "UNCHANGED_SOURCE", truncated: false } }] } },
    { type: "folders", entries: [], truncated: false },
    { type: "image", resourceId: "image", sha256: "a".repeat(64), label: "original image" },
  ])));
  const prepare = vi.fn(async () => ({ kind: "web.resource-delivery" as const, resourceId: "image", sha256: "a".repeat(64), resourceKind: "image" as const, mediaType: "image/png", sizeBytes: 10, purpose: "preview" as const, url: "/authorized.png", expiresAt: 100 }));
  const release = vi.fn(async () => {}), write = vi.fn(async () => {});
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(write);
  const value = { ...client(dispatch), prepareResourceDelivery: prepare, releaseResourceDelivery: release };
  const show = async (locale: "en" | "zh-CN") => act(async () => root.render(<AppLanguageProvider locale={locale}><OperationDetailContext.Provider value={{ client: value, sessionId: "session", accessKey: "access" }}><ToolActivity tools={[tool]} /></OperationDetailContext.Provider></AppLanguageProvider>));
  await show("en");
  await act(async () => { const details = host.querySelector("[data-ui-disclosure]")!; setDisclosureOpen(details, true);  });
  await act(async () => host.querySelector("img")!.dispatchEvent(new Event("load")));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Enlarge original image"]')!.click());
  const detail = host.querySelector("[data-ui-disclosure]"), dialog = host.querySelector("dialog")!, image = dialog.querySelector("img"), code = host.querySelector("pre code");
  const close = dialog.querySelector<HTMLButtonElement>('[aria-label="Close image"]')!; close.focus();
  await show("zh-CN");
  expect(host.textContent).toContain("当前对话未添加文件夹。");
  expect(host.textContent).toContain("退出码 0"); expect(host.textContent).toContain("1.2秒");
  expect(host.querySelector("[data-ui-disclosure]")).toBe(detail); expect(disclosureOpen(detail)).toBe(true);
  expect(dialog.open).toBe(true); expect(dialog.querySelector("img")).toBe(image);
  expect(close.getAttribute("aria-label")).toBe("关闭图片"); expect(document.activeElement).toBe(close);
  expect(host.querySelector("pre code")).toBe(code); expect(code?.textContent).toBe("<script>原始 bytes</script>");
  expect(host.textContent).toContain("UNCHANGED_SOURCE"); expect(host.querySelector("script")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="复制返回文本"]')!.click());
  expect(write).toHaveBeenCalledWith("<script>原始 bytes</script>");
  expect(dispatch).toHaveBeenCalledTimes(1); expect(prepare).toHaveBeenCalledTimes(1); expect(release).not.toHaveBeenCalled();
  await show("en"); expect(dispatch).toHaveBeenCalledTimes(1); expect(prepare).toHaveBeenCalledTimes(1);
});

it("preserves every notice's exact bilingual meaning and severity without adding execution controls", async () => {
  for (const locale of ["en", "zh-CN"] as const) for (const code of Object.keys(operationNotices) as (keyof typeof operationNotices)[]) {
    const value = client(async () => response(model([{ type: "notice", code }])));
    await act(async () => root.render(<AppLanguageProvider locale={locale}><OperationDetailContext.Provider value={{ client: value, sessionId: "session", accessKey: "access" }}><OperationDetails tool={tool} active /></OperationDetailContext.Provider></AppLanguageProvider>));
    expect(host.textContent).toBe((locale === "en" ? en : zhCN).operations.notices[code]);
    expect(host.querySelector('[role="alert"]') !== null).toBe(operationNotices[code].tone === "error");
    expect(host.querySelector("button")).toBeNull();
    if (!["target_directory_invalid", "tool_input_invalid", "file_too_large", "directory_edit_required"].includes(code)) expect(host.textContent).not.toMatch(/未修改|未执行|No files were changed|Nothing was executed/);
  }
});
it("shows command identity while collapsed and gives rejected programs no empty output box", async () => {
  const command = { ...tool, name: "workspace_exec", state: "failed" as const,
    activityMessages: { summary: { code: "run_command" as const }, targets: ['sh -c "echo hello"'], detailBody: "operation" as const, details: [] }, presentation: undefined };
  const { presentation: _omitted, ...part } = command;
  const value = client(async () => response(model([{ type: "command", command: 'sh -c "echo hello"', cwd: ".", output: "", truncated: false }, { type: "notice", code: "program_not_allowed" }])));
  await act(async () => root.render(<OperationDetailContext.Provider value={{ client: value, sessionId: "session", accessKey: "access" }}><ToolActivity tools={[part]} /></OperationDetailContext.Provider>));
  expect(host.querySelector("[data-ui-disclosure-trigger]")?.textContent).toContain('sh -c "echo hello"');
  await act(async () => { const details = host.querySelector("[data-ui-disclosure]")!; setDisclosureOpen(details, true);  });
  expect(host.querySelectorAll("pre")).toHaveLength(1);
  expect(host.querySelectorAll("li li")).toHaveLength(0);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(en.operations.notices.program_not_allowed);
  expect(host.textContent).not.toContain(en.operations.noOutput);
});
it("separates captured stderr from stdout and labels failed write plans without claiming they were applied", async () => {
  await render(client(async () => response(model([
    { type: "command", command: "python3 write.py", cwd: ".", output: "wrote\nPermissionError", stdout: "wrote", stderr: "PermissionError", exitCode: 1, truncated: false },
    { type: "change_plan", totalFileCount: 1, files: [{ path: "描述.md", kind: "create", after: { text: "<script>literal</script>", truncated: false } }] },
  ]))));
  expect(host.querySelector('[aria-label="Standard output"]')?.textContent).toBe("wrote"); expect(host.querySelector('[aria-label="Standard error"]')?.textContent).toBe("PermissionError");
  expect(host.textContent).toContain("Proposed changes"); expect(host.textContent).not.toContain("Applied changes");
  expect(host.querySelector('[data-ui-diff-file="描述.md"]')?.textContent).toContain("<script>literal</script>");
  expect(host.querySelector("script")).toBeNull();
});
it("keeps cached details on ordinary folder snapshots and additions, but invalidates removals and permission changes", async () => {
  const dispatch = vi.fn(async () => response(model([{ type: "text", title: "Text", text: "captured", truncated: false }]))), value = client(dispatch);
  const folder = { grantId: "grant", access: "read" as const, name: "Downloads", displayPath: "/Downloads" };
  const envelope = (folders: typeof folder[], metadata = 1, permissions?: object) => ({ ok: true, value: { kind: "assistant.workspace-folders", available: true, canPick: true, folders, recent: [], permissions }, event: { sequence: metadata, at: metadata } }) as unknown as Snapshot["workspaceFolders"];
  function Probe({ folders }: { folders: Snapshot["workspaceFolders"] }) {
    const accessKey = useOperationAccessKey("session", folders);
    return <OperationDetailContext.Provider value={{ client: value, sessionId: "session", accessKey }}><OperationDetails tool={tool} active /></OperationDetailContext.Provider>;
  }
  const show = async (folders: Snapshot["workspaceFolders"]) => act(async () => root.render(<Probe folders={folders} />));
  await show(envelope([folder])); expect(dispatch).toHaveBeenCalledTimes(1);
  await show(envelope([folder], 2)); expect(dispatch).toHaveBeenCalledTimes(1);
  const added = { ...folder, grantId: "another" };
  await show(envelope([folder, added], 3)); expect(dispatch).toHaveBeenCalledTimes(1);
  await show(envelope([added], 4)); expect(dispatch).toHaveBeenCalledTimes(2);
  await show(envelope([added], 5, { revision: 2, preset: "read_only" })); expect(dispatch).toHaveBeenCalledTimes(3);
  await show({ ok: false } as Snapshot["workspaceFolders"]); expect(dispatch).toHaveBeenCalledTimes(4);
});
it("opens only the projected loopback preview through the client boundary", async () => {
  const open = vi.fn(async () => {});
  const preview = {
    type: "preview" as const,
    id: `wprev_${"a".repeat(64)}`,
    url: "http://127.0.0.1:4321/ready",
    expiresAt: Date.now() + 60_000
  };
  await render({
    ...client(async () => response(model([preview]))),
    openExternalUrl: open
  });
  expect(host.textContent).toContain("http://127.0.0.1:4321/ready");
  await act(async () => host.querySelector<HTMLButtonElement>("[data-ui-workspace-preview] button")!.click());
  expect(open).toHaveBeenCalledWith("http://127.0.0.1:4321/ready");
  expect(host.querySelector("iframe, a")).toBeNull();
});

it("renders snippet intent separately from full-file changes", async () => {
  await render(client(async () => response(model([
    { type: "text_edits", totalFileCount: 1, files: [{ path: "note.md", kind: "update", before: { text: "old", truncated: false }, after: { text: "<script>new</script>", truncated: false } }] },
    { type: "notice", code: "edit_ambiguous" }
  ]))));
  expect(host.textContent).toContain("Proposed snippet replacements");
  expect(host.textContent).toContain("matches more than once");
  expect(host.textContent).not.toContain("Applied changes");
  expect(host.querySelector("script")).toBeNull();
});

it("keeps a failed command compact without hiding exit evidence or changing copied command", async () => {
  const command = 'curl --max-time 25 "https://example.invalid/weather"';
  const write = vi.fn(async () => {}); vi.spyOn(navigator.clipboard, "writeText").mockImplementation(write);
  const detail = model([{ type: "command", command, cwd: "Workspace", output: "", stdout: "", stderr: "", exitCode: 28, durationMs: 25000, truncated: false }, { type: "notice", code: "command_failed" }]);
  const value = client(async () => response({ ...detail, blockMessages: [{ blockIndex: 0, code: "workspace_directory" }] }));
  await act(async () => root.render(<AppLanguageProvider locale="zh-CN"><OperationDetailContext.Provider value={{ client: value, sessionId: "session", accessKey: "access" }}><OperationDetails tool={tool} active /></OperationDetailContext.Provider></AppLanguageProvider>));
  expect(host.textContent).toContain(command);
  expect(host.textContent).toMatch(/退出码 28.*25.0秒/);
  expect(host.textContent).not.toMatch(/Workspace|工作区|未产生输出|请查看/);
  expect(host.querySelectorAll("pre")).toHaveLength(1);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="复制命令"]')!.click());
  expect(write).toHaveBeenCalledWith(command);
});
