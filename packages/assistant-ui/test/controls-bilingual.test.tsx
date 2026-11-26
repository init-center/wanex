import { chooseOption } from "./support/select.js";
import { assistantsEn, assistantsZhCN } from "../src/i18n/assistants.js";
import { memoriesEn, memoriesZhCN } from "../src/i18n/memories.js";
// @vitest-environment happy-dom
import { act, useState, type ReactNode, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createLocalization, type AppLocale } from "@wanex/assistant/localization";
import { MAX_CONVERSATION_ATTACHMENT_BYTES } from "@wanex/assistant/attachments";
import type { Snapshot, RecentSessionRow } from "../src/application/model.js";
import type { Client, PreparedResourceDelivery } from "../src/client/contracts.js";
import { controlsEn, controlsZhCN } from "../src/i18n/controls.js";
import { useAppTranslation } from "../src/i18n/provider.js";
import { placeholder, providerRunGateMessage } from "../src/ui/composer/model.js";
import { AttachmentTray, attachmentInputMessage, imagesDescribedByLabel } from "../src/ui/composer/controls.js";
import { useAttachmentUpload, attachmentUploadMessageText, type AttachmentUploadMessage } from "../src/ui/composer/use-attachment-upload.js";
import { ConversationQueue } from "../src/ui/composer/queue.js";
import { PermissionSelector } from "../src/ui/composer/permissions.js";
import { SessionRow } from "../src/ui/navigation/session-row.js";
import { Topbar } from "../src/ui/navigation/topbar.js";
import { TeamComposer } from "../src/ui/team/composer.js";
import { TeamContext } from "../src/ui/team/context.js";
import { PortalContainerProvider } from "../src/ui/primitives/portal.js";
import { TeamTimeline } from "../src/ui/team/timeline.js";
import { ResourceMediaPlayback } from "../src/ui/resources/media.js";
import { ResourceCard, formatResourceSize } from "../src/ui/resources/card.js";
import { humanState } from "../src/ui/shared/state-label.js";

let root: Root;
let container: HTMLDivElement;
const resources = { en: { controls: controlsEn, assistants: assistantsEn, memories: memoriesEn }, "zh-CN": { controls: controlsZhCN, assistants: assistantsZhCN, memories: memoriesZhCN } };
let instance = createLocalization("en", resources);
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  instance = createLocalization("en", resources);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function render(children: ReactNode, locale: AppLocale = "en") {
  await act(async () => {
    await instance.changeLanguage(locale);
    root.render(<I18nextProvider i18n={instance}>{children}</I18nextProvider>);
  });
}
async function switchLanguage(locale: AppLocale) {
  await act(async () => { await instance.changeLanguage(locale); });
}
function element<T extends Element = HTMLElement>(selector: string): T {
  const found = container.querySelector<T>(selector);
  if (found === null) throw new Error(`Missing ${selector}`);
  return found;
}
async function click(selector: string) {
  await act(async () => element<HTMLButtonElement>(selector).click());
}
async function edit(input: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function client(): Client {
  return { readSnapshot: vi.fn(async () => { throw new Error("Unexpected read"); }), dispatchAction: vi.fn(async () => { throw new Error("Unexpected dispatch"); }) };
}
function teamSnapshot(): Snapshot {
  return {
    team: {
      kind: "web.team", state: "ready", conversationId: "team_raw", conversations: [],
      page: {
        kind: "assistant.team-conversation-page",
    work: [], assistants: [{id: "asst_reviewer", revision: 1, name: "Reviewer", description: "", archived: false, updatedAt: 1}, {id: "asst_researcher", revision: 1, name: "Researcher", description: "", identity: "Find primary sources.", workingRules: "", access: "workspace", archived: false, updatedAt: 1}], observedAt: 1,
        conversation: { conversationId: "team_raw", title: "New conversation", mode: "coordinated", state: "open", activeAgentCount: 1, participantCount: 1, activeRound: false, createdAt: 1, updatedAt: 1, coordinatorParticipantId: "participant_raw" },
        participants: [{ assistant: {id: "asst_reviewer", revision: 1}, participantId: "participant_raw", kind: "agent", state: "active", displayName: "Reviewer <raw>", role: "Review code", createdAt: 1, updatedAt: 1 }],
        messages: [], rounds: [], deliveries: [],
      },
    },
    view: { title: "New conversation", settings: {profile: {activeModelEndpointId: "endpoint_team", endpoints: [{id: "endpoint_team", protocol: {id: "fake"}, model: {operations:["conversation"], inputModalities:["text"], outputModalities:["text"]}, credentialConfigured: false}]}}, providerRunGate: { activeEndpointId: "endpoint_team", canRun: true, state: "ready", status: "ready" }, recentSessions: [] },
  } as unknown as Snapshot;
}

it("keeps catalog keys, interpolation parameters and plural branches aligned", () => {
  function flatten(value: object, prefix = ""): Record<string, string> {
    return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return typeof entry === "string" ? [[path, entry]] : Object.entries(flatten(entry, path));
    }));
  }
  const en = flatten(controlsEn), zh = flatten(controlsZhCN);
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
  const parameters = (text: string) => [...text.matchAll(/{{\s*([^}]+)\s*}}/g)].map(match => match[1]!.trim()).sort();
  for (const key of Object.keys(en)) {
    expect(parameters(zh[key]!)).toEqual(parameters(en[key]!));
    expect(zh[key]!.trim()).not.toBe("");
    expect(zh[key]).not.toMatch(/<[^>]+>|\$t\(/);
  }
  for (const locale of ["en", "zh-CN"] as const) {
    const catalog = locale === "en" ? en : zh;
    for (const plural of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
      expect(catalog[`attachmentCount_${plural}`]).toBeDefined();
      expect(catalog[`activeAgents_${plural}`]).toBeDefined();
    }
  }
});

