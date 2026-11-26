import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ChildTasks } from "../src/ui/conversation/child-tasks.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { OperationDetailContext } from "../src/ui/conversation/operation-details.js";
import type { Client } from "../src/client/contracts.js";

it("keeps results collapsed and reader-owned across status and locale changes, rendering results safely", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const tasks = [
    {
      id: "one",
      name: "审阅",
      state: "succeeded" as const,
      text: "Evidence <script>alert(1)</script>",
      truncated: false,
    },
    { id: "two", name: "核对", state: "running" as const, text: "", truncated: false },
  ];
  const render = (locale: "en" | "zh-CN") => (
    <AppLanguageProvider locale={locale}>
      <ChildTasks tasks={tasks} />
    </AppLanguageProvider>
  );
  try {
    await act(async () => root.render(render("en")));
    expect(host.querySelectorAll("[data-ui-child-task]")).toHaveLength(2);
    const details = host.querySelector("[data-ui-disclosure]")!;
    expect(disclosureOpen(details)).toBe(false);
    expect(host.querySelector("script")).toBeNull();
    setDisclosureOpen(details, true);
    await act(async () => root.render(render("zh-CN")));
    expect(host.querySelector("[data-ui-disclosure]")).toBe(details);
    expect(disclosureOpen(details)).toBe(true);
    expect(host.textContent).toContain("处理中");
    expect(host.textContent).toContain("已完成");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("renders live child tools, dispatches single-task cancel, and opens child session drill-down detail", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const dispatchAction = vi.fn(async (action: { type: string; input?: unknown }) => {
    if (action.type === "read-child-task-detail") {
      return {
        ok: true,
        action: action.type,
        snapshot: {} as never,
        output: {
          kind: "web.child-task-detail" as const,
          result: {
            kind: "assistant.child-task.detail" as const,
            id: "a1b2c3",
            name: "Audit Auth",
            state: "running" as const,
            access: "read_only" as const,
            createdAt: 1_000,
            canCancel: true,
            prompt: "Inspect src/auth.ts for token leaks.",
            steps: [
              {
                id: "step-1",
                role: "assistant" as const,
                createdAt: 1_500,
                reasoning: "Need to inspect auth token handling.",
                tools: [
                  {
                    id: "tool-1",
                    name: "workspace_read_text",
                    state: "succeeded" as const,
                    summary: "Read src/auth.ts",
                    inputPreview: "{\"path\":\"src/auth.ts\"}",
                    outputPreview: "export function verifyToken() {}",
                  },
                ],
                text: "Found one token check in `src/auth.ts`.",
              },
            ],
            truncated: false,
          },
        },
      };
    }
    return { ok: true, action: action.type, snapshot: {} as never };
  });
  const client = { dispatchAction } as unknown as Client;
  const tasks = [
    {
      id: "a1b2c3",
      name: "Audit Auth",
      state: "running" as const,
      text: "",
      truncated: false,
      canCancel: true,
      preview: "Checking token verification flow…",
      tools: [
        { id: "t1", name: "workspace_read_text", state: "running" as const, summary: "Read src/auth.ts" },
      ],
    },
  ];
  try {
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <OperationDetailContext.Provider value={{ client, sessionId: "ses_parent", accessKey: "0" }}>
            <ChildTasks tasks={tasks} />
          </OperationDetailContext.Provider>
        </AppLanguageProvider>,
      ),
    );
    expect(host.querySelector('[data-ui-child-task-tools]')?.textContent).toContain("Read src/auth.ts");
    expect(host.querySelector('[data-ui-child-task-preview]')?.textContent).toContain("Checking token verification flow");

    // Cancel single task
    const cancelBtn = host.querySelector<HTMLButtonElement>('[data-ui-child-task-cancel="a1b2c3"]')!;
    await act(async () => { cancelBtn.click(); });
    expect(dispatchAction).toHaveBeenCalledWith({
      type: "cancel-child-task",
      input: { sessionId: "ses_parent", taskId: "a1b2c3" },
    });

    // Open drill-down detail modal
    const inspectBtn = host.querySelector<HTMLButtonElement>('[data-ui-child-task-inspect="a1b2c3"]')!;
    await act(async () => { inspectBtn.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(dispatchAction).toHaveBeenCalledWith({
      type: "read-child-task-detail",
      input: { sessionId: "ses_parent", taskId: "a1b2c3" },
    });
    const detail = document.querySelector('[data-ui-child-task-detail="a1b2c3"]')!;
    expect(detail.textContent).toContain("Read-only");
    expect(detail.textContent).toContain("Read src/auth.ts");
    expect(detail.textContent).toContain("Found one token check");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("displays isolation badge, step/token metrics, live elapsed timer, stop-all batch control, and refreshes running child details strictly via SSE events without polling", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(10_000));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let detailCalls = 0;
  const listeners = new Set<(event: import("../src/client/contracts.js").ClientEvent) => void>();
  const dispatchAction = vi.fn(async (action: { type: string; input?: unknown }) => {
    if (action.type === "read-child-task-detail") {
      detailCalls += 1;
      return {
        ok: true,
        action: action.type,
        snapshot: {} as never,
        output: {
          kind: "web.child-task-detail" as const,
          result: {
            kind: "assistant.child-task.detail" as const,
            id: "task-a",
            name: "Refactor Router",
            state: "running" as const,
            access: "isolated_workspace" as const,
            createdAt: 4_000,
            stepCount: detailCalls + 1,
            usage: { inputTokens: 1_200, outputTokens: 350, totalTokens: 1_550 },
            canCancel: true,
            prompt: "Refactor router cleanly.",
            steps: [],
            truncated: false,
          },
        },
      };
    }
    if (action.type === "cancel-child-task" && (action.input as { taskId?: string })?.taskId === "task-b") {
      return { ok: false, action: action.type, snapshot: {} as never, message: "failed" };
    }
    return { ok: true, action: action.type, snapshot: {} as never };
  });
  const client = {
    dispatchAction,
    subscribe: (listener: (event: import("../src/client/contracts.js").ClientEvent) => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  } as unknown as Client;
  const tasks = [
    {
      id: "task-a",
      name: "Refactor Router",
      state: "running" as const,
      access: "isolated_workspace" as const,
      createdAt: 4_000,
      stepCount: 2,
      usage: { inputTokens: 1_200, outputTokens: 350, totalTokens: 1_550 },
      text: "",
      truncated: false,
      canCancel: true,
    },
    {
      id: "task-b",
      name: "Scan Dependencies",
      state: "running" as const,
      access: "read_only" as const,
      createdAt: 5_000,
      text: "",
      truncated: false,
      canCancel: true,
    },
  ];
  try {
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <OperationDetailContext.Provider value={{ client, sessionId: "ses_parent", accessKey: "0" }}>
            <ChildTasks tasks={tasks} />
          </OperationDetailContext.Provider>
        </AppLanguageProvider>,
      ),
    );
    expect(host.querySelector('[data-ui-child-task-access="isolated_workspace"]')?.textContent).toBe("Isolated workspace");
    expect(host.querySelector('[data-ui-child-task-access="read_only"]')?.textContent).toBe("Read-only");
    expect(host.textContent).toContain("2 steps");
    expect(host.textContent).toContain("1.6k tokens");
    expect(host.textContent).toContain("6s");

    // Advance live clock by 2 seconds: elapsed ticks from 6s -> 8s.
    await act(async () => { vi.advanceTimersByTime(2_000); });
    expect(host.textContent).toContain("8s");

    // Stop all running child tasks dispatches independent durable cancel for each, and surfaces failure on task-b.
    const cancelAll = host.querySelector<HTMLButtonElement>("[data-ui-child-tasks-cancel-all]")!;
    expect(cancelAll).not.toBeNull();
    await act(async () => { cancelAll.click(); await Promise.resolve(); });
    expect(dispatchAction).toHaveBeenCalledWith({
      type: "cancel-child-task",
      input: { sessionId: "ses_parent", taskId: "task-a" },
    });
    expect(dispatchAction).toHaveBeenCalledWith({
      type: "cancel-child-task",
      input: { sessionId: "ses_parent", taskId: "task-b" },
    });
    expect(host.querySelector('[data-ui-child-task-cancel-error="task-b"]')).not.toBeNull();

    // Open inspector dialog: shows live badge, detailed token breakdown, does NOT poll on timers, and refreshes on SSE invalidation.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-ui-child-task-inspect="task-a"]')!.click();
      await Promise.resolve();
    });
    expect(document.querySelector("[data-ui-child-task-live-badge]")).not.toBeNull();
    expect(document.querySelector("[data-ui-child-task-detail-usage]")?.textContent).toContain("1.2k in / 350 out");
    const callsAfterOpen = detailCalls;
    await act(async () => { vi.advanceTimersByTime(10_000); await Promise.resolve(); });
    expect(detailCalls).toBe(callsAfterOpen);

    await act(async () => {
      for (const listener of listeners) {
        listener({ kind: "snapshot-invalidated", sessionId: "ses_parent", cause: "execution_progress" });
      }
      await Promise.resolve();
    });
    expect(detailCalls).toBe(callsAfterOpen + 1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
