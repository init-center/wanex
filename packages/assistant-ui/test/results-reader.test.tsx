import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { WorkspaceChangeSummary } from "@wanex/assistant";
import type { Snapshot } from "../src/application/model.js";
import type { Client } from "../src/client/contracts.js";
import { PopoutCardContext } from "../src/ui/cards/card-context.js";
import { ResultsReader } from "../src/ui/resources/reader.js";
import { changedResultFiles, retainOpenResultHistory, type ResultEntry } from "../src/ui/resources/results.js";

const change: WorkspaceChangeSummary = { kind: "assistant.workspace-change", changeRef: "direct", changeKind: "direct", groupRef: "turn-root", folder: "project", status: "applied", available: true, actions: ["undo"], totalFileCount: 1, files: [{ path: "note.txt", kind: "update" }] };
const observed: WorkspaceChangeSummary = { ...change, changeRef: "observed", changeKind: "observed", status: "observed", actions: [] };
const group: ResultEntry = { key: "group", sessionId: "session", changeGroup: { groupRef: "turn-root", rowId: "row", changes: [observed, change] } };
const remaining: ResultEntry = { ...group, changeGroup: { ...group.changeGroup, changes: [observed] } };
const conflicted: WorkspaceChangeSummary = { ...change, status: "conflicted", actions: [] };
const conflict: ResultEntry = { key: "direct", sessionId: "session", change: conflicted };
let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); const host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

it("does not feed a detail read's compact snapshot back into group membership or reread on remount", async () => {
  const compact: ResultEntry = { ...group, changeGroup: { ...group.changeGroup, changes: [change] } };
  const dispatchAction = vi.fn<Client["dispatchAction"]>(async action => {
    if (dispatchAction.mock.calls.length > 4) return new Promise(() => {});
    if (action.type !== "read-workspace-change") throw new Error("Unexpected mutation");
    return { ok: true, action: action.type, snapshot: { generatedAt: action.input.changeRef === "observed" ? 1 : 2 } as Snapshot,
      output: { kind: "web.workspace-change-action", action: action.type,
        result: { ...(action.input.changeRef === "observed" ? observed : change), files: [{ path: "note.txt", kind: "update", before: { text: "before", truncated: false }, after: { text: "after", truncated: false } }] } } };
  });
  const client = { dispatchAction } as unknown as Client;
  const adopt = vi.fn();
  function Harness() {
    const [entry, setEntry] = useState(group);
    return <ResultsReader entries={[entry]} selectedKey="group" select={vi.fn()} close={vi.fn()} narrow={false} embedded
      client={client} onError={vi.fn()} onSnapshot={snapshot => { adopt(snapshot); setEntry(snapshot.generatedAt === 1 ? compact : group); }} />;
  }
  await act(async () => root.render(<Harness />));
  expect(dispatchAction.mock.calls.map(([action]) => action.type === "read-workspace-change" && action.input.changeRef)).toEqual(["observed"]);
  expect(adopt).not.toHaveBeenCalled();
  expect(document.querySelector('[data-ui-workspace-review-state="ready"]')?.textContent).toContain("after");
  expect(disclosureOpen(document.querySelector("[data-ui-disclosure]")!)).toBe(false);
});

it("lists individual files with the latest exact review owner without merging different sessions or folders", () => {
  const latest = { ...conflict, change: { ...change, files: [{ path: "note.txt", kind: "delete" as const }] } };
  const otherSession = { ...group, key: "other-session", sessionId: "other" };
  const otherFolder = { ...conflict, key: "other-folder", change: { ...change, folder: "another" } };
  const result = changedResultFiles([latest, group, otherSession, otherFolder]);
  expect(result.complete).toBe(true);
  expect(result.files).toEqual([
    { entry: latest, path: "note.txt", kind: "delete", folder: "project" },
    { entry: otherSession, path: "note.txt", kind: "update", folder: "project" },
    { entry: otherFolder, path: "note.txt", kind: "update", folder: "another" },
  ]);
});

