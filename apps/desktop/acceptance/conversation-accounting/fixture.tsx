import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { WorkspaceChangeSummary } from "@wanex/assistant";
import type { Snapshot, ConversationHistoryRow } from "../../../../packages/assistant-ui/src/application/model.js";
import type { Client } from "../../../../packages/assistant-ui/src/client/contracts.js";
import { idleConversation } from "../../../../packages/assistant-ui/src/application/conversation/projection.js";
import { ConversationTimeline } from "../../../../packages/assistant-ui/src/ui/conversation/timeline.js";
import { GoalProgress } from "../../../../packages/assistant-ui/src/ui/conversation-actions/controls.js";
import { GoalJourney } from "../../../../packages/assistant-ui/src/ui/conversation-actions/panel.js";
import { ConversationStatistics } from "../../../../packages/assistant-ui/src/ui/conversation/statistics.js";
import { ResultsReader } from "../../../../packages/assistant-ui/src/ui/resources/reader.js";
import { conversationResults, ResultReaderContext } from "../../../../packages/assistant-ui/src/ui/resources/results.js";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import { PortalContainerProvider } from "../../../../packages/assistant-ui/src/ui/primitives/portal.js";
import shell from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import composer from "../../../../packages/assistant-ui/src/ui/composer/styles.module.css";
import "../../../../packages/assistant-ui/src/assets/styles.css";
import "./fixture.css";

const created: WorkspaceChangeSummary = { kind: "assistant.workspace-change", changeRef: "create", groupRef: "turn-root", createdAt: 1, changeKind: "direct", folder: "project", status: "applied", available: true, actions: ["undo"], totalFileCount: 1, files: [{ path: "fetch_guangxi_weather.py", kind: "create" }] };
const updated: WorkspaceChangeSummary = { ...created, changeRef: "update", createdAt: 2, files: [{ path: "fetch_guangxi_weather.py", kind: "update" }] };
const ledger: string[] = [];
const goalLedger: unknown[] = [];
const client: Client = {
  readSnapshot: async () => { throw new Error("unexpected snapshot read"); },
  dispatchAction: async action => {
    if (action.type !== "read-workspace-change") throw new Error(`unexpected action ${action.type}`);
    ledger.push(action.input.changeRef);
    const change = action.input.changeRef === "create" ? created : updated;
    return { ok: true, action: action.type, snapshot: {} as Snapshot, output: { kind: "web.workspace-change-action", result: {
      ...change, files: [{ ...change.files[0]!, ...(change === created ? {} : { before: { text: "print('weather')\n", truncated: false } }), after: { text: "print('Guangxi weather')\n", truncated: false } }],
    } } };
  },
};
function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<string>();
  const [details, setDetails] = useState(false);
  const params = new URLSearchParams(location.search);
  const locale = params.get("locale") === "zh-CN" ? "zh-CN" : "en";
  const goalMode = params.get("goal") === "1";
  const row = (id: string, text: string, role: "user" | "assistant"): ConversationHistoryRow => ({ id, kind: "message", role, status: "completed", createdAt: 1000, updatedAt: 2000, parts: text ? [{ key: id, type: "text", text, outputPhase: "final_answer" }] : [], capabilityRequests: [], ...(role === "assistant" ? { process: { key: "process", state: "succeeded", createdAt: 1000, finishedAt: 2000 } } : {}) });
  const initialSnapshot = { workspaceFolders: { ok: true, value: { available: true, folders: [] } }, view: {}, plan: { proposal: { kind: "assistant.plan-proposal.missing" } }, conversation: { ...idleConversation("accounting"), state: "succeeded", historyRows: [
    row("question", locale === "en" ? "Collect the weather for each city in Guangxi and create a document." : "把广西各个城市的天气查询出来，然后输出一个文档", "user"),
    { ...row("first", "", "assistant"), workspaceChanges: [created] },
    { ...row("answer", locale === "en" ? "Updated the weather collection script." : "已更新天气采集脚本。", "assistant"), workspaceChanges: [updated] },
  ] } } as unknown as Snapshot;
  const goal: NonNullable<Snapshot["goal"]["goal"]> = {
    kind: "assistant.goal", goalId: "goal", sessionId: "accounting", revision: 3, state: "paused", objective: locale === "en" ? "Create the weather document" : "生成天气文档",
    boundaries: [], constraints: [], successCriteria: [], stopPolicy: { maxAttempts: 3, maxConsecutiveBlockedAttempts: 1 },
    reason: { code: "verification_inconclusive", detail: "PRIVATE_INFRASTRUCTURE_ERROR" }, attemptCount: 1, activeAttemptId: "attempt",
    attempts: [{ attemptId: "attempt", attemptNumber: 1, inputId: "input", turnId: "turn", jobId: "job", trigger: "initial", boundAt: 1, verifications: [] }],
    canPause: false, canResume: true, canCancel: true, createdAt: 1, updatedAt: 2,
  };
  const snapshot: Snapshot = goalMode ? { ...initialSnapshot, goal: { kind: "web.goal", state: "paused", goal },
    conversation: { ...initialSnapshot.conversation, historyRows: [...initialSnapshot.conversation.historyRows, { ...row("continuation", "", "user"), presentation: "goal_continuation" }] },
  } : initialSnapshot;
  const goalDispatch = async (action: unknown) => { goalLedger.push(action); return true; };
  Object.assign(window, { ledger, goalLedger });
  return <AppLanguageProvider locale={locale}><div ref={setContainer} className={shell.shell} data-ui-assistant-shell data-theme={params.get("theme") ?? "light"}>
    <PortalContainerProvider value={container}><div className="accounting-layout">
      <main className={shell.main}>
        <ResultReaderContext.Provider value={key => setSelected(key)}>
          <ConversationTimeline snapshot={snapshot} client={client} dispatch={async () => true} onSnapshot={() => {}} onError={error => { throw new Error(error); }} />
        </ResultReaderContext.Provider>
        <footer className={composer["composer-dock"]}>
          {goalMode ? <GoalProgress snapshot={snapshot} busy={false} dispatch={goalDispatch} onDetails={() => setDetails(value => !value)} /> : null}
          {goalMode && details ? <GoalJourney snapshot={snapshot} busy={false} dispatch={goalDispatch} /> : null}
          <div className={composer["composer-surface"]}><textarea aria-label="Draft" defaultValue="Keep my draft" /></div>
          <ConversationStatistics statistics={{ scope: "session", turns: 1, steps: 11, providerInvocations: 11, reportedInvocations: params.get("partialUsage") === "1" ? 10 : 11, totalTokens: 143177, inputTokens: 134381, outputTokens: 8796, reasoningTokens: 2128, cacheReadTokens: 117376, cacheInputTokens: 134381,
            durationMs: 1500, toolDurationMs: 200, ttftDurationMs: 150, ttftSteps: 1, decodeDurationMs: 1000, decodeTokens: 100,
            contextUsage: { inputTokens: 20312, contextWindowTokens: 1000000, systemPromptTokens: 1190, toolDefinitionTokens: 3493, conversationTokens: 10074 } }} />
        </footer>
      </main>
      {selected ? <ResultsReader entries={conversationResults(snapshot)} selectedKey={selected} select={setSelected} close={() => setSelected(undefined)} narrow={innerWidth <= 1100} client={client} onSnapshot={() => {}} onError={error => { throw new Error(error); }} /> : null}
    </div></PortalContainerProvider>
  </div></AppLanguageProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
