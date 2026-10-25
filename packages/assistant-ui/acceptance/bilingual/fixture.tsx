import "../../src/assets/styles.css";
import { mountClient } from "../../src/client/mount.js";
import type { Snapshot } from "../../src/application/model.js";
import type { Client, ClientEvent, McpSettingsClient } from "../../src/client/contracts.js";
import type { OperationDetailReadModel } from "@wanex/assistant";
import { baseSnapshot, runningSnapshot, reasoningSnapshot, scheduleSnapshot, extensionSnapshot, teamSnapshot } from "./fixture-source.js";

type Language = "system" | "en" | "zh-CN";
type RecordedRequest = { method: string; input?: unknown; requestId?: string };
const parameters = new URLSearchParams(location.search);
const theme = parameters.get("theme") === "dark" ? "dark" : "light";
const start = Date.now() - 7_000;
const ledger: RecordedRequest[] = [];
let subscriptions = 0;
let unsubscriptions = 0;
let listener: ((event: ClientEvent) => void) | undefined;
let sequence = 0;
let failure: string | undefined;
const detailRef = "bilingual-captured-command";
const longChinese = "这是用于检查窄屏中文换行和阅读位置的内容，不应因界面语言切换而改变。";

function preferences(source: Snapshot, language: Language): Snapshot {
  const raw = { theme, density: "comfortable" as const, language };
  return {
    ...source,
    status: { ...source.status, value: { ...(source.status.ok ? source.status.value : {}), state: { ...(source.status.ok ? source.status.value?.state : {}), preferences: raw } } } as Snapshot["status"],
    settings: { ...source.settings, value: { ...(source.settings.ok ? source.settings.value : {}), renderer: { preferences: raw } } } as Snapshot["settings"],
    view: { ...source.view, theme },
  };
}

function makeSnapshot(): Snapshot {
  if (parameters.get("activity") === "1") {
    const base = runningSnapshot();
    return preferences({ ...base,
      conversation: { ...base.conversation, historyRows: base.conversation.historyRows.filter(row => row.role === "user"),
        operation: { ...base.conversation.operation!, createdAt: start, updatedAt: start } },
    }, parameters.get("lang") === "zh-CN" ? "zh-CN" : "en");
  }
  if (parameters.get("empty") === "1") {
    const base = baseSnapshot();
    return preferences({ ...base,
      conversation: { ...base.conversation, historyRows: [], canRegenerate: false },
      view: { ...base.view, title: "", titleMessage: "newConversation" },
    }, parameters.get("lang") === "zh-CN" ? "zh-CN" : "en");
  }
  const base = extensionSnapshot(reasoningSnapshot(runningSnapshot()));
  const schedules = scheduleSnapshot();
  const team = teamSnapshot({ mode: "coordinated", coordinatorParticipantId: "participant_reviewer", secondAgent: true });
  const operation = base.conversation.operation!;
  return preferences({
    ...base,
    generatedAt: Date.now(),
    teamList: team.teamList,
    team: { ...base.team, conversations: team.team.conversations },
    conversation: {
      ...base.conversation,
      operation: { ...operation, statistics: { scope: "session", turns: 1, steps: 3, providerInvocations: 3, reportedInvocations: 3, inputTokens: 22022, outputTokens: 450, cacheReadTokens: 13440, durationMs: 12700 }, createdAt: start, updatedAt: start, transcript: { rows: [{ key: "row_assistant", kind: "message", role: "assistant", status: "streaming", createdAt: start, updatedAt: start, parts: [], capabilityRequests: [] }], totalRows: 1, truncated: false } },
      historyRows: [
        ...Array.from({ length: 24 }, (_, index) => ({
          id: `reader-${index}`, kind: "message" as const, role: index % 2 === 0 ? "user" as const : "assistant" as const,
          status: "completed", createdAt: start - (24 - index) * 1_000, updatedAt: start - (24 - index) * 1_000,
          parts: [{ key: `reader-text-${index}`, type: "text" as const, text: `Reader anchor ${index}\n\n${longChinese.repeat(3)}` }], capabilityRequests: [],
        })),
        ...base.conversation.historyRows.map(row => row.id !== "row_assistant" ? row : {
          ...row,
          parts: [
            { key: "captured-command", type: "tool" as const, name: "fixture.captured_command", state: "succeeded" as const, detailRef,
              activityMessages: { summary: { code: "run_command" as const }, targets: ["fixture-output.log"], detailBody: "operation" as const, details: [] },
              presentation: { action: "execute" as const, summary: "Captured fixture command", targets: ["fixture-output.log"], details: [] } },
            ...row.parts,
          ],
        }),
      ],
    },
    view: { ...base.view, groupCount: 1, team: { ...base.team, conversations: team.team.conversations },
      settings: { ...base.view.settings, schedules: schedules.view.settings.schedules }, sideQueryCanStart: true },
  }, "en");
}

