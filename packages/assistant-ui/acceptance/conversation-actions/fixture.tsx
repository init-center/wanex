import "../../src/assets/styles.css";
import { mountClient } from "../../src/client/mount.js";
import type { Snapshot } from "../../src/application/model.js";
import type { Client } from "../../src/client/contracts.js";
import { completedSnapshot } from "./fixture-source.js";

const params = new URLSearchParams(location.search);
const language = params.get("locale") === "zh-CN" ? "zh-CN" : "en";
const theme = params.get("theme") === "dark" ? "dark" : "light";
const base = completedSnapshot();
const preferences = { theme, language, density: "comfortable" as const };
let current: Snapshot = {
  ...base,
  status: { ...base.status, value: { state: { preferences } } } as Snapshot["status"],
  settings: { ...base.settings, value: { renderer: { preferences } } } as Snapshot["settings"],
  view: { ...base.view, theme, goalCanStart: true, sideQueryCanStart: true },
};
const plan =
  "# Refine the composer\n\nKeep planning in the conversation and preserve all authorization checks.\n\n1. Read the sources.\n2. Implement the interface.\n3. Verify the result.";
if (params.get("scenario") === "plan")
  current = {
    ...current,
    conversation: {
      ...current.conversation,
      operation: { ...current.conversation.operation!, conversationMode: "plan", plan: { ready: true } },
      historyRows: current.conversation.historyRows.map((row) =>
        row.role === "assistant"
          ? {
              ...row,
              parts: [
                { key: "plan", type: "text", text: `<proposed_plan>\n${plan}\n</proposed_plan>` },
              ],
            }
          : row,
      ),
    },
  };
function acceptPlanExecution(): void {
  const { plan: _plan, ...operation } = current.conversation.operation!;
  current = {
    ...current,
    generatedAt: current.generatedAt + 1,
    conversation: {
      ...current.conversation,
      operationId: "plan-execution",
      operation: { ...operation, operationId: "plan-execution", conversationMode: "default" },
      historyRows: [...current.conversation.historyRows, {
        id: "plan-confirmation", kind: "message", role: "user", status: "completed",
        createdAt: 3, updatedAt: 3, presentation: "plan_execution", parts: [], capabilityRequests: [],
      }],
    },
  };
}
if (params.get("scenario") === "plan" && sessionStorage.getItem("plan-executed") === "true")
  acceptPlanExecution();
if (params.get("scenario") === "fresh") {
  const { sessionId, operationId, operation, ...empty } = current.conversation;
  current = {
    ...current,
    conversation: { ...empty, historyRows: [], state: "idle", canSubmit: true },
    goal: { kind: "web.goal", state: "no-session" },
  };
}
if (params.get("scenario") === "questions") {
  current = { ...current, conversation: { ...current.conversation, state: "waiting",
    operation: { ...current.conversation.operation!, state: "waiting", userInputs: [{ requestId: "question-proof", state: "pending", questions: [
      { id: "scope", question: language === "zh-CN" ? "这次调整需要覆盖哪些页面？" : "Which pages should this change cover?", options: [
        { id: "current", label: language === "zh-CN" ? "仅当前页面" : "Current page" },
        { id: "all", label: language === "zh-CN" ? "整个应用" : "Entire app", description: language === "zh-CN" ? "同时检查设置与群组页面" : "Include settings and group conversations" },
      ] },
      { id: "notes", question: language === "zh-CN" ? "有什么需要保留的细节？" : "What should stay as it is?", options: [] },
    ] }] },
  } };
}
const actions: unknown[] = [];
const client: Client = {
  readSnapshot: async () => current,
  dispatchAction: async (action) => {
    actions.push(action);
    if (action.type === "answer-conversation-question") current = { ...current, generatedAt: current.generatedAt + 1,
      conversation: { ...current.conversation, state: "succeeded", operation: { ...current.conversation.operation!, state: "succeeded",
        userInputs: current.conversation.operation!.userInputs!.map(item => ({ ...item, state: action.input.response.status, response: action.input.response })),
      } },
    };
    if (action.type === "execute-plan-proposal") {
      sessionStorage.setItem("plan-executed", "true");
      acceptPlanExecution();
    }
    if (action.type === "start-goal") {
      const goal = {
        kind: "assistant.goal" as const,
        goalId: "fixture-goal",
        sessionId: "session_react",
        revision: 1,
        state: "active" as const,
        objective: action.input.objective,
        boundaries: [],
        constraints: [],
        successCriteria: [
          {
            id: "criterion",
            description: action.input.successCriteria?.[0] ?? action.input.objective,
          },
        ],
        stopPolicy: { maxAttempts: 5, maxConsecutiveBlockedAttempts: 2 },
        reason: { code: "created" as const },
        attemptCount: 0,
        attempts: [],
        canPause: true,
        canResume: false,
        canCancel: true,
        createdAt: 1,
        updatedAt: 1,
      };
      current = {
        ...current,
        conversation: { ...current.conversation, sessionId: "session_react" },
        goal: { kind: "web.goal", state: "active", goal },
      };
    }
    if (action.type === "pause-goal")
      current = {
        ...current,
        goal: {
          ...current.goal,
          state: "paused",
          goal: {
            ...current.goal.goal!,
            state: "paused",
            revision: 2,
            canPause: false,
            canResume: true,
          },
        },
      };
    if (action.type === "start-side-query")
      current = {
        ...current,
        sideQuery: {
          kind: "web.side-query",
          state: "succeeded",
          queryId: "fixture-aside",
          question: action.input.question,
          answerText:
            "**Keep the main draft.**\n\nA temporary answer stays separate until you bring it into the conversation.",
        },
      };
    return { ok: true, action: action.type, snapshot: current };
  },
};
Object.assign(window, { conversationActionsProof: { actions: () => actions } });
mountClient({ root: document.getElementById("root")!, client, initialSnapshot: current });
