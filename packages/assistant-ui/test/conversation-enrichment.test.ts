import { expect, it } from "vite-plus/test";
import { enrichConversation, retainPendingConversationDetails } from "../src/application/conversation/details.js";
import type { ConversationViewModel, ConversationHistoryRow } from "../src/application/model.js";
const row = (text: string, extra = {}) => ({ id: "row", role: "assistant", parts: [{ type: "text", text }], ...extra }) as unknown as ConversationHistoryRow;
const conversation = (extra = {}) => ({ sessionId: "s", history: { revision: "revision" }, historyRows: [row("canonical")], detailsPending: true, ...extra }) as unknown as ConversationViewModel;
it("only enriches identical rows and never replaces authority or live text", () => {
  const operation = { operationId: "op", state: "running", updatedAt: 5, activeAttemptId: "attempt", capabilities: { cancellable: true } };
  const current = conversation({ operation, transientAssistant: { parts: [{ text: "new stream" }] }, canCancel: true });
  const result = enrichConversation(current, conversation({ canCancel: false, operation: { ...operation, statistics: { total: 10 }, capabilities: {} }, historyRows: [row("canonical", { assistant: { name: "author" } })] }));
  expect(result.canCancel).toBe(true); expect(result.operation?.capabilities).toBe(operation.capabilities);
  expect(result.transientAssistant).toBe(current.transientAssistant);
  expect(result.historyRows[0]?.assistant).toEqual({ name: "author" });
  expect(result.operation).toHaveProperty("statistics"); expect(result.detailsPending).toBe(false);
  const changed = enrichConversation(current, conversation({ historyRows: [row("older text")] }));
  expect(changed.historyRows[0]).toBe(current.historyRows[0]);
});
it("rejects edited history, other sessions and changed operation statistics", () => {
  const current = conversation({ operation: { operationId: "op", state: "running", updatedAt: 10 } });
  expect(enrichConversation(current, conversation({ sessionId: "other" }))).toBe(current);
  expect(enrichConversation(current, conversation({ history: { revision: "new" } }))).toBe(current);
  const changed = enrichConversation(current, conversation({ operation: { operationId: "op", state: "running", updatedAt: 5, statistics: {} } }));
  expect(changed.operation).toBe(current.operation);
});

it("does not replace a newer statistics watermark and clears a verified empty summary", () => {
  const operation = { operationId: "op", state: "succeeded", updatedAt: 10, statisticsRevision: 20, statistics: { totalTokens: 120 } };
  const current = conversation({ operation });
  const stale = enrichConversation(current, conversation({ operation: { ...operation, statisticsRevision: 19, statistics: { totalTokens: 100 } } }));
  expect(stale.operation?.statistics).toEqual({ totalTokens: 120 });
  expect(stale.operation?.statisticsRevision).toBe(20);
  const empty = enrichConversation(current, conversation({ operation: { ...operation, statisticsRevision: 21, statisticsPending: false, statistics: undefined } }));
  expect(empty.operation?.statistics).toBeUndefined();
  expect(empty.operation?.statisticsPending).toBe(false);
  expect(empty.operation?.statisticsRevision).toBe(21);
});

it("retains loaded workspace change presentation while a same-revision refresh is still pending", () => {
  const workspaceChanges = [{ changeRef: "chg_1", status: "applied" }];
  const loaded = conversation({
    detailsPending: false,
    historyRows: [row("canonical", { workspaceChanges })],
  });
  const pending = conversation({ detailsPending: true });
  const retained = retainPendingConversationDetails(loaded, pending);
  expect(retained.detailsPending).toBe(true);
  expect(retained.historyRows[0]?.workspaceChanges).toEqual(workspaceChanges);
  const secondPending = conversation({ detailsPending: true });
  const retainedAgain = retainPendingConversationDetails(retained, secondPending);
  expect(retainedAgain.detailsPending).toBe(true);
  expect(retainedAgain.historyRows[0]?.workspaceChanges).toEqual(workspaceChanges);
  const changedRevision = conversation({
    detailsPending: true,
    history: { revision: "next-revision" },
  });
  expect(retainPendingConversationDetails(loaded, changedRevision)).toBe(changedRevision);
  const otherSession = conversation({ detailsPending: true, sessionId: "other" });
  expect(retainPendingConversationDetails(loaded, otherSession)).toBe(otherSession);
});
