import "../../src/assets/styles.css";
import { mountClient } from "../../src/client/mount.js";
import type { Snapshot } from "../../src/application/model.js";
import type { Client, ClientEvent } from "../../src/client/contracts.js";
import type { ConversationToolPart } from "@wanex/assistant";
import { baseSnapshot } from "../bilingual/fixture-source.js";

const parameters = new URLSearchParams(location.search);
const theme = parameters.get("theme") === "dark" ? "dark" : "light";
let language = parameters.get("lang") === "zh-CN" ? "zh-CN" : "en";
const base = baseSnapshot();
const summaryMode = parameters.get("summary") === "1";
const summaryStartedAt = Date.now() - 2000;
let summaryState = "running";
let summaryKind = "tools";
const tool = (key: string, overrides: Partial<ConversationToolPart>): ConversationToolPart => ({
  key, type: "tool", name: "workspace_read_image", state: "succeeded",
  presentation: { summary: "Read image", action: "read", targets: ["images/alpine-lake.png"] }, ...overrides,
});
let tools: ConversationToolPart[] = [
  tool("rich", { detailRef: "captured", activityMessages: { summary: { code: "read_image" }, detailBody: "operation", details: [] } }),
  tool("metadata", { activityMessages: { summary: { code: "read_image" }, details: [
    { label: { type: "message", message: { code: "format" } }, value: { type: "text", text: "image/png" } },
    { label: { type: "message", message: { code: "image_bytes" } }, value: { type: "number", value: 2717260 } },
  ] } }),
  tool("unavailable", { detailRef: "denied", activityMessages: { summary: { code: "read_image" }, detailBody: "operation", details: [] } }),
  tool("empty", { name: "custom_tool", presentation: { summary: "Custom tool" } }),
  tool("failure", { state: "failed", activityMessages: { summary: { code: "read_image" }, details: [] } }),
];
if (summaryMode) tools = [tools[1]!];
let listener: ((event: ClientEvent) => void) | undefined;
const ledger: unknown[] = [];
let retryAllowed = false;
function snapshot(): Snapshot {
  const preferences = { theme, language };
  return { ...base,
    status: { ok: true, value: { state: { preferences } } } as Snapshot["status"],
    settings: { ok: true, value: { renderer: { preferences } } } as Snapshot["settings"],
    view: { ...base.view, theme },
    conversation: { ...base.conversation, historyRows: [base.conversation.historyRows[0]!, {
      ...base.conversation.historyRows[1]!,
      ...(summaryMode ? { process: { key: "summary-proof", state: summaryState, createdAt: summaryStartedAt,
        ...(summaryState === "running" ? {} : { finishedAt: summaryStartedAt + 24000 }) } } : {}),
      parts: summaryMode ? [...tools.map(item => ({ ...item, state: summaryState === "running" && summaryKind === "tools" ? "running" as const : "succeeded" as const })),
        ...(summaryKind === "model" ? [{ key: "after-tool", type: "reasoning" as const, text: "Recorded analysis after the tool." }] : [])] : tools,
    }] },
  };
}
const client: Client = {
  async readSnapshot() { return snapshot(); },
  subscribe(next) { listener = next; return () => { listener = undefined; }; },
  async dispatchAction(action) {
    ledger.push(structuredClone(action));
    if (action.type !== "read-operation-detail" || action.input.sessionId !== "session_react") throw new Error("Unexpected mutation");
    await new Promise(resolve => setTimeout(resolve, 350));
    if (action.input.detailRef === "denied" && !retryAllowed) throw new Error("PRIVATE_AUTHORITY_ERROR");
    return { ok: true, action: action.type, snapshot: snapshot(), output: { kind: "web.operation-detail", result: {
      kind: "assistant.operation-detail", detailRef: action.input.detailRef, revision: "captured:1",
      blocks: [{ type: "text", title: "Returned file content", text: "Captured evidence / 当时的操作记录", truncated: false }],
      blockMessages: [{ blockIndex: 0, code: "returned_file_content" }],
    } } };
  },
};
const mounted = mountClient({ root: document.getElementById("root")!, client, initialSnapshot: snapshot(), clientLanguages: [language] });
const refresh = () => listener?.({ kind: "snapshot-invalidated", sessionId: "session_react" });
Object.assign(window, { activityProof: {
  ledger: () => structuredClone(ledger),
  language: (next: string) => { language = next; refresh(); },
  allowRetry: () => { retryAllowed = true; },
  settle: () => { tools = tools.map(item => ({ ...item, state: "succeeded" })); refresh(); },
  summary: (state: string, kind: string) => { summaryState = state; summaryKind = kind; refresh(); },
  unmount: () => mounted.unmount(),
} });
