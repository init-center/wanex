import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { WorkspaceChangeSummary } from "@wanex/assistant";
import type { ConversationHistoryRow, Snapshot } from "../src/application/model.js";
import type { Client } from "../src/client/contracts.js";
import { groupWorkspaceChanges, groupFilePaths, groupHasCompleteFiles } from "../src/ui/conversation/workspace-change-groups.js";
import { WorkspaceChangeGroupCard, WorkspaceChangeGroupDetails } from "../src/ui/conversation/workspace-change-group.js";
import { conversationResults, ResultReaderContext } from "../src/ui/resources/results.js";

const create: WorkspaceChangeSummary = { kind: "assistant.workspace-change", changeRef: "create", groupRef: "turn-root", createdAt: 1, changeKind: "direct", folder: "project", status: "applied", available: true, actions: ["undo"], totalFileCount: 1, files: [{ path: "weather.py", kind: "create" }] };
const update: WorkspaceChangeSummary = { ...create, changeRef: "update", createdAt: 2, files: [{ path: "weather.py", kind: "update" }] };
const row = (id: string, changes: WorkspaceChangeSummary[]): ConversationHistoryRow => ({ id, role: "assistant", workspaceChanges: changes, parts: [], capabilityRequests: [], createdAt: 1 } as unknown as ConversationHistoryRow);
let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); const host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