it("preserves English helper defaults and translates only known semantic IDs", () => {
  const t = createLocalization("zh-CN", resources).getFixedT("zh-CN", "controls");
  expect(placeholder("queue")).toBe("Add the next instruction...");
  expect(placeholder("submit")).toBe("Ask anything...");
  expect(placeholder("queue", t)).toBe("添加下一条指令...");
  expect(humanState("recovery_required")).toBe("Needs review");
  expect(humanState("recovery_required", t)).toBe("需要审查");
  expect(humanState("custom_state", t)).toBe("Custom state");
  expect(formatResourceSize(1024)).toBe("1.0 KB");
  expect(formatResourceSize(1048576, "zh-CN")).toBe("1.0 MB");
  expect(providerRunGateMessage({ canRun: false, status: "missing_required_credential" })).toBe("Host setup required");
  expect(providerRunGateMessage({ canRun: false, status: "missing_required_credential" }, t)).toBe("需要配置主机");
  const view = { conversationAttachmentMessage: "Raw Host message", conversationAttachmentMessageCode: "textOnly", conversationImagesDescribedBy: "another model" } as Snapshot["view"];
  expect(attachmentInputMessage(view, t)).toBe("当前服务商仅接受文本输入");
  expect(attachmentInputMessage({ ...view, conversationAttachmentMessageCode: undefined } as unknown as Snapshot["view"], t)).toBe("Raw Host message");
  expect(imagesDescribedByLabel(view, t)).toBe("another model");
  expect(imagesDescribedByLabel({ ...view, conversationImagesDescribedByMessage: "anotherModel" }, t)).toBe("另一个模型");
  for (const count of [0, 1, 2]) expect(t("attachmentCount", { count })).toBe(`${count} 个附件`);
});

it("localizes generated topbar titles but not identical user titles", async () => {
  const snapshot = teamSnapshot();
  const props = { streamAvailable: false, streamReconnecting: false, sessionsOpen: false, sidebarCollapsed: true, inactive: false, openSessions: vi.fn(), toggleSidebar: vi.fn(), reconnectStream: vi.fn() };
  await render(<Topbar {...props} snapshot={snapshot} />, "zh-CN");
  expect(element("h1").textContent).toBe("New conversation");
  expect(element('[data-ui-action="toggle-sidebar"]').getAttribute("aria-label")).toBe("显示侧栏");
  await render(<Topbar {...props} snapshot={{ ...snapshot, view: { ...snapshot.view, titleMessage: "newConversation" } }} />, "zh-CN");
  expect(element("h1").textContent).toBe("新对话");
  await click('[data-ui-action="reconnect-live-updates"]');
  expect(props.reconnectStream).toHaveBeenCalledOnce();
});

