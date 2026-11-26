import "../../../../packages/assistant-ui/src/assets/styles.css";
import "../../src/renderer/styles.css";
import { useState } from "react";
import type { DesktopServerProfile, SaveDesktopServerProfileInput } from "../../src/server/profile.js";
import type { ServerProfileClient } from "../../src/renderer/server/client.js";
import { mountClient } from "../../../../packages/assistant-ui/src/client/mount.js";
import type { Client, ClientEvent, AttachmentUploadResult, McpSettingsClient, ProviderConnectionMutationResult, ProviderModelList, ModelCatalogReadResult, ModelCatalogRefreshResult } from "../../../../packages/assistant-ui/src/client/contracts.js";
import type { ActionResult, Snapshot } from "../../../../packages/assistant-ui/src/application/model.js";
import { readWorkbenchTools } from "../../src/renderer/workbench/view.js";
import { ConnectionsSection } from "../../src/renderer/server/connections.js";
import { AssistantLocationControl } from "../../src/renderer/product.js";
import { DesktopLanguageProvider } from "../../src/renderer/i18n.js";
const response = await fetch("/fixture.json");
let snapshot = await response.json() as Snapshot;
const resources = await (await fetch("/resources.json")).json();
const actions: unknown[] = [];
const listeners = new Set<(event: ClientEvent) => void>();
const actionResponses = new Map<string, (ActionResult & { readonly hold?: boolean })[]>();
const actionReleases = new Map<string, () => void>();
// Acceptance Client only: exercise the same subscription path as production snapshot refreshes.
Object.assign(window, { __lunarActions: actions, __lunarPublishSnapshot: (next: Snapshot) => {
  snapshot = next;
  for (const listener of listeners) listener({ kind: "snapshot-invalidated" });
}, __lunarPublishEvent: (event: ClientEvent) => { for (const listener of listeners) listener(event); },
__lunarRespondActions: (action: string, responses: (ActionResult & { readonly hold?: boolean })[]) => actionResponses.set(action, responses),
__lunarReleaseAction: (action: string) => actionReleases.get(action)?.() });
const assistants = await (await fetch("/assistants.json")).json();
const unsupported = async (): Promise<never> => { throw new Error("This fixture does not admit mutations"); };
type ProviderResponse = { readonly ok: boolean; readonly result?: unknown; readonly message?: string; readonly hold?: boolean };
const providerResponses = new Map<string, ProviderResponse[]>();
const providerReleases = new Map<string, () => void>();
const providerCalls: { method: string; request: unknown }[] = [];
Object.assign(window, {
  __lunarProviderCalls: providerCalls,
  __lunarRespondProviders: (method: string, responses: ProviderResponse[]) => providerResponses.set(method, responses),
  __lunarReleaseProvider: (method: string) => providerReleases.get(method)?.(),
});
async function mutateProvider(method: "remove" | "configure", request: unknown): Promise<ProviderConnectionMutationResult> {
  return providerResult(method, request, unsupported);
}
async function providerResult<T>(method: string, request: unknown, fallback: () => Promise<T>): Promise<T> {
  providerCalls.push({ method, request });
  const response = providerResponses.get(method)?.shift();
  if (!response) return fallback();
  if (response.hold) await new Promise<void>(resolve => providerReleases.set(method, () => { providerReleases.delete(method); resolve(); }));
  if (!response.ok) throw new Error(response.message ?? "Controlled failure");
  return response.result === undefined ? unsupported() : response.result as T;
}
const skillRows = ["PDF 处理", "表格分析", "周报模板"].map((name, index) => ({ id: `skill-${index}`, name, description: ["读取、合并、拆分和填写 PDF", "清洗表格数据并计算", "按团队格式整理进展"][index]!, scope: "personal" as const, path: `/fixture/skills/${index}/SKILL.md`, revision: 1, enabled: index !== 2 }));
const skillResponses = new Map<string, ProviderResponse[]>(), skillReleases = new Map<string, () => void>();
const skillCalls: { method: string; request: unknown }[] = [];
Object.assign(window, { __lunarSkillCalls: skillCalls,
  __lunarRespondSkills: (method: string, responses: ProviderResponse[]) => skillResponses.set(method, responses),
  __lunarReleaseSkill: (method: string) => skillReleases.get(method)?.() });