it("groups sequential edits once per admitted turn/root, without merging transactions or same-named roots", () => {
  const rows = [row("one", [create]), row("two", [update, { ...update, changeRef: "other", groupRef: "another-turn-or-root" }])];
  const groups = groupWorkspaceChanges(rows);
  expect(groups).toHaveLength(2);
  expect(groups[0]?.changes.map(change => change.changeRef)).toEqual(["create", "update"]);
  expect(groups[0]?.rowId).toBe("two");
  expect(groupFilePaths(groups[0]!)).toEqual(["weather.py"]);
  const snapshot = { conversation: { sessionId: "session", historyRows: rows }, view: {} } as unknown as Snapshot;
  expect(conversationResults(snapshot)).toHaveLength(2);
  expect(groupWorkspaceChanges([{ ...rows[0]!, superseded: true }])).toEqual([]);
});
it("keeps pending proposals and failures explicit and never lets an older applied summary hide a conflict", () => {
  expect(groupWorkspaceChanges([row("one", [create]), row("two", [{ ...create, status: "conflicted" }])])).toEqual([]);
  expect(groupWorkspaceChanges([row("one", [{ ...create, changeKind: "proposal" }, { ...update, status: "failed" }])])).toEqual([]);
  const { groupRef: _ref, ...unscoped } = create;
  expect(groupWorkspaceChanges([row("one", [unscoped])])).toEqual([]);
  const partial = groupWorkspaceChanges([row("one", [{ ...create, totalFileCount: 20 }])])[0]!;
  expect(groupHasCompleteFiles(partial)).toBe(false);
});
it("opens one stable result entry without reading or replaying any change", async () => {
  const group = groupWorkspaceChanges([row("one", [create, update])])[0]!;
  const dispatchAction = vi.fn(); const open = vi.fn();
  const client = { dispatchAction } as unknown as Client;
  await act(async () => root.render(<ResultReaderContext.Provider value={open}><WorkspaceChangeGroupCard group={group} sessionId="session" client={client} onSnapshot={vi.fn()} onError={vi.fn()} /></ResultReaderContext.Provider>));
  expect(document.querySelectorAll('[data-ui-workspace-change-group]')).toHaveLength(1);
  expect(document.body.textContent).toContain("weather.py");
  expect(document.body.textContent).not.toContain("2 edits");
  await act(async () => document.querySelector<HTMLButtonElement>("button")!.click());
  expect(open).toHaveBeenCalledWith(JSON.stringify(["session", "change-group", "turn-root"]), expect.objectContaining({ changeGroup: group }));
  expect(dispatchAction).not.toHaveBeenCalled();
});
it("keeps each original review and undo, latest first, with no eager detail requests", async () => {
  const group = groupWorkspaceChanges([row("one", [create, update])])[0]!;
  const dispatchAction = vi.fn(async (action) => ({ ok: true, action: action.type, snapshot: {} as Snapshot }));
  await act(async () => root.render(<WorkspaceChangeGroupDetails group={group} sessionId="session" client={{ dispatchAction } as unknown as Client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  const cards = document.querySelectorAll('[data-ui-workspace-change]');
  expect(cards).toHaveLength(2);
  expect(cards[0]?.textContent).toContain("Modified");
  expect(cards[1]?.textContent).toContain("Created");
  expect(dispatchAction).not.toHaveBeenCalled();
  const undo = Array.from(cards[0]!.querySelectorAll("button")).find(button => button.textContent === "Undo")!;
  await act(async () => undo.click());
  expect(dispatchAction.mock.calls[0]?.[0]).toMatchObject({ type: "undo-workspace-change", input: { sessionId: "session", changeRef: "update" } });
});

it("retains chronological result ordering and marks an undone group", async () => {
  const early = { ...row("early", []), parts: [{ key: "image", type: "resource" as const, resourceId: "image", sha256: "a".repeat(64), kind: "image" as const, mediaType: "image/png", sizeBytes: 1 }] };
  const rows = [early, row("late", [{ ...create, status: "undone" }])];
  const entries = conversationResults({ view: {}, conversation: { sessionId: "session", historyRows: rows } } as unknown as Snapshot);
  expect(entries[0]).toHaveProperty("changeGroup");
  expect(entries[1]).toHaveProperty("resource");
  await act(async () => root.render(<WorkspaceChangeGroupCard group={groupWorkspaceChanges(rows)[0]!} client={{} as Client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  expect(document.body.textContent).toContain("Undone");
});

it("uses observed net files as primary review and retains transactions only in history", async () => {
  const observed: WorkspaceChangeSummary = { ...create, changeKind: "observed", status: "observed", changeRef: "observed", actions: [], totalFileCount: 2, files: [{ path: "weather.py", kind: "create" }, { path: "report.md", kind: "create" }] };
  const group = groupWorkspaceChanges([row("one", [create, update, observed])])[0]!;
  expect(groupFilePaths(group)).toEqual(["weather.py", "report.md"]);
  const dispatchAction = vi.fn(async action => ({ ok: true, action: action.type, snapshot: {} as Snapshot, value: { ...observed, files: observed.files } }));
  await act(async () => root.render(<WorkspaceChangeGroupDetails group={group} sessionId="session" client={{ dispatchAction } as unknown as Client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  const history = document.querySelector("[data-ui-disclosure]")!;
  expect(disclosureOpen(history)).toBe(false);
  expect(history.textContent).toContain("Edit history");
  expect(document.querySelector('[data-ui-workspace-change="observed"]')?.textContent).not.toContain("Undo");
  expect(dispatchAction.mock.calls.every(([action]) => action.type === "read-workspace-change" && action.input.changeRef === "observed")).toBe(true);
  expect(groupFilePaths({ ...group, changes: [{ ...observed, totalFileCount: 0, files: [] }, create] })).toEqual([]);
});

it("keeps Edit history open across Undo/Reapply when observed net diff disappears and returns", async () => {
  const observed: WorkspaceChangeSummary = { ...create, changeKind: "observed", status: "observed", changeRef: "observed", actions: [], totalFileCount: 1, files: [{ path: "weather.py", kind: "create" }] };
  const undone: WorkspaceChangeSummary = { ...create, status: "undone", actions: ["reapply"] };
  const appliedGroup = groupWorkspaceChanges([row("one", [create, observed])])[0]!;
  const undoneGroup = groupWorkspaceChanges([row("one", [undone])])[0]!;
  const otherGroup = { ...appliedGroup, groupRef: "other-turn-root" };
  const dispatchAction = vi.fn(async action => ({ ok: true, action: action.type, snapshot: {} as Snapshot, value: { ...observed, files: observed.files } }));
  const client = { dispatchAction } as unknown as Client;

  await act(async () => root.render(<WorkspaceChangeGroupDetails group={appliedGroup} sessionId="session" client={client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  expect(disclosureOpen(document.querySelector("[data-ui-disclosure]")!)).toBe(false);
  await act(async () => { await setDisclosureOpen(document.querySelector("[data-ui-disclosure]")!, true); });
  expect(disclosureOpen(document.querySelector("[data-ui-disclosure]")!)).toBe(true);

  await act(async () => root.render(<WorkspaceChangeGroupDetails group={undoneGroup} sessionId="session" client={client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  expect(document.querySelector("[data-ui-disclosure]")).toBeNull();
  expect(document.querySelector('[data-ui-workspace-change="direct"]')?.textContent).toContain("Reapply");

  await act(async () => root.render(<WorkspaceChangeGroupDetails group={appliedGroup} sessionId="session" client={client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  expect(disclosureOpen(document.querySelector("[data-ui-disclosure]")!)).toBe(true);

  await act(async () => root.render(<WorkspaceChangeGroupDetails group={otherGroup} sessionId="session" client={client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  expect(disclosureOpen(document.querySelector("[data-ui-disclosure]")!)).toBe(false);
});