let snapshot = makeSnapshot();
const unexpected = (method: string, input?: unknown): never => {
  ledger.push({ method, input });
  failure = `Unexpected fixture request: ${method}`;
  throw new Error(failure);
};
const mcp: McpSettingsClient = {
  async listServers() {
    ledger.push({ method: "mcp.listServers" });
    return { kind: "assistant-host.mcp-servers", servers: [{ serverId: "fixture.raw-server", label: "Raw server / 原始服务名称", enabled: true, configurationState: "valid", runtimeState: "ready", transport: "stdio", toolCount: 2, revision: 7, credentialState: "not_required" }] };
  },
  stageCredential: async input => unexpected("mcp.stageCredential", input),
  saveServer: async input => unexpected("mcp.saveServer", input),
  updateServer: async input => unexpected("mcp.updateServer", input),
  setServerEnabled: async input => unexpected("mcp.setServerEnabled", input),
  removeServer: async input => unexpected("mcp.removeServer", input),
  reloadServers: async input => unexpected("mcp.reloadServers", input),
};
const client: Client = {
  async readSnapshot() { ledger.push({ method: "readSnapshot" }); return snapshot; },
  async dispatchAction(action, options) {
    ledger.push({ method: "dispatchAction", input: structuredClone(action), ...(options?.requestId === undefined ? {} : { requestId: options.requestId }) });
    if (action.type === "update-preferences") {
      const chosen = action.input.preferences;
      if (Object.keys(chosen).length !== 1 || !["en", "zh-CN", "system"].includes(chosen.language ?? "")) {
        failure = "Only a single canonical language preference is permitted";
        throw new Error(failure);
      }
      snapshot = preferences(snapshot, chosen.language!);
      return { ok: true, action: action.type, snapshot };
    }
    if (action.type === "read-operation-detail" && action.input.sessionId === "session_react" && action.input.detailRef === detailRef) {
      const result: OperationDetailReadModel = { kind: "assistant.operation-detail", detailRef, revision: "captured-revision-1", blocks: [{
        type: "command", command: "printf '%s\\n' 'raw output / 原始输出'", cwd: "fixture-workspace", output: `${longChinese.repeat(6)}\nraw command output`, exitCode: 0, durationMs: 1234, truncated: false,
      }] };
      return { ok: true, action: action.type, snapshot, output: { kind: "web.operation-detail", result } };
    }
    if (action.type === "select-team-conversation" && action.conversationId === "team_review") {
      const language = snapshot.status.ok ? snapshot.status.value?.state?.preferences?.language ?? "en" : "en";
      const selected = teamSnapshot({ mode: "coordinated", coordinatorParticipantId: "participant_reviewer", secondAgent: true });
      snapshot = preferences({ ...selected, view: { ...selected.view, settings: snapshot.view.settings } }, language);
      return { ok: true, action: action.type, snapshot };
    }
    failure = `Unexpected action: ${action.type}`;
    throw new Error(failure);
  },
  subscribe(next) { subscriptions++; listener = next; return () => { unsubscriptions++; listener = undefined; }; },
  async listProviders() {
    ledger.push({ method: "listProviders" });
    return { kind: "assistant-host.configured-provider-list", providers: [{ connectionId: "connection_react", providerId: "openai", presetId: "openai", credentialConfigured: true, active: true, endpoints: [{ id: "endpoint_react", protocol: { id: "openai-responses" }, model: { id: "gpt-react", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: [] }, active: true }] }] };
  },
  saveProvider: async input => unexpected("saveProvider", input),
  removeProvider: async input => unexpected("removeProvider", input),
  refreshModelCatalog: async () => unexpected("refreshModelCatalog"),
  prepareResourceDelivery: async input => unexpected("prepareResourceDelivery", input),
  uploadAttachment: async input => unexpected("uploadAttachment", input),
  mcpSettings: mcp,
};

const mounted = mountClient({ root: document.getElementById("root")!, client, initialSnapshot: snapshot,
  clientLanguages: ["en-US"], onLanguageChange: locale => { document.documentElement.lang = locale; } });
const references = new Map<string, Element | null>();
Object.assign(window, { bilingualProof: {
  inspect: () => ({ ledger: structuredClone(ledger), subscriptions, unsubscriptions, failure, start, sequence, language: document.documentElement.lang }),
  remember: (name: string, selector: string) => { references.set(name, document.querySelector(selector)); },
  same: (name: string, selector: string) => references.get(name) === document.querySelector(selector),
  stream: (text: string) => {
    if (!listener) throw new Error("No live subscription");
    listener({ kind: "assistant-part-delta", operationId: "operation_react", sessionId: "session_react", attemptId: "attempt_react", invocationId: "invocation_live", partId: "part_live", partType: "text", outputPhase: "final_answer", text, at: Date.now(), sequence: ++sequence });
  },
  reason: (text: string) => {
    if (!listener) throw new Error("No live subscription");
    listener({ kind: "assistant-part-delta", operationId: "operation_react", sessionId: "session_react", attemptId: "attempt_react", invocationId: "invocation_live", partId: "part_reasoning", partType: "reasoning", text, at: Date.now(), sequence: ++sequence });
  },
  unmount: () => mounted.unmount(),
} });