it("keeps session rename drafts and focus while changing accessible names", async () => {
  const dispatch = vi.fn(async () => true);
  const session: RecentSessionRow = { sessionId: "session_raw", label: "New conversation", kind: "assistant", status: "active", revision: 7, createdAt: 1, updatedAt: 1, selected: true, archived: false };
  await render(<SessionRow session={session} dispatch={dispatch} pendingActionTypes={new Set()} menuOpen={false} editing setMenuOpen={() => undefined} />);
  const input = element<HTMLInputElement>("input");
  await edit(input, "Edited user title"); input.focus();
  await switchLanguage("zh-CN");
  expect(element("input")).toBe(input);
  expect(input.value).toBe("Edited user title");
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute("aria-label")).toBe("重命名 New conversation");
  expect(dispatch).not.toHaveBeenCalled();
  await click('button[type="submit"]');
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "rename-session", input: { sessionId: "session_raw", title: "Edited user title", expectedRevision: 7 } });
});

it("shows a read-only assistant limit without mutating the session grant", async () => {
  const dispatch = vi.fn(async () => true);
  const snapshot = { conversation: { sessionId: "session_raw" }, view: { workspaceFolders: {
    available: true, folders: [], recent: [],
    permissions: { hostId: "local", revision: 1, preset: "workspace_edit", allowedPresets: ["read_only", "workspace_edit", "full_access"], execution: { commands: { available: true } } },
  } } } as unknown as Snapshot;
  await render(<PermissionSelector snapshot={snapshot} busy={false} dispatch={dispatch} readOnly />);
  expect(element("[data-ui-permission-selector]").getAttribute("data-ui-permission-selector")).toBe("read_only");
  await click("[data-ui-permission-selector]");
  expect(document.querySelector<HTMLButtonElement>('[data-ui-permission-mode="workspace_edit"] button')?.disabled).toBe(true);
  expect(document.querySelector<HTMLButtonElement>('[data-ui-permission-mode="full_access"] button')?.disabled).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-permission-mode="read_only"] button')!.click());
  expect(dispatch).not.toHaveBeenCalled();
  expect(snapshot.view.workspaceFolders.permissions?.preset).toBe("workspace_edit");
});

it("keeps raw folder authority and names in Chinese controls", async () => {
  const dispatch = vi.fn(async () => true);
  const snapshot = { conversation: { sessionId: "session_raw" }, view: { workspaceFolders: {
    available: true, canPick: true, folders: [{ grantId: "grant_raw", name: "Read only", displayPath: "/Users/person/中文/Read only", access: "read" }], recent: [],
    permissions: {
      hostId: "local", revision: 1, preset: "workspace_edit", network: "selected_routes",
      allowedPresets: ["read_only", "workspace_edit"], reviewer: "user", enforcement: "library_guard",
      execution: {
        fileSystem: { mode: "workspace_write", scope: "authorized_roots", enforcement: "library_guard" },
        commands: { available: false, mode: "unavailable", scope: "selected_root", programPolicy: "unavailable", enforcement: "none" },
        network: { approval: "selected_routes", commandAccess: "denied" },
        approval: { reviewer: "user", outOfScope: "ask" },
      },
    },
  } } } as unknown as Snapshot;
  await render(<PermissionSelector snapshot={snapshot} busy={false} dispatch={dispatch} />, "zh-CN");
  await act(async () => document.querySelector<HTMLElement>("[data-ui-permission-selector]")!.click());
  expect(document.body.textContent).toContain("Read only");
  expect(document.querySelector("[data-ui-folder-path]")?.textContent).toBe("/Users/person/中文/Read only");
  expect(document.body.textContent).toContain("只读");
  await chooseOption(document.querySelector<HTMLButtonElement>('[data-ui-select="folder-access-grant_raw"]')!, "read_write");
  expect(document.querySelector("[data-ui-permission-folders-menu]")).not.toBeNull();
  expect(dispatch).toHaveBeenCalledWith({ type: "set-workspace-folder-access", input: { sessionId: "session_raw", grantId: "grant_raw", access: "read_write", idempotencyKey: expect.stringMatching(/^folder-access:/) } });
  await act(async () => document.querySelector<HTMLElement>('[data-ui-folder-remove="grant_raw"]')!.click());
  expect(dispatch).toHaveBeenCalledWith({ type: "revoke-workspace-folder", input: { sessionId: "session_raw", grantId: "grant_raw", idempotencyKey: expect.stringMatching(/^folder-remove:/) } });
});

