import { expect, it } from "vite-plus/test";
import type { Snapshot } from "@wanex/assistant-ui";
import { navigationPreview } from "../src/renderer/assistant/navigation-preview.js";

it("previews only the owning cached conversation while retaining current appearance, preferences and indexes", () => {
  const cached = {
    eventStreamId: "owned", eventCursor: 2, conversation: { sessionId: "cached", historyRows: [{ id: "old", text: "Readable" }] },
    view: { selection: { kind: "session", sessionId: "cached" }, theme: "light", palette: "old", density: "comfortable", recentSessions: [] },
    status: { ok: true, value: { state: { selection: { kind: "session", sessionId: "cached" }, preferences: { theme: "light", language: "en" } } } },
  } as unknown as Snapshot;
  const current = {
    eventStreamId: "owned", eventCursor: 9, conversation: { sessionId: "current" },
    view: { theme: "dark", density: "compact", recentSessions: [{ sessionId: "current", selected: true }, { sessionId: "cached", selected: false }], archivedSessions: [] },
    status: { ok: true, value: { state: { preferences: { theme: "dark", language: "zh-CN" } } } },
    settings: { ok: true, value: { renderer: { preferences: { theme: "dark" } } } },
  } as unknown as Snapshot;
  const preview = navigationPreview(cached, current);
  expect(preview.conversation).toBe(cached.conversation);
  expect(preview.eventCursor).toBe(2); // A preview never claims current event coverage.
  expect(preview.settings).toBe(current.settings);
  expect(preview.view.theme).toBe("dark"); expect(preview.view.palette).toBeUndefined();
  expect(preview.view.recentSessions.map(row => row.selected)).toEqual([false, true]);
  expect(preview.status).toMatchObject({ value: { state: { selection: { sessionId: "cached" }, preferences: { theme: "dark", language: "zh-CN" } } } });
  expect(cached.view.theme).toBe("light");
});

it("leaves pending enrichment to canonical readback instead of reading during a cached preview", () => {
  const cached = {
    conversation: { sessionId: "cached", detailsPending: true, historyRows: [], operation: { statisticsPending: true } },
    goal: { state: "completed", goal: { objective: "Retain this goal" } },
    view: { selection: { kind: "session", sessionId: "cached" } },
  } as unknown as Snapshot;
  const current = {
    view: { recentSessions: [], archivedSessions: [] },
  } as unknown as Snapshot;
  for (const baseline of [undefined, current]) {
    const preview = navigationPreview(cached, baseline);
    expect(preview.conversation.detailsPending).toBe(false);
    expect(preview.conversation.historyRows).toBe(cached.conversation.historyRows);
    expect(preview.conversation.operation?.statisticsPending).toBe(true);
    expect(preview.goal).toBe(cached.goal);
    expect(cached.conversation.detailsPending).toBe(true);
  }
});