async function skillResult<T>(method: string, request: unknown, fallback?: T): Promise<T> {
  skillCalls.push({ method, request });
  const result = skillResponses.get(method)?.shift();
  if (!result) return fallback === undefined ? unsupported() : fallback;
  if (result.hold) await new Promise<void>(resolve => skillReleases.set(method, () => { skillReleases.delete(method); resolve(); }));
  if (!result.ok) throw new Error(result.message ?? "Controlled failure");
  return result.result as T;
}
const skillLibrary: NonNullable<Client["skillLibrary"]> = {
  list: input => skillResult("list", input, { skills: skillRows, folders: [] }),
  detail: input => skillResult("detail", input, { ...skillRows.find(row => row.id === input.id)!, instructions: "按工作需要读取文件并整理结果", files: ["SKILL.md"] }),
  preview: input => skillResult("preview", input), import: input => skillResult("import", input), remove: input => skillResult("remove", input), setEnabled: input => skillResult("setEnabled", input),
};
const servers = { kind: "assistant-host.mcp-servers" as const, servers: [
  { serverId: "search", label: "网页搜索", enabled: true, transport: "streamable_http" as const, configurationState: "valid" as const, runtimeState: "ready" as const, toolCount: 12, revision: 1 },
  { serverId: "code", label: "代码托管", enabled: true, transport: "stdio" as const, configurationState: "valid" as const, runtimeState: "failed" as const, runtimeFailure: "connection_timeout" as const, toolCount: 0, revision: 1 },
] };
type McpResponse = { readonly ok: boolean; readonly result?: unknown; readonly message?: string; readonly hold?: boolean };
const mcpResponses = new Map<string, McpResponse[]>(), mcpReleases = new Map<string, () => void>();
const mcpCalls: { method: string; request: unknown }[] = [];
Object.assign(window, { __lunarMcpCalls: mcpCalls,
  __lunarRespondMcp: (method: string, responses: McpResponse[]) => mcpResponses.set(method, responses),
  __lunarReleaseMcp: (method: string) => mcpReleases.get(method)?.() });
async function mcpResult<T>(method: string, request: unknown, fallback?: T): Promise<T> {
  mcpCalls.push({ method, request });
  const result = mcpResponses.get(method)?.shift();
  if (!result) return fallback === undefined ? unsupported() : fallback;
  if (result.hold) await new Promise<void>(resolve => mcpReleases.set(method, () => { mcpReleases.delete(method); resolve(); }));
  if (!result.ok) throw new Error(result.message ?? "Controlled failure");
  return result.result as T;
}
const mcpClient: McpSettingsClient = {
  listServers: () => mcpResult("listServers", undefined, servers),
  readDetail: input => mcpResult("readDetail", input, { serverId: input.serverId, revision: 1, label: input.serverId === "search" ? "网页搜索" : "代码托管", enabled: true, connectTimeoutMs: 10000, requestTimeoutMs: 30000, transport: { kind: "streamable_http" as const, url: "https://fixture.invalid/mcp", oauth: true, headers: [] } }),
  catalog: input => mcpResult("catalog", input, { capabilities: { tools: true, resources: true, prompts: true }, tools: [{ name: "search", title: "网页搜索", description: "按关键词检索资料", inputSchema: { type: "object", properties: { query: { type: "string" } } } }], resources: [{ name: "项目说明", uri: "notes://project", description: "只读的项目资料" }], prompts: [{ name: "review", arguments: [{ name: "topic", required: true }] }] }),
  previewResource: input => mcpResult("previewResource", input), previewPrompt: input => mcpResult("previewPrompt", input),
  stageCredential: input => mcpResult("stageCredential", input), reloadServers: input => mcpResult("reloadServers", input),
  setServerEnabled: input => mcpResult("setServerEnabled", input), removeServer: input => mcpResult("removeServer", input),
  saveServer: input => mcpResult("saveServer", input), updateServer: input => mcpResult("updateServer", input),
  beginAuth: input => mcpResult("beginAuth", input), authStatus: input => mcpResult("authStatus", input, { status: "pending" as const }),
  cancelAuth: input => mcpResult("cancelAuth", input, {}),
};
const resourceCalls: unknown[] = [], resourceReleases: unknown[] = [];
const resourceResponses: { readonly ok: boolean; readonly message?: string }[] = [];
Object.assign(window, { __lunarResourceCalls: resourceCalls, __lunarResourceReleases: resourceReleases,
  __lunarRespondResources: (responses: typeof resourceResponses) => resourceResponses.push(...responses) });