it("localizes attachment defaults without changing resource IDs or user filenames", async () => {
  const attachment = { kind: "assistant.attachment" as const, resourceId: "attachment_raw", resourceKind: "file" as const, previewKind: "none" as const, state: "available" as const, sizeBytes: 2048, sha256: "a".repeat(64), addedAt: 1 };
  const snapshot = { conversation: { sessionId: "session_raw" }, view: { conversationAttachments: [attachment] } } as unknown as Snapshot;
  const dispatch = vi.fn(async () => true);
  const target = client();
  await render(<AttachmentTray snapshot={snapshot} busy={false} client={target} dispatch={dispatch} />, "zh-CN");
  expect(element("strong").textContent).toBe("文件");
  expect(element("li").getAttribute("data-ui-attachment")).toBe("attachment_raw");
  await render(<AttachmentTray snapshot={{ ...snapshot, view: { ...snapshot.view, conversationAttachments: [{ ...snapshot.view.conversationAttachments[0]!, label: "File notes.txt" }] } }} busy={false} client={target} dispatch={dispatch} />, "zh-CN");
  expect(element("strong").textContent).toBe("File notes.txt");
  await click('[data-ui-action="remove-conversation-attachment"]');
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "remove-conversation-attachment", input: { sessionId: "session_raw", resourceId: "attachment_raw" } });
});

it("admits one queue edit per activation batch and retains a rejected draft safely", async () => {
  const items = [{ sessionId: "session_raw", operationId: "queue_raw", revision: 3, text: "User prompt", attachmentCount: 0, mutable: true, canSteer: true }] as unknown as Parameters<typeof ConversationQueue>[0]["items"];
  let finish!: (ok: boolean) => void;
  const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  await render(<ConversationQueue items={items} operationId="active_raw" dispatch={dispatch}/>);
  await click('[data-ui-action="edit-queued-message"]');
  const editor = element<HTMLTextAreaElement>("textarea");
  expect(document.activeElement).toBe(editor);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(editor, "Retained queue draft"); editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const save = element<HTMLButtonElement>('[data-ui-action="save-queued-message"]');
  await act(async () => { save.click(); save.click(); });
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "mutate-queued-message", input: { sessionId: "session_raw", itemId: "queue_raw", expectedRevision: 3, action: "edit", text: "Retained queue draft" } });
  expect(editor.disabled).toBe(true);
  await act(async () => finish(false));
  expect(editor.value).toBe("Retained queue draft"); expect(editor.disabled).toBe(false);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm the queue update");
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it("catches queue transport failures without leaking errors or discarding the editor", async () => {
  const items = [{ sessionId: "session_raw", operationId: "queue_raw", revision: 3, text: "User prompt", attachmentCount: 0, mutable: true, canSteer: true }] as unknown as Parameters<typeof ConversationQueue>[0]["items"];
  const dispatch = vi.fn(async () => { throw new Error("PRIVATE_QUEUE_TRANSPORT"); });
  await render(<ConversationQueue items={items} operationId="active_raw" dispatch={dispatch}/>);
  await click('[data-ui-action="edit-queued-message"]');
  await click('[data-ui-action="save-queued-message"]');
  expect(element<HTMLTextAreaElement>("textarea").value).toBe("User prompt");
  expect(document.body.textContent).toContain("Could not confirm the queue update");
  expect(document.body.textContent).not.toContain("PRIVATE_QUEUE_TRANSPORT");
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it("moves focus after a queued row disappears without reclaiming an outside editor", async () => {
  const first = { sessionId: "session_raw", operationId: "first", revision: 1, text: "First", attachmentCount: 0, mutable: true, canSteer: true } as Parameters<typeof ConversationQueue>[0]["items"][number];
  const second = { ...first, operationId: "second", text: "Second" };
  const dispatch = vi.fn(async () => true);
  const view = (items: readonly typeof first[]) => <div data-ui-composer-dock><ConversationQueue items={items} dispatch={dispatch}/><form data-ui-composer><textarea aria-label="Draft"/></form></div>;
  await render(view([first, second]));
  element<HTMLButtonElement>('[data-ui-queued-message="first"] [data-ui-action="delete-queued-message"]').focus();
  await render(view([second]));
  expect(document.activeElement).toBe(element('[data-ui-queued-message="second"] [data-ui-action="delete-queued-message"]'));
  const draft = element<HTMLTextAreaElement>('textarea[aria-label="Draft"]');
  draft.focus();
  await render(view([]));
  expect(document.activeElement).toBe(draft);
  await render(view([first]));
  element<HTMLButtonElement>('[data-ui-action="delete-queued-message"]').focus();
  await render(view([]));
  expect(document.activeElement).toBe(draft);
  expect(dispatch).not.toHaveBeenCalled();
});

it("retains queue edit state and revision without mutations on a language switch", async () => {
  const dispatch = vi.fn(async () => true);
  const items = [{ sessionId: "session_raw", operationId: "queue_raw", revision: 3, text: "User prompt", attachmentCount: 2, mutable: true, canSteer: true }] as unknown as Parameters<typeof ConversationQueue>[0]["items"];
  await render(<ConversationQueue items={items} operationId="operation_raw" dispatch={dispatch} />);
  expect(container.textContent).toContain("2 attachments");
  await click('[data-ui-action="edit-queued-message"]');
  const input = element<HTMLTextAreaElement>("textarea");
  await edit(input, "User edited prompt"); input.focus();
  await switchLanguage("zh-CN");
  expect(element("textarea")).toBe(input);
  expect(input.value).toBe("User edited prompt");
  expect(document.activeElement).toBe(input);
  expect(container.textContent).toContain("2 个附件");
  expect(dispatch).not.toHaveBeenCalled();
  await click('[data-ui-action="save-queued-message"]');
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "mutate-queued-message", input: { sessionId: "session_raw", itemId: "queue_raw", expectedRevision: 3, action: "edit", text: "User edited prompt" } });
});