it("keeps partial review access without presenting the number of rows as a file count or reading details", async () => {
  const partial = { ...conflict, change: { ...change, totalFileCount: 12 } };
  const dispatchAction = vi.fn();
  await act(async () => root.render(<ResultsReader entries={[partial]} selectedKey={undefined} select={vi.fn()} close={vi.fn()} narrow={false} embedded
    client={{ dispatchAction } as unknown as Client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  expect(document.querySelector('[data-ui-result-section="changes"] h3')?.textContent).toBe("Changed files");
  expect(document.querySelectorAll('[data-ui-result-entry]')).toHaveLength(2);
  expect(dispatchAction).not.toHaveBeenCalled();
  expect(changedResultFiles([partial]).complete).toBe(false);
});

it("keeps a conflict review distinct from file counts and labels identical paths in different roots", async () => {
  const other: ResultEntry = { ...group, key: "other-root", changeGroup: { ...group.changeGroup, changes: [{ ...change, folder: "other-project" }] } };
  const dispatchAction = vi.fn();
  const select = vi.fn();
  await act(async () => root.render(<ResultsReader entries={[conflict, group, other]} selectedKey={undefined} select={select} close={vi.fn()} narrow={false} embedded
    client={{ dispatchAction } as unknown as Client} onSnapshot={vi.fn()} onError={vi.fn()} />));
  expect(document.querySelector('[data-ui-result-section="changes"] h3')?.textContent).toBe("Changed files2");
  expect(document.querySelectorAll('[data-ui-result-entry]')).toHaveLength(3);
  const issue = document.querySelector<HTMLButtonElement>('[data-ui-result-attention="true"]')!;
  expect(issue.textContent).toContain("Conflict");
  expect(issue.textContent).toContain("project");
  const otherRoot = document.querySelector('[data-ui-result-folder="other-project"]');
  expect(otherRoot?.textContent).toContain("note.txt");
  expect(otherRoot?.textContent).toContain("other-project");
  await act(async () => issue.click());
  expect(select).toHaveBeenCalledExactlyOnceWith(conflict.key);
  expect(dispatchAction).not.toHaveBeenCalled();
});

it("keeps the open preview and exact conflict details when its transaction leaves the net-change group", async () => {
  const snapshot = {} as Snapshot;
  const dispatchAction = vi.fn<Client["dispatchAction"]>(async action => {
    if (action.type === "read-workspace-change") return { ok: true, action: action.type, snapshot, output: {
      kind: "web.workspace-change-action", action: action.type, result: { ...(action.input.changeRef === "direct" ? change : observed), files: [{ path: "note.txt", kind: "update", before: { text: "before", truncated: false }, after: { text: "after", truncated: false } }] },
    } };
    expect(action.type).toBe("undo-workspace-change");
    return { ok: true, action: "undo-workspace-change", snapshot, output: { kind: "web.workspace-change-action", action: "undo-workspace-change", result: {
      kind: "assistant.workspace-change-mutation", outcome: "conflicted", change: conflicted,
      conflicts: [{ path: "note.txt", reason: "content_changed" }], totalConflictCount: 1,
    } } };
  });
  const client = { dispatchAction } as unknown as Client;
  function Harness() {
    const [entries, setEntries] = useState<readonly ResultEntry[]>([group]);
    return <ResultsReader entries={entries} selectedKey="group" select={vi.fn()} close={vi.fn()} narrow={false} embedded
      client={client} onError={vi.fn()} onSnapshot={() => {
        if (dispatchAction.mock.calls.at(-1)?.[0].type === "undo-workspace-change") setEntries([remaining, conflict]);
      }} />;
  }
  await act(async () => root.render(<Harness />));
  await act(async () => setDisclosureOpen(document.querySelector("[data-ui-disclosure]"), true));
  const direct = document.querySelector('[data-ui-workspace-change="direct"]')!;
  const button = (label: string) => [...direct.querySelectorAll("button")].find(node => node.textContent?.trim() === label)!;
  await act(async () => button("Review changes").click());
  const preview = direct.querySelector('[data-ui-workspace-review-state="ready"]')!;
  expect(preview.textContent).toContain("before");
  await act(async () => button("Undo").click());
  expect(document.querySelector('[data-ui-workspace-change="direct"]')).toBe(direct);
  expect(direct.querySelector('[data-ui-workspace-review-state="ready"]')).toBe(preview);
  expect(direct.querySelector('[data-ui-workspace-conflicts]')?.textContent).toContain("note.txt");
  expect(direct.querySelector('[data-ui-workspace-conflicts]')?.textContent).toContain("The file has changed");
  expect(direct.textContent).toContain("Conflict");
  expect(dispatchAction.mock.calls.filter(([action]) => action.type === "undo-workspace-change")).toHaveLength(1);
  expect(dispatchAction.mock.calls.flatMap(([action]) => action.type === "read-workspace-change" ? [action.input.changeRef] : [])).toEqual(["observed", "direct"]);
});

it("uses only current same-session/root authority and drops removed or newly selected history", () => {
  expect(retainOpenResultHistory(remaining, group, [remaining, conflict])).toMatchObject({ changeGroup: { changes: [observed, conflicted] } });
  const denied = { ...conflict, change: { ...conflicted, available: false } };
  expect(retainOpenResultHistory(remaining, group, [remaining, denied])).toMatchObject({ changeGroup: { changes: [observed, denied.change] } });
  for (const entry of [undefined, { ...conflict, sessionId: "other" }, { ...conflict, change: { ...conflicted, groupRef: "other" } }]) {
    expect(retainOpenResultHistory(remaining, group, entry ? [remaining, entry] : [remaining])).toBe(remaining);
  }
  const other = { ...remaining, key: "other" };
  expect(retainOpenResultHistory(other, group, [other, conflict])).toBe(other);
  expect(retainOpenResultHistory(undefined, group, [remaining, conflict])).toBeUndefined();
});

it("returns from a single file to its exact list button without replaying any mutation", async () => {
  const entry: ResultEntry = { key: "file", sessionId: "session", resource: { kind: "file", resourceId: "zip", sha256: "a".repeat(64), sizeBytes: 0, mediaType: "application/zip", label: "source.zip" } };
  const dispatchAction = vi.fn();
  function Harness() {
    const [selected, select] = useState<string>();
    return <ResultsReader entries={[entry]} selectedKey={selected} select={select} close={vi.fn()} narrow={false} embedded
      client={{ dispatchAction } as unknown as Client} onSnapshot={vi.fn()} onError={vi.fn()}/>;
  }
  await act(async () => root.render(<Harness/>));
  const row = document.querySelector<HTMLButtonElement>('[data-ui-result-entry="file"]')!;
  await act(async () => { row.focus(); row.click(); });
  const back = document.querySelector<HTMLButtonElement>('[data-ui-action="all-results"]')!;
  expect(back).not.toBeNull();
  expect(document.activeElement).toBe(back);
  await act(async () => back.click());
  const returned = document.querySelector<HTMLButtonElement>('[data-ui-result-entry="file"]')!;
  expect(document.activeElement).toBe(returned);
  expect(dispatchAction).not.toHaveBeenCalled();
});

it("offers no speculative read or write from the results empty state", async () => {
  const dispatchAction = vi.fn();
  await act(async () => root.render(<ResultsReader entries={[]} selectedKey={undefined} select={vi.fn()} close={vi.fn()} narrow={false} embedded
    client={{ dispatchAction } as unknown as Client} onSnapshot={vi.fn()} onError={vi.fn()}/>));
  expect(document.querySelector('[data-ui-workbench-empty]')?.textContent).toContain("No results in this conversation");
  expect(document.querySelector('[data-ui-results-reader] button')).toBeNull();
  expect(dispatchAction).not.toHaveBeenCalled();
});

it("returns to the same result identity when a new file reorders the list during preview", async () => {
  const entry: ResultEntry = { key: "original", sessionId: "session", resource: { kind: "file", resourceId: "original", sha256: "a".repeat(64), sizeBytes: 0, mediaType: "application/zip", label: "original.zip" } };
  const incoming: ResultEntry = { ...entry, key: "incoming", resource: { ...entry.resource, resourceId: "incoming", label: "incoming.zip" } };
  let refresh!: () => void;
  function Harness() {
    const [entries, setEntries] = useState<readonly ResultEntry[]>([entry]);
    const [selected, select] = useState<string>();
    refresh = () => setEntries([incoming, entry]);
    return <ResultsReader entries={entries} selectedKey={selected} select={select} close={vi.fn()} narrow={false} embedded
      client={{ dispatchAction: vi.fn() } as unknown as Client} onSnapshot={vi.fn()} onError={vi.fn()}/>;
  }
  await act(async () => root.render(<Harness/>));
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-result-entry="original"]')!.click());
  await act(async () => refresh());
  await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-action="all-results"]')!.click());
  expect(document.activeElement).toBe(document.querySelector('[data-ui-result-entry="original"]'));
});

it("renders docked interactive cards framelessly inside the workbench pane with a pop-out header action", async () => {
  const htmlEntry: ResultEntry = {
    key: "card-1",
    sessionId: "ses_dock",
    resource: {
      kind: "artifact",
      resourceId: "res_dock_1",
      sha256: "b".repeat(64),
      sizeBytes: 128,
      mediaType: "text/html",
      label: "Docked Lab",
    },
  };
  const openCardPopout = vi.fn();
  const client = {
    dispatchAction: vi.fn(),
    prepareResourceDelivery: vi.fn(() => new Promise(() => {})),
    releaseResourceDelivery: vi.fn(async () => {}),
  } as unknown as Client;

  await act(async () =>
    root.render(
      <PopoutCardContext.Provider value={{ openCardPopout }}>
        <ResultsReader
          entries={[htmlEntry]}
          selectedKey="card-1"
          select={vi.fn()}
          close={vi.fn()}
          narrow={false}
          embedded
          client={client}
          onSnapshot={vi.fn()}
          onError={vi.fn()}
        />
      </PopoutCardContext.Provider>,
    ),
  );

  expect(document.querySelector('[data-ui-result-card="html-artifact"]')).toBeTruthy();
  expect(document.querySelector('[data-ui-card-frame][data-detached="true"]')).toBeTruthy();
  expect(document.querySelector("[data-ui-card-floating-actions]")).toBeNull();

  const popoutBtn = document.querySelector<HTMLButtonElement>('[data-ui-action="popout-result"]');
  expect(popoutBtn).toBeTruthy();
  await act(async () => {
    popoutBtn!.click();
  });
  expect(openCardPopout).toHaveBeenCalledWith(
    expect.objectContaining({
      protocol: "html-artifact",
      sessionId: "ses_dock",
      resourceId: "res_dock_1",
      title: "Docked Lab",
    }),
  );
});