const client: Client = {
  subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  skillLibrary,
  mcpSettings: mcpClient,
  listProviders: async () => ({ kind: "assistant-host.configured-provider-list", purposes: { default: "endpoint_react" }, providers: [{ connectionId: "fixture-provider", providerId: "openai", presetId: "openai", credentialConfigured: true, active: true,
    inventory: { connectionId: "fixture-provider", connectionRevision: 1, modelsDigest: "fixture-model-digest", models: [{ endpointId: "endpoint_react", protocol: { id: "openai-chat-completions" }, enabled: true,
      catalogModel: { id: "gpt-react", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["tool_calling"], catalog: { source: "provider", catalogId: "fixture", revision: "1" } } }] },
    endpoints: [{ id: "endpoint_react", protocol: { id: "openai-chat-completions" }, active: true, model: { id: "gpt-react", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["tool_calling"] } }] }] }),
  configureProviderConnection: request => mutateProvider("configure", request),
  removeProvider: request => mutateProvider("remove", request),
  readSnapshot: async () => snapshot,
  prepareResourceDelivery: async input => {
    resourceCalls.push(input);
    const response = resourceResponses.shift();
    if (response?.ok === false) throw new Error(response.message ?? "Controlled resource failure");
    const resource = resources[input.resourceId];
    if (!resource || resource.sha256 !== input.sha256) throw new Error("Unknown fixture resource");
    return { kind: "web.resource-delivery", resourceId: resource.resourceId, sha256: resource.sha256, resourceKind: resource.kind, mediaType: resource.mediaType, sizeBytes: resource.sizeBytes, purpose: input.purpose, ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }), url: `/bytes/${resource.resourceId}`, expiresAt: Date.now() + 60_000 };
  },
  releaseResourceDelivery: async delivery => { resourceReleases.push(delivery); },
  dispatchAction: async action => {
    actions.push(action);
    const response = actionResponses.get(action.type)?.shift();
    if (response) {
      if (response.hold) await new Promise<void>(resolve => actionReleases.set(action.type, () => { actionReleases.delete(action.type); resolve(); }));
      snapshot = response.snapshot; return response;
    }
    if (action.type === "update-preferences") {
      const preferences = { theme: "system" as const, density: "comfortable" as const, ...(snapshot.settings.ok ? snapshot.settings.value?.renderer.preferences : {}), ...(snapshot.status.ok ? snapshot.status.value?.state?.preferences : {}), ...action.input.preferences };
      snapshot = { ...snapshot, settings: snapshot.settings.ok && snapshot.settings.value ? { ...snapshot.settings, value: { ...snapshot.settings.value, renderer: { ...snapshot.settings.value.renderer, preferences } } } : snapshot.settings, status: { ...snapshot.status, value: { state: { preferences } } } as Snapshot["status"], view: { ...snapshot.view, ...action.input.preferences } };
    }
    if (action.type === "read-context-compaction") return { ok: true, action: action.type, snapshot, output: { kind: "web.context-compaction", result: { kind: "assistant.context-compaction", sessionId: "session_react", state: "idle", canCompact: false } } };
    if (action.type === "read-workspace-change") return { ok: true, action: action.type, snapshot, output: { kind: "web.workspace-change-action", action: action.type, result: {
      ...snapshot.conversation.historyRows.flatMap(row => row.workspaceChanges ?? []).find(change => change.changeRef === action.input.changeRef)!,
      files: [{ path: "src/theme.css", kind: "update", before: { text: ".panel { padding: 12px; }", truncated: false }, after: { text: ".panel { padding: 16px; }", truncated: false } }, { path: "docs/design.md", kind: "create", after: { text: "# 设计规范", truncated: false } }],
    } } };
    if (action.type === "read-memories") return { ok: true, action: action.type, snapshot, output: { kind: "web.memory", result: { kind: "assistant.memory-page", scope: action.input.scope, records: [], history: [] } } };
    if (action.type === "read-group-folders") return { ok: true, action: action.type, snapshot, output: { kind: "web.group-folders", result: { kind: "assistant.group-folders", canPick: false, folders: [], link: { revision: null, folder: null } } } };
    if (action.type === "list-assistants") return { ok: true, action: action.type, snapshot, output: { kind: "web.assistant-library", result: { kind: "assistant.library", available: true, assistants } } };
    return { ok: true, action: action.type, snapshot };
  },
};
// Opt-in controlled port: exercises prediction UI without model calls.
if (new URLSearchParams(location.search).has("composer-flow")) {
  const predictions: unknown[] = [];
  Object.assign(window, { __lunarPredictions: predictions });
  Object.assign(client, { uploadAttachment: (input: Parameters<NonNullable<Client["uploadAttachment"]>>[0]) => providerResult<AttachmentUploadResult>("upload", { ...input, content: Array.from(input.content) }, unsupported), composerPredictions: {
    request: async (input: { operationId: string }) => { predictions.push({ type: "request", input }); return { kind: "assistant.composer-prediction", operationId: input.operationId, text: "把方案整理成实施步骤" }; },
    cancel: async (input: unknown) => { predictions.push({ type: "cancel", input }); },
  } });
}
const workspaceTools = readWorkbenchTools();
// Capability only: changing this preference never invokes native notification APIs.
if (new URLSearchParams(location.search).has("preferences-flow")) Object.assign(client, { supportsNativeNotifications: true });
// The expanded provider fixture is opt-in so existing mutation-only ledgers
// retain their original request contracts.
if (new URLSearchParams(location.search).has("provider-flow")) {
  const listProviders = client.listProviders!;
  const catalog: ModelCatalogReadResult = { kind: "web.model-catalog", suggestions: {
    openai: ["gpt-react", "gpt-next"], anthropic: ["claude-fixture"], deepseek: ["deepseek-fixture"], "openai-compatible": ["custom-fixture"],
  }, imageGenerationSuggestions: { openai: ["image-fixture"] } };
  Object.assign(client, {
    listProviders: () => providerResult("list", undefined, listProviders),
    readModelCatalog: () => providerResult<ModelCatalogReadResult>("catalog", undefined, async () => catalog),
    refreshModelCatalog: () => providerResult<ModelCatalogRefreshResult>("refresh", undefined, unsupported),
    discoverProviderModels: (request: Parameters<NonNullable<Client["discoverProviderModels"]>>[0]) => providerResult<ProviderModelList>("discover", request, unsupported),
  });
}
const profiles: readonly DesktopServerProfile[] = [{ profileId: "workstation", name: "工作站", serverUrl: "https://workstation.invalid", credentialConfigured: true, createdAt: 1, updatedAt: 1 }];
type ConnectionResult = { readonly ok: boolean; readonly profiles?: readonly DesktopServerProfile[]; readonly profile?: DesktopServerProfile; readonly message?: string; readonly hold?: boolean };
const connectionResponses = new Map<string, ConnectionResult[]>();
const connectionReleases = new Map<string, () => void>();
const connectionCalls: { method: string; profileId?: string; input?: SaveDesktopServerProfileInput }[] = [];
Object.assign(window, {
  __lunarConnectionCalls: connectionCalls,
  __lunarRespondConnections: (method: string, responses: ConnectionResult[]) => connectionResponses.set(method, responses),
  __lunarReleaseConnection: (method: string) => connectionReleases.get(method)?.(),
});
async function connectionResult(method: "list" | "remove" | "save", profileId?: string, input?: SaveDesktopServerProfileInput): Promise<ConnectionResult> {
  connectionCalls.push({ method, ...(profileId ? { profileId } : {}), ...(input ? { input } : {}) });
  const result = connectionResponses.get(method)?.shift();
  if (!result) return unsupported();
  if (result.hold) await new Promise<void>(resolve => connectionReleases.set(method, () => { connectionReleases.delete(method); resolve(); }));
  if (!result.ok) throw new Error(result.message ?? "Controlled failure");
  return result;
}
const profileClient: ServerProfileClient = {
  listProfiles: async () => { const result = await connectionResult("list"); if (!result.profiles) return unsupported(); return result.profiles; },
  saveProfile: async input => { const result = await connectionResult("save", input.profileId, input); if (!result.profile) return unsupported(); return result.profile; },
  removeProfile: async profileId => { await connectionResult("remove", profileId); },
};
function FixtureConnections() {
  const [current, setCurrent] = useState(profiles);
  return <ConnectionsSection client={profileClient} profiles={current} loading={false} loadError={undefined} onProfilesChanged={setCurrent}/>;
}
const locale = snapshot.status.ok && snapshot.status.value?.state?.preferences.language === "zh-CN" ? "zh-CN" : "en";
function FixtureLocation() {
  const [location, setLocation] = useState<import("../../src/assistant/bridge.js").DesktopAssistantLocation>({ kind: "local" });
  const locationCalls: unknown[] = (window as unknown as { __lunarLocationCalls: unknown[] }).__lunarLocationCalls;
  return <AssistantLocationControl location={location} profiles={profiles} pending={false} disabled={false}
    onSelect={value => { locationCalls.push({ type: "select", value }); setLocation(value === "local" ? { kind: "local" } : { kind: "server", ...profiles[0]! }); }}
    onManageServers={() => locationCalls.push({ type: "manage" })}/>;
}
const menuFlow = new URLSearchParams(location.search).has("menu-flow");
if (menuFlow) Object.assign(window, { __lunarLocationCalls: [] });
mountClient({ root: document.getElementById("app")!, client, initialSnapshot: snapshot,
  ...(menuFlow ? { composerContext: <DesktopLanguageProvider locale={locale}><FixtureLocation/></DesktopLanguageProvider> } : {}),
  connectionSettings: { label: locale === "zh-CN" ? "连接" : "Connections", busy: false, canLeave: () => true,
    content: <DesktopLanguageProvider locale={locale}><FixtureConnections/></DesktopLanguageProvider> },
  ...(workspaceTools === undefined ? {} : { workspaceTools }) });