it("retains group drafts and retry idempotency through language changes", async () => {
  const dispatch = vi.fn(async () => undefined);
  await render(<TeamComposer onOpenModels={() => {}} drafts={new Map()} snapshot={teamSnapshot()} dispatch={dispatch} />);
  const input = element<HTMLTextAreaElement>("textarea");
  await edit(input, "User message unchanged");
  await click('button[type="submit"]');
  await switchLanguage("zh-CN");
  expect(element("textarea")).toBe(input);
  expect(input.value).toBe("User message unchanged");
  expect(input.placeholder).toBe("给协调者发消息，输入 @ 可指定成员");
  expect(container.textContent).toContain("Reviewer <raw>");
  expect(dispatch).toHaveBeenCalledTimes(1);
  await click('button[type="submit"]');
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch.mock.calls[1]).toEqual(dispatch.mock.calls[0]);
});

it("opens model setup without losing the group draft and hides setup behind higher-priority round feedback", async () => {
  const original = teamSnapshot();
  const missing = {...original, view: {...original.view, settings: {...original.view.settings, profile: {...original.view.settings.profile, activeModelEndpointId: undefined}}}} as unknown as Snapshot;
  const open = vi.fn(), dispatch = vi.fn(async () => undefined), drafts = new Map();
  await render(<TeamComposer onOpenModels={open} drafts={drafts} snapshot={missing} dispatch={dispatch} />);
  await edit(element<HTMLTextAreaElement>("textarea"), "Keep this group question");
  await click('[data-ui-team-composer-dock] > div button');
  expect(open).toHaveBeenCalledOnce();
  expect(element<HTMLTextAreaElement>("textarea").value).toBe("Keep this group question");
  expect(dispatch).not.toHaveBeenCalled();
  await switchLanguage("zh-CN");
  expect(container.textContent).toContain("连接模型");
  expect(element<HTMLTextAreaElement>("textarea").value).toBe("Keep this group question");
  const running = {...missing, team: {...missing.team, page: {...missing.team.page!, conversation: {...missing.team.page!.conversation, activeRound: true}}}} as Snapshot;
  await render(<TeamComposer onOpenModels={open} drafts={drafts} snapshot={running} dispatch={dispatch} />);
  expect(container.querySelector('[data-ui-team-composer-dock] > div button')).toBeNull();
  expect(element<HTMLTextAreaElement>("textarea").value).toBe("Keep this group question");
});

