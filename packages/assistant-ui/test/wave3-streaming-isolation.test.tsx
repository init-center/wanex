// @vitest-environment happy-dom

import { act, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Client, ClientEvent } from "../src/client/contracts.js";
import type { Snapshot } from "../src/application/model.js";
import { useSnapshotSync } from "../src/ui/shell/use-snapshot-sync.js";
import { TransientStreamContext } from "../src/ui/shell/transient-stream-store.js";
import { ConversationTimeline } from "../src/ui/conversation/timeline.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";

const mounted: Array<{ unmount(): void }> = [];

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));

afterEach(async () => {
  await act(async () => {
    while (mounted.length > 0) mounted.pop()?.unmount();
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function createRunningSnapshot(): Snapshot {
  return {
    kind: "web.snapshot",
    generatedAt: 1,
    eventStreamId: "stream_wave3",
    eventCursor: 1,
    descriptor: { ok: true, value: { commands: [], commandCount: 0 } },
    status: {
      ok: true,
      value: {
        state: {
          mode: "chat",
          selection: { kind: "session", sessionId: "ses_stream" },
          preferences: { theme: "system", density: "comfortable" },
        },
      },
    },
    home: { ok: true, value: { recentSessions: [], archivedSessions: [] } },
    settings: {
      ok: true,
      value: {
        renderer: { mode: "chat", layout: "default", theme: "system", density: "comfortable" },
        profile: { endpoints: [] },
      },
    },
    modelEndpoints: { ok: true, value: { endpoints: [] } },
    commandCatalog: { ok: true, value: { commands: [] } },
    pluginManagement: { ok: true, value: { plugins: [] } },
    scheduleList: { ok: true, value: { schedules: [] } },
    events: { ok: true, events: [] },
    operationStatus: { kind: "web.operation-status", state: "idle", message: "" },
    commandPreview: { state: "idle" },
    commandExecution: { state: "idle" },
    executionActivity: { state: "idle", items: [] },
    conversation: {
      sessionId: "ses_stream",
      operationId: "turn_stream",
      state: "running",
      canSubmit: false,
      canQueueFollowUp: true,
      canSteer: true,
      canCancel: true,
      canRegenerate: false,
      historyPage: { hasMore: false },
      historyRows: [
        {
          id: "row_user_1",
          role: "user",
          status: "completed",
          createdAt: 1,
          updatedAt: 1,
          parts: [{ type: "text", key: "p_user", text: "Stream me tokens" }],
          capabilityRequests: [],
        },
      ],
      operation: {
        operationId: "turn_stream",
        sessionId: "ses_stream",
        state: "running",
        activeAttemptId: "att_1",
        createdAt: 1,
        updatedAt: 1,
        capabilities: { terminal: false },
        transcript: { rows: [], truncated: false },
      },
    },
    sideQuery: { state: "idle" },
    plan: { proposal: { kind: "assistant.plan-proposal.no-selection" } },
    goal: { state: "idle" },
    teamList: { ok: true, value: { conversations: [] } },
    team: { state: "idle", conversations: [] },
    attachments: { ok: true, value: { attachments: [] } },
    workspaceFolders: { ok: true, value: { available: false, canPick: false, folders: [], recent: [] } },
    workbench: { state: "idle", summary: { rowCount: 0 } },
    diagnostics: [],
    view: {
      title: "Stream test",
      ready: true,
      mode: "chat",
      layout: "default",
      selection: { kind: "session", sessionId: "ses_stream" },
      theme: "system",
      density: "comfortable",
      recentSessions: [],
      archivedSessions: [],
      sessionCount: 0,
      commandCount: 0,
      commandPaletteCount: 0,
      eventCount: 0,
      workbenchState: "idle",
      workbenchRowCount: 0,
      conversationCanSubmit: false,
      conversationCanQueueFollowUp: true,
      conversationCanSteer: true,
      conversationCanCancel: true,
      conversationCanRegenerate: false,
      conversationState: "running",
      sideQueryCanStart: false,
      sideQueryState: "idle",
      planGenerationState: "idle",
      planCanGenerate: false,
      goalState: "idle",
      goalCanStart: false,
      groupCount: 0,
      teamState: "idle",
      team: { state: "idle", conversations: [] },
      conversationAttachments: [],
      workspaceFolders: { available: false, canPick: false, folders: [], recent: [] },
      conversationAttachmentCanUpload: false,
      conversationAttachmentAccept: "",
      conversationAttachmentMessage: "",
      operationStatus: { kind: "web.operation-status", state: "idle", message: "" },
      commandPreview: { state: "idle" },
      commandExecution: { state: "idle" },
      executionActivity: { state: "idle", items: [] },
      commandPalette: { state: "idle", rows: [], diagnostics: [] },
      providerRunGate: { canRun: true, canSubmitConversation: true },
      diagnostics: [],
      settings: {
        profile: { endpoints: [], readiness: { state: "ready" } },
        renderer: { mode: "chat", layout: "default", theme: "system", density: "comfortable" },
        privacy: {},
        integration: {
          rendererCalls: "",
          rendererMayOpenStorage: false,
          rendererMayReceiveStorePath: false,
          rendererMayReceiveServiceBinaryPath: false,
        },
        plugins: { state: "ready", plugins: [] },
        schedules: { state: "ready", schedules: [] },
      },
    },
  } as unknown as Snapshot;
}

describe("Wave 3 streaming token render isolation", () => {
  it("streams tokens into the active row without re-rendering the root shell or timeline", async () => {
    const initial = createRunningSnapshot();
    let listener: ((event: ClientEvent) => void) | undefined;
    const client: Client = {
      readSnapshot: async () => initial,
      dispatchAction: async () => ({ ok: true, action: "refresh", message: "", snapshot: initial }),
      subscribe(next) {
        listener = next;
        return () => {};
      },
    };

    let rootRenders = 0;
    function Harness(): ReactNode {
      rootRenders += 1;
      const sync = useSnapshotSync(client, initial);
      const dispatch = useRef(async () => true).current;
      const onError = useRef(() => {}).current;
      if (!sync.snapshot) return null;
      return (
        <AppLanguageProvider locale="en">
          <TransientStreamContext.Provider value={sync.transientStreamStore}>
            <ConversationTimeline
              snapshot={sync.snapshot}
              dispatch={dispatch}
              client={client}
              onSnapshot={sync.adoptArrivedSnapshot}
              onError={onError}
            />
          </TransientStreamContext.Provider>
        </AppLanguageProvider>
      );
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted.push({ unmount: () => root.unmount() });

    await act(async () => {
      root.render(<Harness />);
    });

    const rendersBeforeStreaming = rootRenders;
    expect(listener).toBeDefined();

    for (let seq = 1; seq <= 8; seq += 1) {
      await act(async () => {
        listener!({
          kind: "assistant-part-delta",
          sessionId: "ses_stream",
          operationId: "turn_stream",
          attemptId: "att_1",
          invocationId: "inv_1",
          partId: "part_text_1",
          partType: "text",
          text: `tok${seq} `,
          sequence: seq,
          at: seq * 10,
        });
      });
    }

    const transientNode = host.querySelector("[data-ui-transient-assistant]");
    expect(transientNode?.textContent).toContain("tok1 tok2 tok3 tok4 tok5 tok6 tok7 tok8");
    // Root shell did NOT re-render for any of the 8 streaming token deltas!
    expect(rootRenders).toBe(rendersBeforeStreaming);
  });
});