it("rerenders a stored coordinator conflict key without another dispatch", async () => {
  const source = teamSnapshot();
  const snapshot = { ...source, team: { ...source.team, page: { ...source.team.page!, conversation: { ...source.team.page!.conversation, coordinatorParticipantId: undefined } } } } as unknown as Snapshot;
  const dispatch = vi.fn(async () => false);
  await render(<PortalContainerProvider value={container}><TeamContext dispatchResult={async () => undefined} snapshot={snapshot} dispatch={dispatch} pendingActionTypes={new Set()} onClose={() => undefined} /></PortalContainerProvider>);
  const assignment = element<HTMLButtonElement>('[data-ui-assign-coordinator]');
  assignment.focus();
  await switchLanguage("zh-CN");
  expect(element('[data-ui-assign-coordinator]')).toBe(assignment);
  expect(assignment.textContent).toBe("设为协调者");
  expect(document.activeElement).toBe(assignment);
  expect(dispatch).not.toHaveBeenCalled();
  await switchLanguage("en");
  await act(async () => assignment.click());
  expect(element('[role="alert"]').textContent).toContain(controlsEn.coordinatorChanged);
  await switchLanguage("zh-CN");
  expect(element('[role="alert"]').textContent).toContain(controlsZhCN.coordinatorChanged);
  expect(container.querySelector('[data-ui-select="agentSessionId"]')).toBeNull();
  expect(container.textContent).toContain("Review code");
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "set-team-coordinator", input: { conversationId: "team_raw", expectedCoordinatorParticipantId: null, coordinatorParticipantId: "participant_raw" } });
});

it("retains group history error state and timeline identity when changing language", async () => {
  const source = teamSnapshot();
  const snapshot = { ...source, team: { ...source.team, page: { ...source.team.page!, nextCursor: "cursor_raw" } } };
  const target = client();
  const dispatch = vi.fn(async () => false);
  await render(<TeamTimeline onSnapshot={() => {}} onError={() => {}} snapshot={snapshot} dispatch={dispatch} client={target} />);
  const timeline = element('[data-ui-team-timeline]');
  await click('[data-ui-team-history-loader] button');
  expect(element('[role="alert"]').textContent).toBe("Earlier group messages could not be loaded");
  await switchLanguage("zh-CN");
  expect(element('[data-ui-team-timeline]')).toBe(timeline);
  expect(timeline.getAttribute("aria-label")).toBe("群组消息");
  expect(element('[role="alert"]').textContent).toBe("无法加载更早的群组消息");
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "load-earlier-team-history", input: { conversationId: "team_raw", cursor: "cursor_raw", limit: 50 } });
  expect(target.readSnapshot).not.toHaveBeenCalled();
});

it("retains media delivery identity, position and paused intent through a language switch", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const prepare = vi.fn(async (): Promise<PreparedResourceDelivery> => ({ kind: "web.resource-delivery", url: "/resource-delivery?token=raw", resourceId: "resource_raw", sha256: "a".repeat(64), resourceKind: "audio", mediaType: "audio/wav", purpose: "media", sessionId: "session_raw", sizeBytes: 1, expiresAt: Date.now() + 60000 }));
  const target = { ...client(), prepareResourceDelivery: prepare, releaseResourceDelivery: vi.fn(async () => undefined) };
  await render(<ResourceMediaPlayback client={target} resourceId="resource_raw" sha256={"a".repeat(64)} kind="audio" label="Play raw.wav" sessionId="session_raw" />);
  await click("button");
  const audio = element<HTMLAudioElement>("audio");
  await act(async () => audio.dispatchEvent(new Event("loadedmetadata")));
  audio.currentTime = 23;
  await act(async () => audio.dispatchEvent(new Event("pause")));
  await switchLanguage("zh-CN");
  expect(element("audio")).toBe(audio);
  expect(audio.currentTime).toBe(23);
  expect(audio.getAttribute("aria-label")).toBe("Play raw.wav");
  expect(prepare).toHaveBeenCalledOnce();
  expect(target.releaseResourceDelivery).not.toHaveBeenCalled();
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
});

it("localizes resource defaults without translating an explicit filename", async () => {
  const resource = { resourceId: "file_raw", sha256: "a".repeat(64), kind: "file" as const, sizeBytes: 2048 };
  const target = client();
  await render(<ResourceCard client={target} resource={resource} />, "zh-CN");
  expect(element("strong").textContent).toBe("文件");
  expect(container.textContent).toContain("无预览");
  await render(<ResourceCard client={target} resource={resource} label="File README.md" />, "zh-CN");
  expect(element("strong").textContent).toBe("File README.md");
  expect(target.readSnapshot).not.toHaveBeenCalled();
});

it("keeps typed upload errors reactive and rejects oversized files before read or Host I/O", async () => {
  const upload = vi.fn<NonNullable<Client["uploadAttachment"]>>();
  const target = { ...client(), uploadAttachment: upload };
  const legacy = vi.fn();
  let handle: ReturnType<typeof useAttachmentUpload>;
  function Upload() {
    const { t } = useAppTranslation("controls");
    const [error, setError] = useState<AttachmentUploadMessage>();
    handle = useAttachmentUpload({ client: target, sessionId: "session_raw", canUpload: true, unavailableMessage: "Raw unavailable", beginRequest: () => 1, onSnapshot: vi.fn(), onError: legacy, onErrorMessage: setError });
    return <output>{error === undefined ? null : attachmentUploadMessageText(error, t)}</output>;
  }
  await render(<Upload />);
  const file = new File(["raw"], "User name.txt");
  Object.defineProperty(file, "size", { value: MAX_CONVERSATION_ATTACHMENT_BYTES + 1 });
  const read = vi.spyOn(file, "arrayBuffer");
  await act(async () => handle!.uploadFiles([file]));
  expect(legacy).toHaveBeenLastCalledWith(`Attachment exceeds ${MAX_CONVERSATION_ATTACHMENT_BYTES} bytes`);
  await switchLanguage("zh-CN");
  expect(container.textContent).toBe(`附件超过 ${MAX_CONVERSATION_ATTACHMENT_BYTES} 字节`);
  expect(read).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
});

it("invites a saved assistant without private chats and preserves failed admission across locale changes", async () => {
  const snapshot = teamSnapshot();
  const dispatch = vi.fn(async () => false);
  await render(<TeamContext dispatchResult={async () => undefined} snapshot={snapshot} dispatch={dispatch} pendingActionTypes={new Set()} onClose={() => undefined}/>);
  expect(container.querySelector('[data-ui-select="agentSessionId"]')).toBeNull();
  await click('[data-ui-add-team-member]');
  await chooseOption(element('[data-ui-team-member-form] [role="combobox"]'), "asst_researcher");
  await click('[data-ui-team-member-form] button[type="submit"]');
  expect(dispatch).toHaveBeenCalledWith({type: "add-team-participant", input: {conversationId: "team_raw", assistantId: "asst_researcher", expectedRevision: 1, idempotencyKey: expect.any(String)}});
  await switchLanguage("zh-CN");
  expect(element('[data-ui-team-member-form] [role="combobox"]').textContent).toContain("Researcher");
  expect(container.textContent).toContain("新成员可以读取本群公开历史");
  await click('[data-ui-team-member-form] button[type="submit"]');
  expect(dispatch.mock.calls[1]).toEqual(dispatch.mock.calls[0]);
});

it("opens the shared group sources entry and exposes the three bounded scopes", async () => {
  const dispatch = vi.fn(async (action: Parameters<Client["dispatchAction"]>[0]) => {
    if (action.type === "read-group-folders") {
      return {
        ok: true,
        action: action.type,
        output: {
          kind: "web.group-folders" as const,
          result: {
            kind: "assistant.group-folders" as const,
            canPick: false,
            folders: [],
            link: {
              revision: null,
              folder: { id: `prj_${"a".repeat(64)}`, name: "Workspace", displayPath: "/tmp/workspace" },
            },
          },
        },
      } as never;
    }
    return true as never;
  });
  const closed = vi.fn();
  await render(
    <TeamContext
      snapshot={teamSnapshot()}
      dispatchResult={dispatch}
      dispatch={dispatch}
      pendingActionTypes={new Set()}
      onClose={closed}
    />,
  );
  await click('[data-ui-action="open-team-sources"]');
  expect(document.querySelector('[role="tablist"]')).not.toBeNull();
  expect(document.body.textContent).toContain("Sources");
  expect(document.querySelector('[role="tab"][id$="-tab-group"]')?.textContent).toBe("Memory");
  expect(document.body.textContent).toContain("Folder knowledge");
  await vi.waitFor(() =>
    expect(document.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="false"]:last-child')?.disabled).toBe(false),
  );
  await act(async () => document.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="false"]')?.click());
  expect(document.querySelector('[role="tab"][id$="-tab-group"]')?.textContent).toBe("Memory");
});

it("renders the group context as a modal panel on narrow layouts", async () => {
  const onKeyDown = vi.fn();
  const panelRef = { current: null } as RefObject<HTMLElement | null>;
  await render(
    <TeamContext
      snapshot={teamSnapshot()}
      dispatchResult={async () => undefined}
      dispatch={vi.fn(async () => true)}
      pendingActionTypes={new Set()}
      onClose={vi.fn()}
      panelRef={panelRef}
      mobile
      onKeyDown={onKeyDown}
    />,
  );
  const panel = element<HTMLElement>('[data-ui-team-context]');
  expect(panel.getAttribute("role")).toBe("dialog");
  expect(panel.getAttribute("aria-modal")).toBe("true");
  await act(async () => panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(onKeyDown).toHaveBeenCalledOnce();
});

it("keeps group drafts through group changes and ordinary chat unmounts", async () => {
  const drafts = new Map<string, {readonly text: string}>();
  const snapshot = teamSnapshot(); const dispatch = vi.fn(async () => undefined);
  await render(<TeamComposer onOpenModels={() => {}} key="first" drafts={drafts} snapshot={snapshot} dispatch={dispatch}/>);
  await edit(element<HTMLTextAreaElement>('textarea'), "Keep this group draft");
  await render(<div>Another conversation</div>);
  await render(<TeamComposer onOpenModels={() => {}} key="first" drafts={drafts} snapshot={snapshot} dispatch={dispatch}/>);
  expect(element<HTMLTextAreaElement>('textarea').value).toBe("Keep this group draft");
  expect(dispatch).not.toHaveBeenCalled();
});

it("retains an uncertain group submission identity across unmounts", async () => {
  const drafts = new Map<string, {readonly text: string}>();
  const snapshot = teamSnapshot(); const dispatch = vi.fn(async () => undefined);
  await render(<TeamComposer onOpenModels={() => {}} drafts={drafts} snapshot={snapshot} dispatch={dispatch}/>);
  await edit(element<HTMLTextAreaElement>("textarea"), "Retry this exact task");
  await click('button[type="submit"]');
  await render(<div>Another conversation</div>);
  await render(<TeamComposer onOpenModels={() => {}} drafts={drafts} snapshot={snapshot} dispatch={dispatch}/>);
  await click('button[type="submit"]');
  expect(dispatch.mock.calls[1]).toEqual(dispatch.mock.calls[0]);
});


it("explains exhausted member choices and offers assistant management without mutating the group", async () => {
  const original = teamSnapshot();
  const snapshot = {...original, team: {...original.team, page: {...original.team.page!, assistants: original.team.page!.assistants.slice(0, 1)}}} as Snapshot;
  const dispatch = vi.fn(async () => true), manage = vi.fn();
  await render(<TeamContext snapshot={snapshot} dispatch={dispatch} dispatchResult={async () => undefined} pendingActionTypes={new Set()} onClose={() => {}} onOpenAssistants={manage} />);
  expect(element('[data-ui-add-team-member]').getAttribute("aria-expanded")).toBe("false");
  await click('[data-ui-add-team-member]');
  expect(container.textContent).toContain("All available assistants are already in this group.");
  expect(container.querySelector('[data-ui-team-member-form] [role="combobox"]')).toBeNull();
  expect(container.querySelector('[data-ui-team-member-form] button[type="submit"]')).toBeNull();
  await click('[data-ui-manage-assistants]');
  expect(manage).toHaveBeenCalledOnce();
  expect(dispatch).not.toHaveBeenCalled();
  await click('[data-ui-cancel-member]');
  expect(document.activeElement).toBe(element('[data-ui-add-team-member]'));
});

it("preserves the member draft and admission identity when its form is collapsed and reopened", async () => {
  const dispatch = vi.fn(async () => false);
  await render(<TeamContext snapshot={teamSnapshot()} dispatch={dispatch} dispatchResult={async () => undefined} pendingActionTypes={new Set()} onClose={() => {}} />);
  await click('[data-ui-add-team-member]');
  await chooseOption(element('[data-ui-team-member-form] [role="combobox"]'), "asst_researcher");
  await click('[data-ui-team-member-form] button[type="submit"]');
  await click('[data-ui-cancel-member]');
  await click('[data-ui-add-team-member]');
  expect(element('[data-ui-team-member-form] [role="combobox"]').textContent).toContain("Researcher");
  await click('[data-ui-team-member-form] button[type="submit"]');
  expect(dispatch.mock.calls[1]).toEqual(dispatch.mock.calls[0]);
});
