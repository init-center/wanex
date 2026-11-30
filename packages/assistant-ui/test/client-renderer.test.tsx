import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom

import { createHash, webcrypto } from "node:crypto";
import { act, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createHttpClient,
  App,
  mountClient,
  type Client,
  type ClientEvent,
  type PreparedResourceDelivery,
} from "../src/client/index.js";
import type { Action, ActionResult, Snapshot } from "../src/application/model.js";
import type { ScheduleDefinition } from "@wanex/assistant";
import { STYLESHEET } from "../src/generated/stylesheet.js";
import { chooseOption } from "./support/select.js";
import { stream } from "./support/stream.js";

const mounted: Array<{ unmount(): void; root?: import("react-dom/client").Root }> = [];

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));

afterEach(async () => {
  await act(async () => {
    while (mounted.length > 0) mounted.pop()?.unmount();
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("Web client", () => {
  it("updates an automatic session title in place without moving rows, replacing the reader or disturbing the draft", async () => {
    const initial = sessionLibrarySnapshot();
    let current = initial;
    let listener: ((event: ClientEvent) => void) | undefined;
    const client: Client = { ...createClient(initial), readSnapshot: async () => current,
      subscribe(next) { listener = next; return () => {}; } };
    await mount(client, initial);
    const row = requiredElement('[data-ui-session="session_react"]');
    const answer = requiredElement('[data-ui-conversation-row="row_assistant"]');
    const input = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Keep my unsent draft");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    });
    const order = [...document.querySelectorAll("[data-ui-session]")].map(node => node.getAttribute("data-ui-session"));
    current = renameLibrarySession(initial, "session_react", "优化对话切换性能");
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => row.querySelector("[data-ui-session-title]")?.textContent === "优化对话切换性能");
    expect(document.querySelector('[data-ui-session="session_react"]')).toBe(row);
    expect(document.querySelector('[data-ui-conversation-row="row_assistant"]')).toBe(answer);
    expect(document.querySelector("[data-ui-composer] textarea")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("Keep my unsent draft");
    expect([...document.querySelectorAll("[data-ui-session]")].map(node => node.getAttribute("data-ui-session"))).toEqual(order);
  });

  it.each([true, false])("keeps the cached usage layout independently of optional read scheduling (%s)", async pending => {
    const base = runningSnapshot();
    const snapshot: Snapshot = { ...base, conversation: { ...base.conversation, detailsPending: false,
      operation: { ...base.conversation.operation!, statisticsPending: pending } } };
    const client = { ...createClient(snapshot), readConversation: vi.fn() };
    await mount(client, snapshot);
    expect(document.querySelector("[data-ui-statistics-slot]") !== null).toBe(pending);
    expect(document.querySelector("[data-ui-conversation-statistics]")).toBeNull();
    expect(client.readConversation).not.toHaveBeenCalled();
  });
  it("keeps an imported transcript without operation usage free of a temporary footer", async () => {
    const base = baseSnapshot();
    const snapshot: Snapshot = { ...base, conversation: { ...base.conversation, detailsPending: true } };
    await mount(createClient(snapshot), snapshot);
    expect(document.querySelector("[data-ui-conversation-row]")).not.toBeNull();
    expect(document.querySelector("[data-ui-statistics-slot]")).toBeNull();
  });
  it("uses the saved send shortcut and keeps IME, Enter and Shift+Enter available for composing", async () => {
    const base = baseSnapshot();
    const snapshot = { ...base, status: { ok: true, value: { state: { preferences: { theme: "system", density: "comfortable", sendKey: "mod-enter" } } } } } as unknown as Snapshot;
    const client = createClient(snapshot), actions = vi.spyOn(client, "dispatchAction");
    await mount(client, snapshot);
    await act(async () => {
      const input = document.querySelector<HTMLTextAreaElement>("[data-ui-composer] textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Keep this draft");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const input = document.querySelector<HTMLTextAreaElement>("[data-ui-composer] textarea")!;
    for (const init of [{ key: "Enter" }, { key: "Enter", ctrlKey: true, shiftKey: true }, { key: "Enter", metaKey: true, isComposing: true }]) {
      await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true })));
    }
    expect(actions).not.toHaveBeenCalled();
    expect(input.value).toBe("Keep this draft");
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })));
    expect(actions.mock.calls.some(([action]) => action.type === "submit-conversation")).toBe(true);
  });
  it("hides reasoning as a display preference without removing the answer or copying process text", async () => {
    const base = baseSnapshot();
    const snapshot = { ...base, status: { ok: true, value: { state: { preferences: { theme: "system", density: "comfortable", showReasoning: false } } } }, conversation: { ...base.conversation, historyRows: base.conversation.historyRows.map(row => row.role !== "assistant" ? row : { ...row, parts: [{ key: "reasoning", type: "reasoning", text: "Private process detail" }, ...row.parts] }) } } as unknown as Snapshot;
    await mount(createClient(snapshot), snapshot);
    expect(document.querySelector("[data-ui-reasoning]")).toBeNull();
    expect(document.body.textContent).not.toContain("Private process detail");
    expect(document.body.textContent).toContain("Result");
    expect(snapshot.conversation.historyRows[1]?.parts[0]).toMatchObject({ type: "reasoning", text: "Private process detail" });
  });
  it.each(["digest", "session", "oversize"] as const)(
    "rejects %s mismatches in a text result and releases the lease",
    async (failure) => {
      vi.stubGlobal("crypto", webcrypto);
      const content = new TextEncoder().encode("verified result");
      const digest = createHash("sha256").update(content).digest("hex");
      const base = baseSnapshot();
      const snapshot: Snapshot = {
        ...base,
        conversation: {
          ...base.conversation,
          historyRows: base.conversation.historyRows.map((row) =>
            row.role === "assistant"
              ? {
                  ...row,
                  parts: [
                    {
                      type: "resource",
                      key: "doc",
                      resourceId: "doc",
                      sha256: digest,
                      sizeBytes: content.byteLength,
                      kind: "document",
                      mediaType: "text/plain",
                    },
                  ],
                }
              : row,
          ),
        },
      };
      const release = vi.fn(async () => {});
      const fetch = vi.fn(
        async () =>
          new Response(
            failure === "digest"
              ? new Uint8Array(content.byteLength)
              : new Uint8Array(content.byteLength + 1),
          ),
      );
      vi.stubGlobal("fetch", fetch);
      await mount({
        ...createClient(snapshot),
        prepareResourceDelivery: async (request) => ({
          ...request,
          ...(failure === "session" ? { sessionId: "foreign" } : {}),
          kind: "web.resource-delivery",
          url: "/text",
          resourceKind: "document",
          mediaType: "text/plain",
          sizeBytes: content.byteLength,
          expiresAt: Date.now() + 60000,
        }),
        releaseResourceDelivery: release,
      });
      await act(async () => requiredButton("Open result").click());
      await waitFor(() => document.querySelector("[data-ui-results-reader] [role=alert]") !== null);
      expect(document.querySelector("[data-ui-results-reader] pre")).toBeNull();
      expect(release).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledTimes(failure === "session" ? 0 : 1);
    },
  );
  it("opens immutable Markdown in one reader without remounting the conversation or erasing drafts", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const content = new TextEncoder().encode(
      "# Readable result\n\n**Ready** <script>bad()</script>",
    );
    const digest = createHash("sha256").update(content).digest("hex");
    const base = baseSnapshot();
    const snapshot: Snapshot = {
      ...base,
      conversation: {
        ...base.conversation,
        historyRows: base.conversation.historyRows.map((row) =>
          row.role === "assistant"
            ? {
                ...row,
                parts: [
                  {
                    type: "resource",
                    key: "doc",
                    resourceId: "doc",
                    sha256: digest,
                    sizeBytes: content.byteLength,
                    kind: "document",
                    mediaType: "text/markdown",
                  },
                ],
              }
            : row,
        ),
      },
    };
    const release = vi.fn(async () => {});
    const prepare = vi.fn(
      async (
        request: Parameters<NonNullable<Client["prepareResourceDelivery"]>>[0],
      ): Promise<PreparedResourceDelivery> => ({
        ...request,
        kind: "web.resource-delivery",
        url: "/result",
        resourceKind: "document",
        mediaType: "text/markdown",
        sizeBytes: content.byteLength,
        expiresAt: Date.now() + 60000,
      }),
    );
    const fetch = vi.fn(async () => new Response(content));
    vi.stubGlobal("fetch", fetch);
    await mount({
      ...createClient(snapshot),
      prepareResourceDelivery: prepare,
      releaseResourceDelivery: release,
    });
    const input = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    await setTextarea(input, "Keep my draft");
    expect(prepare).not.toHaveBeenCalled();
    await act(async () => requiredButton("Open result").click());
    await waitFor(() => document.querySelector("[data-ui-results-reader] h1") !== null);
    expect(document.querySelector("[data-ui-results-reader] h1")?.textContent).toBe(
      "Readable result",
    );
    expect(document.querySelector("[data-ui-results-reader] script")).toBeNull();
    expect(document.querySelector("[data-ui-composer] textarea")).toBe(input);
    expect(input.value).toBe("Keep my draft");
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    await act(async () => requiredButton("Close panel").click());
    expect(document.querySelector("[data-ui-results-reader]")).toBeNull();
    expect(input.value).toBe("Keep my draft");
  });

  it("releases a late text delivery after closing and never fetches or publishes it", async () => {
    let finish!: (delivery: PreparedResourceDelivery) => void;
    const snapshot = nonImageResourceSnapshot(baseSnapshot());
    const release = vi.fn(async () => {});
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await mount({
      ...createClient(snapshot),
      prepareResourceDelivery: () =>
        new Promise((done) => {
          finish = done;
        }),
      releaseResourceDelivery: release,
    });
    await act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find((button) => button.textContent === "Open result")!
        .click(),
    );
    await act(async () => requiredButton("Close panel").click());
    await act(async () =>
      finish({
        kind: "web.resource-delivery",
        url: "/late",
        resourceId: "resource_artifact",
        sha256: "c".repeat(64),
        resourceKind: "artifact",
        purpose: "preview",
        mediaType: "application/json",
        sizeBytes: 2048,
        sessionId: snapshot.conversation.sessionId!,
        expiresAt: Date.now() + 60000,
      }),
    );
    expect(release).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(document.querySelector("[data-ui-results-reader]")).toBeNull();
  });

  it("adopts a live next-message prediction with Tab into an editable draft without sending", async () => {
    const f = await predictionFixture();
    expect(f.request).not.toHaveBeenCalled();
    await f.complete();
    await waitFor(() => document.querySelector("[data-ui-composer-prediction]") !== null);
    const input = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("把方案整理成实施步骤");
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(async () => input.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(true);
    expect(input.value).toBe("把方案整理成实施步骤");
    expect(f.dispatch).not.toHaveBeenCalled();
    expect(document.querySelector("[data-ui-composer-prediction]")).toBeNull();
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      ),
    );
    expect(f.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "submit-conversation",
        input: expect.objectContaining({ text: "把方案整理成实施步骤" }),
      }),
      expect.anything(),
    );
  });

  it("never predicts on historical completion or when disabled", async () => {
    const f = await predictionFixture({ historical: true });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(f.request).not.toHaveBeenCalled();
  });

  it("does not call the model when predictions are disabled", async () => {
    const f = await predictionFixture({ disabled: true });
    await f.complete();
    expect(f.request).not.toHaveBeenCalled();
  });

  it("observes a submitted response even when its returned snapshot is already complete", async () => {
    const f = await predictionFixture({ historical: true, newConversation: true });
    await setTextarea(
      requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea"),
      "Follow this up",
    );
    await submitComposer();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-ui-composer-prediction]")).not.toBeNull();
  });

  it("dismisses a prediction with Escape, preserves Shift+Tab and ignores IME keys", async () => {
    const f = await predictionFixture();
    await f.complete();
    await waitFor(() => document.querySelector("[data-ui-composer-prediction]") !== null);
    const input = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    for (const init of [
      { key: "Tab", shiftKey: true },
      { key: "Tab", isComposing: true },
      { key: "Enter", keyCode: 229 },
    ]) {
      const key = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      await act(async () => input.dispatchEvent(key));
      expect(key.defaultPrevented).toBe(false);
      expect(input.value).toBe("");
    }
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
    );
    expect(document.querySelector("[data-ui-composer-prediction]")).toBeNull();
    await f.complete();
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(f.dispatch).not.toHaveBeenCalled();
  });

  it("cancels an in-flight prediction on typing and rejects its late result even after clearing", async () => {
    let resolve!: (result: import("@wanex/assistant/surface").ComposerPredictionResult) => void;
    const f = await predictionFixture({
      reply: () =>
        new Promise((done) => {
          resolve = done;
        }),
    });
    await f.complete();
    await waitFor(() => f.request.mock.calls.length === 1);
    const input = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    await setTextarea(input, "我的草稿");
    expect(f.cancel).toHaveBeenCalledTimes(1);
    await act(async () =>
      resolve({
        kind: "assistant.composer-prediction",
        operationId: "operation_react",
        text: "迟到的建议",
      }),
    );
    expect(input.value).toBe("我的草稿");
    await setTextarea(input, "");
    expect(document.querySelector("[data-ui-composer-prediction]")).toBeNull();
    expect(f.request).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("keeps an in-flight suggestion across an assistant switch when assistant bound is %s", async assistantBound => {
    type Prediction = import("@wanex/assistant/surface").ComposerPredictionResult;
    let resolve!: (result: Prediction) => void;
    const f = await predictionFixture({
      assistants: true,
      reply: () => new Promise<Prediction>(done => { resolve = done; }),
    });
    await f.complete();
    expect(f.request).toHaveBeenCalledTimes(1);
    await f.choose("asst_reviewer");
    await act(async () => resolve({
      kind: "assistant.composer-prediction",
      operationId: "operation_react",
      text: "把方案整理成实施步骤",
      ...(assistantBound ? { assistantBound: true } : {}),
    }));
    const hint = () => document.querySelector("[data-ui-composer-prediction]");
    expect(Boolean(hint())).toBe(!assistantBound);
    await f.choose("default");
    expect(hint()).not.toBeNull();
    await f.choose("asst_reviewer");
    expect(Boolean(hint())).toBe(!assistantBound);
    expect(f.cancel).not.toHaveBeenCalled();
    expect(f.request).toHaveBeenCalledTimes(1);

    if (!assistantBound) {
      const input = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
      input.focus();
      await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
      expect(input.value).toBe("把方案整理成实施步骤");
      expect(f.dispatch.mock.calls.every(([action]) => action.type === "list-assistants")).toBe(true);
    }
  });

  it("uses the coarse-pointer adoption control without submitting", async () => {
    const f = await predictionFixture();
    await f.complete();
    await waitFor(() => document.querySelector("[data-ui-composer-prediction]") !== null);
    await act(async () => requiredButton("Use suggested message").click());
    expect(requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea").value).toBe(
      "把方案整理成实施步骤",
    );
    expect(f.dispatch).not.toHaveBeenCalled();
  });

  it("shares concurrent project reads between group details and sources without caching a settled result", async () => {
    const snapshot = teamSnapshot({ mode: "coordinated" });
    const client = createClient(snapshot);
    const originalDispatch = client.dispatchAction.bind(client);
    let complete!: (result: ActionResult) => void;
    let request!: Action;
    const dispatch = vi.spyOn(client, "dispatchAction").mockImplementation((action) => {
      if (action.type !== "read-group-folders") return originalDispatch(action);
      request = action;
      return new Promise((resolve) => {
        complete = resolve;
      });
    });
    await mount(client, snapshot);
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="toggle-group-details"]').click(),
    );
    await waitFor(() => document.querySelector('[data-ui-action="open-team-sources"]') !== null);
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="open-team-sources"]').click(),
    );
    expect(dispatch.mock.calls.filter(([action]) => action.type === "read-group-folders")).toHaveLength(
      1,
    );
    const project = {
      id: `prj_${"a".repeat(64)}`,
      name: "Architecture",
      displayPath: "/work/architecture",
    };
    await act(async () =>
      complete({
        ok: true,
        action: request.type,
        snapshot,
        output: {
          kind: "web.group-folders",
          result: {
            kind: "assistant.group-folders",
            canPick: false,
            folders: [project],
            link: { revision: 1, folder: project },
          },
        },
      } as ActionResult),
    );
    const tab = requiredButton("Folder knowledge");
    expect(tab.disabled).toBe(false);
    expect(requiredElement("[data-ui-team-sources]").textContent).toContain("/work/architecture");
    expect(requiredElement("[data-ui-team-context]").textContent).toContain("Architecture");
    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-team-sources] button[aria-label="Close memory"]',
      ).click(),
    );
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="open-team-sources"]').click(),
    );
    expect(dispatch.mock.calls.filter(([action]) => action.type === "read-group-folders")).toHaveLength(
      2,
    );
    await act(async () =>
      complete({
        ok: true,
        action: request.type,
        snapshot,
        output: {
          kind: "web.group-folders",
          result: {
            kind: "assistant.group-folders",
            canPick: false,
            folders: [],
            link: { revision: 2, folder: null },
          },
        },
      } as ActionResult),
    );
    expect(requiredButton("Folder knowledge").disabled).toBe(true);
    expect(requiredElement("[data-ui-team-sources]").textContent).not.toContain(
      "/work/architecture",
    );
  });

  it("uses the approved symbols and fully hides collapsed navigation", async () => {
    const snapshot = baseSnapshot();
    const client = createClient(snapshot);
    await mount(client, snapshot);
    const navigation = requiredElement("[data-ui-session-drawer]");
    expect(
      navigation.querySelector("[data-ui-initial-focus] svg")?.getAttribute("data-ui-icon") ===
        "Plus",
    ).toBe(true);
    expect(navigation.querySelector("[data-ui-initial-focus] svg")?.getAttribute("width")).toBe(
      "18",
    );
    expect(
      navigation.querySelector('[aria-label="New group"] svg')?.getAttribute("data-ui-icon") ===
        "Plus",
    ).toBe(true);
    expect(
      navigation.querySelector('[aria-label="Open settings"] svg')?.getAttribute("data-ui-icon") ===
        "Settings2",
    ).toBe(true);
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="toggle-sidebar"]').click(),
    );
    expect(document.querySelector("[data-ui-sidebar-rail]")).toBeNull();
    expect(navigation.hasAttribute("inert")).toBe(true);
    expect(navigation.querySelector("[data-ui-icon=SquarePen]")).toBeNull();
  });

  it("keeps group identities and creation behind the approved collapsible group heading", async () => {
    const snapshot = teamSnapshot({ mode: "coordinated" });
    const client = createClient(snapshot),
      dispatch = vi.spyOn(client, "dispatchAction");
    await mount(client, snapshot);
    const disclosure = requiredElement<HTMLButtonElement>('[data-ui-action="toggle-groups"]');
    expect(
      document.querySelector('[data-ui-action="toggle-group-details"] [data-ui-icon=PanelRight]'),
    ).not.toBeNull();
    const rows = requiredElement<HTMLUListElement>("#sidebar-group-list");
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(rows.querySelector("[data-ui-team-portraits] [data-ui-avatar]")).not.toBeNull();
    expect(rows.textContent).toContain("Coordinated");
    const row = rows.querySelector("[data-ui-team-row]");
    await act(async () => disclosure.click());
    expect(rows.hidden).toBe(true);
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-session-search]").click());
    await waitFor(() => document.querySelector("[data-ui-command-search]") !== null);
    await setInput(requiredElement("[data-ui-command-search]"), "Review");
    expect(document.querySelectorAll('[data-ui-search-result^="group:"]')).toHaveLength(1);
    await act(async () => requiredButton("Close commands").click());
    expect(rows.hidden).toBe(true);
    await act(async () => disclosure.click());
    expect(rows.querySelector("[data-ui-team-row]")).toBe(row);
    expect(rows.hidden).toBe(false);
    await act(async () => disclosure.click());
    await act(async () => requiredButton("New group").click());
    await waitFor(() => document.querySelector("[data-ui-team-create-dialog]") !== null);
    expect(rows.hidden).toBe(false);
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(requiredGroupNameInput()).not.toBeNull();
    expect(dispatch.mock.calls.every(([action]) => action.type === "list-assistants")).toBe(true);
  });

  it("keeps an unsent inline edit and composer draft when another window replaces its source question", async () => {
    const base = completedSnapshot();
    const snapshot: Snapshot = {
      ...base,
      conversation: {
        ...base.conversation,
        history: { revision: "turn_original", revisions: [] },
        historyRows: base.conversation.historyRows.map((row) =>
          row.role === "user"
            ? { ...row, editSource: { rowId: row.id, cursor: "public-cursor" } }
            : row,
        ),
      },
    };
    let current = snapshot;
    let listener: ((event: ClientEvent) => void) | undefined;
    const dispatch = vi.fn<Client["dispatchAction"]>(async (action) => ({
      ok: true,
      action: action.type,
      snapshot: current,
    }));
    await mount(
      {
        readSnapshot: async () => current,
        dispatchAction: dispatch,
        subscribe(next) {
          listener = next;
          return () => {};
        },
      },
      snapshot,
    );
    const composer = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    await setTextarea(composer, "independent composer draft");
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-edit-question]").click());
    await setTextarea(
      requiredElement("[data-ui-question-editor] textarea"),
      "unsent edited question",
    );
    current = {
      ...snapshot,
      conversation: {
        ...snapshot.conversation,
        sessionId: "other_session",
        historyRows: [],
        history: { revisions: [] },
      },
      view: { ...snapshot.view, selection: { kind: "session", sessionId: "other_session" } },
    };
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    expect(document.querySelector("[data-ui-question-editor]")).toBeNull();
    current = snapshot;
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    expect(requiredElement<HTMLTextAreaElement>("[data-ui-question-editor] textarea").value).toBe(
      "unsent edited question",
    );
    current = {
      ...snapshot,
      conversation: {
        ...snapshot.conversation,
        history: { revision: "turn_other_window", revisions: [] },
        historyRows: snapshot.conversation.historyRows.filter((row) => row.role !== "user"),
      },
    };
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    expect(requiredElement<HTMLTextAreaElement>("[data-ui-question-editor] textarea").value).toBe(
      "unsent edited question",
    );
    expect(
      requiredElement<HTMLButtonElement>('[data-ui-question-editor] button[type="submit"]')
        .disabled,
    ).toBe(true);
    expect(requiredElement('[data-ui-question-editor] [role="status"]').textContent).toContain(
      "conversation changed",
    );
    expect(composer.value).toBe("independent composer draft");
    expect(dispatch).not.toHaveBeenCalled();
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-cancel-question]").click());
    expect(document.querySelector("[data-ui-question-editor]")).toBeNull();
    expect(composer.value).toBe("independent composer draft");
  });

  it("offers original operations beside the inline editor without submitting or hiding the draft", async () => {
    const base = completedSnapshot();
    const snapshot: Snapshot = {
      ...base,
      conversation: {
        ...base.conversation,
        history: { revision: "turn_original", revisions: [] },
        historyRows: base.conversation.historyRows.map((row) =>
          row.role === "user"
            ? { ...row, editSource: { rowId: row.id, cursor: "public-cursor" } }
            : row.role === "assistant"
              ? {
                  ...row,
                  parts: [
                    ...row.parts,
                    {
                      key: "old_command",
                      type: "tool" as const,
                      name: "workspace_exec",
                      state: "succeeded" as const,
                      presentation: { action: "execute" as const, summary: "Run command" },
                    },
                  ],
                }
              : row,
        ),
      },
    };
    const client = createClient(snapshot),
      dispatch = vi.spyOn(client, "dispatchAction");
    await mount(client, snapshot);
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-edit-question]").click());
    expect(requiredElement("[data-ui-question-editor]").textContent).toContain(
      "will not be automatically undone",
    );
    const preview = requiredElement<HTMLElement>("[data-ui-edit-operations]");
    await act(async () =>
      requiredElement<HTMLElement>("[data-ui-edit-operations] > [data-ui-disclosure-trigger]").click(),
    );
    expect(preview.textContent).toContain("Run command");
    expect(document.querySelector("[data-ui-question-editor] textarea")).not.toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("uses the user message admission time rather than the response completion time", async () => {
    const snapshot = completedSnapshot();
    await mount(createClient(snapshot), snapshot);
    const user = snapshot.conversation.historyRows.find((row) => row.role === "user")!;
    expect(
      requiredElement('[data-ui-role="user"] [data-ui-message-actions] time').getAttribute(
        "datetime",
      ),
    ).toBe(new Date(user.createdAt).toISOString());
  });

  it("adds a recent writable folder scope in read-only mode while showing conversation-limited access", async () => {
    const base = baseSnapshot();
    const snapshot: Snapshot = {
      ...base,
      view: {
        ...base.view,
        workspaceFolders: {
          available: true,
          canPick: true,
          folders: [],
          permissions: {
            hostId: "local",
            revision: 1,
            preset: "read_only",
            network: "selected_routes",
            allowedPresets: ["read_only", "workspace_edit"],
            reviewer: "user",
            enforcement: "library_guard",
            execution: {
              fileSystem: {
                mode: "read_only",
                scope: "authorized_roots",
                enforcement: "library_guard",
              },
              commands: {
                available: false,
                mode: "unavailable",
                scope: "selected_root",
                programPolicy: "unavailable",
                enforcement: "none",
              },
              network: { approval: "selected_routes", commandAccess: "denied" },
              approval: { reviewer: "user", outOfScope: "ask" },
            },
          },
          recent: [
            { recentRef: "writable", name: "Project", access: "read_write" },
            { recentRef: "readable", name: "Docs", access: "read" },
          ],
        },
      },
    };
    const client = createClient(snapshot),
      requests = vi.spyOn(client, "dispatchAction");
    await mount(client, snapshot);
    await act(async () => openMenu(requiredButton("Add")));
    expect(
      requiredElement<HTMLElement>('[data-ui-action="grant-workspace-folder"]').hasAttribute(
        "data-disabled",
      ),
    ).toBe(false);
    expect(document.querySelector('[data-ui-action="grant-workspace-folder-read"]')).toBeNull();
    const recent = [
      ...document.querySelectorAll<HTMLElement>('[data-ui-action="regrant-workspace-folder"]'),
    ];
    expect(recent[0]?.hasAttribute("data-disabled")).toBe(false);
    expect(recent[0]?.textContent).toContain("Read only by conversation access");
    expect(recent[1]?.hasAttribute("data-disabled")).toBe(false);
    await act(async () => recent[0]!.click());
    expect(requests).toHaveBeenCalledWith(
      {
        type: "regrant-workspace-folder",
        input: {
          sessionId: "session_react",
          recentRef: "writable",
          idempotencyKey: expect.stringMatching(/^folder-reuse:/),
        },
      },
      expect.objectContaining({ requestId: expect.any(String) }),
    );
  });

  it("searches configured composer models without changing the draft or making requests", async () => {
    const snapshot = baseSnapshot(),
      client = createClient(snapshot);
    const requests = vi.spyOn(client, "dispatchAction");
    await mount(client, snapshot);
    const composer = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    await setTextarea(composer, "Model search draft");
    const trigger = requiredElement<HTMLButtonElement>("[data-ui-model-selector]");
    await act(async () => trigger.click());
    const search = requiredElement<HTMLInputElement>("[data-ui-composer-model-search]");
    await setInput(search, "no matching configured model");
    expect(document.querySelector("[data-ui-composer-model-empty]")?.textContent).toContain(
      "No matching models",
    );
    expect(requests).not.toHaveBeenCalled();
    expect(composer.value).toBe("Model search draft");
    await act(async () =>
      search.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
    );
    expect(document.activeElement).toBe(trigger);
    expect(
      document.querySelector("[data-ui-composer-model-popup]")?.closest("[hidden]"),
    ).not.toBeNull();
  });

  it("owns one full-width window bar above the conversation and navigation columns", async () => {
    await mount(createClient(baseSnapshot()));
    const layout = requiredElement("[data-ui-layout]");
    const topbar = requiredElement("[data-ui-topbar]");
    expect(topbar.parentElement).toBe(layout);
    expect(layout.firstElementChild).toBe(topbar);
    expect(requiredElement("[data-ui-conversation-main]").contains(topbar)).toBe(false);
  });

  it("expands collapsed navigation into the same search, draft and reading owners", async () => {
    const snapshot = runningSnapshot();
    const client = createClient(snapshot);
    const requests = vi.spyOn(client, "dispatchAction");
    await mount(client, snapshot);
    const drawer = requiredElement("[data-ui-session-drawer]");
    const search = requiredElement<HTMLInputElement>("[data-ui-session-search]");
    const composer = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    const reader = requiredElement("[data-ui-conversation-timeline]");
    await setTextarea(composer, "Keep this draft / 保留这份草稿");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="toggle-sidebar"]').click(),
    );
    expect(document.querySelector("[data-ui-sidebar-rail]")).toBeNull();
    expect(drawer.hasAttribute("inert")).toBe(true);
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="toggle-sidebar"]').click());
    await act(async () => search.focus());
    expect(requiredElement("[data-ui-layout]").getAttribute("data-ui-sidebar-collapsed")).toBe(
      "false",
    );
    expect(requiredElement("[data-ui-session-drawer]")).toBe(drawer);
    expect(requiredElement("[data-ui-session-search]")).toBe(search);
    expect(requiredElement("[data-ui-conversation-timeline]")).toBe(reader);
    expect(document.activeElement).toBe(search);
    expect(composer.value).toBe("Keep this draft / 保留这份草稿");
    expect(requests.mock.calls.map(([action]) => action)).toEqual([
      { type: "update-preferences", input: { preferences: { sidebarCollapsed: true } } },
      { type: "update-preferences", input: { preferences: { sidebarCollapsed: false } } },
    ]);
  });

  it("does not fabricate an empty response or move reply actions when background compaction follows completion", async () => {
    const source = completedSnapshot();
    const background: Snapshot["conversation"]["historyRows"][number] = {
      id: "background-context",
      kind: "message",
      role: "system",
      status: "completed",
      createdAt: 30000,
      updatedAt: 30000,
      parts: [{ key: "compact", type: "context_compaction", occurredAt: 30000 }],
      capabilityRequests: [],
    };
    const snapshot: Snapshot = {
      ...source,
      conversation: {
        ...source.conversation,
        historyRows: [...source.conversation.historyRows, background],
      },
    };
    await mount(createClient(snapshot), snapshot);
    expect(document.querySelectorAll("[data-ui-assistant-response]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-ui-context-compaction]")).toHaveLength(1);
    expect(
      document
        .querySelector("[data-ui-context-compaction]")
        ?.closest("[data-ui-assistant-response]"),
    ).toBeNull();
    expect(document.querySelectorAll('[data-ui-action="regenerate-conversation"]')).toHaveLength(1);
    expect(document.querySelector('[data-ui-action="regenerate-conversation"]')?.closest('[data-ui-assistant-response]')).not.toBeNull();
    expect(
      document.querySelector("[data-ui-assistant-response] [data-ui-copy-message]"),
    ).not.toBeNull();
    expect(
      document
        .querySelector("[data-ui-assistant-response] [data-ui-message-actions] time")
        ?.getAttribute("datetime"),
    ).toBe(new Date(24000).toISOString());
  });
  it("keeps guidance chronological and binds completed segment times to their actual targets", async () => {
    const source = completedSnapshot();
    const process = { key: "guided-turn", state: "succeeded", createdAt: 1000, finishedAt: 24000 };
    const base = {
      kind: "message" as const,
      status: "completed",
      updatedAt: 24000,
      capabilityRequests: [],
      process,
    };
    const rows: Snapshot["conversation"]["historyRows"] = [
      ...source.conversation.historyRows.filter((row) => row.role === "user"),
      {
        ...base,
        id: "before-guidance",
        role: "assistant",
        createdAt: 4000,
        parts: [
          { key: "partial", type: "text", text: "Before guidance", outputPhase: "partial_answer" },
        ],
      },
      {
        ...base,
        id: "guidance",
        role: "user",
        createdAt: 6000,
        parts: [{ key: "guide", type: "text", text: "Use the other file" }],
      },
      {
        ...base,
        id: "after-guidance",
        role: "assistant",
        createdAt: 23000,
        parts: [
          { key: "final", type: "text", text: "After guidance", outputPhase: "final_answer" },
        ],
      },
    ];
    const snapshot: Snapshot = {
      ...source,
      conversation: {
        ...source.conversation,
        historyRows: rows,
        operation: {
          ...source.conversation.operation!,
          transcript: {
            rows: rows.map((row) => ({ ...row, key: row.id })),
            totalRows: rows.length,
            truncated: false,
          },
        },
      },
    };
    await mount(createClient(snapshot), snapshot);
    expect(
      Array.from(document.querySelectorAll("[data-ui-conversation-row]")).map((row) =>
        row.getAttribute("data-ui-conversation-row"),
      ),
    ).toEqual(["row_user", "before-guidance", "guidance", "after-guidance"]);
    expect(document.querySelectorAll("[data-ui-assistant-response]")).toHaveLength(2);
    expect(
      document
        .querySelector('[data-ui-response-target="before-guidance"] time')
        ?.getAttribute("datetime"),
    ).toBe(new Date(4000).toISOString());
    expect(
      document
        .querySelector('[data-ui-response-target="after-guidance"] time')
        ?.getAttribute("datetime"),
    ).toBe(new Date(24000).toISOString());
    expect(document.querySelectorAll('[data-ui-action="regenerate-conversation"]')).toHaveLength(1);
    expect(document.querySelector('[data-ui-action="regenerate-conversation"]')?.closest('[data-ui-response-target]')?.getAttribute('data-ui-response-target')).toBe('after-guidance');
    expect(
      document.querySelector('[data-ui-response-target="after-guidance"] [data-ui-copy-message]'),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[data-ui-response-target="before-guidance"] [data-ui-process-summary]',
      ),
    ).toBeNull();
  });
  it("folds ordered commentary and tools into one response while keeping answers, resources and exact actions outside", async () => {
    const source = completedSnapshot();
    const process = { key: "same-turn", state: "succeeded", createdAt: 1000, finishedAt: 24000 };
    const rows: Snapshot["conversation"]["historyRows"] = [
      ...source.conversation.historyRows.filter((row) => row.role === "user"),
      {
        id: "progress",
        kind: "message",
        role: "assistant",
        status: "completed",
        createdAt: 2000,
        updatedAt: 2000,
        process,
        capabilityRequests: [],
        parts: [
          {
            key: "comment1",
            type: "text",
            text: "Inspecting the project",
            outputPhase: "commentary",
          },
          {
            key: "tool",
            type: "tool",
            name: "read_file",
            state: "succeeded",
            presentation: { summary: "Read README.md" },
          },
          { key: "comment2", type: "text", text: "Checking results", outputPhase: "commentary" },
        ],
      },
      {
        id: "answer",
        kind: "message",
        role: "assistant",
        status: "completed",
        createdAt: 23000,
        updatedAt: 23000,
        process,
        capabilityRequests: [],
        parts: [
          {
            key: "partial",
            type: "text",
            text: "Stable partial answer",
            outputPhase: "partial_answer",
          },
          { key: "final", type: "text", text: "Final result", outputPhase: "final_answer" },
          { key: "unknown", type: "text", text: "Unclassified text" },
          {
            key: "image",
            type: "resource",
            resourceId: "generated_image",
            sha256: "a".repeat(64),
            sizeBytes: 8,
            kind: "image",
            mediaType: "image/png",
          },
        ],
      },
    ];
    const snapshot: Snapshot = {
      ...source,
      conversation: {
        ...source.conversation,
        historyRows: rows,
        operation: {
          ...source.conversation.operation!,
          transcript: {
            rows: rows.map((row) => ({ ...row, key: row.id })),
            totalRows: rows.length,
            truncated: false,
          },
        },
      },
    };
    const writeText = vi.fn(async (_text: string) => {});
    installClipboard(writeText);
    await mount(createClient(snapshot), snapshot);
    const response = requiredElement("[data-ui-assistant-response]");
    expect(document.querySelectorAll("[data-ui-assistant-response]")).toHaveLength(1);
    expect(response.querySelectorAll("[data-ui-message-actions]")).toHaveLength(1);
    const details = response.querySelector("[data-ui-process-summary] [hidden]")!;
    expect(details.textContent).toBe("");
    await act(async () => response.querySelector<HTMLButtonElement>("[data-ui-process-summary] > button")!.click());
    expect(details.textContent).toMatch(
      /Inspecting the project.*Read README.md.*Checking results/s,
    );
    expect(details.textContent).not.toContain("Final result");
    expect(details.querySelector("[data-ui-resource]")).toBeNull();
    expect(
      response.querySelector(
        '[data-ui-conversation-row="answer"] [data-ui-resource="generated_image"]',
      ),
    ).not.toBeNull();
    expect(response.querySelector('[data-ui-conversation-row="answer"]')?.textContent).toContain(
      "Stable partial answer",
    );
    expect(response.querySelector('[data-ui-conversation-row="answer"]')?.textContent).toContain(
      "Unclassified text",
    );
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-copy-message="answer"]').click(),
    );
    expect(writeText).toHaveBeenCalledWith(
      "Stable partial answer\n\nFinal result\n\nUnclassified text",
    );
    expect(response.querySelector("time")?.getAttribute("datetime")).toBe(
      new Date(24000).toISOString(),
    );
    expect(response.querySelector("[data-ui-retry-operation]")?.getAttribute("data-ui-retry-operation")).toBe(snapshot.conversation.operationId);
    expect(document.querySelector("[data-ui-conversation-timeline]")).toBe(
      document.querySelector("[data-ui-conversation-timeline]"),
    );
  });
  it("joins reasoning, durable tools and the next invocation without replaying materialized content", async () => {
    const source = runningSnapshot();
    const running: Snapshot = {
      ...source,
      eventStreamId: "activity_stream",
      conversation: {
        ...source.conversation,
        historyRows: source.conversation.historyRows.filter((row) => row.role === "user"),
        operation: { ...source.conversation.operation!, activeAttemptId: "attempt_react" },
      },
    };
    let canonical = running;
    let listener: ((event: ClientEvent) => void) | undefined;
    let reads = 0;
    await mount(
      {
        async readSnapshot() {
          reads++;
          return canonical;
        },
        async dispatchAction(action) {
          return { ok: true, action: action.type, snapshot: canonical };
        },
        subscribe(callback) {
          listener = callback;
          return () => {};
        },
      },
      running,
    );
    const delta = (
      sequence: number,
      text: string,
      invocationId = "invocation_one",
      partType: "text" | "reasoning" = "reasoning",
    ): Extract<ClientEvent, { kind: "assistant-part-delta" }> => ({
      kind: "assistant-part-delta",
      operationId: "operation_react",
      sessionId: "session_react",
      attemptId: "attempt_react",
      invocationId,
      partId: partType,
      partType,
      sequence,
      at: sequence,
      text,
    });
    await act(async () => listener?.(delta(1, "Inspect the folder.")));
    const processToggle = requiredElement<HTMLButtonElement>("[data-ui-process-summary] > button");
    expect(processToggle.getAttribute("aria-expanded")).toBe("true");
    const reasoning = requiredElement("[data-ui-reasoning]");
    await act(async () => listener?.(delta(1, "Duplicate")));
    await act(async () => listener?.({ ...delta(2, "Old attempt"), attemptId: "attempt_old" }));
    expect(reasoning.textContent).toContain("Inspect the folder.");
    expect(reasoning.textContent).not.toMatch(/Duplicate|Old attempt/);
    expect(reads).toBe(0);

    const row = {
      key: "row_process",
      kind: "message" as const,
      role: "assistant" as const,
      status: "completed",
      createdAt: 2,
      updatedAt: 2,
      capabilityRequests: [],
      parts: [
        { key: "reasoning", type: "reasoning" as const, text: "Inspect the folder." },
        {
          key: "tool",
          type: "tool" as const,
          name: "workspace.read",
          state: "running" as const,
          presentation: { summary: "Reading README.md" },
        },
      ],
    };
    canonical = {
      ...running,
      conversation: {
        ...running.conversation,
        historyRows: [...running.conversation.historyRows, { ...row, id: row.key }],
        operation: {
          ...running.conversation.operation!,
          transcript: { rows: [row], totalRows: 1, truncated: false },
        },
      },
    };
    await act(async () =>
      listener?.({
        kind: "snapshot-invalidated",
        operationId: "operation_react",
        sessionId: "session_react",
        completedInvocationId: "invocation_one",
      }),
    );
    expect(document.querySelectorAll("[data-ui-conversation-activity]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-ui-reasoning]")).toHaveLength(1);
    expect(document.querySelector("[data-ui-reasoning]")).toBe(reasoning);
    expect(processToggle.getAttribute("aria-expanded")).toBe("true");
    expect(reasoning.textContent?.match(/Inspect the folder\./g)).toHaveLength(1);
    expect(document.body.textContent).toContain("Reading README.md");
    expect(document.querySelector("[data-ui-conversation-progress]")).toBeNull();
    await act(async () => listener?.(delta(3, "Late thought")));
    await act(async () => listener?.(delta(4, "Here is the result.", "invocation_two", "text")));
    expect(document.body.textContent).not.toContain("Late thought");
    expect(document.querySelector("[data-ui-transient-assistant]")?.textContent).toBe(
      "Here is the result.",
    );
    expect(reads).toBe(1);

    const complete = baseSnapshot();
    canonical = {
      ...complete,
      eventStreamId: "activity_stream",
      conversation: {
        ...complete.conversation,
        operation: {
          ...running.conversation.operation!,
          state: "succeeded",
          capabilities: {
            terminal: true,
            steerable: false,
            cancellable: false,
            regeneratable: true,
          },
          transcript: { rows: [], totalRows: 0, truncated: false },
        },
      },
    };
    await act(async () =>
      listener?.({
        kind: "snapshot-invalidated",
        operationId: "operation_react",
        sessionId: "session_react",
      }),
    );
    await act(async () => listener?.(delta(5, "After terminal", "invocation_two", "text")));
    expect(document.querySelector("[data-ui-transient-assistant]")).toBeNull();
    expect(document.body.textContent).not.toContain("After terminal");
  });

  it("renders reconnect progress through the actual client subscription, preserves it across snapshots and fences interrupted content", async () => {
    const source = runningSnapshot();
    const running: Snapshot = { ...source, eventStreamId: "reconnect-stream", conversation: { ...source.conversation,
      operation: { ...source.conversation.operation!, activeAttemptId: "attempt_react" } } };
    let canonical = running;
    let listener: ((event: ClientEvent) => void) | undefined;
    await mount({ async readSnapshot() { return canonical; },
      async dispatchAction(action) { return { ok: true, action: action.type, snapshot: canonical }; },
      subscribe(callback) { listener = callback; return () => {}; } }, running);
    const delta = (sequence: number, invocationId: string, text: string): ClientEvent => ({ kind: "assistant-part-delta",
      operationId: "operation_react", sessionId: "session_react", attemptId: "attempt_react", invocationId,
      partId: "reason", partType: "reasoning", text, sequence, at: sequence });
    await act(async () => listener?.(delta(1, "broken", "Incomplete thought")));
    await act(async () => listener?.({ kind: "snapshot-invalidated", operationId: "operation_react", sessionId: "session_react",
      completedInvocationId: "broken", reconnect: { attemptId: "attempt_react", retryCount: 1, maxRetries: 5, sequence: 2, at: 2 } }));
    expect(document.body.textContent).toContain("Reconnecting 1/5");
    expect(document.body.textContent).not.toContain("Incomplete thought");
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    expect(document.body.textContent).toContain("Reconnecting 1/5");
    await act(async () => listener?.(delta(3, "broken", "Late old content")));
    expect(document.body.textContent).not.toContain("Late old content");
    await act(async () => listener?.(delta(4, "new", "Fresh thought")));
    expect(document.body.textContent).not.toContain("Reconnecting");
    expect(document.body.textContent).toContain("Fresh thought");
    canonical = { ...running, conversation: { ...running.conversation, state: "cancelled", operation: {
      ...running.conversation.operation!, state: "cancelled", capabilities: { terminal: true, steerable: false, cancellable: false, regeneratable: false } } } };
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await act(async () => listener?.({ kind: "snapshot-invalidated", operationId: "operation_react", sessionId: "session_react",
      completedInvocationId: "new", reconnect: { attemptId: "attempt_react", retryCount: 2, maxRetries: 5, sequence: 5, at: 5 } }));
    expect(document.body.textContent).not.toContain("Reconnecting");
  });

  it("resets transient sequence ownership when a recovered Host has a new event stream", async () => {
    const initial = { ...runningSnapshot(), eventStreamId: "old_host" };
    const recovered = { ...initial, eventStreamId: "new_host" };
    let listener: ((event: ClientEvent) => void) | undefined;
    await mount(
      {
        async readSnapshot() {
          return recovered;
        },
        async dispatchAction(action) {
          return { ok: true, action: action.type, snapshot: recovered };
        },
        subscribe(callback) {
          listener = callback;
          return () => {};
        },
      },
      initial,
    );
    const delta = (sequence: number, text: string): ClientEvent => ({
      kind: "assistant-part-delta",
      operationId: "operation_react",
      sessionId: "session_react",
      attemptId: "attempt_react",
      invocationId: "invocation_react",
      partId: "text",
      partType: "text",
      sequence,
      at: sequence,
      text,
    });
    await act(async () => listener?.(delta(100, "Old stream")));
    await act(async () => listener?.({ kind: "stream-state", state: "unavailable" }));
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await act(async () => listener?.(delta(1, "Recovered stream")));
    expect(document.querySelector("[data-ui-transient-assistant]")?.textContent).toBe(
      "Recovered stream",
    );
    expect(document.body.textContent).not.toContain("Old stream");
  });

  it("keeps failed retry feedback inline without a second global alert or losing the draft", async () => {
    const source = completedSnapshot();
    const failed: Snapshot = {
      ...source,
      conversation: {
        ...source.conversation,
        state: "failed",
        message: "Model service unavailable",
        canRegenerate: true,
      },
    };
    const dispatchAction = vi.fn<Client["dispatchAction"]>(async () => {
      throw new Error("Private transport failure");
    });
    await mount({ readSnapshot: async () => failed, dispatchAction }, failed);
    const textarea = requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]');
    await setTextarea(textarea, "Keep this draft");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="regenerate-conversation"]').click(),
    );
    expect(document.querySelectorAll("[data-ui-conversation-failure]")).toHaveLength(1);
    expect(document.querySelector("[data-ui-error]")).toBeNull();
    expect(document.body.textContent).toContain("retry could not be started");
    expect(document.body.textContent).not.toContain("Private transport failure");
    expect(textarea.value).toBe("Keep this draft");
    expect(dispatchAction).toHaveBeenCalledTimes(1);
  });

  it("shows model waiting and failure without losing the question or a follow-up draft", async () => {
    const source = runningSnapshot();
    const running: Snapshot = {
      ...source,
      conversation: {
        ...source.conversation,
        historyRows: source.conversation.historyRows.filter((row) => row.role === "user"),
      },
    };
    const failed: Snapshot = {
      ...running,
      conversation: {
        ...running.conversation,
        state: "failed",
        canCancel: false,
        canSteer: false,
        canQueueFollowUp: false,
        canSubmit: true,
        canRegenerate: true,
        operation: {
          ...running.conversation.operation!,
          state: "failed",
          error: {
            code: "provider_timeout",
            category: "runtime",
            message: "The model service did not respond in time. Your message is saved.",
          },
          capabilities: {
            terminal: true,
            steerable: false,
            cancellable: false,
            regeneratable: true,
          },
        },
      },
      view: {
        ...running.view,
        conversationState: "failed",
        conversationCanCancel: false,
        conversationCanSteer: false,
        conversationCanQueueFollowUp: false,
        conversationCanSubmit: true,
        conversationCanRegenerate: true,
      },
    };
    let listener: ((event: ClientEvent) => void) | undefined;
    const actions: Action[] = [];
    await mount(
      {
        async readSnapshot() {
          return failed;
        },
        async dispatchAction(action) {
          actions.push(action);
          return { ok: true, action: action.type, snapshot: failed };
        },
        subscribe(callback) {
          listener = callback;
          return () => {};
        },
      },
      running,
    );
    expect(
      document.querySelector('[data-ui-process-summary] [role="status"]')?.textContent,
    ).toContain("Waiting for response");
    expect(document.querySelector('[data-ui-action="cancel-conversation"]')).not.toBeNull();
    const originalQuestion = document.querySelector('[data-ui-role="user"]')?.textContent;
    expect(originalQuestion?.length).toBeGreaterThan(0);
    const textarea = requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]');
    await setTextarea(textarea, "Keep this follow-up draft");
    await waitFor(() => listener !== undefined);
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => document.querySelector("[data-ui-conversation-failure]") !== null);
    expect(document.querySelector("[data-ui-conversation-progress]")).toBeNull();
    expect(document.querySelector("[data-ui-conversation-failure]")?.textContent).toContain(
      "did not respond in time",
    );
    expect(document.querySelector('[data-ui-role="user"]')?.textContent).toBe(originalQuestion);
    expect(textarea.value).toBe("Keep this follow-up draft");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="regenerate-conversation"]').click(),
    );
    expect(actions).toContainEqual({
      type: "regenerate-conversation",
      input: { sessionId: "session_react", operationId: "operation_react" },
    });
  });

  it("reports only canonical theme changes to an enclosing shell", async () => {
    let current = baseSnapshot();
    const onThemeChange = vi.fn();
    await mount(
      {
        async readSnapshot() {
          return current;
        },
        async dispatchAction(action) {
          if (action.type === "update-preferences") {
            current = {
              ...current,
              view: {
                ...current.view,
                theme: action.input.preferences.theme ?? current.view.theme,
                density: action.input.preferences.density ?? current.view.density,
              },
            };
          }
          return { ok: true, action: action.type, snapshot: current };
        },
      },
      undefined,
      onThemeChange,
    );
    expect(onThemeChange.mock.calls).toEqual([["system"]]);
    await openSettings("appearance");
    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-preference="theme"][data-ui-preference-value="dark"]',
      ).click(),
    );
    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-preference="density"][data-ui-preference-value="compact"]',
      ).click(),
    );
    expect(onThemeChange.mock.calls).toEqual([["system"], ["dark"]]);
  });

  it("chooses the model that describes images for a text-only model", async () => {
    const initial = baseSnapshot();
    const profile = initial.view.settings.profile;
    const vision = {
      ...profile.endpoints[0]!,
      id: "endpoint_vision",
      active: false,
      model: {
        ...profile.endpoints[0]!.model,
        id: "vision-react",
        inputModalities: ["text", "image"] as const,
      },
    };
    const snapshot: Snapshot = {
      ...initial,
      view: {
        ...initial.view,
        settings: {
          ...initial.view.settings,
          profile: { ...profile, endpointCount: 2, endpoints: [...profile.endpoints, vision] },
        },
      },
    };
    const actions: unknown[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );
    await openSettings("models");
    const select = requiredElement<HTMLElement>('[data-ui-select="imageUnderstandingEndpointId"]');
    expect(select.textContent).toContain("Off");
    expect(document.querySelector("[data-ui-image-understanding-settings]")?.textContent).toContain(
      "Images are sent to its provider",
    );
    await chooseOption(select as HTMLButtonElement, "endpoint_vision");
    expect(actions).toEqual([
      {
        type: "set-image-understanding-endpoint",
        input: { endpointId: "endpoint_vision" },
      },
    ]);
  });

  it("marks attached images that another model will describe", async () => {
    const initial = attachmentSnapshot(baseSnapshot());
    const snapshot: Snapshot = {
      ...initial,
      view: {
        ...initial.view,
        conversationImagesDescribedBy: "vision-react",
      },
    };
    await mount(createClient(snapshot), snapshot);
    expect(requiredElement<HTMLElement>("[data-ui-attachment-described]").textContent).toContain(
      "described by vision-react",
    );
  });

  it("does not report an unconfirmed theme after a rejected update", async () => {
    const snapshot = baseSnapshot();
    const onThemeChange = vi.fn();
    await mount(
      createClient(snapshot, async (action) => ({
        ok: false,
        action: action.type,
        message: "Preference update rejected",
        snapshot,
      })),
      snapshot,
      onThemeChange,
    );
    await openSettings("appearance");
    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-preference="theme"][data-ui-preference-value="dark"]',
      ).click(),
    );
    expect(onThemeChange.mock.calls).toEqual([["system"]]);
  });

  it("delivers the current snapshot theme to a replacement callback", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const snapshot = baseSnapshot();
    const client = createClient(snapshot);
    const first = vi.fn();
    const second = vi.fn();
    let instance!: ReturnType<typeof mountClient>;
    await act(async () => {
      instance = mountClient({ root, client, initialSnapshot: snapshot, onThemeChange: first });
      mounted.push(instance);
    });
    await act(async () =>
      instance.root.render(
        createElement(App, {
          client,
          initialSnapshot: snapshot,
          onThemeChange: second,
        }),
      ),
    );
    expect(first.mock.calls).toEqual([["system"]]);
    expect(second.mock.calls).toEqual([["system"]]);
  });

  it("waits for a snapshot and ignores a late initial theme after unmount", async () => {
    const pending = deferred<Snapshot>();
    const onThemeChange = vi.fn();
    await mount(
      {
        ...createClient(baseSnapshot()),
        readSnapshot: () => pending.promise,
      },
      undefined,
      onThemeChange,
    );
    expect(onThemeChange).not.toHaveBeenCalled();
    const loading = requiredElement<HTMLElement>('[data-ui-availability-state="loading"]');
    expect(loading.tagName).toBe("MAIN");
    expect(loading.hasAttribute("role")).toBe(false);
    expect(loading.querySelector('[role="status"]')?.textContent).toBe("Loading conversation");
    await act(async () => mounted.pop()?.unmount());
    await act(async () =>
      pending.resolve({
        ...baseSnapshot(),
        view: {
          ...baseSnapshot().view,
          theme: "dark",
        },
      }),
    );
    expect(onThemeChange).not.toHaveBeenCalled();
  });

  it("opens the existing settings owner for an external product request", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    await act(async () => {
      mounted.push(
        mountClient({
          root,
          client: createClient(baseSnapshot()),
          initialSnapshot: baseSnapshot(),
          openSettingsRequest: 1,
        }),
      );
    });

    await waitFor(() => document.querySelector("[data-ui-settings-panel]") !== null);
    expect(document.querySelector("[data-ui-settings-panel]")).not.toBeNull();
  });

  it("keeps a pending Settings editor open when Escape originates at body", async () => {
    const snapshot = baseSnapshot();
    const pending = deferred<ActionResult>();
    const dispatch = vi.fn(async (action: Action) => action.type === "save-assistant"
      ? pending.promise : { ok: true as const, action: action.type, snapshot });
    await mount(createClient(snapshot, dispatch));
    await openSettings("assistants");
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="new-assistant"]').click());
    await setInput(requiredElement<HTMLInputElement>('input[name="assistantName"]'), "Draft assistant");
    await act(async () => requiredElement<HTMLFormElement>('[data-ui-editor-dialog] form').requestSubmit());
    expect(requiredElement<HTMLButtonElement>('[data-ui-action="save-assistant"]').disabled).toBe(true);
    await act(async () => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-ui-settings-panel]')).not.toBeNull();
    expect(document.querySelector('[data-ui-editor-dialog]')).not.toBeNull();
    expect(requiredElement<HTMLInputElement>('input[name="assistantName"]').value).toBe("Draft assistant");
    expect(dispatch.mock.calls.filter(([action]) => action.type === "save-assistant")).toHaveLength(1);
    await act(async () => pending.resolve({ ok: false, action: "save-assistant", snapshot, message: "PRIVATE_FAILURE" }));
    expect(requiredElement<HTMLButtonElement>('[data-ui-action="save-assistant"]').disabled).toBe(false);
    expect(document.querySelector('[data-ui-editor-dialog] [role="alert"]')).not.toBeNull();
  });

  it("renders the chat-first timeline without exposing lower execution identities", async () => {
    const client = createClient(baseSnapshot());
    await mount(client);

    expect(document.querySelector("[data-renderer=assistant]")).not.toBeNull();
    expect(document.querySelector("[data-ui-session-list] [data-ui-recency-group]")).not.toBeNull();
    const userRow = requiredElement<HTMLElement>("[data-ui-conversation-row=row_user]");
    const assistantRow = requiredElement<HTMLElement>("[data-ui-conversation-row=row_assistant]");
    expect(userRow.textContent).toContain("What changed?");
    expect(userRow.querySelector("[data-ui-message-header]")).toBeNull();
    expect(assistantRow.querySelector("h2")?.textContent).toBe("Result");
    expect(assistantRow.querySelector("[data-ui-message-header]")).toBeNull();
    expect(assistantRow.textContent).not.toContain("completed");
    expect(assistantRow.textContent).not.toContain("Completed");
    expect(document.querySelector("script")).toBeNull();
    expect(document.body.textContent).not.toContain("attempt_renderer_private");
    expect(document.body.textContent).not.toContain("control_renderer_private");
    expect(document.body.textContent).not.toContain("Wanex");
    const timeline = requiredElement<HTMLElement>("[data-ui-conversation-timeline]");
    expect(timeline.getAttribute("role")).toBe("log");
    expect(timeline.getAttribute("aria-label")).toBe("Conversation messages");
    expect(timeline.getAttribute("aria-relevant")).toBe("additions text");
  });

  it("creates a schedule from the Settings surface and keeps the assistant contract typed", async () => {
    const snapshot = scheduleSnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
    );

    await openSettings("schedules");
    await act(async () => requiredButton("Add schedule").click());
    const form = requiredElement<HTMLFormElement>("[data-ui-schedule-form]");
    await setTextarea(
      requiredElement<HTMLTextAreaElement>("[data-ui-schedule-form] textarea"),
      "Summarize the latest work.",
    );
    await act(async () => form.requestSubmit());

    expect(actions).toContainEqual(
      expect.objectContaining({
        type: "create-schedule",
        input: expect.objectContaining({
          definition: expect.objectContaining({
            prompt: "Summarize the latest work.",
            trigger: expect.objectContaining({ kind: "cron", expression: "0 9 * * *" }),
            sessionPolicy: { kind: "isolated" },
            modelPolicy: { kind: "active" },
            misfirePolicy: "skip",
          }),
          idempotencyKey: expect.any(String),
        }),
      }),
    );
    expect(document.querySelector("[data-ui-schedule-form]")).toBeNull();
  });

  it("configures an MCP tool server through write-only credential setup", async () => {
    const snapshot = baseSnapshot();
    const initialServers = {
      kind: "assistant-host.mcp-servers" as const,
      servers: [] as const,
    };
    const configuredServers = {
      kind: "assistant-host.mcp-servers" as const,
      servers: [
        {
          serverId: "product-tools",
          label: "Product tools",
          enabled: true,
          transport: "streamable_http" as const,
          configurationState: "valid" as const,
          runtimeState: "ready" as const,
          toolCount: 2,
          revision: 1,
          credentialState: "configured" as const,
        },
      ],
    };
    const staged: unknown[] = [];
    const saved: unknown[] = [];
    const client: Client = {
      ...createClient(snapshot),
      mcpSettings: {
        async listServers() {
          return initialServers;
        },
        async stageCredential(request) {
          staged.push(request);
          return {
            kind: "assistant-host.mcp-credential-setup",
            setupId: "setup_id_12345678",
            expiresAt: Date.now() + 60_000,
          };
        },
        async saveServer(request) {
          saved.push(request);
          return {
            kind: "applied",
            serverId: request.serverId,
            reloadOutcome: "published",
            servers: configuredServers,
            credentialCleanupPending: false,
          };
        },
        async updateServer(request) {
          return {
            kind: "applied",
            serverId: request.serverId,
            reloadOutcome: "unchanged",
            servers: configuredServers,
            credentialCleanupPending: false,
          };
        },
        async setServerEnabled(request) {
          return {
            kind: "applied",
            serverId: request.serverId,
            enabled: request.enabled,
            reloadOutcome: "published",
            servers: configuredServers,
          };
        },
        async removeServer(request) {
          return {
            kind: "applied",
            serverId: request.serverId,
            reloadOutcome: "published",
            servers: initialServers,
            credentialCleanupPending: false,
          };
        },
        async reloadServers() {
          return { reloadOutcome: "unchanged", servers: configuredServers };
        },
      },
    };
    await mount(client, snapshot);

    await openSettings("tool-servers");
    await waitFor(() => document.querySelector("[data-ui-mcp-settings]") !== null);
    expect(document.body.textContent).toContain("Tool servers");
    expect(document.body.textContent).toContain("No tool servers connected");
    await act(async () => requiredButton("Add server").click());
    const form = requiredElement<HTMLFormElement>('[data-ui-mcp-form="create"]');
    expect(document.querySelector('input[name="serverId"]')).toBeNull();
    await setInput(requiredElement<HTMLInputElement>('input[name="label"]'), "Product tools");
    await setInput(
      requiredElement<HTMLInputElement>('input[name="url"]'),
      "https://example.test/mcp",
    );
    await chooseOption(requiredElement<HTMLButtonElement>('[data-ui-select="authentication"]'), "headers");
    await setInput(
      requiredElement<HTMLInputElement>('input[aria-label="Value"]'),
      "Bearer private-token",
    );
    await act(async () => form.requestSubmit());
    await waitFor(() => document.querySelector("[data-ui-mcp-form]") === null);

    const serverId = (staged[0] as { serverId: string }).serverId;
    expect(serverId).toMatch(/^server-[a-f0-9-]{36}$/u);
    expect(staged).toEqual([
      {
        serverId,
        transport: "streamable_http",
        name: "authorization",
        value: "Bearer private-token",
      },
    ]);
    expect(saved).toEqual([
      expect.objectContaining({
        serverId,
        expectedRevision: null,
        transport: {
          kind: "streamable_http",
          url: "https://example.test/mcp",
          oauth: false,
          headers: [
            {
              name: "authorization",
              source: { kind: "credential", setupId: "setup_id_12345678" },
            },
          ],
        },
      }),
    ]);
    expect(document.body.textContent).toContain("Product tools");
    expect(document.body.textContent).toContain("Connected");
    expect(document.body.textContent).not.toContain("private-token");
    expect(document.body.innerHTML).not.toContain("secretRef");
  });

  it("loads the exact schedule revision and keeps editing after a conflict", async () => {
    const snapshot = scheduleSnapshot();
    const definition = scheduleDefinition();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        if (action.type === "read-schedule") {
          return {
            ok: true,
            action: action.type,
            output: {
              kind: "web.schedule-action",
              action: action.type,
              result: {
                kind: "assistant.schedule.found",
                definition,
                status: {
                  kind: "assistant.schedule-status",
                  scheduleId: definition.scheduleId,
                  definitionRevision: definition.revision,
                  state: "scheduled",
                  nextAt: 1_700_003_600_000,
                },
              },
            },
            snapshot,
          };
        }
        if (action.type === "replace-schedule") {
          return {
            ok: false,
            action: action.type,
            message: "Schedule changed elsewhere",
            output: {
              kind: "web.schedule-action",
              action: action.type,
              result: {
                kind: "assistant.schedule.conflict",
                operation: "replace",
                reason: "revision_conflict",
                scheduleId: definition.scheduleId,
                expectedRevision: definition.revision,
                current: { ...definition, revision: definition.revision + 1 },
                message: "Schedule changed elsewhere",
              },
            },
            snapshot,
          };
        }
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );

    await openSettings("schedules");
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-schedule-menu]").click());
    await act(async () => requiredButton("Edit Daily review").click());
    await waitFor(() => document.querySelector("[data-ui-schedule-form]") !== null);
    await submitForm(requiredElement<HTMLFormElement>("[data-ui-schedule-form]"));
    await waitFor(() => document.body.textContent?.includes("Schedule changed elsewhere") === true);

    expect(actions).toContainEqual({
      type: "read-schedule",
      input: { scheduleId: definition.scheduleId },
    });
    expect(actions).toContainEqual(
      expect.objectContaining({
        type: "replace-schedule",
        input: expect.objectContaining({
          scheduleId: definition.scheduleId,
          expectedRevision: definition.revision,
        }),
      }),
    );
    expect(document.querySelector("[data-ui-schedule-form]")).not.toBeNull();
  });

  it("reuses the Schedule create identity until the request is accepted", async () => {
    const snapshot = scheduleSnapshot();
    const actions: Action[] = [];
    let attempt = 0;
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        if (action.type !== "create-schedule") {
          return { ok: true, action: action.type, snapshot };
        }
        attempt += 1;
        return attempt === 1
          ? {
              ok: false,
              action: action.type,
              message: "Schedule admission was interrupted",
              snapshot,
            }
          : { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );

    await openSettings("schedules");
    await act(async () => requiredButton("Add schedule").click());
    await setTextarea(
      requiredElement<HTMLTextAreaElement>("[data-ui-schedule-form] textarea"),
      "Retry this schedule safely.",
    );
    const form = requiredElement<HTMLFormElement>("[data-ui-schedule-form]");
    await submitForm(form);
    await waitFor(
      () => document.body.textContent?.includes("Schedule admission was interrupted") === true,
    );
    await submitForm(form);
    await waitFor(() => document.querySelector("[data-ui-schedule-form]") === null);

    const creates = actions.filter(
      (action): action is Extract<Action, { type: "create-schedule" }> =>
        action.type === "create-schedule",
    );
    expect(creates).toHaveLength(2);
    expect(creates[1]?.input.idempotencyKey).toBe(creates[0]?.input.idempotencyKey);
  });

  it("requires in-assistant confirmation before removing a schedule", async () => {
    const snapshot = scheduleSnapshot();
    const actions: Action[] = [];
    let removeAttempt = 0;
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        if (action.type === "remove-schedule") {
          removeAttempt += 1;
          if (removeAttempt === 1) {
            return {
              ok: false,
              action: action.type,
              message: "Schedule changed before removal",
              snapshot,
            };
          }
        }
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );

    await openSettings("schedules");
    const remove = requiredElement<HTMLButtonElement>("[data-ui-schedule-menu]");
    await act(async () => remove.click());
    await act(async () => requiredButton("Remove Daily review").click());
    await waitFor(() => document.querySelector("[data-ui-schedule-remove-dialog]") !== null);
    expect(actions).toHaveLength(0);
    await waitFor(() => document.activeElement === requiredButton("Keep schedule"));
    await act(async () => requiredButton("Keep schedule").click());
    expect(document.querySelector("[data-ui-schedule-remove-dialog]")).toBeNull();
    await waitFor(() => document.activeElement === remove);

    await act(async () => remove.click());
    await act(async () => requiredButton("Remove Daily review").click());
    await act(async () =>
      requiredElement<HTMLButtonElement>("[data-ui-schedule-remove-confirm]").click(),
    );
    await waitFor(() => actions.length === 1);
    await waitFor(
      () =>
        document
          .querySelector("[data-ui-schedule-remove-error]")
          ?.textContent?.includes("Schedule changed before removal") === true,
    );
    expect(actions[0]).toEqual({
      type: "remove-schedule",
      input: {
        scheduleId: "schedule_daily_review",
        expectedRevision: 3,
      },
    });
    expect(document.querySelector("[data-ui-schedule-remove-dialog]")).not.toBeNull();

    await act(async () =>
      requiredElement<HTMLButtonElement>("[data-ui-schedule-remove-confirm]").click(),
    );
    await waitFor(() => actions.length === 2);
    expect(actions[1]).toEqual(actions[0]);
    expect(document.querySelector("[data-ui-schedule-remove-dialog]")).toBeNull();
  });

  it("omits Schedules from Settings when the host does not provide them", async () => {
    const snapshot = baseSnapshot();
    await mount(createClient(snapshot), snapshot);

    await openSettings();
    expect(document.querySelector('[data-ui-settings-nav="schedules"]')).toBeNull();
    expect(document.querySelector("[data-ui-schedule-settings]")).toBeNull();
    expect(document.querySelector("[data-ui-schedule-create]")).toBeNull();
  });

  it("shows a retryable unavailable state when the initial snapshot read fails", async () => {
    const snapshot = baseSnapshot();
    let initialReadCount = 0;
    let refreshCount = 0;
    let subscribeCount = 0;
    let resolveRetry: (() => void) | undefined;
    const client: Client = {
      async readInitialSnapshot() {
        initialReadCount += 1;
        throw new Error("Host is temporarily unavailable");
      },
      async readSnapshot() {
        refreshCount += 1;
        return await new Promise<Snapshot>((resolve) => {
          resolveRetry = () => resolve(snapshot);
        });
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      subscribe() {
        subscribeCount += 1;
        return () => {};
      },
    };
    await mount(client);

    await waitFor(
      () => document.querySelector('[data-ui-availability-state="unavailable"]') !== null,
    );
    expect(document.body.textContent).toContain("Conversation unavailable");
    expect(document.body.textContent).toContain("Host is temporarily unavailable");
    expect(requiredButton("Try again").disabled).toBe(false);
    expect(initialReadCount).toBe(1);
    expect(refreshCount).toBe(0);

    await act(async () => requiredButton("Try again").click());
    await waitFor(() => resolveRetry !== undefined);
    expect(requiredButton("Trying again").disabled).toBe(true);
    await act(async () => requiredButton("Trying again").click());
    expect(refreshCount).toBe(1);
    await act(async () => resolveRetry?.());
    await waitFor(
      () => document.querySelector('[data-ui-conversation-row="row_assistant"]') !== null,
    );

    expect(initialReadCount).toBe(1);
    expect(refreshCount).toBe(1);
    expect(subscribeCount).toBe(1);
    expect(document.querySelector('[data-ui-availability-state="unavailable"]')).toBeNull();
  });

  it("keeps model reasoning available but collapsed outside the primary reading flow", async () => {
    await mount(createClient(reasoningSnapshot(baseSnapshot())));

    const processToggle = requiredElement<HTMLButtonElement>("[data-ui-process-summary] > button");
    expect(processToggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-ui-reasoning]")).toBeNull();
    await act(async () => processToggle.click());
    const reasoning = requiredElement("[data-ui-reasoning]");
    expect(reasoning.textContent).toContain("Inspect the stable boundary first");
    expect(reasoning.getAttribute("aria-busy")).toBe("false");
    expect(document.querySelector("details[data-ui-reasoning]")).toBeNull();
  });

  it("copies exact canonical message Markdown and exact code text", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    installClipboard(writeText);
    const snapshot = contentActionsSnapshot(baseSnapshot());
    await mount(createClient(snapshot), snapshot);

    expect(document.querySelector('[data-ui-copy-message="row_user"]')).not.toBeNull();
    const messageCopy = requiredElement<HTMLButtonElement>(
      '[data-ui-copy-message="row_assistant"]',
    );
    expect(messageCopy.type).toBe("button");
    expect(messageCopy.getAttribute("aria-label")).toBe("Copy message");

    await act(async () => {
      messageCopy.click();
      await Promise.resolve();
    });
    expect(messageCopy.dataset.uiCopyState).toBe("succeeded");
    expect(writeText).toHaveBeenNthCalledWith(
      1,
      "## Result\n\n```ts\nconst answer = 42;\n```\n\nFinal **note**.",
    );
    expect(writeText.mock.calls[0]?.[0]).not.toContain("private reasoning");
    expect(writeText.mock.calls[0]?.[0]).not.toContain("workspace.private");
    expect(writeText.mock.calls[0]?.[0]).not.toContain("resource_private");
    expect(messageCopy.title).toBe("Copied");

    const codeCopy = requiredElement<HTMLButtonElement>('[data-ui-copy-code="0"]');
    expect(codeCopy.type).toBe("button");
    expect(codeCopy.getAttribute("aria-label")).toBe("Copy code");
    await act(async () => {
      codeCopy.click();
      await Promise.resolve();
    });
    expect(codeCopy.dataset.uiCopyState).toBe("succeeded");
    expect(writeText).toHaveBeenNthCalledWith(2, "const answer = 42;\n");
  });

  it("groups only consecutive tool activity and expands unfinished groups", async () => {
    const snapshot = toolActivitySnapshot(baseSnapshot());
    await mount(createClient(snapshot), snapshot);
    await act(async () => document.querySelector<HTMLButtonElement>("[data-ui-process-summary] > button")!.click());

    const activities = Array.from(
      document.querySelectorAll<HTMLElement>("[data-ui-tool-activity]"),
    );
    expect(activities.map((item) => item.dataset.uiToolCount)).toEqual(["2", "2", "1"]);
    await act(async () => activities[0]?.querySelector<HTMLButtonElement>("button")!.click());
    expect(activities[0]?.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
    expect(activities[0]?.textContent).toContain("2 operations");
    expect(activities[1]?.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
    expect(activities[1]?.textContent).toContain("2 operations");
    expect(activities[2]?.tagName).not.toBe("DETAILS");
    expect(activities[2]?.textContent).toContain("Workspace updated");
    expect(activities[2]?.textContent).not.toContain("workspace.finalize");
    const detailDisclosure =
      activities[2]?.querySelector<HTMLElement>("[data-ui-tool-details]");
    expect(disclosureOpen(detailDisclosure)).toBe(false);
    expect(detailDisclosure?.textContent).toContain("Files");
    expect(detailDisclosure?.textContent).toContain("2 changed");
    expect(document.querySelectorAll("[data-ui-tool]")).toHaveLength(5);
    expect(
      requiredElement<HTMLElement>('[data-ui-tool="workspace.pending"]').dataset.uiToolState,
    ).toBe("running");
  });

  it("renders waiting, cancelled, and recovery Tool states without a spinner", async () => {
    const snapshot = truthfulToolStateSnapshot(baseSnapshot());
    await mount(createClient(snapshot), snapshot);
    await act(async () => document.querySelector<HTMLButtonElement>("[data-ui-process-summary] > button")!.click());

    for (const [name, state] of [
      ["workspace.waiting", "waiting"],
      ["workspace.cancelled", "cancelled"],
      ["workspace.recovery", "needs_attention"],
    ] as const) {
      const tool = requiredElement<HTMLElement>(`[data-ui-tool="${name}"]`);
      expect(tool.dataset.uiToolState).toBe(state);
      expect(tool.querySelector(".is-running")).toBeNull();
    }
  });

  it("shows a retryable clipboard failure and suppresses repeated pending writes", async () => {
    let resolveWrite: (() => void) | undefined;
    const pendingWrite = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });
    const writeText = vi.fn(() => pendingWrite);
    installClipboard(writeText);
    const snapshot = contentActionsSnapshot(baseSnapshot());
    await mount(createClient(snapshot), snapshot);
    const copy = requiredElement<HTMLButtonElement>('[data-ui-copy-message="row_assistant"]');

    await act(async () => {
      copy.click();
      copy.click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(copy.disabled).toBe(true);
    resolveWrite?.();
    await act(async () => {
      await pendingWrite;
    });
    expect(copy.dataset.uiCopyState).toBe("succeeded");

    writeText.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    await act(async () => {
      copy.click();
      await Promise.resolve();
    });
    expect(copy.dataset.uiCopyState).toBe("failed");
    expect(copy.disabled).toBe(false);
    expect(copy.getAttribute("aria-label")).toBe("Copy failed. Try again");
    expect(copy.title).toBe("Copy failed. Try again");

    writeText.mockResolvedValueOnce();
    await act(async () => {
      copy.click();
      await Promise.resolve();
    });
    expect(copy.dataset.uiCopyState).toBe("succeeded");
    expect(writeText).toHaveBeenCalledTimes(3);
  });

  it("fails visibly without a Clipboard API and never uses a legacy fallback", async () => {
    installClipboard();
    const execCommand = vi.fn();
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execCommand,
    });
    const snapshot = contentActionsSnapshot(baseSnapshot());
    await mount(createClient(snapshot), snapshot);
    const copy = requiredElement<HTMLButtonElement>('[data-ui-copy-message="row_assistant"]');

    await act(async () => {
      copy.click();
      await Promise.resolve();
    });
    expect(copy.dataset.uiCopyState).toBe("failed");
    expect(copy.getAttribute("aria-label")).toBe("Copy failed. Try again");
    expect(execCommand).not.toHaveBeenCalled();
    Reflect.deleteProperty(document, "execCommand");
  });

  it("does not schedule clipboard state after an in-flight write unmounts", async () => {
    let resolveWrite: (() => void) | undefined;
    const pendingWrite = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });
    installClipboard(vi.fn(() => pendingWrite));
    const snapshot = contentActionsSnapshot(baseSnapshot());
    await mount(createClient(snapshot), snapshot);
    const copy = requiredElement<HTMLButtonElement>('[data-ui-copy-message="row_assistant"]');
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");

    await act(async () => copy.click());
    const renderer = mounted.pop();
    await act(async () => renderer?.unmount());
    const callsBeforeResolution = setTimeoutSpy.mock.calls.length;
    resolveWrite?.();
    await act(async () => pendingWrite);

    expect(setTimeoutSpy).toHaveBeenCalledTimes(callsBeforeResolution);
  });

  it("follows new content while the conversation is near the latest message", async () => {
    const initial = baseSnapshot();
    let current = initial;
    let listener: ((event: ClientEvent) => void) | undefined;
    const client: Client = {
      async readSnapshot() {
        return current;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot: current };
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, initial);
    await waitFor(() => listener !== undefined);

    const timeline = requiredElement<HTMLDivElement>("[data-ui-conversation-timeline]");
    const geometry = installScrollGeometry(timeline, {
      clientHeight: 400,
      scrollHeight: 1_000,
      scrollTop: 580,
    });
    await act(async () => timeline.dispatchEvent(new Event("scroll")));

    current = streamingSnapshot(initial, "New output", 2);
    geometry.setScrollHeight(1_100);
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => document.querySelector("[data-ui-transient-assistant]") !== null);

    expect(geometry.scrollTop()).toBe(700);
    expect(document.querySelector('[data-ui-action="jump-to-latest"]')).toBeNull();
  });

  it("preserves a manually scrolled position and offers the latest jump", async () => {
    const initial = baseSnapshot();
    let current = initial;
    let listener: ((event: ClientEvent) => void) | undefined;
    const client: Client = {
      async readSnapshot() {
        return current;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot: current };
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, initial);
    await waitFor(() => listener !== undefined);

    const timeline = requiredElement<HTMLDivElement>("[data-ui-conversation-timeline]");
    const geometry = installScrollGeometry(timeline, {
      clientHeight: 400,
      scrollHeight: 1_000,
      scrollTop: 300,
    });
    await act(async () => timeline.dispatchEvent(new Event("scroll")));
    expect(document.querySelector('[data-ui-action="jump-to-latest"]')).not.toBeNull();

    current = streamingSnapshot(initial, "Output arrived while reading history", 2);
    geometry.setScrollHeight(1_100);
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => document.querySelector("[data-ui-transient-assistant]") !== null);

    expect(geometry.scrollTop()).toBe(300);
    expect(document.querySelector('[data-ui-action="jump-to-latest"]')).not.toBeNull();

    await act(async () => requiredButton("Jump to latest").click());
    expect(geometry.scrollTop()).toBe(700);
    expect(document.querySelector('[data-ui-action="jump-to-latest"]')).toBeNull();

    current = streamingSnapshot(current, " and more output", 3);
    geometry.setScrollHeight(1_200);
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(
      () =>
        document
          .querySelector("[data-ui-transient-assistant]")
          ?.textContent?.includes("and more output") === true,
    );
    expect(geometry.scrollTop()).toBe(800);
  });

  it("loads earlier history through dispatch and preserves the visible scroll anchor", async () => {
    const initial: Snapshot = {
      ...baseSnapshot(),
      conversation: {
        ...baseSnapshot().conversation,
        historyPage: {
          limit: 100,
          hasMore: true,
          nextCursor: "history_cursor_1",
          liveRowsTruncated: false,
        },
      },
    };
    const olderRow = {
      id: "row_older_user",
      kind: "message" as const,
      role: "user" as const,
      status: "completed",
      createdAt: 0,
      updatedAt: 0,
      parts: [{ key: "older-text", type: "text" as const, text: "Earlier question" }],
      capabilityRequests: [],
    };
    const loaded: Snapshot = {
      ...initial,
      generatedAt: 2,
      conversation: {
        ...initial.conversation,
        historyRows: [olderRow, ...initial.conversation.historyRows],
        historyPage: {
          limit: 100,
          hasMore: false,
          liveRowsTruncated: false,
        },
        historyExpanded: true,
      },
    };
    const actions: Action[] = [];
    let geometry: ReturnType<typeof installScrollGeometry> | undefined;
    const client = createClient(initial, async (action) => {
      actions.push(action);
      geometry?.setScrollHeight(1_300);
      return { ok: true, action: action.type, snapshot: loaded };
    });
    await mount(client, initial);
    const timeline = requiredElement<HTMLDivElement>("[data-ui-conversation-timeline]");
    geometry = installScrollGeometry(timeline, {
      clientHeight: 400,
      scrollHeight: 1_000,
      scrollTop: 300,
    });
    await act(async () => timeline.dispatchEvent(new Event("scroll")));

    await act(async () => requiredButton("Load earlier messages").click());
    await waitFor(
      () => document.querySelector('[data-ui-conversation-row="row_older_user"]') !== null,
    );

    expect(actions).toEqual([
      {
        type: "load-earlier-history",
        input: {
          sessionId: "session_react",
          cursor: "history_cursor_1",
          limit: 100,
        },
      },
    ]);
    expect(geometry.scrollTop()).toBe(600);
    expect(document.querySelector("[data-ui-history-loader]")).toBeNull();
    expect(
      requiredElement<HTMLElement>("[data-ui-conversation-timeline]").dataset.uiHistoryExpanded,
    ).toBe("true");
  });

  it("keeps earlier-history loading retryable after a failed action", async () => {
    const initial = baseSnapshot();
    const paged: Snapshot = {
      ...initial,
      conversation: {
        ...initial.conversation,
        historyPage: {
          limit: 50,
          hasMore: true,
          nextCursor: "history_cursor_retry",
          liveRowsTruncated: false,
        },
      },
    };
    let attempts = 0;
    const client = createClient(paged, async (action) => {
      attempts += 1;
      if (attempts === 1) {
        return {
          ok: false,
          action: action.type,
          message: "History service unavailable",
          snapshot: paged,
        };
      }
      return {
        ok: true,
        action: action.type,
        snapshot: {
          ...paged,
          conversation: {
            ...paged.conversation,
            historyPage: {
              limit: 50,
              hasMore: false,
              liveRowsTruncated: false,
            },
            historyExpanded: true,
          },
        },
      };
    });
    await mount(client, paged);

    await act(async () => requiredButton("Load earlier messages").click());
    await waitFor(
      () => document.body.textContent?.includes("Earlier messages could not be loaded") === true,
    );
    expect(requiredButton("Load earlier messages").disabled).toBe(false);

    await act(async () => requiredButton("Load earlier messages").click());
    await waitFor(() => document.querySelector("[data-ui-history-loader]") === null);
    expect(attempts).toBe(2);
  });

  it("resets scroll ownership and moves to the latest content when the session changes", async () => {
    const initial = baseSnapshot();
    let current = initial;
    let listener: ((event: ClientEvent) => void) | undefined;
    const client: Client = {
      async readSnapshot() {
        return current;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot: current };
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, initial);
    await waitFor(() => listener !== undefined);

    const timeline = requiredElement<HTMLDivElement>("[data-ui-conversation-timeline]");
    const geometry = installScrollGeometry(timeline, {
      clientHeight: 400,
      scrollHeight: 1_000,
      scrollTop: 300,
    });
    await act(async () => timeline.dispatchEvent(new Event("scroll")));
    expect(document.querySelector('[data-ui-action="jump-to-latest"]')).not.toBeNull();

    const nextSession = runningSnapshot();
    current = {
      ...nextSession,
      generatedAt: 2,
      conversation: {
        ...nextSession.conversation,
        sessionId: "session_next",
        operationId: "operation_next",
        operation: {
          ...nextSession.conversation.operation!,
          sessionId: "session_next",
          operationId: "operation_next",
        },
        transientAssistant: stream("Latest session output"),
      },
      view: {
        ...initial.view,
        selection: { kind: "session", sessionId: "session_next" },
        selectedSessionTitle: "Next session",
      },
    };
    geometry.setScrollHeight(1_400);
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => document.querySelector("[data-ui-transient-assistant]") !== null);

    expect(timeline.getAttribute("data-ui-session-id")).toBe("session_next");
    expect(geometry.scrollTop()).toBe(1_000);
    expect(document.querySelector('[data-ui-action="jump-to-latest"]')).toBeNull();
  });

  it("keeps the fallback revision path when ResizeObserver is unavailable", async () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: undefined,
    });
    try {
      const initial = baseSnapshot();
      let current = initial;
      let listener: ((event: ClientEvent) => void) | undefined;
      const client: Client = {
        async readSnapshot() {
          return current;
        },
        async dispatchAction(action) {
          return { ok: true, action: action.type, snapshot: current };
        },
        subscribe(nextListener) {
          listener = nextListener;
          return () => {};
        },
      };
      await mount(client, initial);
      await waitFor(() => listener !== undefined);

      const timeline = requiredElement<HTMLDivElement>("[data-ui-conversation-timeline]");
      const geometry = installScrollGeometry(timeline, {
        clientHeight: 400,
        scrollHeight: 1_000,
        scrollTop: 580,
      });
      await act(async () => timeline.dispatchEvent(new Event("scroll")));
      current = streamingSnapshot(initial, "Fallback output", 2);
      geometry.setScrollHeight(1_100);
      await act(async () => listener?.({ kind: "snapshot-invalidated" }));
      await waitFor(() => document.querySelector("[data-ui-transient-assistant]") !== null);

      expect(geometry.scrollTop()).toBe(700);
    } finally {
      Object.defineProperty(globalThis, "ResizeObserver", {
        configurable: true,
        value: originalResizeObserver,
      });
    }
  });

  it("applies the same ownership rules to asynchronous content resizing", async () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    let resizeCallback: ResizeObserverCallback | undefined;
    class TestResizeObserver implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }

      disconnect(): void {}
      observe(): void {}
      unobserve(): void {}
    }
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: TestResizeObserver,
    });
    try {
      await mount(createClient(baseSnapshot()), baseSnapshot());
      await waitFor(() => resizeCallback !== undefined);

      const timeline = requiredElement<HTMLDivElement>("[data-ui-conversation-timeline]");
      const geometry = installScrollGeometry(timeline, {
        clientHeight: 400,
        scrollHeight: 1_000,
        scrollTop: 580,
      });
      await act(async () => timeline.dispatchEvent(new Event("scroll")));

      geometry.setScrollHeight(1_100);
      await act(async () => resizeCallback?.([], {} as ResizeObserver));
      expect(geometry.scrollTop()).toBe(700);

      timeline.scrollTop = 300;
      await act(async () => timeline.dispatchEvent(new Event("scroll")));
      geometry.setScrollHeight(1_200);
      await act(async () => resizeCallback?.([], {} as ResizeObserver));

      expect(geometry.scrollTop()).toBe(300);
      expect(document.querySelector('[data-ui-action="jump-to-latest"]')).not.toBeNull();
    } finally {
      Object.defineProperty(globalThis, "ResizeObserver", {
        configurable: true,
        value: originalResizeObserver,
      });
    }
  });

  it("filters recent conversations without changing the active conversation", async () => {
    await mount(createClient(baseSnapshot()));

    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-session-search]").click());
    const search = requiredElement<HTMLInputElement>("[data-ui-command-search]");
    await setInput(search, "does-not-exist");

    expect(document.querySelector('[data-ui-session="session_react"]')).not.toBeNull();
    expect(document.querySelectorAll("[data-ui-search-result]")).toHaveLength(0);
    expect(document.querySelector("[data-ui-command-palette]")?.textContent).toContain("No matching");
    expect(document.querySelector("[data-ui-conversation-row=row_user]")?.textContent).toContain(
      "What changed?",
    );
  });

  it("renames a conversation through separate semantic controls and adopts the canonical title", async () => {
    const initial = sessionLibrarySnapshot();
    const renamed = renameLibrarySession(initial, "session_secondary", "Architecture notes");
    const actions: Action[] = [];
    await mount(
      createClient(initial, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot: renamed };
      }),
      initial,
    );

    const row = requiredElement<HTMLLIElement>('[data-ui-session="session_secondary"]');
    expect(row.querySelector("button button")).toBeNull();
    expect(row.querySelectorAll(":scope > button")).toHaveLength(2);

    const trigger = requiredElement<HTMLButtonElement>(
      '[data-ui-session-menu-trigger="session_secondary"]',
    );
    await act(async () => trigger.click());
    const menu = requiredElement<HTMLElement>('[data-ui-session-menu="session_secondary"]');
    expect(menu.getAttribute("role")).toBe("menu");
    await waitFor(() => document.activeElement?.textContent?.includes("Rename") === true);

    await act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.querySelector('[data-ui-session-menu="session_secondary"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => trigger.click());

    await act(async () => requiredButton("Rename").click());
    const input = requiredElement<HTMLInputElement>(
      '[data-ui-session-rename="session_secondary"] input',
    );
    expect(document.activeElement).toBe(input);
    await setInput(input, "  Architecture notes  ");
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );

    await waitFor(() => actions.length === 1);
    expect(actions).toEqual([
      {
        type: "rename-session",
        input: {
          sessionId: "session_secondary",
          title: "Architecture notes",
          expectedRevision: 3,
        },
      },
    ]);
    await waitFor(
      () =>
        requiredElement<HTMLElement>(
          '[data-ui-session="session_secondary"] [data-ui-session-title]',
        ).textContent === "Architecture notes",
    );
    expect(document.querySelector('[data-ui-session-rename="session_secondary"]')).toBeNull();
  });

  it("preserves a failed rename draft and supports keyboard cancellation", async () => {
    const snapshot = sessionLibrarySnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return {
          ok: false,
          action: action.type,
          message: "Conversation changed elsewhere",
          snapshot,
        };
      }),
      snapshot,
    );

    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-session-menu-trigger="session_secondary"]',
      ).click(),
    );
    await act(async () => requiredButton("Rename").click());
    const input = requiredElement<HTMLInputElement>(
      '[data-ui-session-rename="session_secondary"] input',
    );
    await setInput(input, "Keep my draft");
    await submitForm(
      requiredElement<HTMLFormElement>('[data-ui-session-rename="session_secondary"]'),
    );

    await waitFor(() => actions.length === 1);
    expect(input.value).toBe("Keep my draft");
    expect(document.querySelector("[role=alert]")?.textContent).toContain(
      "Conversation changed elsewhere",
    );
    expect(
      requiredElement<HTMLElement>('[data-ui-session="session_secondary"]').textContent,
    ).not.toContain("Architecture notes");

    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.querySelector('[data-ui-session-rename="session_secondary"]')).toBeNull();
    expect(
      requiredElement<HTMLElement>('[data-ui-session="session_secondary"] [data-ui-session-title]')
        .textContent,
    ).toBe("Provider investigation");

    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-session-menu-trigger="session_secondary"]',
      ).click(),
    );
    await act(async () => requiredButton("Rename").click());
    const secondInput = requiredElement<HTMLInputElement>(
      '[data-ui-session-rename="session_secondary"] input',
    );
    await setInput(secondInput, "Discard on blur");
    await act(async () => {
      secondInput.focus();
      secondInput.blur();
    });
    expect(document.querySelector('[data-ui-session-rename="session_secondary"]')).toBeNull();
    expect(actions).toHaveLength(1);
  });

  it("archives and restores conversations with their current revisions", async () => {
    const matchMedia = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation(query => {
      const media = matchMedia(query);
      if (query === "(prefers-reduced-motion: reduce)") Object.defineProperty(media, "matches", { value: true });
      return media;
    });
    const initial = sessionLibrarySnapshot();
    const archived = moveLibrarySession(initial, "session_secondary", true);
    const restored = moveLibrarySession(archived, "session_secondary", false);
    const actions: Action[] = [];
    await mount(
      createClient(initial, async (action) => {
        actions.push(action);
        return {
          ok: true,
          action: action.type,
          snapshot: action.type === "archive-session" ? archived : restored,
        };
      }),
      initial,
    );

    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-session-menu-trigger="session_secondary"]',
      ).click(),
    );
    await act(async () => requiredButton("Archive").click());
    await waitFor(() => document.querySelector('[data-ui-session="session_secondary"]') === null);
    await openSettings("archived");
    expect(requiredElement<HTMLElement>('[data-ui-session="session_secondary"]').dataset.uiSessionArchived).toBe("true");
    expect(actions[0]).toEqual({
      type: "archive-session",
      input: { sessionId: "session_secondary", expectedRevision: 3 },
    });

    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-archive-restore="session_secondary"]').click());
    await waitFor(() => document.querySelector('[data-ui-archived-sessions] [data-ui-session="session_secondary"]') === null);
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click());
    expect(requiredElement<HTMLElement>('[data-ui-session="session_secondary"]').dataset.uiSessionArchived).toBe("false");
    expect(actions[1]).toEqual({
      type: "restore-session",
      input: { sessionId: "session_secondary", expectedRevision: 4 },
    });
  });

  it("deletes only a confirmed archived conversation and leaves Restore available", async () => {
    const base = sessionLibrarySnapshot();
    const archived = { ...base.view.archivedSessions[0]!, kind: "agent" };
    const group = { ...archived, kind: "team", sessionId: "archived_group", label: "Archived group" };
    const snapshot = { ...base, view: { ...base.view, archivedSessions: [archived, group] } };
    const afterDelete = { ...base, view: { ...base.view, archivedSessions: [group] } };
    const requests: Action[] = [];
    await mount(createClient(snapshot, async (action) => {
      requests.push(action);
      return requests.length === 1
        ? { ok: false, action: action.type, snapshot, message: "internal storage error" }
        : { ok: true, action: action.type, snapshot: afterDelete };
    }), snapshot);
    await openSettings("archived");
    const trigger = requiredElement<HTMLButtonElement>('[data-ui-archive-delete="session_archived"]');
    const dialog = '[data-ui-settings-confirmation="archived-conversation"]';
    const cancel = () => requiredElement<HTMLButtonElement>('[data-ui-settings-cancel-action="archived-conversation"]');
    const confirm = () => requiredElement<HTMLButtonElement>('[data-ui-settings-confirm-action="archived-conversation"]');
    expect(document.querySelector('[data-ui-archive-delete="archived_group"]')).toBeNull();
    expect(document.querySelector('[data-ui-archive-restore="session_archived"]')).not.toBeNull();
    await act(async () => trigger.click());
    expect(requiredElement(dialog).textContent).toContain("Release history");
    expect(document.activeElement).toBe(cancel());
    await act(async () => cancel().click());
    expect(requests).toHaveLength(0);
    await act(async () => trigger.click());
    await act(async () => confirm().click());
    await waitFor(() => requiredElement(dialog).textContent!.includes("Deletion could not be confirmed"));
    expect(requiredElement(dialog).textContent).not.toContain("internal storage error");
    expect(trigger.isConnected).toBe(true);
    await act(async () => confirm().click());
    await waitFor(() => document.querySelector('[data-ui-archive-delete="session_archived"]') === null);
    expect(document.querySelector(dialog)).toBeNull();
    expect(document.querySelector('[data-ui-archive-restore="archived_group"]')).not.toBeNull();
    expect(requests).toEqual([1, 2].map(() => ({
      type: "delete-archived-session",
      input: { sessionId: archived.sessionId, expectedRevision: archived.revision },
    })));
  });

  it("searches active chats in navigation and archived chats in their Settings library", async () => {
    const snapshot = sessionLibrarySnapshot();
    await mount(createClient(snapshot), snapshot);
    expect(document.querySelector("[data-ui-archived-sessions]")).toBeNull();
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-session-search]").click());
    const search = requiredElement<HTMLInputElement>("[data-ui-command-search]");
    await setInput(search, "no conversation has this title");
    expect(document.querySelectorAll("[data-ui-search-result]")).toHaveLength(0);
    expect(document.querySelector("[data-ui-command-palette]")?.textContent).toContain("No matching");
    await act(async () => requiredButton("Close commands").click());
    await openSettings("archived");
    const archivedSearch = requiredElement<HTMLInputElement>('[data-ui-archived-settings] input');
    await setInput(archivedSearch, "history");
    expect(requiredElement('[data-ui-archived-sessions] [data-ui-session-title]').textContent).toBe("Release history");
    await setInput(archivedSearch, "no matching archive");
    expect(document.querySelectorAll('[data-ui-archived-sessions] [data-ui-session]')).toHaveLength(0);
    expect(requiredElement('[data-ui-archived-settings]').textContent).toContain("No matches");
  });

  it("opens the responsive conversation drawer and closes it through every navigation path", async () => {
    const snapshot = baseSnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
    );

    const drawer = requiredElement<HTMLElement>("[data-ui-session-drawer]");
    const layout = requiredElement<HTMLElement>("[data-ui-layout]");
    const opener = requiredButton("Open conversations");
    expect(drawer.getAttribute("data-ui-drawer-open")).toBe("false");

    opener.focus();
    await act(async () => opener.click());
    expect(layout.getAttribute("data-ui-sidebar-open")).toBe("true");
    expect(drawer.getAttribute("data-ui-drawer-open")).toBe("true");
    expect(drawer.getAttribute("role")).toBe("dialog");
    expect(drawer.getAttribute("aria-modal")).toBe("true");
    await waitFor(() => document.activeElement === requiredButton("New conversation"));
    expect(requiredElement<HTMLElement>("[data-ui-conversation-main]").inert).toBe(true);
    expect(requiredElement<HTMLElement>("[data-ui-topbar]").inert).toBe(true);

    const drawerSettings = requiredElement<HTMLButtonElement>(
      '[data-ui-session-drawer] [data-ui-action="open-settings"]',
    );
    const drawerTheme = requiredElement<HTMLButtonElement>('[data-ui-session-drawer] [data-ui-action="toggle-theme"]');
    drawerTheme.focus();
    await act(async () =>
      drawerTheme.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.activeElement).toBe(requiredElement('[data-ui-action="close-conversations"]'));
    await act(async () =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.activeElement).toBe(drawerTheme);

    await act(async () => requiredButton("Close conversations").click());
    expect(layout.getAttribute("data-ui-sidebar-open")).toBe("false");
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(layout.getAttribute("data-ui-sidebar-open")).toBe("false");
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-session-select="session_react"]').click(),
    );
    await waitFor(() => actions.length === 1);

    expect(actions).toEqual([{ type: "select-session", sessionId: "session_react" }]);
    expect(layout.getAttribute("data-ui-sidebar-open")).toBe("false");
    expect(drawer.getAttribute("data-ui-drawer-open")).toBe("false");
  });

  it("shows full folder paths while adding, reusing and removing folders through opaque-ID actions", async () => {
    const initial = baseSnapshot();
    const snapshot: Snapshot = {
      ...initial,
      view: {
        ...initial.view,
        workspaceFolders: {
          available: true,
          canPick: true,
          folders: [
            {
              grantId: "wgrant_notes",
              name: "notes",
              displayPath: "/Users/person/work/notes",
              access: "read",
            },
          ],
          recent: [{ recentRef: "wgrant_old", name: "website", access: "read_write" }],
          sessionId: "session_react",
          permissions: {
            hostId: "local-host",
            revision: 3,
            preset: "workspace_edit",
            network: "selected_routes",
            allowedPresets: ["read_only", "workspace_edit", "full_access"],
            reviewer: "user",
            enforcement: "library_guard",
            execution: {
              fileSystem: {
                mode: "workspace_write",
                scope: "authorized_roots",
                enforcement: "library_guard",
              },
              commands: {
                available: true,
                mode: "workspace_write",
                scope: "selected_root",
                programPolicy: "exact",
                enforcement: "os",
              },
              network: { approval: "unrestricted", commandAccess: "unrestricted" },
              approval: { reviewer: "user", outOfScope: "ask" },
            },
          },
        },
      },
    };
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
    );

    expect(document.querySelector("[data-ui-permission-folders-menu]")).toBeNull();
    await act(async () => openMenu(requiredButton("Access mode, current: Edit workspace")));
    expect(document.querySelector("[data-ui-permission-folders-menu]")).not.toBeNull();
    const chip = requiredElement<HTMLElement>('[data-ui-workspace-folder="read"]');
    expect(chip.textContent).toContain("notes");
    expect(chip.textContent).toContain("Read only");
    expect(chip.querySelector("[data-ui-folder-path]")?.textContent).toBe(
      "/Users/person/work/notes",
    );
    await chooseOption(requiredElement<HTMLButtonElement>('[data-ui-folder-access] [data-ui-select]'), "read_write");
    expect(document.querySelector("[data-ui-permission-folders-menu]")).not.toBeNull();
    await act(async () => requiredElement<HTMLElement>("[data-ui-permission-selector]").click());

    await act(async () => openMenu(requiredButton("Add")));
    expect(document.querySelector("[data-ui-add-menu]")).not.toBeNull();
    expect(document.querySelector('[data-ui-action="grant-workspace-folder-read"]')).toBeNull();
    await act(async () =>
      requiredElement<HTMLElement>('[data-ui-action="grant-workspace-folder"]').click(),
    );
    expect(document.querySelector("[data-ui-add-menu]")).toBeNull();

    await act(async () => openMenu(requiredButton("Add")));
    await act(async () =>
      requiredElement<HTMLElement>('[data-ui-action="regrant-workspace-folder"]').click(),
    );
    await act(async () => openMenu(requiredButton("Access mode, current: Edit workspace")));
    await act(async () =>
      requiredElement<HTMLElement>('[data-ui-folder-remove="wgrant_notes"]').click(),
    );
    await waitFor(() => actions.length === 4);

    expect(actions.map((action) => action.type)).toEqual([
      "set-workspace-folder-access",
      "grant-workspace-folder",
      "regrant-workspace-folder",
      "revoke-workspace-folder",
    ]);
    expect(actions[0]).toMatchObject({ input: { grantId: "wgrant_notes", access: "read_write" } });
    expect(actions[1]).toMatchObject({
      input: { sessionId: "session_react", access: "read_write" },
    });
    expect(actions[2]).toMatchObject({ input: { recentRef: "wgrant_old" } });
    expect(actions[3]).toMatchObject({ input: { grantId: "wgrant_notes" } });
    expect(JSON.stringify(actions)).not.toContain("/Users/person/work/notes");
  });

  it("confirms full access on the rendered Host and binds the permission action to its Session and revision", async () => {
    const initial = baseSnapshot();
    const snapshot: Snapshot = {
      ...initial,
      view: {
        ...initial.view,
        workspaceFolders: {
          available: true,
          canPick: true,
          folders: [],
          recent: [],
          sessionId: "session_react",
          permissions: {
            hostId: "local-host",
            revision: 7,
            preset: "workspace_edit",
            network: "selected_routes",
            allowedPresets: ["read_only", "workspace_edit", "full_access"],
            reviewer: "user",
            enforcement: "library_guard",
            execution: {
              fileSystem: {
                mode: "workspace_write",
                scope: "authorized_roots",
                enforcement: "library_guard",
              },
              commands: {
                available: true,
                mode: "workspace_write",
                scope: "selected_root",
                programPolicy: "exact",
                enforcement: "os",
              },
              network: { approval: "unrestricted", commandAccess: "unrestricted" },
              approval: { reviewer: "user", outOfScope: "ask" },
            },
          },
        },
      },
    };
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );
    await act(async () => openMenu(requiredButton("Access mode, current: Edit workspace")));
    const workspaceEdit = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ].find((item) => item.textContent?.includes("Edit workspace"))!;
    expect(workspaceEdit.querySelector("small")?.textContent).toContain(
      "run workspace commands with network access",
    );
    expect(workspaceEdit.hasAttribute("title")).toBe(false);
    const full = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (item) => item.textContent?.includes("Full access"),
    )!;
    await act(async () => full.click());
    expect(actions).toHaveLength(0);
    expect(document.querySelector('[data-ui-confirm-dialog="full-access"]')?.textContent).toContain(
      "use the network without further confirmations",
    );
    expect(document.querySelector('[data-ui-confirm-dialog="full-access"]')?.textContent).toContain(
      "I understand the risks",
    );
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(
      requiredElement<HTMLButtonElement>('[data-ui-confirm-action="full-access"]').disabled,
    ).toBe(true);
    const acknowledgement = requiredElement<HTMLInputElement>(
      '[data-ui-confirm-acknowledgement="full-access"] input',
    );
    await act(async () => acknowledgement.click());
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-confirm-action="full-access"]').click(),
    );
    expect(actions).toEqual([
      {
        type: "configure-workspace-permissions",
        input: {
          sessionId: "session_react",
          hostId: "local-host",
          expectedRevision: 7,
          preset: "full_access",
          confirmFullAccess: true,
        },
      },
    ]);
  });

  it("disables full access beyond the Host ceiling", async () => {
    const initial = baseSnapshot();
    const snapshot: Snapshot = {
      ...initial,
      view: {
        ...initial.view,
        workspaceFolders: {
          available: true,
          canPick: false,
          folders: [],
          recent: [],
          permissions: {
            hostId: "server-host",
            revision: null,
            preset: "workspace_edit",
            network: "selected_routes",
            allowedPresets: ["read_only", "workspace_edit"],
            reviewer: "user",
            enforcement: "library_guard",
            execution: {
              fileSystem: {
                mode: "workspace_write",
                scope: "authorized_roots",
                enforcement: "library_guard",
              },
              commands: {
                available: false,
                mode: "unavailable",
                scope: "selected_root",
                programPolicy: "unavailable",
                enforcement: "none",
              },
              network: { approval: "selected_routes", commandAccess: "denied" },
              approval: { reviewer: "user", outOfScope: "ask" },
            },
          },
        },
      },
    };
    await mount(createClient(snapshot), snapshot);
    await act(async () => openMenu(requiredButton("Access mode, current: Edit workspace")));
    const full = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (item) => item.textContent?.includes("Full access"),
    )!;
    expect(full.getAttribute("aria-disabled")).toBe("true");
    await act(async () =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
  });

  it("does not render a permission selector on a capability-minimal Host", async () => {
    await mount(createClient(baseSnapshot()));
    expect(document.querySelector("[data-ui-permission-selector]")).toBeNull();
  });

  it("hides the folder entry when the Host cannot add folders", async () => {
    await mount(createClient(baseSnapshot()));
    openMenu(requiredButton("Add"));
    expect(document.querySelector('[data-ui-action="grant-workspace-folder"]')).toBeNull();
    expect(document.querySelector("[data-ui-permission-folders-menu]")).toBeNull();
  });

  it("starts real plan and goal drafts from home and submits only on request", async () => {
    const initial = baseSnapshot();
    const empty = { ...initial, conversation: { ...initial.conversation, historyRows: [] } };
    const actions: Action[] = [];
    await mount(createClient(empty, async action => { actions.push(action); return { ok: true, action: action.type, snapshot: empty }; }), empty);
    const composer = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    const card = (kind: string) => requiredElement<HTMLButtonElement>(`[data-ui-home-action="${kind}"]`);
    await act(async () => card("plan").click());
    expect(document.querySelector("[data-ui-plan-mode]")).not.toBeNull();
    expect(composer.value).toBeTruthy();
    await setTextarea(composer, "Review my changes");
    await act(async () => card("goal").click());
    expect(document.querySelector("[data-ui-goal-mode]")).not.toBeNull();
    expect(composer.value).toBe("Review my changes");
    expect(document.activeElement).toBe(composer);
    expect(actions).toEqual([]);
    await submitComposer();
    expect(actions[0]).toMatchObject({ type: "start-goal", input: { objective: "Review my changes" } });
    await act(async () => card("plan").click());
    await submitComposer();
    expect(actions[1]).toMatchObject({ type: "submit-conversation", input: { conversationMode: "plan" } });
  });

  it("places supplied composer context inside the input only before a conversation starts", async () => {
    const initial = baseSnapshot();
    const empty: Snapshot = {
      ...initial,
      conversation: {
        ...initial.conversation,
        historyRows: [],
      },
    };
    delete (empty.conversation as { sessionId?: string }).sessionId;
    const context = createElement(
      "button",
      { "data-test-composer-context": true },
      "This computer",
    );
    await mount(createClient(empty), empty, undefined, context);

    const location = requiredElement<HTMLElement>("[data-ui-composer-context]");
    expect(location.parentElement?.hasAttribute("data-ui-composer-dock")).toBe(true);
    expect(location.nextElementSibling?.hasAttribute("data-ui-composer-surface")).toBe(true);
    expect(location.textContent).toBe("This computer");
  });

  it("removes the creation location selector after a conversation starts", async () => {
    const started = completedSnapshot();
    await mount(
      createClient(started),
      started,
      undefined,
      createElement("button", { "data-test-composer-context": true }, "This computer"),
    );

    expect(document.querySelector("[data-ui-composer-context]")).toBeNull();
    expect(document.querySelector("[data-test-composer-context]")).toBeNull();
  });

  it("finishes initial loading when a directory publishes the first snapshot before the read resolves", async () => {
    const snapshot = completedSnapshot();
    let resolve!: (value: Snapshot) => void;
    const pending = new Promise<Snapshot>((fulfill) => {
      resolve = fulfill;
    });
    const client: Client = { ...createClient(snapshot), readInitialSnapshot: () => pending };
    await mount(client);
    await act(async () => {
      mounted.at(-1)!.root!.render(createElement(App, { client, initialSnapshot: snapshot }));
    });
    await act(async () => resolve(snapshot));
    expect(document.querySelector("[data-ui-assistant-shell]")).not.toBeNull();
  });

  it("keeps execution identity in the header and cross-location IDs out of local dispatch", async () => {
    const snapshot = completedSnapshot();
    const localDispatch = vi.fn(async (action: Action) => ({
      ok: true as const,
      action: action.type,
      snapshot,
    }));
    const selectA = vi.fn(),
      selectB = vi.fn(),
      startNew = vi.fn();
    const base = snapshot.view.recentSessions[0]!;
    await mount(
      createClient(snapshot, localDispatch),
      snapshot,
      undefined,
      createElement("button", {}, "Choose location"),
      {
        conversationLocation: createElement("span", { "data-test-location": true }, "Server A"),
        sessionNavigation: {
          startNew,
          archived: [],
          sessions: [
            {
              ...base,
              sessionId: "same",
              label: "A task",
              attention: "completed",
              navigation: {
                key: "a:same",
                locationLabel: "Server A",
                unavailable: false,
                select: selectA,
                dispatch: async () => true,
              },
            },
            {
              ...base,
              sessionId: "same",
              label: "B task",
              navigation: {
                key: "b:same",
                locationLabel: "Server B",
                unavailable: false,
                select: selectB,
                dispatch: async () => true,
              },
            },
          ],
        },
      },
    );
    expect(requiredElement("[data-ui-topbar] [data-test-location]").textContent).toBe("Server A");
    expect(document.querySelector("[data-ui-composer-context]")).toBeNull();
    expect(
      requiredElement(
        '[data-ui-session-reference="a:same"] [data-ui-attention="completed"]',
      ).getAttribute("aria-label"),
    ).toBe("New response");
    expect(
      document.querySelector('[data-ui-session-reference="b:same"] [data-ui-attention]'),
    ).toBeNull();
    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-session-reference="b:same"] [data-ui-session-select]',
      ).click(),
    );
    expect(selectB).toHaveBeenCalledOnce();
    expect(selectA).not.toHaveBeenCalled();
    expect(localDispatch).not.toHaveBeenCalled();
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="new-conversation"]').click(),
    );
    expect(startNew).toHaveBeenCalledOnce();
  });

  it("opens connections as a peer Settings section, including direct menu requests", async () => {
    const snapshot = completedSnapshot();
    const client = createClient(snapshot);
    const dispatch = vi.spyOn(client, "dispatchAction");
    const handled = vi.fn();
    const connectionSettings = {
      label: "Connections",
      content: createElement("button", { "data-test-connection-content": true }, "Add server"),
      busy: false,
      canLeave: () => true,
    };
    await mount(client, snapshot, undefined, undefined, {
      connectionSettings,
      openSettingsRequest: 1,
      openSettingsSection: "connections",
      onSettingsRequestHandled: handled,
    });
    const page = requiredElement("[data-ui-settings-panel]");
    const connections = requiredElement<HTMLButtonElement>('[data-ui-settings-nav="connections"]');
    const appearance = requiredElement<HTMLButtonElement>('[data-ui-settings-nav="appearance"]');
    expect(connections.className).toBe(appearance.className);
    expect(connections.getAttribute("aria-current")).toBe("page");
    expect(connections.closest("li")).not.toBeNull();
    expect(page.querySelector("[data-test-connection-content]")).not.toBeNull();
    expect(page.querySelector('[role="dialog"]')).toBeNull();
    expect(handled).toHaveBeenCalledOnce();
    expect(dispatch).not.toHaveBeenCalled();
    await act(async () => appearance.click());
    expect(page.querySelector("[data-test-connection-content]")).toBeNull();
    await act(async () => connections.click());
    expect(requiredElement("[data-ui-settings-panel]")).toBe(page);
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click(),
    );
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
    expect(requiredElement("[data-ui-assistant-shell]")).not.toBeNull();
  });

  it("fences Settings back, Escape and section changes synchronously during a connection write", async () => {
    const snapshot = completedSnapshot();
    let pending = false;
    const connectionSettings = {
      label: "Connections",
      content: createElement("div", { "data-test-connection-content": true }),
      busy: false,
      canLeave: () => !pending,
    };
    await mount(createClient(snapshot), snapshot, undefined, undefined, {
      connectionSettings,
      openSettingsRequest: 1,
      openSettingsSection: "connections",
    });
    pending = true;
    await act(async () => {
      requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click();
      requiredElement<HTMLButtonElement>('[data-ui-settings-nav="appearance"]').click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("connections");
    pending = false;
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click(),
    );
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
  });

  it("changes conversations on one Client without replacing the shell or carrying its draft", async () => {
    const first = completedSnapshot();
    const second: Snapshot = {
      ...first,
      conversation: { ...first.conversation, sessionId: "another-session" },
    };
    const client = createClient(first);
    const drafts = new Map([
      [first.conversation.sessionId!, { text: "First draft" }],
      ["another-session", { text: "Second draft" }],
    ]);
    await mount(client, first, undefined, undefined, { drafts });
    const shell = requiredElement("[data-ui-assistant-shell]");
    await act(async () =>
      mounted
        .at(-1)!
        .root!.render(createElement(App, { client, drafts, navigationSnapshot: second })),
    );
    expect(requiredElement("[data-ui-assistant-shell]")).toBe(shell);
    expect(requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]').value).toBe(
      "Second draft",
    );
    await act(async () =>
      mounted
        .at(-1)!
        .root!.render(createElement(App, { client, drafts, navigationSnapshot: first })),
    );
    expect(requiredElement("[data-ui-assistant-shell]")).toBe(shell);
    expect(requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]').value).toBe(
      "First draft",
    );
  });

  it("preserves location-scoped drafts across unmount and blocks offline submission", async () => {
    const snapshot = completedSnapshot();
    const drafts = new Map([[snapshot.conversation.sessionId!, { text: "Only this server" }]]);
    const dispatch = vi.fn(async (action: Action) => ({
      ok: true as const,
      action: action.type,
      snapshot,
    }));
    await mount(createClient(snapshot, dispatch), snapshot, undefined, undefined, {
      drafts,
      connectionUnavailable: true,
    });
    expect(requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]').value).toBe(
      "Only this server",
    );
    expect(
      requiredElement<HTMLButtonElement>('[data-ui-composer] button[type="submit"]').disabled,
    ).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
    await act(async () => mounted.pop()?.unmount());
    await mount(createClient(snapshot, dispatch), snapshot, undefined, undefined, { drafts });
    expect(requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]').value).toBe(
      "Only this server",
    );
  });

  it("opens Settings as a page with section navigation and returns to the conversation", async () => {
    await mount(createClient(baseSnapshot()));

    const opener = requiredButton("Open settings");
    opener.focus();
    await act(async () => opener.click());

    const page = requiredElement<HTMLElement>('[data-ui-settings-panel][aria-label="Settings"]');
    expect(page.getAttribute("role")).toBeNull();
    expect(page.getAttribute("data-ui-settings-section")).toBe("general");
    expect(page.querySelector("[data-ui-general-settings]")).not.toBeNull();
    expect(page.textContent).not.toMatch(/Assistant setup|trusted host|renderer|redacted/u);
    expect(document.querySelector("[data-ui-layout] [data-ui-settings-panel]")).toBeNull();
    const current = requiredElement<HTMLButtonElement>('[data-ui-settings-nav="general"]');
    expect(current.getAttribute("aria-current")).toBe("page");
    await waitFor(() => document.activeElement === current);
    expect(requiredElement<HTMLElement>("[data-ui-layout]").inert).toBe(true);
    expect(requiredElement<HTMLElement>("[data-ui-layout]").className).toMatch(/behind-settings/u);

    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-settings-nav="appearance"]').click(),
    );
    expect(page.getAttribute("data-ui-settings-section")).toBe("appearance");
    expect(page.querySelector("[data-ui-appearance-settings]")).not.toBeNull();
    expect(page.querySelector("[data-ui-provider-settings]")).toBeNull();

    const back = requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]');
    expect(back.textContent).toContain("Back to app");
    await act(async () => back.click());
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
    expect(document.activeElement).toBe(opener);

    await act(async () => opener.click());
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("appearance");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("keeps Settings selection through readiness changes and scopes it to the current Client", async () => {
    const ready = baseSnapshot();
    const client = createClient(ready);
    await mount(client, ready);
    await openSettings("appearance");
    const page = requiredElement("[data-ui-settings-panel]");
    const blocked: Snapshot = {
      ...ready,
      eventCursor: ready.eventCursor + 1,
      view: {
        ...ready.view,
        conversationCanSubmit: false,
        providerRunGate: {
          ...ready.view.providerRunGate,
          state: "blocked",
          canRun: false,
          attentionRequired: true,
        },
      },
    };
    await act(async () =>
      mounted.at(-1)!.root!.render(createElement(App, { client, navigationSnapshot: blocked })),
    );
    expect(requiredElement("[data-ui-settings-panel]")).toBe(page);
    expect(page.getAttribute("data-ui-settings-section")).toBe("appearance");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click(),
    );
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
    await act(async () =>
      mounted.at(-1)!.root!.render(
        createElement(App, {
          client,
          navigationSnapshot: { ...ready, eventCursor: blocked.eventCursor + 1 },
        }),
      ),
    );
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
    await act(async () => requiredButton("Open settings").click());
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("appearance");
    const replacement = createClient(ready);
    await act(async () =>
      mounted
        .at(-1)!
        .root!.render(createElement(App, { client: replacement, initialSnapshot: ready })),
    );
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
    await act(async () => requiredButton("Open settings").click());
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("general");
  });

  it("uses the first offered Settings section when a remembered capability disappears", async () => {
    const snapshot = baseSnapshot();
    const client = createClient(snapshot);
    await mount(client, snapshot);
    await act(async () => requiredButton("Open settings").click());
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("general");
    await showSettingsSection("assistants");
    const unavailable: Snapshot = {
      ...snapshot,
      eventCursor: snapshot.eventCursor + 1,
      team: {
        ...snapshot.team,
        availability: { ...snapshot.team.availability!, state: "unavailable" },
      },
    };
    await act(async () =>
      mounted.at(-1)!.root!.render(createElement(App, { client, navigationSnapshot: unavailable })),
    );
    expect(document.querySelector('[data-ui-settings-nav="assistants"]')).toBeNull();
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("general");
  });

  it("keeps local extension selection pathless and the review one-shot", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const snapshot = extensionSnapshot(baseSnapshot());
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        if (action.type === "request-local-plugin-review") {
          return {
            ok: true,
            action: action.type,
            output: {
              kind: "web.plugin-management-action",
              action: action.type,
              result: localExtensionReview(),
            },
            snapshot,
          };
        }
        if (action.type === "cancel-local-plugin-review") {
          return {
            ok: true,
            action: action.type,
            output: {
              kind: "web.plugin-management-action",
              action: action.type,
              result: { kind: "plugin.management.review-cancelled" },
            },
            snapshot,
          };
        }
        return { ok: true, action: action.type, snapshot };
      }),
    );

    await openSettings("extensions");
    expect(document.querySelector("[data-ui-extension-settings]")).not.toBeNull();
    const add = requiredElement<HTMLButtonElement>("[data-ui-extension-add]");
    await act(async () => add.click());
    await waitFor(() => document.querySelector("[data-ui-extension-review]") !== null);

    const review = requiredElement<HTMLElement>("[data-ui-extension-review]");
    expect(review.textContent).toContain("Unsigned local code");
    expect(review.textContent).toContain("Example Extension");
    expect(review.textContent).toContain("Read configuration");
    expect(review.textContent).toContain("Echo");
    expect(document.body.innerHTML).not.toContain("/private/source");
    expect(document.body.innerHTML).not.toContain("installBaseDir");
    await waitFor(
      () =>
        document.activeElement ===
        requiredElement<HTMLButtonElement>("[data-ui-extension-review] footer button"),
    );

    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click(),
    );
    expect(document.querySelector("[data-ui-extension-review]")).not.toBeNull();

    await act(async () =>
      requiredElement<HTMLElement>("[data-ui-settings-subdialog]").dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await waitFor(() => document.querySelector("[data-ui-extension-review]") === null);
    await waitFor(() => document.querySelector("[data-ui-settings-panel]") !== null);
    expect(document.querySelector("[data-ui-settings-panel]")).not.toBeNull();
    await waitFor(() => document.activeElement === add);
    expect(actions).toEqual([
      { type: "request-local-plugin-review" },
      {
        type: "cancel-local-plugin-review",
        input: { reviewId: "review_example" },
      },
    ]);
  });

  it.each(["extension", "schedule"] as const)(
    "keeps %s removal pending across duplicate activation and nested Escape",
    async (kind) => {
      const snapshot =
        kind === "extension" ? extensionSnapshot(baseSnapshot()) : scheduleSnapshot();
      const pending = deferred<ActionResult>();
      const actions: Action[] = [];
      await mount(
        createClient(snapshot, async (action) => {
          actions.push(action);
          return pending.promise;
        }),
        snapshot,
      );
      await openSettings(kind === "extension" ? "extensions" : "schedules");
      await act(async () => requiredElement<HTMLButtonElement>(`[data-ui-${kind}-menu]`).click());
      await act(async () => requiredElement<HTMLButtonElement>(`[data-ui-${kind}-remove]`).click());
      const confirm = requiredElement<HTMLButtonElement>(`[data-ui-${kind}-remove-confirm]`);
      await act(async () => {
        confirm.click();
        confirm.click();
        requiredElement<HTMLElement>("[data-ui-settings-subdialog]").dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
      expect(actions).toHaveLength(1);
      await waitFor(() => document.querySelector("[data-ui-settings-panel]") !== null);
    expect(document.querySelector("[data-ui-settings-panel]")).not.toBeNull();
      expect(document.querySelector(`[data-ui-${kind}-remove-dialog]`)).not.toBeNull();
      await act(async () =>
        pending.resolve({
          ok: false,
          action: actions[0]!.type,
          message: "Removal rejected",
          snapshot,
        }),
      );
      expect(requiredElement<HTMLElement>(`[data-ui-${kind}-remove-dialog]`).textContent).toContain(
        "Removal rejected",
      );
      expect(confirm.disabled).toBe(false);
    },
  );

  it("retains rejected extension approval feedback inside its active review", async () => {
    const snapshot = extensionSnapshot(baseSnapshot());
    await mount(
      createClient(snapshot, async (action) =>
        action.type === "request-local-plugin-review"
          ? {
              ok: true,
              action: action.type,
              output: {
                kind: "web.plugin-management-action",
                action: action.type,
                result: localExtensionReview(),
              },
              snapshot,
            }
          : { ok: false, action: action.type, message: "Installation rejected", snapshot },
      ),
      snapshot,
    );
    await openSettings("extensions");
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-extension-add]").click());
    await act(async () =>
      requiredElement<HTMLButtonElement>("[data-ui-extension-approve]").click(),
    );
    expect(requiredElement<HTMLElement>("[data-ui-extension-review]").textContent).toContain(
      "Installation rejected",
    );
  });

  it.each(["extension", "schedule"] as const)(
    "shows a thrown %s removal failure inside the still-open confirmation",
    async (kind) => {
      const snapshot =
        kind === "extension" ? extensionSnapshot(baseSnapshot()) : scheduleSnapshot();
      await mount(
        createClient(snapshot, async () => {
          throw new Error("Connection interrupted");
        }),
        snapshot,
      );
      await openSettings(kind === "extension" ? "extensions" : "schedules");
      await act(async () => requiredElement<HTMLButtonElement>(`[data-ui-${kind}-menu]`).click());
      await act(async () => requiredElement<HTMLButtonElement>(`[data-ui-${kind}-remove]`).click());
      await act(async () =>
        requiredElement<HTMLButtonElement>(`[data-ui-${kind}-remove-confirm]`).click(),
      );
      expect(requiredElement<HTMLElement>(`[data-ui-${kind}-remove-dialog]`).textContent).toContain(
        "Connection interrupted",
      );
      expect(requiredElement<HTMLButtonElement>(`[data-ui-${kind}-remove-confirm]`).disabled).toBe(
        false,
      );
    },
  );

  it.each(["approve-local-plugin-review", "set-plugin-install-state"] as const)(
    "does not repeat applied %s when catalog refresh needs attention",
    async (mutation) => {
      const snapshot = extensionSnapshot(baseSnapshot());
      const actions: Action[] = [];
      await mount(
        createClient(snapshot, async (action) => {
          actions.push(action);
          if (action.type === "request-local-plugin-review")
            return {
              ok: true,
              action: action.type,
              snapshot,
              output: {
                kind: "web.plugin-management-action",
                action: action.type,
                result: localExtensionReview(),
              },
            };
          if (action.type !== mutation) return { ok: true, action: action.type, snapshot };
          return {
            ok: true,
            action: action.type,
            snapshot,
            output: {
              kind: "web.plugin-management-action",
              action: action.type,
              result: {
                kind: "plugin.management.attention-required",
                operation: mutation === "approve-local-plugin-review" ? "install" : "set_state",
                snapshot: {
                  kind: "plugin.management.snapshot",
                  revision: "revision-applied",
                  installs: [],
                },
                catalogRevision: "catalog-applied",
                diagnostic: {
                  code: "catalog_refresh_failed",
                  message: "Saved; catalog refresh failed",
                },
              },
            },
          };
        }),
        snapshot,
      );
      await openSettings("extensions");
      if (mutation === "set-plugin-install-state") await act(async () => requiredElement<HTMLButtonElement>("[data-ui-extension-menu]").click());
      await act(async () =>
        requiredElement<HTMLButtonElement>(
          mutation === "approve-local-plugin-review"
            ? "[data-ui-extension-add]"
            : "[data-ui-extension-remove]",
        ).click(),
      );
      await act(async () =>
        requiredElement<HTMLButtonElement>(
          mutation === "approve-local-plugin-review"
            ? "[data-ui-extension-approve]"
            : "[data-ui-extension-remove-confirm]",
        ).click(),
      );
      expect(document.querySelector("[data-ui-settings-subdialog]")).toBeNull();
      expect(requiredElement<HTMLElement>("[data-ui-extension-error]").textContent).toContain(
        "Saved; catalog refresh failed",
      );
      expect(actions.filter((action) => action.type === mutation)).toHaveLength(1);
      expect(actions.some((action) => action.type === "retry-plugin-refresh")).toBe(false);
    },
  );

  it.each(["extension", "schedule"] as const)(
    "recovers acknowledged %s removal through read-only retry after aggregate readback fails",
    async (kind) => {
      const snapshot =
        kind === "extension" ? extensionSnapshot(baseSnapshot()) : scheduleSnapshot();
      let reads = 0;
      const actions: Action[] = [];
      const client: Client = {
        async readSnapshot() {
          reads++;
          if (reads === 1) throw new Error("Readback still offline");
          return snapshot;
        },
        async dispatchAction(action) {
          actions.push(action);
          return {
            ...(kind === "extension"
              ? pluginMutationAction("set-plugin-install-state", snapshot)
              : { ok: true as const, action: action.type, snapshot }),
            snapshotRefresh: { state: "failed", message: "Aggregate readback interrupted" },
          };
        },
      };
      await mount(client, snapshot);
      await openSettings(kind === "extension" ? "extensions" : "schedules");
      await act(async () => requiredElement<HTMLButtonElement>(`[data-ui-${kind}-menu]`).click());
      await act(async () => requiredElement<HTMLButtonElement>(`[data-ui-${kind}-remove]`).click());
      await act(async () =>
        requiredElement<HTMLButtonElement>(`[data-ui-${kind}-remove-confirm]`).click(),
      );
      expect(document.querySelector("[data-ui-settings-subdialog]")).toBeNull();
      const panel = requiredElement<HTMLElement>("[data-ui-settings-panel]");
      expect(panel.textContent).toContain("Aggregate readback interrupted");
      const retry = (): HTMLButtonElement =>
        panel.querySelector<HTMLButtonElement>('[data-ui-availability-state="degraded"] button')!;
      await act(async () => {
        retry().click();
        retry().click();
      });
      expect(reads).toBe(1);
      expect(panel.textContent).toContain("Readback still offline");
      await act(async () => retry().click());
      expect(reads).toBe(2);
      expect(panel.querySelector('[data-ui-availability-state="degraded"]')).toBeNull();
      expect(actions).toHaveLength(1);
      expect(actions[0]?.type).toBe(
        kind === "extension" ? "set-plugin-install-state" : "remove-schedule",
      );
    },
  );

  it("does not overwrite a newer completed action with obsolete readback failure", async () => {
    const ready = extensionSnapshot(baseSnapshot());
    const snapshot = {
      ...ready,
      view: {
        ...ready.view,
        settings: {
          ...ready.view.settings,
          plugins: { state: "failed" as const, installs: [], message: "Read extensions first" },
        },
      },
    };
    const fresh = {
      ...snapshot,
      generatedAt: 300,
      view: { ...snapshot.view, theme: "dark" as const },
    };
    const pending = deferred<ActionResult>();
    const client: Client = {
      ...createClient(snapshot, async (action) =>
        action.type === "read-plugin-management"
          ? await pending.promise
          : { ok: true, action: action.type, snapshot: fresh },
      ),
      async readSnapshot() {
        return fresh;
      },
    };
    await mount(client, snapshot);
    await openSettings("extensions");
    await act(async () =>
      requiredElement<HTMLButtonElement>("[data-ui-extension-read-retry]").click(),
    );
    await showSettingsSection("appearance");
    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-preference="theme"][data-ui-preference-value="dark"]',
      ).click(),
    );
    await act(async () =>
      pending.resolve({
        ok: true,
        action: "read-plugin-management",
        snapshot,
        snapshotRefresh: { state: "failed", message: "Obsolete readback failure" },
      }),
    );
    expect(document.querySelector('[data-ui-assistant-shell][data-theme="dark"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain("Obsolete readback failure");
  });

  it("retains a review across same-Client App rerenders without dispatching again", async () => {
    const snapshot = extensionSnapshot(baseSnapshot());
    const dispatchAction = vi.fn<Client["dispatchAction"]>(async (action) => ({
      ok: true,
      action: action.type,
      snapshot,
      ...(action.type === "request-local-plugin-review"
        ? {
            output: {
              kind: "web.plugin-management-action" as const,
              action: action.type,
              result: localExtensionReview(),
            },
          }
        : {}),
    }));
    const client = createClient(snapshot, dispatchAction);
    const { createRoot } = await import("react-dom/client");
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    mounted.push({ unmount: () => root.unmount() });
    await act(async () => root.render(createElement(App, { client, initialSnapshot: snapshot })));
    await openSettings("extensions");
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-extension-add]").click());
    await act(async () =>
      root.render(
        createElement(App, { client, initialSnapshot: snapshot, openSettingsRequest: 2 }),
      ),
    );
    expect(document.querySelector("[data-ui-extension-review]")).not.toBeNull();
    expect(dispatchAction).toHaveBeenCalledTimes(1);
  });

  it("discards a late local review after Settings closes and is reopened", async () => {
    const snapshot = extensionSnapshot(baseSnapshot());
    const pending = deferred<ActionResult>();
    const dispatchAction = vi.fn<Client["dispatchAction"]>(() => pending.promise);
    await mount(createClient(snapshot, dispatchAction), snapshot);
    await openSettings("extensions");
    await act(async () => {
      const add = requiredElement<HTMLButtonElement>("[data-ui-extension-add]");
      add.click();
      add.click();
    });
    await act(async () =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
    await openSettings("extensions");
    await act(async () =>
      pending.resolve({
        ok: true,
        action: "request-local-plugin-review",
        snapshot,
        output: {
          kind: "web.plugin-management-action",
          action: "request-local-plugin-review",
          result: localExtensionReview(),
        },
      }),
    );
    expect(document.querySelector("[data-ui-extension-review]")).toBeNull();
    expect(requiredElement<HTMLButtonElement>("[data-ui-extension-add]").disabled).toBe(false);
    expect(dispatchAction).toHaveBeenCalledTimes(1);
  });

  it.each(["result", "throw"] as const)(
    "does not settle an unmounted Settings mutation by replaying or cancelling it (%s)",
    async (outcome) => {
      const snapshot = extensionSnapshot(baseSnapshot());
      const pending = deferred<ActionResult>();
      const dispatchAction = vi.fn<Client["dispatchAction"]>(() => pending.promise);
      const client = { ...createClient(snapshot, dispatchAction), dispose: vi.fn() };
      await mount(client, snapshot);
      await openSettings("extensions");
      await act(async () => requiredElement<HTMLButtonElement>("[data-ui-extension-menu]").click());
      await act(async () =>
        requiredElement<HTMLButtonElement>("[data-ui-extension-remove]").click(),
      );
      await act(async () =>
        requiredElement<HTMLButtonElement>("[data-ui-extension-remove-confirm]").click(),
      );
      await act(async () => mounted.pop()!.unmount());
      await act(async () => {
        if (outcome === "throw") pending.reject(new Error("Late transport error"));
        else pending.resolve(pluginMutationAction("set-plugin-install-state", snapshot));
      });
      expect(document.querySelector("[data-ui-assistant-shell]")).toBeNull();
      expect(dispatchAction).toHaveBeenCalledTimes(1);
      expect(client.dispose).not.toHaveBeenCalled();
    },
  );

  it.each(["result", "throw"] as const)(
    "does not publish obsolete Client %s after replacement during Settings removal",
    async (outcome) => {
      const snapshot = extensionSnapshot(baseSnapshot());
      const pending = deferred<ActionResult>();
      const oldClient = createClient(snapshot, () => pending.promise);
      const nextSnapshot = {
        ...snapshot,
        generatedAt: 900,
        view: { ...snapshot.view, theme: "dark" as const },
      };
      const nextClient = createClient(nextSnapshot);
      const { createRoot } = await import("react-dom/client");
      const node = document.createElement("div");
      document.body.append(node);
      const root = createRoot(node);
      mounted.push({ unmount: () => root.unmount() });
      await act(async () =>
        root.render(createElement(App, { client: oldClient, initialSnapshot: snapshot })),
      );
      await openSettings("extensions");
      await act(async () => requiredElement<HTMLButtonElement>("[data-ui-extension-menu]").click());
      await act(async () =>
        requiredElement<HTMLButtonElement>("[data-ui-extension-remove]").click(),
      );
      await act(async () =>
        requiredElement<HTMLButtonElement>("[data-ui-extension-remove-confirm]").click(),
      );
      await act(async () =>
        root.render(createElement(App, { client: nextClient, initialSnapshot: nextSnapshot })),
      );
      await act(async () => {
        if (outcome === "throw") pending.reject(new Error("Obsolete Client error"));
        else
          pending.resolve({
            ok: false,
            action: "set-plugin-install-state",
            message: "Obsolete Client error",
            snapshot,
          });
      });
      expect(document.querySelector('[data-ui-assistant-shell][data-theme="dark"]')).not.toBeNull();
      expect(document.body.textContent).not.toContain("Obsolete Client error");
      expect(document.querySelector("[data-ui-extension-remove-dialog]")).toBeNull();
      await openSettings("extensions");
      expect(requiredElement<HTMLButtonElement>("[data-ui-extension-menu]").disabled).toBe(false);
    },
  );

  it("uses exact state changes, explicit removal confirmation, and retry recovery", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let current = extensionSnapshot(baseSnapshot(), {
      runtimeState: "attention_required",
      diagnostic: {
        code: "catalog_refresh_failed",
        message: "Catalog load needs attention",
      },
    });
    const actions: Action[] = [];
    const client = createClient(current, async (action) => {
      actions.push(action);
      if (action.type === "set-plugin-install-state") {
        current = extensionSnapshot(current, {
          state: action.input.state,
          runtimeState: action.input.state === "installed" ? "loaded" : "inactive",
        });
        return pluginMutationAction(action.type, current);
      }
      if (action.type === "retry-plugin-refresh") {
        current = extensionSnapshot(current, { runtimeState: "loaded" });
        return pluginMutationAction(action.type, current);
      }
      return { ok: true, action: action.type, snapshot: current };
    });
    await mount(client, current);
    await openSettings("extensions");

    const retry = requiredElement<HTMLButtonElement>("[data-ui-extension-retry]");
    await act(async () => retry.click());
    await waitFor(() => actions.length === 1);
    expect(actions[0]).toEqual({ type: "retry-plugin-refresh" });

    const toggle = requiredElement<HTMLInputElement>("[data-ui-extension-toggle]");
    await act(async () => toggle.click());
    await waitFor(() => actions.length === 2);
    expect(actions[1]).toEqual({
      type: "set-plugin-install-state",
      input: {
        pluginId: "plugin.example",
        version: "1.0.0",
        expectedState: "installed",
        state: "disabled",
      },
    });

    const remove = requiredElement<HTMLButtonElement>("[data-ui-extension-menu]");
    await act(async () => remove.click());
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-extension-remove]").click());
    await waitFor(() => document.querySelector("[data-ui-extension-remove-dialog]") !== null);
    expect(actions).toHaveLength(2);
    await waitFor(() => document.activeElement === requiredButton("Keep extension"));
    await act(async () => requiredButton("Keep extension").click());
    expect(actions).toHaveLength(2);
    await waitFor(() => document.activeElement === remove);

    await act(async () => remove.click());
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-extension-remove]").click());
    await act(async () =>
      requiredElement<HTMLButtonElement>("[data-ui-extension-remove-confirm]").click(),
    );
    await waitFor(() => actions.length === 3);
    expect(actions[2]).toEqual({
      type: "set-plugin-install-state",
      input: {
        pluginId: "plugin.example",
        version: "1.0.0",
        expectedState: "disabled",
        state: "removed",
      },
    });
    expect(document.querySelector("[data-ui-extension-remove-dialog]")).toBeNull();
    expect(document.querySelector("[data-ui-extension-remove]")).toBeNull();
    expect(document.querySelector("[data-ui-extension-menu]")).toBeNull();
    expect(document.querySelector("[data-ui-extension]")).toBeNull();
    expect(document.querySelector("[data-ui-extension-empty]")).not.toBeNull();
  });

  it("recovers a failed extension read through the canonical action path", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const ready = extensionSnapshot(baseSnapshot());
    const failed: Snapshot = {
      ...baseSnapshot(),
      pluginManagement: {
        ok: false,
        command: "readPluginManagement",
        error: {
          code: "command_error",
          category: "runtime",
          message: "Extension service is temporarily unavailable",
        },
        event: {
          id: "surface-plugin-management-failed",
          sequence: 0,
          type: "assistant.surface.command_rejected",
          command: "readPluginManagement",
          at: 1,
          error: {
            code: "command_error",
            category: "runtime",
            message: "Extension service is temporarily unavailable",
          },
        },
      },
      view: {
        ...baseSnapshot().view,
        settings: {
          ...baseSnapshot().view.settings,
          plugins: {
            state: "failed",
            installs: [],
            message: "Extension service is temporarily unavailable",
          },
        },
      },
    };
    const actions: Action[] = [];
    await mount(
      createClient(failed, async (action) => {
        actions.push(action);
        const output =
          action.type === "read-plugin-management"
            ? {
                kind: "web.plugin-management-action" as const,
                action: action.type,
                result: ready.pluginManagement.ok
                  ? ready.pluginManagement.value
                  : {
                      kind: "assistant.plugin-management.unavailable" as const,
                      reason: "not_configured" as const,
                      message: "Unavailable",
                    },
              }
            : undefined;
        return {
          ok: true,
          action: action.type,
          ...(output === undefined ? {} : { output }),
          snapshot: ready,
        };
      }),
      failed,
    );

    await openSettings("extensions");
    expect(document.body.textContent).toContain("Extension service is temporarily unavailable");
    await act(async () =>
      requiredElement<HTMLButtonElement>("[data-ui-extension-read-retry]").click(),
    );
    await waitFor(() => document.querySelector("[data-ui-extension-add]") !== null);
    expect(actions).toEqual([{ type: "read-plugin-management" }]);
  });

  it.each([
    ["system", false, "dark"],
    ["system", true, "light"],
    ["light", true, "dark"],
    ["dark", false, "light"],
  ] as const)("switches the sidebar theme from %s (system dark: %s) through saved preferences", async (theme, systemDark, expected) => {
    const matchMedia = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation(query => {
      const media = matchMedia(query);
      if (query === "(prefers-color-scheme: dark)") Object.defineProperty(media, "matches", { value: systemDark });
      return media;
    });
    let current = { ...baseSnapshot(), view: { ...baseSnapshot().view, theme, palette: "jade" as const } };
    const actions: Action[] = [];
    const client = createClient(current, async action => {
      actions.push(action);
      if (action.type === "update-preferences") current = { ...current, view: { ...current.view, theme: action.input.preferences.theme ?? current.view.theme } };
      return { ok: true, action: action.type, snapshot: current };
    });
    await mount(client, current);
    const composer = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    await setTextarea(composer, "Keep this unsent draft");
    const toggle = requiredElement<HTMLButtonElement>('[data-ui-action="toggle-theme"]');
    expect(toggle.getAttribute("aria-label")).toBe("Switch light / dark");
    toggle.focus();
    await act(async () => toggle.click());
    const shell = requiredElement<HTMLElement>("[data-ui-assistant-shell]");
    expect(shell.dataset.theme).toBe(expected);
    expect(shell.dataset.palette).toBe("jade");
    expect(composer.value).toBe("Keep this unsent draft");
    expect(document.activeElement).toBe(toggle);
    expect(actions).toEqual([{ type: "update-preferences", input: { preferences: { theme: expected } } }]);
    await act(async () => toggle.click());
    expect(shell.dataset.theme).toBe(expected === "light" ? "dark" : "light");
    expect(composer.value).toBe("Keep this unsent draft");
  });

  it("keeps the saved sidebar theme when its update is pending or rejected", async () => {
    const snapshot = baseSnapshot();
    let complete!: (result: ActionResult) => void;
    const dispatch = vi.fn((action: Action) => new Promise<ActionResult>(resolve => { complete = resolve; }));
    await mount(createClient(snapshot, dispatch), snapshot);
    const toggle = requiredElement<HTMLButtonElement>('[data-ui-action="toggle-theme"]');
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    await act(async () => toggle.click());
    expect(dispatch).toHaveBeenCalledOnce();
    expect(requiredElement<HTMLElement>("[data-ui-assistant-shell]").dataset.theme).toBe("system");
    await act(async () => complete({ ok: false, action: "update-preferences", snapshot, message: "Preferences could not be updated" } as ActionResult));
    expect(toggle.getAttribute("aria-disabled")).toBe("false");
    expect(requiredElement<HTMLElement>("[data-ui-assistant-shell]").dataset.theme).toBe("system");
  });

  it("settles appearance preferences through the canonical Assistant snapshot", async () => {
    let current = baseSnapshot();
    const actions: Action[] = [];
    const client: Client = {
      async readSnapshot() {
        return current;
      },
      async dispatchAction(action) {
        actions.push(action);
        if (action.type !== "update-preferences") {
          return { ok: true, action: action.type, snapshot: current };
        }
        current = {
          ...current,
          view: {
            ...current.view,
            theme: action.input.preferences.theme ?? current.view.theme,
            density: action.input.preferences.density ?? current.view.density,
          },
        };
        return { ok: true, action: action.type, snapshot: current };
      },
    };
    await mount(client);

    const shell = requiredElement<HTMLElement>("[data-ui-assistant-shell]");
    expect(shell.dataset.theme).toBe("system");
    expect(shell.dataset.density).toBe("comfortable");

    await openSettings("appearance");
    const dark = requiredElement<HTMLButtonElement>(
      '[data-ui-preference="theme"][data-ui-preference-value="dark"]',
    );
    await act(async () => dark.click());
    await waitFor(() => shell.dataset.theme === "dark");

    const compact = requiredElement<HTMLButtonElement>(
      '[data-ui-preference="density"][data-ui-preference-value="compact"]',
    );
    await act(async () => compact.click());
    await waitFor(() => shell.dataset.density === "compact");

    expect(actions).toEqual([
      {
        type: "update-preferences",
        input: { preferences: { theme: "dark" } },
      },
      {
        type: "update-preferences",
        input: { preferences: { density: "compact" } },
      },
    ]);
    // Selected options remain available to keyboard users; activating them is a no-op.
    for (const button of [dark, compact]) {
      expect(button.disabled).toBe(false);
      expect(button.getAttribute("aria-pressed")).toBe("true");
      button.focus();
      expect(document.activeElement).toBe(button);
      await act(async () => button.click());
    }
    expect(actions).toHaveLength(2);
  });

  it("keeps canonical appearance after a rejected preference update", async () => {
    const snapshot = baseSnapshot();
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        if (action.type === "update-preferences") {
          throw new Error("preference store unavailable");
        }
        return { ok: true, action: action.type, snapshot };
      },
    };
    await mount(client);
    await openSettings("appearance");
    await act(async () =>
      requiredElement<HTMLButtonElement>(
        '[data-ui-preference="theme"][data-ui-preference-value="dark"]',
      ).click(),
    );

    await waitFor(
      () => document.body.textContent?.includes("Preferences could not be updated") === true,
    );
    expect(requiredElement<HTMLElement>("[data-ui-assistant-shell]").dataset.theme).toBe("system");
    expect(requiredElement('[data-ui-appearance-settings] [role="alert"]').textContent).toBe("Preferences could not be updated");
    expect(document.querySelector('[data-ui-error]')).toBeNull();
    expect(document.body.textContent).not.toContain("preference store unavailable");
  });

  it("preserves a rejected composer draft and clears it only after acceptance", async () => {
    const snapshot = baseSnapshot();
    const actions: Action[] = [];
    let accepted = false;
    const client = createClient(snapshot, async (action) => {
      actions.push(action);
      return accepted
        ? { ok: true, action: action.type, snapshot }
        : {
            ok: false,
            action: action.type,
            message: "Provider is not ready",
            snapshot,
          };
    });
    await mount(client);

    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Keep this draft");
    await submitComposer();

    expect(textarea.value).toBe("Keep this draft");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Provider is not ready");
    expect(actions[0]).toMatchObject({
      type: "submit-conversation",
      input: { sessionId: "session_react", text: "Keep this draft" },
    });

    accepted = true;
    await submitComposer();
    expect(textarea.value).toBe("");
    expect(actions).toHaveLength(2);
  });

  it("allows drafting but prevents submission while Provider readiness is blocked", async () => {
    const ready = baseSnapshot();
    const blocked = {
      ...ready,
      view: {
        ...ready.view,
        conversationCanSubmit: false,
        providerRunGate: {
          ...ready.view.providerRunGate,
          state: "blocked" as const,
          canRun: false,
          canSubmitConversation: false,
          attentionRequired: true,
          message: "Configure a Provider",
        },
      },
    };
    const actions: Action[] = [];
    await mount(
      createClient(blocked, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot: blocked };
      }),
    );

    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Keep this draft until setup is complete");
    expect(textarea.disabled).toBe(false);
    expect(requiredButton("Send message").disabled).toBe(true);
    await submitComposer();
    expect(actions).toEqual([]);
    expect(textarea.value).toBe("Keep this draft until setup is complete");
  });

  it("submits with Enter while preserving Shift+Enter for multiline drafts", async () => {
    const snapshot = baseSnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
    );
    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Keyboard submission");

    const shifted = new KeyboardEvent("keydown", {
      key: "Enter",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => textarea.dispatchEvent(shifted));
    expect(shifted.defaultPrevented).toBe(false);
    expect(actions).toEqual([]);

    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => textarea.dispatchEvent(enter));
    expect(enter.defaultPrevented).toBe(true);
    expect(actions).toEqual([
      {
        type: "submit-conversation",
        input: { sessionId: "session_react", text: "Keyboard submission" },
      },
    ]);
  });

  it("opens commands from the composer without changing its draft and restores keyboard focus", async () => {
    const snapshot = commandPaletteSnapshot();
    await mount(createClient(snapshot), snapshot);
    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    const opener = requiredElement<HTMLButtonElement>('[data-ui-action="open-add-menu"]');

    await setTextarea(textarea, "Keep this composer draft");
    opener.focus();
    await chooseFromAddMenu("Commands");
    expect(document.querySelector("[data-ui-command-palette]")).not.toBeNull();
    expect(textarea.value).toBe("Keep this composer draft");

    await act(async () => requiredButton("Close commands").click());
    expect(document.querySelector("[data-ui-command-palette]")).toBeNull();
    expect(document.activeElement).toBe(opener);

  });

  it("filters slash actions in the composer and selects a goal without sending a message", async () => {
    const snapshot = completedSnapshot();
    const actions: Action[] = [];
    await mount(createClient(snapshot, async action => {
      actions.push(action);
      return { ok: true, action: action.type, snapshot };
    }), snapshot);
    const composer = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    const press = async (key: string, isComposing = false) => act(async () => {
      composer.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing }));
    });
    composer.focus();
    await setTextarea(composer, "/");
    expect(document.querySelector("[data-ui-composer-commands]")).not.toBeNull();
    expect(document.querySelector("[data-ui-command-palette]")).toBeNull();
    expect(document.querySelector("[data-ui-composer-commands]")?.textContent).toContain("/new");
    expect(document.activeElement).toBe(composer);
    await press("ArrowDown");
    expect(document.getElementById(composer.getAttribute("aria-activedescendant")!)?.textContent).toContain("/goal");

    await setTextarea(composer, "/go");
    await press("Enter", true);
    expect(composer.value).toBe("/go");
    await press("Escape");
    expect(document.querySelector("[data-ui-composer-commands]")).toBeNull();
    expect(composer.value).toBe("/go");
    await setTextarea(composer, "/goal");
    await press("Enter");
    expect(composer.value).toBe("");
    expect(composer.closest("form")?.getAttribute("data-ui-composer-mode")).toBe("goal");
    expect(document.activeElement).toBe(composer);
    expect(actions).toEqual([]);
  });

  it("prioritizes recent chats and opens Settings directly from global search", async () => {
    const snapshot = sessionLibrarySnapshot();
    const actions: Action[] = [];
    await mount(createClient(snapshot, async action => {
      actions.push(action);
      return { ok: true, action: action.type, snapshot };
    }), snapshot);
    const composer = requiredElement<HTMLTextAreaElement>("[data-ui-composer] textarea");
    await setTextarea(composer, "Keep my draft");
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-session-search]").click());
    const search = requiredElement<HTMLInputElement>("[data-ui-command-search]");
    expect(document.querySelector("[data-ui-command-palette] [aria-selected=true]")?.getAttribute("data-ui-search-result")).toMatch(/^session:/u);
    await setInput(search, "settings");
    await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(document.querySelector("[data-ui-command-palette]")).toBeNull();
    expect(document.querySelector("[data-ui-settings-nav=general]")).not.toBeNull();
    expect(composer.value).toBe("Keep my draft");
    expect(actions.filter(action => action.type === "preview-command" || action.type === "execute-command")).toEqual([]);
  });

  it("searches commands and executes generated structured input after explicit review", async () => {
    const initial = commandPaletteSnapshot();
    const actions: Action[] = [];
    const client = createClient(initial, async (action) => {
      actions.push(action);
      if (action.type === "preview-command") {
        const snapshot = commandPreviewSnapshot(initial, "runnable", 10);
        return { ok: true, action: action.type, snapshot };
      }
      if (action.type === "execute-command") {
        const snapshot = commandExecutionSnapshot(
          commandPreviewSnapshot(initial, "runnable", 10),
          "completed",
          11,
        );
        return { ok: true, action: action.type, snapshot };
      }
      return { ok: true, action: action.type, snapshot: initial };
    });
    await mount(client, initial);
    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Composer text stays independent");
    await chooseFromAddMenu("Commands");

    const search = requiredElement<HTMLInputElement>("[data-ui-command-search]");
    expect(search.getAttribute("role")).toBe("combobox");
    const commandList = requiredElement<HTMLElement>(
      '[role="listbox"][aria-label="Search conversations or commands"]',
    );
    expect(search.getAttribute("aria-controls")).toBe(commandList.id);
    expect(commandList.querySelector("li")?.getAttribute("role")).toBe("presentation");
    expect(
      document
        .getElementById(search.getAttribute("aria-activedescendant") ?? "")
        ?.getAttribute("aria-selected"),
    ).toBe("true");
    await setInput(search, "memory");
    expect(document.querySelector('[data-ui-command="assistant.status"]')).toBeNull();
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => search.dispatchEvent(enter));
    expect(enter.defaultPrevented).toBe(true);

    await setInput(
      requiredElement<HTMLInputElement>('[data-ui-command-field="/query"] input'),
      "recent decisions",
    );
    const limitField = requiredElement<HTMLElement>('[data-ui-command-field="/limit"]');
    await act(async () =>
      requiredElement<HTMLInputElement>('[data-ui-command-field="/limit"] > label input').click(),
    );
    await setInput(
      requiredElement<HTMLInputElement>('[data-ui-command-field="/limit"] input[type="number"]'),
      "12",
    );
    expect(limitField.textContent).toContain("Limit");

    await act(async () => requiredButton("Review").click());
    await waitFor(() => document.querySelector('[data-ui-command-preview="runnable"]') !== null);
    expect(actions[0]).toEqual({
      type: "preview-command",
      input: {
        commandId: "assistant.memory.inspect",
        input: { query: "recent decisions", limit: 12 },
      },
    });
    expect(textarea.value).toBe("Composer text stays independent");

    await act(async () => requiredButton("Execute").click());
    await waitFor(() => document.querySelector('[data-ui-command-execution="completed"]') !== null);
    expect(actions[1]).toEqual({
      type: "execute-command",
      input: {
        commandId: "assistant.memory.inspect",
        input: { query: "recent decisions", limit: 12 },
      },
    });
    expect(document.body.textContent).toContain("Command completed");
    await act(async () => requiredButton("Done").click());
    expect(document.querySelector("[data-ui-command-palette]")).toBeNull();
  });

  it("keeps durable commands submitted until a terminal execution state is visible", async () => {
    const initial = commandPaletteSnapshot();
    let executionAttempt = 0;
    await mount(
      createClient(initial, async (action) => {
        if (action.type === "preview-command") {
          return {
            ok: true,
            action: action.type,
            snapshot: commandPreviewSnapshot(initial, "runnable", 10),
          };
        }
        if (action.type === "execute-command") {
          executionAttempt += 1;
          return {
            ok: true,
            action: action.type,
            snapshot: submittedCommandExecutionSnapshot(
              commandPreviewSnapshot(initial, "runnable", 10),
              executionAttempt === 1 ? "failed" : "succeeded",
              10 + executionAttempt,
            ),
          };
        }
        return { ok: true, action: action.type, snapshot: initial };
      }),
      initial,
    );

    await chooseFromAddMenu("Commands");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-command="assistant.memory.inspect"]').click(),
    );
    await setInput(
      requiredElement<HTMLInputElement>('[data-ui-command-field="/query"] input'),
      "durable execution",
    );
    await act(async () => requiredButton("Review").click());
    await waitFor(() => document.querySelector('[data-ui-command-preview="runnable"]') !== null);

    await act(async () => requiredButton("Execute").click());
    await waitFor(() => document.querySelector('[data-ui-command-execution="failed"]') !== null);
    expect(document.body.textContent).toContain("Execution failed");
    expect(document.body.textContent).not.toContain("Command completed");

    await act(async () => requiredButton("Try again").click());
    await waitFor(() => document.querySelector('[data-ui-command-execution="succeeded"]') !== null);
    expect(document.body.textContent).toContain("Execution succeeded");
    expect(executionAttempt).toBe(2);
    await act(async () => requiredButton("Done").click());
    expect(document.querySelector("[data-ui-command-palette]")).toBeNull();
  });

  it("fails closed for unsupported inputs and retries a rejected preview with the same input", async () => {
    const initial = commandPaletteSnapshot();
    const previews: Action[] = [];
    let previewAttempt = 0;
    await mount(
      createClient(initial, async (action) => {
        if (action.type !== "preview-command") {
          return { ok: true, action: action.type, snapshot: initial };
        }
        previews.push(action);
        previewAttempt += 1;
        const snapshot = commandPreviewSnapshot(
          initial,
          previewAttempt === 1 ? "rejected" : "runnable",
          previewAttempt,
        );
        return { ok: true, action: action.type, snapshot };
      }),
      initial,
    );
    await chooseFromAddMenu("Commands");

    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-command="assistant.unsupported"]').click(),
    );
    expect(document.querySelector("[data-ui-command-input]")).toBeNull();
    expect(document.body.textContent).toContain("cannot be represented safely");

    await act(async () => requiredButton("Back to commands").click());
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-command="assistant.memory.inspect"]').click(),
    );
    await setInput(
      requiredElement<HTMLInputElement>('[data-ui-command-field="/query"] input'),
      "preserve this input",
    );
    await act(async () => requiredButton("Review").click());
    await waitFor(() => document.querySelector('[data-ui-command-preview="rejected"]') !== null);
    expect(document.body.textContent).toContain("Input needs attention");

    await act(async () => requiredButton("Review again").click());
    await waitFor(() => document.querySelector('[data-ui-command-preview="runnable"]') !== null);
    expect(previews).toEqual([
      {
        type: "preview-command",
        input: {
          commandId: "assistant.memory.inspect",
          input: { query: "preserve this input" },
        },
      },
      {
        type: "preview-command",
        input: {
          commandId: "assistant.memory.inspect",
          input: { query: "preserve this input" },
        },
      },
    ]);
  });

  it("suppresses duplicate command requests and retries rejected execution", async () => {
    const initial = commandPaletteSnapshot();
    const previewDeferred = deferred<ActionResult>();
    const executionDeferred = deferred<ActionResult>();
    let previewCalls = 0;
    let executionCalls = 0;
    let executionAttempt = 0;
    const client = createClient(initial, async (action) => {
      if (action.type === "preview-command") {
        previewCalls += 1;
        return await previewDeferred.promise;
      }
      if (action.type === "execute-command") {
        executionCalls += 1;
        executionAttempt += 1;
        if (executionAttempt === 1) return await executionDeferred.promise;
        const completed = commandExecutionSnapshot(
          commandPreviewSnapshot(initial, "runnable", 1),
          "completed",
          3,
        );
        return { ok: true, action: action.type, snapshot: completed };
      }
      return { ok: true, action: action.type, snapshot: initial };
    });
    await mount(client, initial);
    await chooseFromAddMenu("Commands");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-command="assistant.memory.inspect"]').click(),
    );
    await setInput(
      requiredElement<HTMLInputElement>('[data-ui-command-field="/query"] input'),
      "one request only",
    );

    const review = requiredButton("Review");
    await act(async () => {
      review.click();
      review.click();
    });
    expect(previewCalls).toBe(1);
    previewDeferred.resolve({
      ok: true,
      action: "preview-command",
      snapshot: commandPreviewSnapshot(initial, "runnable", 1),
    });
    await waitFor(() => document.querySelector('[data-ui-command-preview="runnable"]') !== null);

    const execute = requiredButton("Execute");
    await act(async () => {
      execute.click();
      execute.click();
    });
    expect(executionCalls).toBe(1);
    executionDeferred.resolve({
      ok: true,
      action: "execute-command",
      snapshot: commandExecutionSnapshot(
        commandPreviewSnapshot(initial, "runnable", 1),
        "rejected",
        2,
      ),
    });
    await waitFor(() => document.querySelector('[data-ui-command-execution="rejected"]') !== null);

    await act(async () => requiredButton("Try again").click());
    await waitFor(() => document.querySelector('[data-ui-command-execution="completed"]') !== null);
    expect(executionCalls).toBe(2);
  });

  it("anchors the command palette inside narrow viewports without horizontal overflow", () => {
    // Happy DOM drops the browser-valid min() width after CSS minification.
    // Real width/overflow is checked at each breakpoint by command-palette.mjs.
    const palette = STYLESHEET.match(/[.][\w-]*command-palette[\w-]*\{([^}]+)\}/)?.[1];
    expect(palette).toBeDefined();
    expect(palette).toContain("width:min(580px,100vw - 32px)");
    expect(palette).toContain("left:50%");
    expect(palette).toContain("translate:-50%");
    expect(palette).toContain("top:14vh");
  });

  it("turns the Assistant topbar into macOS integrated window chrome", () => {
    expect(STYLESHEET).toContain("data-window-chrome=integrated-macos");
    expect(STYLESHEET).toContain("-webkit-app-region:drag");
    expect(STYLESHEET).toContain("-webkit-app-region:no-drag");
  });

  it("uploads attachment bytes through the trusted client and removes canonical drafts through Assistant", async () => {
    const initial = baseSnapshot();
    const uploaded = attachmentSnapshot(initial);
    const actions: Action[] = [];
    const uploads: Array<{
      readonly mediaType: string;
      readonly label?: string;
      readonly sessionId?: string;
      readonly content: readonly number[];
    }> = [];
    const client: Client = {
      async readSnapshot() {
        return initial;
      },
      async dispatchAction(action) {
        actions.push(action);
        return { ok: true, action: action.type, snapshot: initial };
      },
      async uploadAttachment(request) {
        uploads.push({
          mediaType: request.mediaType,
          ...(request.label === undefined ? {} : { label: request.label }),
          ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
          content: Array.from(request.content),
        });
        return {
          kind: "web.attachment-uploaded",
          attachment: uploaded.view.conversationAttachments[0]!,
          attachments: {
            kind: "assistant.conversation-attachments",
            draftKey: "session:session_react",
            sessionId: "session_react",
            attachments: uploaded.view.conversationAttachments,
          },
          snapshot: uploaded,
        };
      },
    };
    await mount(client);
    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Keep the draft while uploading");
    const input = requiredElement<HTMLInputElement>("[data-ui-attachment-input]");
    const file = new File([new Uint8Array([1, 2, 3])], "diagram.png", {
      type: "image/png",
    });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await waitFor(() => document.querySelector("[data-ui-attachment=resource_react]") !== null);

    expect(uploads).toEqual([
      {
        mediaType: "image/png",
        label: "diagram.png",
        sessionId: "session_react",
        content: [1, 2, 3],
      },
    ]);
    expect(textarea.value).toBe("Keep the draft while uploading");
    expect(document.body.textContent).toContain("diagram.png");

    await act(async () => requiredButton("Remove diagram.png").click());
    expect(actions).toEqual([
      {
        type: "remove-conversation-attachment",
        input: { resourceId: "resource_react", sessionId: "session_react" },
      },
    ]);
  });

  it("does not upload twice when file selection repeats before React commits", async () => {
    const initial = baseSnapshot();
    const uploaded = attachmentSnapshot(initial);
    const pending = deferred<Awaited<ReturnType<NonNullable<Client["uploadAttachment"]>>>>();
    const upload = vi.fn(async () => pending.promise);
    await mount({ ...createClient(initial), uploadAttachment: upload }, initial);
    const input = requiredElement<HTMLInputElement>("[data-ui-attachment-input]");
    const file = new File([new Uint8Array([1])], "diagram.png", { type: "image/png" });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const callsBeforeSettlement = upload.mock.calls.length;
    await act(async () => pending.resolve(attachmentUploadResult(uploaded)));
    expect(callsBeforeSettlement).toBe(1);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it.each(["paste", "drop"])(
    "rejects pasted or dropped files when the model attachment gate is disabled (%s)",
    async (kind) => {
      const initial = baseSnapshot();
      const blocked: Snapshot = {
        ...initial,
        view: {
          ...initial.view,
          conversationAttachmentCanUpload: false,
          conversationAttachmentAccept: "",
          conversationAttachmentMessage: "This model does not accept images",
        },
      };
      const upload = vi.fn(async () => attachmentUploadResult(attachmentSnapshot(blocked)));
      await mount({ ...createClient(blocked), uploadAttachment: upload }, blocked);
      const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
      await setTextarea(textarea, "Keep this text");
      const file = new File([new Uint8Array([1])], "diagram.png", { type: "image/png" });
      const read = vi.spyOn(file, "arrayBuffer");
      const event = new Event(kind, { bubbles: true, cancelable: true });
      Object.defineProperty(event, kind === "paste" ? "clipboardData" : "dataTransfer", {
        value: { files: [file] },
      });
      await act(async () => textarea.dispatchEvent(event));
      expect(read).not.toHaveBeenCalled();
      expect(upload).not.toHaveBeenCalled();
      expect(textarea.value).toBe("Keep this text");
      expect(document.body.textContent).toContain("This model does not accept images");
    },
  );

  it("stops attachment reading before upload when its session changes", async () => {
    const initial = baseSnapshot();
    let current = initial;
    let listener: ((event: ClientEvent) => void) | undefined;
    const upload = vi.fn(async () => attachmentUploadResult(attachmentSnapshot(initial)));
    const client: Client = {
      ...createClient(initial),
      readSnapshot: async () => current,
      uploadAttachment: upload,
      subscribe(next) {
        listener = next;
        return () => {};
      },
    };
    await mount(client, initial);
    const bytes = deferred<ArrayBuffer>();
    const file = new File([new Uint8Array([1])], "diagram.png", { type: "image/png" });
    vi.spyOn(file, "arrayBuffer").mockReturnValue(bytes.promise);
    const input = requiredElement<HTMLInputElement>("[data-ui-attachment-input]");
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    current = {
      ...initial,
      conversation: { ...initial.conversation, sessionId: "session_next" },
      view: {
        ...initial.view,
        title: "Next session",
        selection: { kind: "session", sessionId: "session_next" },
        selectedSessionTitle: "Next session",
      },
    };
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await act(async () => bytes.resolve(new Uint8Array([1]).buffer));
    expect(upload).not.toHaveBeenCalled();
    expect(
      document.querySelector("[data-ui-conversation-timeline]")?.getAttribute("data-ui-session-id"),
    ).toBe("session_next");
    expect(document.querySelector("[data-ui-selected-session-title]")?.textContent).toBe(
      "Next session",
    );
  });

  it("does not submit before an attachment read commits its busy state", async () => {
    const initial = baseSnapshot();
    const actions = vi
      .fn<Client["dispatchAction"]>()
      .mockImplementation(async (action) => ({ ok: true, action: action.type, snapshot: initial }));
    await mount(
      {
        ...createClient(initial, actions),
        uploadAttachment: async () => attachmentUploadResult(attachmentSnapshot(initial)),
      },
      initial,
    );
    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Wait for the attachment");
    const file = new File([new Uint8Array([1])], "diagram.png", { type: "image/png" });
    const bytes = deferred<ArrayBuffer>();
    vi.spyOn(file, "arrayBuffer").mockReturnValue(bytes.promise);
    const input = requiredElement<HTMLInputElement>("[data-ui-attachment-input]");
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
    await act(async () => bytes.resolve(new Uint8Array([1]).buffer));
    expect(actions).not.toHaveBeenCalled();
    expect(textarea.value).toBe("Wait for the attachment");
    expect(document.querySelector('[data-ui-attachment="resource_react"]')).not.toBeNull();
  });

  it("retains successful attachments and the text draft when a later file fails", async () => {
    const initial = baseSnapshot();
    const uploaded = attachmentSnapshot(initial);
    const upload = vi
      .fn<NonNullable<Client["uploadAttachment"]>>()
      .mockResolvedValueOnce(attachmentUploadResult(uploaded))
      .mockRejectedValueOnce(new Error("Second file rejected"));
    await mount({ ...createClient(initial), uploadAttachment: upload }, initial);
    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Keep the first file and this text");
    const files = ["diagram.png", "second.png", "third.png"].map(
      (name) => new File([new Uint8Array([1])], name, { type: "image/png" }),
    );
    const readThird = vi.spyOn(files[2]!, "arrayBuffer");
    const input = requiredElement<HTMLInputElement>("[data-ui-attachment-input]");
    Object.defineProperty(input, "files", { configurable: true, value: files });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(document.querySelector('[data-ui-attachment="resource_react"]')).not.toBeNull();
    expect(textarea.value).toBe("Keep the first file and this text");
    expect(document.body.textContent).toContain("Attachment upload failed");
    expect(document.body.textContent).not.toContain("Second file rejected");
    expect(upload).toHaveBeenCalledTimes(2);
    expect(readThird).not.toHaveBeenCalled();
    expect(input.disabled).toBe(false);
  });

  it("shows attachment preview failure and retries the same resource without losing state", async () => {
    const snapshot = attachmentSnapshot(baseSnapshot());
    let previewReadCount = 0;
    const released: string[] = [];
    let resolveRetry: (() => void) | undefined;
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async prepareResourceDelivery(request) {
        expect(request).toEqual({
          resourceId: "resource_react",
          sha256: "a".repeat(64),
          purpose: "preview",
          sessionId: "session_react",
        });
        previewReadCount += 1;
        if (previewReadCount === 1) throw new Error("Preview read failed");
        return await new Promise((resolve) => {
          resolveRetry = () =>
            resolve({
              kind: "web.resource-delivery",
              url: "/resource-delivery?token=opaque",
              resourceId: "resource_react",
              sha256: "a".repeat(64),
              resourceKind: "image",
              mediaType: "image/png",
              sizeBytes: 3,
              purpose: "preview",
              sessionId: "session_react",
              expiresAt: 10_000,
            });
        });
      },
      async releaseResourceDelivery(delivery) {
        released.push(delivery.url);
      },
    };

    await mount(client, snapshot);
    await waitFor(
      () =>
        document.querySelector(
          '[data-ui-resource-preview="resource_react"][data-ui-preview-state="failed"]',
        ) !== null,
    );
    expect(document.body.textContent).toContain("Preview unavailable");

    await act(async () => requiredButton("Retry diagram.png").click());
    await waitFor(() => resolveRetry !== undefined);
    expect(previewReadCount).toBe(2);
    expect(
      document
        .querySelector('[data-ui-resource-preview="resource_react"]')
        ?.getAttribute("data-ui-preview-state"),
    ).toBe("loading");
    expect(document.querySelector('[data-ui-resource-preview-retry="resource_react"]')).toBeNull();

    await act(async () => resolveRetry?.());
    await waitFor(() => document.querySelector('img[alt="diagram.png"]') !== null);
    const image = requiredElement<HTMLImageElement>('img[alt="diagram.png"]');
    expect(image.src).toContain("/resource-delivery?token=opaque");
    await act(async () => image.dispatchEvent(new Event("load")));
    expect(
      document
        .querySelector('[data-ui-resource-preview="resource_react"]')
        ?.getAttribute("data-ui-preview-state"),
    ).toBe("ready");
    await act(async () => mounted.pop()?.unmount());
    expect(released).toEqual(["/resource-delivery?token=opaque"]);
  });

  it("groups only consecutive images inside each message without moving intervening text", async () => {
    const initial = generatedResourceSnapshot(baseSnapshot());
    const imageRow = initial.conversation.historyRows.find(row => row.parts.some(part => part.type === "resource" && part.kind === "image"))!;
    const image = imageRow.parts.find(part => part.type === "resource" && part.kind === "image")!;
    const snapshot = { ...initial, conversation: { ...initial.conversation, historyRows: initial.conversation.historyRows.map(row => row === imageRow ? { ...row, parts: [image, { ...image, key: "second", resourceId: "second" }, { key: "between", type: "text" as const, text: "Keep this text between the image groups" }, { ...image, key: "third", resourceId: "third" }] } : row) } };
    await mount({ readSnapshot: async () => snapshot, dispatchAction: async action => ({ ok: true, action: action.type, snapshot }), prepareResourceDelivery: async () => { throw new Error("Controlled unavailable preview"); } }, snapshot);
    const row = requiredElement(`[data-ui-conversation-row="${imageRow.id}"]`);
    expect([...row.querySelectorAll('[data-ui-image-gallery]')].map(node => node.getAttribute("data-ui-image-count"))).toEqual(["2", "1"]);
    const body = row.querySelector('[data-ui-image-gallery]')!.parentElement!;
    expect([...body.children].map(node => node.hasAttribute("data-ui-image-gallery") ? "images" : node.textContent)).toEqual(["images", "Keep this text between the image groups", "images"]);
  });

  it("uses the same failed preview contract for generated image resources", async () => {
    const snapshot = generatedResourceSnapshot(baseSnapshot());
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async prepareResourceDelivery() {
        throw new Error("Generated preview read failed");
      },
    };
    await mount(client, snapshot);

    await waitFor(
      () =>
        document.querySelector(
          '[data-ui-resource-preview="generated_resource_react"][data-ui-preview-state="failed"]',
        ) !== null,
    );
    expect(requiredButton("Retry Generated image")).not.toBeNull();
    expect(
      document.querySelector('[data-ui-resource="generated_resource_react"]')?.textContent,
    ).toContain("Preview unavailable");
  });

  it("labels tool-read images as read images without rendering a tool alert header", async () => {
    const initial = baseSnapshot();
    const snapshot: Snapshot = {
      ...initial,
      conversation: {
        ...initial.conversation,
        historyRows: [
          ...initial.conversation.historyRows,
          {
            ...initial.conversation.historyRows.find((row) => row.id === "row_assistant")!,
            id: "row_read_image",
            role: "tool" as const,
            status: "completed",
            parts: [
              {
                key: "read-image-resource",
                type: "resource" as const,
                resourceId: "read_image_resource",
                sha256: "d".repeat(64),
                sizeBytes: 2_717_260,
                kind: "image" as const,
                mediaType: "image/png",
                origin: "tool_output" as const,
                sourceToolName: "workspace_read_image",
              },
            ],
          },
        ],
      },
    };
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async prepareResourceDelivery() {
        throw new Error("Read image preview failed");
      },
    };
    await mount(client, snapshot);
    const row = requiredElement<HTMLElement>("[data-ui-conversation-row=row_read_image]");
    expect(row.querySelector("[data-ui-message-header]")).toBeNull();
    expect(row.textContent).toContain("Read image");
    expect(row.textContent).not.toContain("Generated image");
    expect(requiredButton("Retry Read image")).not.toBeNull();
  });

  it("presents non-image resources without eagerly preparing media delivery", async () => {
    const snapshot = nonImageResourceSnapshot(baseSnapshot());
    let previewReadCount = 0;
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async prepareResourceDelivery() {
        previewReadCount += 1;
        throw new Error("non-image preview should not be requested");
      },
    };
    await mount(client, snapshot);

    const iconShapes: string[] = [];
    for (const [kind, label, mediaType] of [
      ["file", "File", "application/octet-stream"],
      ["video", "Video", "video/mp4"],
      ["audio", "Audio", "audio/mpeg"],
      ["document", "Document", "application/pdf"],
      ["artifact", "Artifact", "application/json"],
      ["log", "Log", "text/plain"],
      ["patch", "Patch", "text/x-diff"],
      ["url", "Link", "text/uri-list"],
    ] as const) {
      const resource = requiredElement<HTMLElement>(`[data-ui-resource=resource_${kind}]`);
      expect(
        resource
          .querySelector("[data-ui-resource-presentation]")
          ?.getAttribute("data-ui-resource-presentation"),
      ).toBe(kind);
      if (kind === "audio") {
        expect(resource.querySelector('[data-ui-resource-presentation="audio"]')?.getAttribute("aria-label")).toBe(label);
        expect(resource.querySelector("audio")).toBeNull();
        expect(requiredButton(`Play ${label}`)).not.toBeNull();
        expect(resource.querySelector("[data-ui-media-state=idle]")).not.toBeNull();
        continue;
      }
      expect(resource.textContent).toContain(label);
      const formats = { file: "File", video: "Video", audio: "Audio", document: "PDF", artifact: "Text", log: "Text", patch: "Text", url: "Text" };
      expect(resource.textContent).toContain(formats[kind]);
      expect(resource.textContent).not.toContain(mediaType);
      expect(resource.textContent).toContain("2.0 KB");
      const icon = resource.querySelector("[data-ui-resource-icon] svg");
      expect(icon).not.toBeNull();
      iconShapes.push(icon?.innerHTML ?? "");
      if (kind === "video") {
        expect(resource.textContent).not.toContain("No preview");
        expect(resource.querySelector("audio, video")).toBeNull();
        expect(requiredButton(`Play ${label}`)).not.toBeNull();
        expect(resource.querySelector("[data-ui-media-state=idle]")).not.toBeNull();
      } else if (kind === "artifact" || kind === "log" || kind === "patch") {
        expect(resource.textContent).toContain("Open result");
        expect(resource.querySelector("audio, video, a")).toBeNull();
      } else {
        expect(resource.textContent).toContain("No preview");
        expect(resource.querySelector("audio, video, button, a")).toBeNull();
      }
    }
    expect(new Set(iconShapes).size).toBe(7);
    expect(previewReadCount).toBe(0);
  });

  it("prepares audio on demand, uses accessible playback controls, and releases it on teardown", async () => {
    const snapshot = nonImageResourceSnapshot(baseSnapshot());
    const prepared: Array<{ readonly resourceId: string; readonly purpose: string }> = [];
    const released: string[] = [];
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async prepareResourceDelivery(request) {
        prepared.push({ resourceId: request.resourceId, purpose: request.purpose });
        return mediaDelivery(request, {
          url: "/resource-delivery?token=audio",
          resourceKind: "audio",
          mediaType: "audio/mpeg",
          expiresAt: Date.now() + 60_000,
        });
      },
      async releaseResourceDelivery(delivery) {
        released.push(delivery.url);
      },
    };

    await mount(client, snapshot);
    expect(prepared).toEqual([]);
    await act(async () => requiredButton("Play Audio").click());
    await waitFor(
      () =>
        document.querySelector('[data-ui-resource-media="resource_audio"] audio') !==
        null,
    );
    const audio = requiredElement<HTMLAudioElement>(
      '[data-ui-resource-media="resource_audio"] audio',
    );
    expect(audio.getAttribute("src")).toBe("/resource-delivery?token=audio");
    expect(audio.preload).toBe("metadata");
    expect(audio.controls).toBe(false);
    expect(document.querySelector('[data-ui-resource-media="resource_audio"] [data-ui-audio-toggle]')).not.toBeNull();
    expect(prepared).toEqual([{ resourceId: "resource_audio", purpose: "media" }]);
    await act(async () => audio.dispatchEvent(new Event("loadedmetadata")));
    expect(
      document
        .querySelector('[data-ui-resource-media="resource_audio"]')
        ?.getAttribute("data-ui-media-state"),
    ).toBe("ready");
    expect(play).toHaveBeenCalledTimes(1);

    await act(async () => mounted.pop()?.unmount());
    expect(released).toEqual(["/resource-delivery?token=audio"]);
  });

  it("renews expired media once, restores position, and exposes retry for other failures", async () => {
    const snapshot = nonImageResourceSnapshot(baseSnapshot());
    let prepareCount = 0;
    const released: string[] = [];
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async prepareResourceDelivery(request) {
        prepareCount += 1;
        return mediaDelivery(request, {
          url: `/resource-delivery?token=audio-${prepareCount}`,
          resourceKind: "audio",
          mediaType: "audio/mpeg",
          expiresAt: prepareCount === 1 ? Date.now() - 1 : Date.now() + 60_000,
        });
      },
      async releaseResourceDelivery(delivery) {
        released.push(delivery.url);
      },
    };

    await mount(client, snapshot);
    await act(async () => requiredButton("Play Audio").click());
    await waitFor(
      () => document.querySelector('audio[src="/resource-delivery?token=audio-1"]') !== null,
    );
    const expired = requiredElement<HTMLAudioElement>(
      'audio[src="/resource-delivery?token=audio-1"]',
    );
    Object.defineProperties(expired, {
      currentTime: { configurable: true, value: 37, writable: true },
      paused: { configurable: true, value: false },
    });
    await act(async () => expired.dispatchEvent(new Event("error")));
    await waitFor(
      () => document.querySelector('audio[src="/resource-delivery?token=audio-2"]') !== null,
    );
    const renewed = requiredElement<HTMLAudioElement>(
      'audio[src="/resource-delivery?token=audio-2"]',
    );
    await act(async () => renewed.dispatchEvent(new Event("loadedmetadata")));
    expect(renewed.currentTime).toBe(37);
    expect(prepareCount).toBe(2);
    expect(released).toEqual(["/resource-delivery?token=audio-1"]);

    await act(async () => renewed.dispatchEvent(new Event("error")));
    expect(prepareCount).toBe(2);
    expect(requiredButton("Retry Audio")).not.toBeNull();
    expect(released).toEqual([
      "/resource-delivery?token=audio-1",
      "/resource-delivery?token=audio-2",
    ]);
    await act(async () => requiredButton("Retry Audio").click());
    await waitFor(() => prepareCount === 3);
  });

  it("retains the composer draft when trusted attachment upload rejects the file", async () => {
    const snapshot = baseSnapshot();
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async uploadAttachment() {
        throw new Error("active model does not support image attachment input");
      },
    };
    await mount(client);
    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Do not lose this question");
    const input = requiredElement<HTMLInputElement>("[data-ui-attachment-input]");
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new File(["image"], "unsupported.png", { type: "image/png" })],
    });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await waitFor(() => document.querySelector("[role=alert]") !== null);

    expect(document.querySelector("[role=alert]")?.textContent).toContain("Attachment upload failed");
    expect(document.body.textContent).not.toContain("active model does not support image attachment input");
    expect(textarea.value).toBe("Do not lose this question");
  });

  it("opens explicit model setup with full Settings navigation and clears the submitted credential", async () => {
    const blocked = {
      ...baseSnapshot(),
      view: {
        ...baseSnapshot().view,
        conversationCanSubmit: false,
        settings: {
          ...baseSnapshot().view.settings,
          profile: { ...baseSnapshot().view.settings.profile, endpoints: [], endpointCount: 0 },
        },
        providerRunGate: {
          ...baseSnapshot().view.providerRunGate,
          state: "blocked" as const,
          canRun: false,
          attentionRequired: true,
          message: "Connect a provider",
        },
      },
    };
    const ready = baseSnapshot();
    const saved = {
      kind: "assistant-host.configured-provider-list" as const,
      providers: [
        {
          connectionId: "openai",
          providerId: "openai",
          presetId: "openai" as const,
          credentialConfigured: true,
          active: true,
          endpoints: [
            {
              id: "openai",
              protocol: { id: "openai-chat-completions" },
              model: {
                id: "gpt-5.4",
                operations: ["conversation"],
                inputModalities: ["text"],
                outputModalities: ["text"],
                features: ["tool_calling"],
              },
              active: true,
            },
          ],
        },
      ],
    };
    const saveRequests: unknown[] = [];
    const client: Client = {
      async readSnapshot() {
        return blocked;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot: blocked };
      },
      async listProviders() {
        return { kind: "assistant-host.configured-provider-list", providers: [] };
      },
      async configureProviderConnection(request) {
        saveRequests.push(request);
        return {
          kind: "web.provider-mutated",
          providers: saved,
          snapshot: ready,
        };
      },
      async removeProvider() {
        throw new Error("not used");
      },
    };
    await mount(client);
    expect(document.querySelector("[data-ui-settings-panel]")).toBeNull();
    expect(requiredButton("Send message").disabled).toBe(true);
    await act(async () => requiredButton("Open settings").click());
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("general");
    await showSettingsSection("appearance");
    expect(document.querySelector("[data-ui-appearance-settings]")).not.toBeNull();
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click(),
    );
    await act(async () => requiredButton("Open settings").click());
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("appearance");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click(),
    );
    await act(async () => requiredButton("Connect a model").click());
    expect(document.querySelector("[data-ui-provider-form]")).toBeNull();
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="add-provider"]').click());
    await waitFor(() => document.querySelector("[data-ui-provider-form]") !== null);

    const form = requiredElement<HTMLFormElement>("[data-ui-provider-form]");
    const credentialInput = requiredElement<HTMLInputElement>('input[name="credential"]');
    expect(
      requiredElement("[data-ui-settings-panel]").getAttribute("data-ui-settings-section"),
    ).toBe("models");
    expect(document.querySelector("[data-ui-provider-settings] [data-ui-settings-heading] h2")?.textContent).toBe(
      "Models",
    );
    expect(document.querySelector('[data-ui-settings-nav="appearance"]')).not.toBeNull();
    expect(document.querySelector('[data-ui-settings-nav="assistants"]')).not.toBeNull();
    expect(form.querySelector('input[type="checkbox"][name="makeConversationActive"]')).toBeNull();
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.activeElement?.closest("[data-ui-editor-dialog]")).not.toBeNull();
    expect(credentialInput.value).toBe("");
    expect(document.body.textContent).not.toMatch(/trusted host|renderer|redacted/u);
    await setInput(credentialInput, "secret-provider-key");
    await act(async () => {
      form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
    });
    await waitFor(() => document.querySelector("[data-ui-provider-form]") === null);

    expect(saveRequests).toEqual([
      {
        action: "connect", connectionId: expect.stringMatching(/^connection_/), presetId: "openai", credential: "secret-provider-key",
      },
    ]);
    expect(document.body.textContent).toContain("OpenAI");
    expect(document.body.textContent).not.toContain("secret-provider-key");
    expect(document.querySelector("[data-ui-provider-form]")).toBeNull();
    expect(document.querySelector('[data-ui-provider-select="openai"]')).not.toBeNull();
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="add-provider"]').click(),
    );
    expect(requiredElement<HTMLInputElement>('input[name="credential"]').value).toBe("");
  });

  it("connects a custom provider before requiring model capabilities", async () => {
    const snapshot = baseSnapshot(), calls: unknown[] = [];
    const client: Client = { readSnapshot: async () => snapshot, dispatchAction: async action => ({ ok: true, action: action.type, snapshot }),
      listProviders: async () => ({ kind: "assistant-host.configured-provider-list", providers: [] }),
      configureProviderConnection: async request => { calls.push(request); return { kind: "web.provider-mutated", providers: { kind: "assistant-host.configured-provider-list", providers: [] }, snapshot }; } };
    await mount(client); await openSettings();
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="add-provider"]').click());
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-provider-preset="openai-compatible"]').click());
    expect(document.querySelector('input[name="conversationModelId"]')).toBeNull();
    expect(document.querySelector('input[name="imageGenerationModelId"]')).toBeNull();
    await setInput(requiredElement<HTMLInputElement>('input[name="baseUrl"]'), "https://provider.example.test/v1");
    await setInput(requiredElement<HTMLInputElement>('input[name="credential"]'), "custom-secret");
    await submitForm(requiredElement<HTMLFormElement>("[data-ui-provider-form]"));
    expect(calls).toEqual([{ action: "connect", connectionId: expect.stringMatching(/^connection_/), presetId: "openai-compatible", baseUrl: "https://provider.example.test/v1", credential: "custom-secret" }]);
    expect(document.body.textContent).not.toContain("custom-secret");
  });

  it("keeps Provider loading and mutation errors inside the visible settings dialog", async () => {
    const snapshot = baseSnapshot();
    const providerList = {
      kind: "assistant-host.configured-provider-list" as const,
      providers: [],
    };
    let listReads = 0;
    let resolveProviders: ((value: typeof providerList) => void) | undefined;
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      listProviders() {
        if (listReads++) return Promise.resolve(providerList);
        return new Promise((resolve) => {
          resolveProviders = resolve;
        });
      },
      async configureProviderConnection() {
        throw new Error("Provider credential was rejected");
      },
      async removeProvider() {
        throw new Error("not used");
      },
    };
    await mount(client);
    await openSettings();

    const dialog = requiredElement<HTMLElement>('[data-ui-settings-panel][aria-label="Settings"]');
    expect(dialog.querySelector("[data-ui-provider-loading]")?.textContent).toContain("Loading…");
    expect(dialog.querySelector("[data-ui-provider-loading]")).not.toBeNull();

    await act(async () => resolveProviders?.(providerList));
    await waitFor(() => document.querySelector('[data-ui-action="add-provider"]') !== null);
    expect(dialog.textContent).not.toContain("Loading models");
    expect(dialog.querySelector("[data-ui-provider-loading]")).toBeNull();
    expect(
      dialog.querySelector("[data-ui-provider-settings]")?.getAttribute("data-ui-provider-count"),
    ).toBe("0");
    expect(dialog.querySelector("[data-ui-provider-list]")).not.toBeNull();

    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="add-provider"]').click());
    const editor = requiredElement<HTMLElement>("[data-ui-editor-dialog]");
    await setInput(requiredElement<HTMLInputElement>('input[name="credential"]'), "rejected-secret");
    await submitForm(requiredElement<HTMLFormElement>("[data-ui-provider-form]"));
    await waitFor(() => editor.querySelector("[role=alert]") !== null);

    expect(editor.querySelector("[role=alert]")?.textContent).toContain(
      "could not be confirmed",
    );
    expect(editor.textContent).not.toContain("Provider credential was rejected");
    expect(editor.querySelector('[data-ui-form-actions] [role=alert]')).not.toBeNull();
    expect(requiredElement<HTMLInputElement>('input[name="credential"]').value).toBe("rejected-secret");
    expect(document.querySelector("[data-ui-error]")).toBeNull();
    await waitFor(() => document.querySelector("[data-ui-settings-panel]") !== null);
    expect(document.querySelector("[data-ui-settings-panel]")).not.toBeNull();
  });

  it.each(["rejected", "thrown"] as const)("keeps %s assistant save failures owned by Settings without leaking them into the conversation", async outcome => {
    const snapshot = baseSnapshot();
    const assistant = { id: "asst_failure", name: "Reviewer", description: "", identity: "Review sources", workingRules: "", access: "read_only" as const, revision: 1, archived: false, updatedAt: 1 };
    const actions: Action[] = [];
    const client: Client = { readSnapshot: async () => snapshot, dispatchAction: async action => {
      actions.push(action);
      if (action.type === "list-assistants") return { ok: true, action: action.type, snapshot, output: { kind: "web.assistant-library", result: { kind: "assistant.library", available: true, assistants: [assistant] } } };
      if (action.type === "save-assistant") {
        if (outcome === "thrown") throw new Error("PRIVATE_ASSISTANT_FAILURE");
        return { ok: false, action: action.type, snapshot, message: "PRIVATE_ASSISTANT_FAILURE" };
      }
      return { ok: true, action: action.type, snapshot };
    } };
    await mount(client, snapshot); await openSettings();
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-settings-nav="assistants"]').click());
    await waitFor(() => document.querySelector('[data-ui-assistant-open="asst_failure"]') !== null);
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-assistant-open="asst_failure"]').click());
    const name = requiredElement<HTMLInputElement>('input[name="assistantName"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Retained draft");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submitForm(requiredElement<HTMLFormElement>('[data-ui-editor-dialog] form'));
    expect(requiredElement('[data-ui-form-actions] [role="alert"]').textContent).toContain("Your draft is retained");
    expect(name.value).toBe("Retained draft");
    expect(document.body.textContent).not.toContain("PRIVATE_ASSISTANT_FAILURE");
    expect(document.querySelector('[data-ui-error]')).toBeNull();
    expect(actions.filter(action => action.type === "save-assistant")).toHaveLength(1);
  });

  it("replaces Provider loading with an inline read failure", async () => {
    const snapshot = baseSnapshot();
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async listProviders() {
        throw new Error("Provider list is unavailable");
      },
      async removeProvider() {
        throw new Error("not used");
      },
    };
    await mount(client);
    await openSettings();

    const dialog = requiredElement<HTMLElement>('[data-ui-settings-panel][aria-label="Settings"]');
    await waitFor(() => dialog.querySelector("[role=alert]") !== null);

    expect(dialog.querySelector("[role=alert]")?.textContent).toContain(
      "Configured providers could not be loaded.",
    );
    expect(dialog.textContent).not.toContain("Provider list is unavailable");
    expect(
      dialog.querySelector<HTMLButtonElement>('[data-ui-action="retry-load-providers"]')?.disabled,
    ).toBe(false);
    expect(dialog.textContent).not.toContain("Loading providers");
  });

  it("removes a Provider only after in-dialog confirmation", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    const snapshot = baseSnapshot();
    const configured = {
      kind: "assistant-host.configured-provider-list" as const,
      providers: [
        {
          connectionId: "openai",
          providerId: "openai",
          presetId: "openai" as const,
          credentialConfigured: true,
          active: true,
          endpoints: [
            {
              id: "openai",
              protocol: { id: "openai-chat-completions" },
              model: {
                id: "gpt-5.4",
                operations: ["conversation"],
                inputModalities: ["text"],
                outputModalities: ["text"],
                features: [],
              },
              active: true,
            },
          ],
        },
      ],
    };
    const removals: unknown[] = [];
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async listProviders() {
        return configured;
      },
      async removeProvider(request) {
        removals.push(request);
        return {
          kind: "web.provider-mutated",
          providers: { kind: "assistant-host.configured-provider-list", providers: [] },
          snapshot,
        };
      },
    };
    await mount(client);
    await openSettings();
    await waitFor(() => document.querySelector('[data-ui-provider="openai"]') !== null);

    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-provider-menu="openai"]').click());
    await act(async () => requiredButton("Disconnect").click());
    expect(removals).toEqual([]);
    await act(async () => requiredButton("Cancel").click());
    expect(document.querySelector("[data-ui-provider-remove-confirm]")).toBeNull();

    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-provider-menu="openai"]').click());
    await act(async () => requiredButton("Disconnect").click());
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-settings-confirm-action="provider-remove"]').click());
    await waitFor(() => document.querySelector('[data-ui-provider-count="0"]') !== null);
    expect(document.querySelector("[data-ui-provider-form]")).toBeNull();
    expect(removals).toEqual([{ connectionId: "openai" }]);
    expect(confirm).not.toHaveBeenCalled();
    expect(
      document.querySelector("[data-ui-provider-settings]")?.getAttribute("data-ui-provider-count"),
    ).toBe("0");
  });

  it.each(["accepted", "rejected"] as const)("keeps Plan execution mode consistent after an %s submission", async outcome => {
    const base = completedSnapshot();
    const snapshot: Snapshot = { ...base, conversation: { ...base.conversation, operation: { ...base.conversation.operation!, conversationMode: "plan", plan: { ready: true } } } };
    const executed: Snapshot = { ...base, generatedAt: base.generatedAt + 1, conversation: { ...base.conversation, operationId: "execution-operation", operation: { ...base.conversation.operation!, conversationMode: "default", operationId: "execution-operation" }, historyRows: [...base.conversation.historyRows, { id: "plan-confirmation", kind: "message", role: "user", status: "completed", createdAt: 3, updatedAt: 3, presentation: "plan_execution", parts: [], capabilityRequests: [] }] } };
    const actions: Action[] = [];
    const pending = deferred<ActionResult>();
    await mount(createClient(snapshot, async action => { actions.push(action); return pending.promise; }), snapshot);
    await chooseFromAddMenu("Plan mode");
    await chooseFromAddMenu("Plan mode");
    const textarea = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea');
    await setTextarea(textarea, "Keep my next question");
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="implement-conversation-plan"]').click());
    expect(document.querySelector('[data-ui-plan-mode]')).not.toBeNull();
    expect(actions).toHaveLength(1);
    if (outcome === "accepted") await act(async () => pending.resolve({ ok: true, action: "execute-plan-proposal", snapshot: executed }));
    else await act(async () => pending.resolve({ ok: false, action: "execute-plan-proposal", snapshot, message: "Plan changed" }));
    expect(textarea.value).toBe("Keep my next question");
    expect(document.querySelector('[data-ui-plan-mode]') !== null).toBe(outcome === "rejected");
    if (outcome === "accepted") {
      expect(document.querySelector('[data-ui-plan-confirmation]')?.textContent).toBe("Implement this plan");
      expect(document.querySelector('[data-ui-action="implement-conversation-plan"]')).toBeNull();
      await mount(createClient(executed), executed);
      expect(document.querySelector('[data-ui-plan-mode]')).toBeNull();
    } else expect(requiredElement<HTMLButtonElement>('[data-ui-action="implement-conversation-plan"]').disabled).toBe(false);
  });

  it.each(["", "Keep my next question"])("edits a ready plan in the main composer while preserving its draft (%s)", async text => {
    const base = completedSnapshot();
    const snapshot: Snapshot = { ...base, conversation: { ...base.conversation, operation: { ...base.conversation.operation!, conversationMode: "plan", plan: { ready: true } } } };
    const actions: Action[] = [];
    await mount(createClient(snapshot, async action => { actions.push(action); return { ok: true, action: action.type, snapshot }; }), snapshot);
    // A manually chosen mode must not stop the plan's edit action from entering Plan.
    await chooseFromAddMenu("Plan mode");
    const composer = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea');
    await setTextarea(composer, text);
    composer.setSelectionRange(1, Math.min(5, text.length));
    const selection = [composer.selectionStart, composer.selectionEnd];
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="edit-conversation-plan"]').click());
    expect(document.activeElement).toBe(composer);
    expect(composer.value).toBe(text);
    expect([composer.selectionStart, composer.selectionEnd]).toEqual(selection);
    expect(composer.placeholder).toBe("How would you like to change this plan?");
    expect(document.querySelector('[data-ui-plan-mode]')).not.toBeNull();
    expect(actions).toEqual([]);
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-plan-mode]').click());
    expect(composer.placeholder).not.toBe("How would you like to change this plan?");
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="edit-conversation-plan"]').click());
    expect(composer.value).toBe(text);
    expect(composer.placeholder).toBe("How would you like to change this plan?");
    expect(actions).toEqual([]);
    await setTextarea(composer, "Keep the first step and update the second");
    await submitForm(requiredElement('[data-ui-composer]'));
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ type: "submit-conversation", input: { text: "Keep the first step and update the second", conversationMode: "plan" } });
  });

  it.each([true, false])("pauses an active Goal before editing a ready plan (accepted: %s)", async accepted => {
    const base = completedSnapshot();
    const goal = { kind: "assistant.goal", goalId: "active-goal", revision: 4, state: "active", objective: "Finish review", reason: { code: "running" }, canPause: true, canResume: false, canCancel: false, attempts: [] } as unknown as NonNullable<Snapshot["goal"]["goal"]>;
    const snapshot: Snapshot = { ...base, goal: { kind: "web.goal", state: "active", goal }, conversation: { ...base.conversation, operation: { ...base.conversation.operation!, conversationMode: "plan", plan: { ready: true } } } };
    const pending = deferred<ActionResult>();
    const actions: Action[] = [];
    await mount(createClient(snapshot, async action => { actions.push(action); return pending.promise; }), snapshot);
    const composer = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea');
    await setTextarea(composer, "Keep my changes");
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="edit-conversation-plan"]').click());
    expect(composer.placeholder).not.toBe("How would you like to change this plan?");
    expect(requiredElement<HTMLButtonElement>('[data-ui-action="edit-conversation-plan"]').disabled).toBe(true);
    expect(actions).toEqual([{ type: "pause-goal", input: { goalId: "active-goal", expectedRevision: 4 } }]);
    await act(async () => pending.resolve(accepted
      ? { ok: true, action: "pause-goal", snapshot: { ...snapshot, goal: { ...snapshot.goal, state: "paused", goal: { ...goal, state: "paused", canPause: false } } } }
      : { ok: false, action: "pause-goal", snapshot, message: "Could not pause goal" }));
    expect(composer.value).toBe("Keep my changes");
    expect(composer.placeholder === "How would you like to change this plan?").toBe(accepted);
    if (accepted) expect(document.activeElement).toBe(composer);
    expect(actions).toHaveLength(1);
  });

  it("scopes plan-edit hints to the current proposal and preserves session drafts during navigation", async () => {
    const base = completedSnapshot();
    const original: Snapshot = { ...base, conversation: { ...base.conversation, operation: { ...base.conversation.operation!, conversationMode: "plan", plan: { ready: true } } } };
    let snapshot = original;
    let listener: ((event: ClientEvent) => void) | undefined;
    const actions = vi.fn(async (action: Action): Promise<ActionResult> => ({ ok: true, action: action.type, snapshot }));
    const client = { ...createClient(snapshot, actions), readSnapshot: async () => snapshot, subscribe: (next: (event: ClientEvent) => void) => { listener = next; return () => {}; } };
    await mount(client, snapshot);
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="edit-conversation-plan"]').click());
    const composer = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea');
    await setTextarea(composer, "Keep this revision request");
    snapshot = { ...original, generatedAt: 2, conversation: { ...original.conversation, sessionId: "other-session" } };
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea').value === "");
    expect(requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea').placeholder).not.toBe("How would you like to change this plan?");
    snapshot = { ...original, generatedAt: 3 };
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea').value === "Keep this revision request");
    expect(requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea').placeholder).toBe("How would you like to change this plan?");
    snapshot = { ...original, generatedAt: 4, conversation: { ...original.conversation, operationId: "next-proposal", operation: { ...original.conversation.operation!, operationId: "next-proposal" } } };
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea').placeholder !== "How would you like to change this plan?");
    expect(requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea').value).toBe("Keep this revision request");
    expect(actions).not.toHaveBeenCalled();
  });

  it.each(["rejected", "thrown"])("keeps %s plan execution failures in the card with one explicit idempotent retry", async failure => {
    const base = completedSnapshot();
    const snapshot: Snapshot = { ...base, conversation: { ...base.conversation, operation: { ...base.conversation.operation!, conversationMode: "plan", plan: { ready: true } } } };
    const actions: Action[] = [];
    await mount(createClient(snapshot, async action => {
      actions.push(action);
      if (failure === "thrown") throw new Error("PRIVATE_PLAN_EXECUTION_ERROR");
      return { ok: false, action: action.type, snapshot, message: "PRIVATE_PLAN_EXECUTION_ERROR" };
    }), snapshot);
    const implement = requiredElement<HTMLButtonElement>('[data-ui-action="implement-conversation-plan"]');
    await act(async () => implement.click());
    const footer = requiredElement('[data-ui-plan-actions]');
    expect(footer.querySelector('[role="alert"]')?.textContent).toBe("Could not confirm plan execution");
    expect(document.querySelector('[data-ui-error]')).toBeNull();
    expect(document.body.textContent).not.toContain("PRIVATE_PLAN_EXECUTION_ERROR");
    expect(document.querySelector('[data-ui-plan-mode]')).not.toBeNull();
    expect(implement.disabled).toBe(false);
    await act(async () => implement.click());
    expect(actions).toHaveLength(2);
    expect(actions[1]).toEqual(actions[0]);
  });

  it("keeps a safe failure visible when the canonical response retires the rejected proposal", async () => {
    const base = completedSnapshot();
    const snapshot: Snapshot = { ...base, conversation: { ...base.conversation, operation: { ...base.conversation.operation!, conversationMode: "plan", plan: { ready: true } } } };
    await mount(createClient(snapshot, async action => ({ ok: false, action: action.type, snapshot: base, message: "PRIVATE_EXPIRED_PLAN" })), snapshot);
    const composer = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea');
    await setTextarea(composer, "Keep my question");
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="implement-conversation-plan"]').click());
    expect(document.querySelector('[data-ui-plan-actions]')).toBeNull();
    expect(document.querySelector('[data-ui-error]')?.textContent).toBe("Could not confirm plan execution");
    expect(document.body.textContent).not.toContain("PRIVATE_EXPIRED_PLAN");
    expect(composer.value).toBe("Keep my question");
  });

  it("starts Plan and Goal from the main composer without a configuration form", async () => {
    const snapshot = { ...baseSnapshot(), view: { ...baseSnapshot().view, sideQueryCanStart: true } };
    const actions: Action[] = [];
    await mount(createClient(snapshot, async action => { actions.push(action); return { ok: true, action: action.type, snapshot }; }), snapshot);
    await chooseFromAddMenu("Plan mode");
    expect(document.querySelector('[data-ui-plan-mode]')).not.toBeNull();
    const composer = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea[name="text"]');
    await setTextarea(composer, "Plan the renderer cutover");
    await submitForm(requiredElement('[data-ui-composer]'));
    await chooseFromAddMenu("Set goal");
    expect(document.querySelector('[data-ui-plan-mode]')).toBeNull();
    expect(document.querySelector('[data-ui-goal-mode]')).not.toBeNull();
    expect(document.querySelector('[data-ui-conversation-action-panel]')).toBeNull();
    await setTextarea(composer, "Finish the release gate");
    await submitForm(requiredElement('[data-ui-composer]'));
    await chooseFromAddMenu("Temporary question");
    const side = requiredElement<HTMLFormElement>('[data-ui-side-query-form]');
    side.querySelector<HTMLTextAreaElement>('textarea[name="question"]')!.value = "What changed in this task?";
    await submitForm(side);
    expect(actions).toEqual([
      { type: "submit-conversation", input: { sessionId: "session_react", text: "Plan the renderer cutover", conversationMode: "plan" } },
      { type: "start-goal", input: { sessionId: "session_react", objective: "Finish the release gate", idempotencyKey: expect.any(String) } },
      { type: "start-side-query", input: { question: "What changed in this task?" } },
    ]);
  });

  it("preserves the composer draft when switching modes and keeps temporary questions independent", async () => {
    const snapshot = { ...baseSnapshot(), view: { ...baseSnapshot().view, sideQueryCanStart: true } };
    await mount(createClient(snapshot), snapshot);
    const composer = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea[name="text"]');
    await setTextarea(composer, "Keep the main draft");
    await chooseFromAddMenu("Set goal");
    expect(composer.value).toBe("Keep the main draft");
    await chooseFromAddMenu("Plan mode");
    expect(composer.value).toBe("Keep the main draft");
    expect(document.querySelector('[data-ui-goal-mode]')).toBeNull();
    await chooseFromAddMenu("Temporary question");
    await setTextarea(requiredElement('[data-ui-side-query-form] textarea'), "Keep the temporary question");
    await act(async () => requiredButton("Close panel").click());
    expect(document.activeElement).toBe(requiredElement('[data-ui-action="open-add-menu"]'));
    await chooseFromAddMenu("Temporary question");
    expect(requiredElement<HTMLTextAreaElement>('[data-ui-side-query-form] textarea').value).toBe("Keep the temporary question");
    expect(composer.value).toBe("Keep the main draft");
  });

  it("offers Goal and Plan before a first message and hides temporary questions", async () => {
    const base = baseSnapshot();
    const { sessionId: _session, operationId: _operationId, operation: _operation, ...empty } = base.conversation;
    const snapshot = { ...base, conversation: { ...empty, historyRows: [], state: "idle" as const, canSubmit: true }, goal: { kind: "web.goal" as const, state: "no-session" as const } };
    const actions: Action[] = [];
    await mount(createClient(snapshot, async action => { actions.push(action); return { ok: true, action: action.type, snapshot }; }), snapshot);
    await act(async () => openMenu(requiredButton("Add")));
    expect(document.querySelector('[data-ui-action="open-aside"]')).toBeNull();
    expect(requiredElement<HTMLButtonElement>('[data-ui-action="open-goal"]').getAttribute("aria-disabled")).not.toBe("true");
    await act(async () => requiredElement<HTMLElement>('[data-ui-action="open-goal"]').click());
    expect(actions).toEqual([]);
    await setTextarea(requiredElement('[data-ui-composer] textarea'), "Complete and verify the task");
    await submitForm(requiredElement('[data-ui-composer]'));
    expect(actions).toEqual([{ type: "start-goal", input: { objective: "Complete and verify the task", idempotencyKey: expect.any(String) } }]);
  });

  it("retries an uncertain Goal with the same identity and preserves a newer draft", async () => {
    const snapshot = baseSnapshot();
    const actions: Action[] = [];
    const accepted = deferred<ActionResult>();
    await mount(createClient(snapshot, async action => {
      actions.push(action);
      if (actions.length === 1) throw new Error("connection lost before acknowledgment");
      return accepted.promise;
    }), snapshot);
    await chooseFromAddMenu("Set goal");
    const composer = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea');
    await setTextarea(composer, "Finish this objective once");
    await submitComposer();
    expect(composer.value).toBe("Finish this objective once");
    await submitComposer();
    expect(actions).toHaveLength(2);
    expect(actions[0]).toEqual(actions[1]);
    await setTextarea(composer, "Keep this newer draft");
    await act(async () => accepted.resolve({ ok: true, action: "start-goal", snapshot }));
    expect(composer.value).toBe("Keep this newer draft");
  });

  it.each(["plan", "default"] as const)("queues the selected %s mode while the current response continues", async mode => {
    const snapshot = runningSnapshot();
    const actions: Action[] = [];
    await mount(createClient(snapshot, async action => { actions.push(action); return { ok: true, action: action.type, snapshot }; }), snapshot);
    await chooseFromAddMenu("Plan mode");
    expect(document.querySelector('[data-ui-plan-mode]')).not.toBeNull();
    if (mode === "default") await act(async () => requiredButton("Leave plan mode").click());
    await setTextarea(requiredElement('[data-ui-composer] textarea'), "For the next response");
    await submitComposer();
    expect(actions).toEqual([{ type: "queue-guided-follow-up", input: { sessionId: "session_react", operationId: "operation_react", text: "For the next response", conversationMode: mode } }]);
  });

  it.each(["accepted", "rejected", "newer draft"] as const)(
    "clears an explicitly dismissed aside only when accepted and unchanged (%s)",
    async (disposition) => {
      const initial = {
        ...baseSnapshot(),
        view: { ...baseSnapshot().view, sideQueryCanStart: true },
      };
      const idle = { ...initial, generatedAt: 3, eventCursor: 2 };
      let current: Snapshot = initial;
      let listener: ((event: ClientEvent) => void) | undefined;
      const pending = deferred<ActionResult>();
      const actions: Action[] = [];
      await mount(
        {
          async readSnapshot() {
            return current;
          },
          subscribe(callback) {
            listener = callback;
            return () => {};
          },
          async dispatchAction(action) {
            actions.push(action);
            if (action.type === "start-side-query") {
              current = {
                ...initial,
                generatedAt: 2,
                eventCursor: 1,
                sideQuery: {
                  kind: "web.side-query",
                  state: "succeeded",
                  queryId: "query-draft",
                  question: action.input.question,
                  answerText: "Processed answer",
                },
              };
              return { ok: true, action: action.type, snapshot: current };
            }
            if (action.type === "dismiss-side-query") {
              if (disposition === "newer draft") return pending.promise;
              current = idle;
              return disposition === "accepted"
                ? { ok: true, action: action.type, snapshot: idle }
                : { ok: false, action: action.type, message: "Dismiss rejected", snapshot: idle };
            }
            throw new Error(`Unexpected action ${action.type}`);
          },
        },
        initial,
      );
      await chooseFromAddMenu("Temporary question");
      await setTextarea(
        requiredElement('[data-ui-side-query-form] textarea[name="question"]'),
        "Processed question",
      );
      await submitForm(requiredElement("[data-ui-side-query-form]"));
      await waitFor(() => document.querySelector('[data-ui-side-query="query-draft"]') !== null);
      await act(async () =>
        requiredElement<HTMLButtonElement>('[data-ui-action="dismiss-side-query"]').click(),
      );
      if (disposition === "newer draft") {
        current = idle;
        await act(async () => listener?.({ kind: "snapshot-invalidated" }));
        await waitFor(() => document.querySelector("[data-ui-side-query-form]") !== null);
        await setTextarea(
          requiredElement('[data-ui-side-query-form] textarea[name="question"]'),
          "New unsent question",
        );
        await act(async () =>
          pending.resolve({ ok: true, action: "dismiss-side-query", snapshot: idle }),
        );
      }
      await waitFor(() => document.querySelector("[data-ui-side-query-form]") !== null);
      expect(
        requiredElement<HTMLTextAreaElement>('[data-ui-side-query-form] textarea[name="question"]')
          .value,
      ).toBe(
        disposition === "accepted"
          ? ""
          : disposition === "rejected"
            ? "Processed question"
            : "New unsent question",
      );
      expect(actions).toEqual([
        { type: "start-side-query", input: { question: "Processed question" } },
        { type: "dismiss-side-query", input: { queryId: "query-draft" } },
      ]);
      expect(document.querySelector('[data-ui-side-query="query-draft"]')).toBeNull();
    },
  );

  it("restores a command parameter draft after closing without previewing or executing", async () => {
    const snapshot = commandPaletteSnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );
    await chooseFromAddMenu("Commands");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-command="assistant.memory.inspect"]').click(),
    );
    const input = requiredElement<HTMLInputElement>('[data-ui-command-field="/query"] input');
    await setInput(input, "Keep these parameters");
    await act(async () => requiredButton("Close commands").click());
    await chooseFromAddMenu("Commands");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-command="assistant.memory.inspect"]').click(),
    );
    expect(requiredElement<HTMLInputElement>('[data-ui-command-field="/query"] input').value).toBe(
      "Keep these parameters",
    );
    expect(actions).toEqual([]);
  });

  it("retries a failed response as a fresh Assistant conversation operation", async () => {
    const snapshot = failedRetrySnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
    );

    await act(async () => requiredButton("Retry").click());
    expect(actions).toEqual([
      {
        type: "regenerate-conversation",
        input: { sessionId: "session_react", operationId: "operation_react" },
      },
    ]);
    const retry = requiredElement('[data-ui-action="regenerate-conversation"]');
    expect(
      retry.closest("[data-ui-assistant-response]")?.getAttribute("data-ui-response-target"),
    ).toBe("row_assistant");
    expect(retry.closest("[data-ui-composer-dock]")).toBeNull();
    expect(
      document.querySelector('[data-ui-conversation-row="row_user"] footer time'),
    ).not.toBeNull();
  });

  it("reuses the response retry request identity after an unknown transport outcome", async () => {
    const snapshot = failedRetrySnapshot();
    const calls: { action: Action; requestId?: string }[] = [];
    await mount(
      {
        readSnapshot: async () => snapshot,
        async dispatchAction(action, options) {
          calls.push({
            action,
            ...(options?.requestId === undefined ? {} : { requestId: options.requestId }),
          });
          if (calls.length === 1) throw new Error("connection lost after admission");
          return { ok: true, action: action.type, snapshot };
        },
      },
      snapshot,
    );
    await act(async () => requiredButton("Retry").click());
    await act(async () => requiredButton("Retry").click());
    expect(calls).toHaveLength(2);
    expect(calls[0]?.requestId).toBeTruthy();
    expect(calls[1]).toEqual(calls[0]);
  });

  it("does not offer restart after side effects and retains the response and its copy action", async () => {
    const snapshot = completedSnapshot();
    const blocked: Snapshot = {
      ...snapshot,
      conversation: {
        ...snapshot.conversation,
        canRegenerate: false,
        operation: {
          ...snapshot.conversation.operation!,
          restartBlocked: true,
          capabilities: { ...snapshot.conversation.operation!.capabilities, regeneratable: false },
        },
      },
    };
    await mount(createClient(blocked), blocked);
    expect(document.querySelector('[data-ui-action="regenerate-conversation"]')).toBeNull();
    expect(document.querySelector('[data-ui-copy-message="row_assistant"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain("Send a new instruction to continue");
    expect(document.querySelector('[data-ui-message-actions="row_assistant"] time')).not.toBeNull();
  });

  it("uses terminal process evidence when expanded history retains older running rows", async () => {
    const source = completedSnapshot();
    const snapshot: Snapshot = {
      ...source,
      conversation: {
        ...source.conversation,
        historyExpanded: true,
        historyRows: [
          {
            id: "old-reasoning",
            kind: "message",
            role: "assistant",
            status: "completed",
            createdAt: 1100,
            updatedAt: 1100,
            parts: [{ key: "old-thought", type: "reasoning", text: "Earlier thought" }],
            capabilityRequests: [],
            process: { key: "previous-turn", state: "running", createdAt: 1000 },
          },
          {
            id: "old-response",
            kind: "message",
            role: "assistant",
            status: "completed",
            createdAt: 23000,
            updatedAt: 23000,
            parts: [{ key: "old-answer", type: "text", text: "Earlier answer" }],
            capabilityRequests: [],
            process: {
              key: "previous-turn",
              state: "succeeded",
              createdAt: 1000,
              finishedAt: 24000,
            },
          },
          ...source.conversation.historyRows,
        ],
      },
    };
    await mount(createClient(snapshot), snapshot);
    const summaries = document.querySelectorAll("[data-ui-process-summary]");
    expect(summaries[0]?.querySelector("button")?.textContent).toContain("Completed · Total time 23s");
    expect(summaries[0]?.querySelector("[hidden]")).not.toBeNull();
    expect(
      document
        .querySelector('[data-ui-response-target="old-response"] time')
        ?.getAttribute("datetime"),
    ).toBe(new Date(24000).toISOString());
    expect(
      document.querySelector(
        '[data-ui-conversation-row="old-response"] [data-ui-action="regenerate-conversation"]',
      ),
    ).toBeNull();
  });

  it("continues a current image capability request through the trusted host", async () => {
    const snapshot = capabilitySnapshot(baseSnapshot());
    const requests: unknown[] = [];
    const client: Client = {
      async readSnapshot() {
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      async setupImageGenerationAndContinue(request) {
        requests.push(request);
        return { kind: "web.capability-setup", snapshot: baseSnapshot() };
      },
    };
    await mount(client);
    const form = requiredElement<HTMLFormElement>("[data-ui-capability-form]");
    const model = form.querySelector<HTMLInputElement>("input")!;
    await setInput(model, "gpt-image-1");
    await submitForm(form);

    expect(requests).toEqual([
      {
        operationId: "operation_react",
        sessionId: "session_react",
        operation: "image.generate",
        imageGenerationModelId: "gpt-image-1",
      },
    ]);
  });

  it("submits human-readable recovery review while preserving the exact revision contract", async () => {
    const snapshot = recoverySnapshot(baseSnapshot());
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot: baseSnapshot() };
      }),
    );
    const attempts = requiredElement<HTMLElement>("[data-ui-recovery-attempts]");
    expect(disclosureOpen(attempts)).toBe(false);
    expect(attempts.textContent).toContain("Attempt 1");
    expect(attempts.textContent).toContain("Needs review");
    expect(document.body.textContent).toContain("This tool needs a quick review");
    expect(document.body.textContent).not.toContain("I saw it finish");
    expect(document.body.textContent).not.toContain("Wanex");
    expect(document.body.textContent).not.toContain("Observed result JSON");
    expect(document.body.textContent).not.toContain("operator recovery decision");
    expect(document.querySelector("[data-ui-recovery-item] form")).toBeNull();
    await act(async () =>
      requiredElement<HTMLElement>("[data-ui-recovery-details] > [data-ui-disclosure-trigger]").click(),
    );
    await act(async () =>
      requiredElement<HTMLElement>("[data-ui-recovery-advanced] > [data-ui-disclosure-trigger]").click(),
    );
    const form = requiredElement<HTMLFormElement>("[data-ui-recovery-item] form");
    await chooseOption(
      requiredElement<HTMLButtonElement>('[data-ui-recovery-item] [role="combobox"]'),
      "confirm_succeeded",
    );
    expect(form.querySelector('input:not([aria-hidden="true"])')).toBeNull();
    const observation = form.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(observation.value).toBe("");
    await submitForm(form);
    expect(actions).toEqual([]);
    await setTextarea(observation, "I verified that the tool finished successfully.");
    await submitForm(form);

    expect(actions).toEqual([
      {
        type: "resolve-conversation-recovery",
        input: {
          sessionId: "session_react",
          recoveryId: "recovery_react",
          expectedRecoveryRevision: 2,
          decision: "confirm_succeeded",
          reason: "User confirmed that this operation succeeded.",
          content: [
            {
              type: "text",
              text: "I verified that the tool finished successfully.",
            },
          ],
        },
      },
    ]);
  });

  it("never invents retry for an unknown side effect or duplicates an accepted recovery decision", async () => {
    const snapshot = recoverySnapshot(baseSnapshot());
    const actions: Action[] = [];
    let finish: ((result: ActionResult) => void) | undefined;
    const response = new Promise<ActionResult>((resolve) => {
      finish = resolve;
    });
    await mount(
      createClient(snapshot, (action) => {
        actions.push(action);
        return response;
      }),
      snapshot,
    );
    expect(document.querySelector('[data-ui-recovery-decision="retry"]')).toBeNull();
    const end = requiredElement<HTMLButtonElement>('[data-ui-recovery-decision="abandon_turn"]');
    await act(async () => {
      end.click();
      end.click();
    });
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      type: "resolve-conversation-recovery",
      input: {
        expectedRecoveryRevision: 2,
        decision: "abandon_turn",
        reason: "User ended the interrupted turn.",
      },
    });
    await act(async () =>
      finish?.({ ok: true, action: "resolve-conversation-recovery", snapshot }),
    );
    await act(async () => end.click());
    expect(actions).toHaveLength(1);
  });

  it("does not attach observed content to retry or end-turn recovery decisions", async () => {
    const initial = recoverySnapshot(baseSnapshot());
    const operation = initial.conversation.operation!;
    const recovery = operation.recovery!;
    const snapshot: Snapshot = {
      ...initial,
      conversation: {
        ...initial.conversation,
        operation: {
          ...operation,
          recovery: {
            ...recovery,
            items: [
              {
                ...recovery.items[0]!,
                availableDecisions: ["retry", "abandon_turn"],
              },
            ],
          },
        },
      },
    };
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot: baseSnapshot() };
      }),
    );
    expect(document.querySelector("[data-ui-recovery-item] form")).toBeNull();
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-recovery-decision="retry"]').click(),
    );

    expect(actions).toEqual([
      {
        type: "resolve-conversation-recovery",
        input: {
          sessionId: "session_react",
          recoveryId: "recovery_react",
          expectedRecoveryRevision: 2,
          decision: "retry",
          reason: "User chose to retry this operation.",
        },
      },
    ]);
  });

  it.each(["cancelled", "interrupted"] as const)(
    "clears uncommitted streams on %s and ignores late deltas",
    async (state) => {
      const running = runningSnapshot();
      const terminal: Snapshot = {
        ...running,
        conversation: {
          ...running.conversation,
          state,
          canCancel: false,
          canSubmit: true,
          canQueueFollowUp: false,
          operation: {
            ...running.conversation.operation!,
            state,
            capabilities: {
              terminal: true,
              cancellable: false,
              regeneratable: true,
              steerable: false,
            },
          },
        },
        view: {
          ...running.view,
          conversationCanSubmit: true,
          conversationCanQueueFollowUp: false,
          conversationCanCancel: false,
        },
      };
      let listener: ((event: ClientEvent) => void) | undefined;
      await mount(
        {
          readSnapshot: async () => terminal,
          dispatchAction: async (action) => ({ ok: true, action: action.type, snapshot: terminal }),
          subscribe(next) {
            listener = next;
            return () => {};
          },
        },
        running,
      );
      await waitFor(() => listener !== undefined);
      const event = {
        kind: "assistant-part-delta" as const,
        operationId: "operation_react",
        sessionId: "session_react",
        attemptId: "attempt_react",
        invocationId: "invocation_react",
        partId: "text",
        partType: "text" as const,
        text: "UNCOMMITTED_OUTPUT",
        sequence: 1,
        at: 1,
      };
      await act(async () => listener?.(event));
      expect(document.body.textContent).toContain("UNCOMMITTED_OUTPUT");
      await act(async () => requiredButton("Stop").click());
      expect(document.body.textContent).not.toContain("UNCOMMITTED_OUTPUT");
      await act(async () => listener?.({ ...event, sequence: 2, text: "LATE_UNCOMMITTED_OUTPUT" }));
      await act(async () =>
        listener?.({
          kind: "snapshot-invalidated",
          operationId: "operation_react",
          sessionId: "session_react",
        }),
      );
      expect(document.querySelector("[data-ui-transient-assistant]")).toBeNull();
      expect(document.body.textContent).not.toContain("LATE_UNCOMMITTED_OUTPUT");
      expect(document.querySelectorAll('[data-ui-role="user"]')).toHaveLength(1);
    },
  );

  it.each(["submit", "queue"] as const)(
    "sends an attachment-only %s payload instead of treating it as empty",
    async (mode) => {
      const source = mode === "queue" ? runningSnapshot() : baseSnapshot();
      const snapshot = attachmentSnapshot(source);
      const actions: Action[] = [];
      await mount(
        createClient(snapshot, async (action) => {
          actions.push(action);
          return { ok: true, action: action.type, snapshot: source };
        }),
      );
      const button = requiredButton(mode === "queue" ? "Queue message" : "Send message");
      expect(button.disabled).toBe(false);
      expect(document.querySelector('[aria-label="Stop"]')).toBeNull();
      await act(async () => button.click());
      expect(actions).toHaveLength(1);
      expect(actions[0]).toMatchObject({
        type: mode === "queue" ? "queue-guided-follow-up" : "submit-conversation",
        input: { text: "" },
      });
      if (mode === "queue") expect(requiredButton("Stop")).toBeDefined();
    },
  );

  it("uses one primary Stop or Send button and binds stop to the rendered response", async () => {
    const snapshot = runningSnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot: pendingFollowUpSnapshot(snapshot) };
      }),
    );
    const textarea = requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]');
    expect(requiredButton("Stop")).toBeDefined();
    expect(document.querySelector('[aria-label="Send message"]')).toBeNull();
    await setTextarea(textarea, "next message");
    expect(document.querySelector('[aria-label="Stop"]')).toBeNull();
    expect(requiredButton("Queue message").disabled).toBe(false);
    await submitComposer();
    await waitFor(() => textarea.value === "");
    expect(requiredButton("Stop")).toBeDefined();
    expect(document.querySelector("[data-ui-mode-switch]")).toBeNull();
    await act(async () => requiredButton("Stop").click());
    expect(actions[1]).toEqual({
      type: "cancel-conversation",
      input: {
        sessionId: "session_react",
        operationId: "operation_react",
        reason: "user requested cancellation",
      },
    });
  });

  it("keeps queue admission identity when transport outcome is unknown", async () => {
    const snapshot = runningSnapshot();
    const ids: string[] = [];
    const client = createClient(snapshot);
    client.dispatchAction = async (action, options) => {
      ids.push(options!.requestId!);
      if (ids.length === 1) throw new Error("connection lost before receipt");
      return { ok: true, action: action.type, snapshot: pendingFollowUpSnapshot(snapshot) };
    };
    await mount(client);
    const textarea = requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]');
    await setTextarea(textarea, "enqueue once");
    await submitComposer();
    expect(textarea.value).toBe("enqueue once");
    await submitComposer();
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it("edits queue text in place without replacing the composer draft and retains it on conflict", async () => {
    const snapshot = pendingFollowUpSnapshot(runningSnapshot());
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: false, action: action.type, message: "revision conflict", snapshot };
      }),
    );
    const draft = requiredElement<HTMLTextAreaElement>('textarea[aria-label="Message"]');
    await setTextarea(draft, "unrelated draft");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="edit-queued-message"]').click(),
    );
    const editor = requiredElement<HTMLTextAreaElement>(
      'textarea[aria-label="Edit queued message"]',
    );
    await setTextarea(editor, "revised queued text");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="save-queued-message"]').click(),
    );
    expect(actions).toEqual([
      {
        type: "mutate-queued-message",
        input: {
          sessionId: "session_react",
          itemId: "operation_follow_up_react",
          expectedRevision: 1,
          action: "edit",
          text: "revised queued text",
        },
      },
    ]);
    expect(draft.value).toBe("unrelated draft");
    expect(editor.value).toBe("revised queued text");
    expect(
      document.querySelector('[data-ui-queued-message="operation_follow_up_react"]'),
    ).not.toBeNull();
    expect(document.body.textContent).toContain("Could not confirm the queue update");
    expect(document.body.textContent).not.toContain("revision conflict");
  });

  it("disables mutation after dispatch and forbids attachment steering without removing the item", async () => {
    const source = pendingFollowUpSnapshot(runningSnapshot());
    const item = source.conversation.queuedMessages![0]!;
    const snapshot: Snapshot = {
      ...source,
      conversation: {
        ...source.conversation,
        queuedMessages: [
          { ...item, attachmentCount: 1, canSteer: false },
          { ...item, operationId: "claimed_queue_item", mutable: false, canSteer: false },
        ],
      },
    };
    await mount(createClient(snapshot));
    const items = document.querySelectorAll("[data-ui-queued-message]");
    expect(items).toHaveLength(2);
    expect(
      (items[0]!.querySelector('[data-ui-action="guide-queued-message"]') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (items[0]!.querySelector('[data-ui-action="edit-queued-message"]') as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    for (const button of items[1]!.querySelectorAll("button")) expect(button.disabled).toBe(true);
  });

  it("guides an authoritative queued item through opaque identity and revision", async () => {
    const snapshot = pendingFollowUpSnapshot(runningSnapshot());
    const actions: Action[] = [];
    const client = createClient(snapshot, async (action) => {
      actions.push(action);
      return { ok: true, action: action.type, snapshot };
    });
    await mount(client);

    const guide = requiredElement<HTMLButtonElement>('[data-ui-action="guide-queued-message"]');
    await act(async () => guide.click());

    expect(actions).toHaveLength(1);
    expect(actions[0]).toEqual({
      type: "mutate-queued-message",
      input: {
        operationId: "operation_react",
        sessionId: "session_react",
        itemId: "operation_follow_up_react",
        expectedRevision: 1,
        action: "steer",
      },
    });
    expect(JSON.stringify(actions[0])).not.toContain("attemptId");
    expect(JSON.stringify(actions[0])).not.toContain("controlId");
    expect(JSON.stringify(actions[0])).not.toContain("idempotencyKey");
  });

  it("allows guided follow-up while submit remains in flight without regressing the snapshot", async () => {
    const initial = {
      ...baseSnapshot(),
      eventStreamId: "stream_react",
      generatedAt: 1,
      eventCursor: 0,
    };
    const running = {
      ...runningSnapshot(),
      eventStreamId: "stream_react",
      generatedAt: 2,
      eventCursor: 1,
    };
    const queued = {
      ...pendingFollowUpSnapshot(running),
      generatedAt: 3,
      eventCursor: 2,
    };
    const staleParent = {
      ...initial,
      generatedAt: 4,
      eventCursor: 3,
    };
    const actions: Action[] = [];
    let listener: ((event: ClientEvent) => void) | undefined;
    let resolveSubmit:
      | ((result: {
          readonly ok: true;
          readonly action: "submit-conversation";
          readonly snapshot: Snapshot;
        }) => void)
      | undefined;
    let resolveQueue:
      | ((result: {
          readonly ok: true;
          readonly action: "queue-guided-follow-up";
          readonly snapshot: Snapshot;
        }) => void)
      | undefined;
    const client: Client = {
      async readSnapshot() {
        return running;
      },
      dispatchAction(action) {
        actions.push(action);
        if (action.type === "submit-conversation") {
          return new Promise((resolve) => {
            resolveSubmit = resolve;
          });
        }
        if (action.type === "queue-guided-follow-up") {
          return new Promise((resolve) => {
            resolveQueue = resolve;
          });
        }
        return Promise.resolve({ ok: true, action: action.type, snapshot: running });
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, initial);
    await waitFor(() => listener !== undefined);

    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Start the long response");
    await submitComposer();
    await waitFor(() => resolveSubmit !== undefined);

    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => document.querySelector('[data-ui-composer-mode="queue"]') !== null);
    await act(async () =>
      listener?.({
        kind: "assistant-part-delta",
        operationId: "operation_react",
        sessionId: "session_react",
        text: "Partial response remains visible",
        attemptId: "attempt_react",
        invocationId: "invocation_react",
        partId: "part_react",
        partType: "text",
        at: 1,
        sequence: 1,
      }),
    );
    await waitFor(() => document.querySelector("[data-ui-transient-assistant]") !== null);
    expect(requiredButton("Queue message").disabled).toBe(false);

    // No explicit choice: Enter must default to queueing instead of doing nothing.
    expect(document.querySelector("[data-ui-mode-switch]")).toBeNull();
    expect(document.querySelector('[data-ui-composer-mode="queue"]')).not.toBeNull();
    await setTextarea(textarea, "Check the release notes next");
    await submitComposer();
    await waitFor(() => resolveQueue !== undefined);

    expect(actions.map((action) => action.type)).toEqual([
      "submit-conversation",
      "queue-guided-follow-up",
    ]);
    await act(async () =>
      resolveQueue?.({
        ok: true,
        action: "queue-guided-follow-up",
        snapshot: queued,
      }),
    );
    await waitFor(
      () => document.querySelector('[data-ui-queued-message="operation_follow_up_react"]') !== null,
    );
    expect(document.querySelector("[data-ui-transient-assistant]")?.textContent).toContain(
      "Partial response remains visible",
    );

    await act(async () =>
      resolveSubmit?.({
        ok: true,
        action: "submit-conversation",
        snapshot: staleParent,
      }),
    );

    expect(
      document
        .querySelector("[data-ui-conversation-timeline]")
        ?.getAttribute("data-ui-conversation-state"),
    ).toBe("running");
    expect(
      document.querySelector('[data-ui-queued-message="operation_follow_up_react"]')?.textContent,
    ).toContain("Check the release notes next");
  });

  it("retains private child disclosure and review when the member publishes its group reply", async () => {
    const group = teamSnapshot({ activeRound: true });
    const source = proposalSnapshot(completedSnapshot());
    const tasks = [
      {
        id: "child_one",
        name: "Review",
        state: "succeeded" as const,
        text: "Private child evidence",
        truncated: false,
      },
      { id: "child_two", name: "Check", state: "running" as const, text: "", truncated: false },
    ];
    const member = {
      participantId: "participant_reviewer",
      sourceMessageId: "team_message_user",
      turnId: "turn_member",
      conversation: {
        ...source.conversation,
        state: "waiting" as const,
        canCancel: true,
        operation: {
          ...source.conversation.operation!,
          state: "waiting" as const,
          childTasks: tasks,
          capabilities: { ...source.conversation.operation!.capabilities, terminal: false },
        },
      },
    };
    let snapshot: Snapshot = {
      ...group,
      team: {
        ...group.team,
        page: {
          ...group.team.page!,
          messages: group.team.page!.messages.filter(
            (m) => m.authorParticipantId === "participant_user",
          ),
        },
        work: [member],
      },
    };
    let listener: ((event: ClientEvent) => void) | undefined;
    await mount(
      {
        readSnapshot: async () => snapshot,
        dispatchAction: async (action) => ({ ok: true, action: action.type, snapshot }),
        subscribe: (next) => {
          listener = next;
          return () => {};
        },
      },
      snapshot,
    );
    const detail = requiredElement<HTMLElement>("[data-ui-child-task] [data-ui-disclosure]");
    await act(async () => {
      setDisclosureOpen(detail, true);

    });
    const settled = {
      ...member,
      replyMessageId: "team_message_agent",
      conversation: {
        ...source.conversation,
        operation: {
          ...source.conversation.operation!,
          childTasks: tasks.map((t) => ({
            ...t,
            state: "succeeded" as const,
            text: t.text || "Second private result",
          })),
        },
      },
    };
    snapshot = {
      ...snapshot,
      team: { ...snapshot.team, page: teamSnapshot().team.page!, work: [settled] },
    };
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(
      () => document.querySelectorAll('[data-ui-child-task-state="succeeded"]').length === 2,
    );
    expect(document.querySelector("[data-ui-child-task] [data-ui-disclosure]")).toBe(detail);
    expect(disclosureOpen(detail)).toBe(true);
    expect(document.querySelectorAll("[data-ui-child-tasks]")).toHaveLength(1);
    expect(
      document.querySelectorAll('[data-ui-team-work] [data-ui-workspace-change="proposal"]').length,
    ).toBeGreaterThan(0);
    expect(
      document.querySelector("[data-ui-team-work] [data-ui-conversation-timeline]"),
    ).toBeNull();
  });

  it.each([false, true])(
    "opens group proposal review from admitted member evidence (historical=%s)",
    async (historical) => {
      const source = proposalSnapshot(completedSnapshot());
      const group = teamSnapshot();
      const snapshot: Snapshot = {
        ...group,
        team: {
          ...group.team,
          page: {
            ...group.team.page!,
            messages: group.team.page!.messages.map((message) =>
              message.authorParticipantId !== "participant_reviewer"
                ? message
                : {
                    ...message,
                    authorSnapshot: {
                      name: "Reviewer",
                      assistantId: "asst_review",
                      revision: 1,
                      sessionId: "session_react",
                      turnId: "turn_old",
                      memoryCount: 0,
                    },
                  },
            ),
          },
          work: historical
            ? []
            : [
                {
                  participantId: "participant_reviewer",
                  sourceMessageId: "team_message_user",
                  replyMessageId: "team_message_agent",
                  turnId: "turn_old",
                  conversation: source.conversation,
                },
              ],
        },
      };
      const calls: Action[] = [];
      const summary = source.conversation.historyRows.at(-1)!.workspaceChanges![0]!;
      const client = createClient(snapshot, async (action) => {
        calls.push(action);
        return {
          ok: true,
          action: action.type,
          snapshot,
          ...(action.type === "read-team-execution"
            ? {
                output: {
                  kind: "web.team-execution",
                  result: {
                    kind: "assistant.conversation-operation.found",
                    operation: {
                      ...source.conversation.operation!,
                      transcript: {
                        ...source.conversation.operation!.transcript,
                        rows: source.conversation.operation!.transcript.rows.map((row) => ({
                          ...row,
                          ...(row.role === "assistant" ? { workspaceChanges: [summary] } : {}),
                        })),
                      },
                    },
                  },
                },
              }
            : action.type === "read-workspace-change"
              ? {
                  output: {
                    kind: "web.workspace-change-action",
                    action: action.type,
                    result: {
                      ...summary,
                      files: [
                        {
                          path: "src/schema.ts",
                          kind: "update",
                          before: { text: "BEFORE", truncated: false },
                          after: { text: "AFTER", truncated: false },
                        },
                      ],
                    },
                  },
                }
              : {}),
        } as ActionResult;
      });
      let current = snapshot;
      let notify: ((event: ClientEvent) => void) | undefined;
      await mount(
        {
          ...client,
          readSnapshot: async () => current,
          subscribe: (next) => {
            notify = next;
            return () => {};
          },
        },
        snapshot,
      );
      if (historical) {
        const disclosure = requiredElement<HTMLElement>("[data-ui-historical-execution]");
        await act(async () => {
          setDisclosureOpen(disclosure, true);

        });
        await waitFor(() => document.querySelector("[data-ui-team-work]") !== null);
      }
      await act(async () => requiredButton("Review changes").click());
      await waitFor(
        () =>
          document.querySelector(
            '[data-ui-results-reader] [data-ui-workspace-review-state="ready"]',
          ) !== null,
      );
      expect(requiredElement("[data-ui-results-reader]").textContent).toContain("AFTER");
      expect(calls.filter((a) => a.type === "read-workspace-change")).toEqual([
        {
          type: "read-workspace-change",
          input: { sessionId: "session_react", changeRef: "change_ref_1" },
        },
      ]);
      current = {
        ...snapshot,
        view: { ...snapshot.view, selection: { kind: "team", conversationId: "other_group" } },
        team: {
          ...snapshot.team,
          conversationId: "other_group",
          work: [],
          page: {
            ...snapshot.team.page!,
            conversation: { ...snapshot.team.page!.conversation, conversationId: "other_group" },
            messages: [],
          },
        },
      };
      await act(async () => notify?.({ kind: "snapshot-invalidated" }));
      await waitFor(() => document.querySelector("[data-ui-results-reader]") === null);
      expect(document.querySelector('[data-ui-workspace-change="proposal"]')).toBeNull();
      expect(calls.filter((a) => a.type === "read-workspace-change")).toHaveLength(1);
    },
  );

  it("loads historical group execution only on disclosure and keeps ordinary chat actions absent", async () => {
    const base = teamSnapshot(),
      source = completedSnapshot();
    const page = base.team.page!;
    const snapshot: Snapshot = {
      ...base,
      team: {
        ...base.team,
        page: {
          ...page,
          messages: page.messages.map((message) =>
            message.authorParticipantId === "participant_reviewer"
              ? {
                  ...message,
                  authorSnapshot: {
                    name: "Original reviewer",
                    assistantId: "asst_review",
                    revision: 1,
                    sessionId: "session_react",
                    turnId: "turn_old",
                    memoryCount: 0,
                  },
                }
              : message,
          ),
        },
      },
    };
    const calls: Action[] = [];
    const client = createClient(snapshot, async (action) => {
      calls.push(action);
      return {
        ok: true,
        action: action.type,
        snapshot,
        ...(action.type === "read-team-execution"
          ? {
              output: {
                kind: "web.team-execution" as const,
                result: {
                  kind: "assistant.conversation-operation.found" as const,
                  operation: source.conversation.operation!,
                },
              },
            }
          : {}),
      };
    });
    await mount(client, snapshot);
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain("Original reviewer");
    const details = requiredElement<HTMLElement>("[data-ui-historical-execution]");
    await act(async () => {
      setDisclosureOpen(details, true);

    });
    await waitFor(
      () => document.querySelector("[data-ui-historical-execution] [data-ui-team-work]") !== null,
    );
    expect(calls).toEqual([
      { type: "read-team-execution", input: { sessionId: "session_react", turnId: "turn_old" } },
    ]);
    expect(details.querySelector("[data-ui-conversation-timeline]")).toBeNull();
    expect(details.querySelector("[data-ui-edit-question]")).toBeNull();
    expect(details.querySelector('[data-ui-action="regenerate-conversation"]')).toBeNull();
    await act(async () => {
      setDisclosureOpen(details, false);

      setDisclosureOpen(details, true);

    });
    expect(calls).toHaveLength(1);
  });

  it("shows a failed member's error immediately without enabling ordinary-chat retries", async () => {
    const source = runningSnapshot();
    const group = teamSnapshot();
    const failed: Snapshot = {
      ...group,
      team: {
        ...group.team,
        work: [
          {
            participantId: "participant_reviewer",
            sourceMessageId: "team_message_user",
            turnId: "turn_member",
            conversation: {
              ...source.conversation,
              state: "failed",
              canCancel: false,
              operation: {
                ...source.conversation.operation!,
                state: "failed",
                error: {
                  code: "provider_server",
                  category: "runtime",
                  message: "Review service unavailable",
                },
                capabilities: {
                  ...source.conversation.operation!.capabilities,
                  terminal: true,
                  cancellable: false,
                },
              },
            },
          },
        ],
      },
    };
    await mount(createClient(failed), failed);
    expect(
      document.querySelector("[data-ui-team-work] [data-ui-conversation-timeline]"),
    ).toBeNull();
    expect(
      document.querySelector("[data-ui-team-work] [data-ui-conversation-failure]")?.textContent,
    ).toContain("The model service returned an error");
    expect(
      document.querySelector('[data-ui-team-work] [data-ui-action="regenerate-conversation"]'),
    ).toBeNull();
    expect(document.querySelector("[data-ui-team-work] [data-ui-edit-question]")).toBeNull();
  });

  it.each(["retry", "abandon_turn"] as const)("offers only permitted member review actions after interruption (%s)", async (decision) => {
    const group = teamSnapshot({ activeRound: true });
    const recovery = recoverySnapshot(runningSnapshot()).conversation;
    const operation = recovery.operation!;
    const item = operation.recovery!.items[0]!;
    const reviewed = {
      ...operation,
      recovery: { truncated: false, items: [{ ...item, availableDecisions: [decision] }] },
    };
    const team = {
      ...group.team,
      work: [{
        participantId: "participant_reviewer",
        sourceMessageId: "team_message_user",
        turnId: "turn_member",
        conversation: { ...recovery, canCancel: false, operation: reviewed },
      }],
    };
    const snapshot = { ...group, team, view: { ...group.view, team } };
    const actions: Action[] = [];
    await mount(createClient(snapshot, async (action) => {
      actions.push(action);
      return { ok: true, action: action.type, snapshot };
    }), snapshot);

    expect(document.querySelector('[data-ui-team-round-status="running"]')).toBeNull();
    expect(document.querySelector('[data-ui-team-delivery-status="responding"]')).toBeNull();
    expect(requiredElement('[data-ui-team-round-status="recovery_required"]').textContent).toContain("Round interrupted");
    expect(document.querySelector('[data-ui-team-row] [aria-label="Agents responding"]')).toBeNull();
    const unavailable = decision === "retry" ? "abandon_turn" : "retry";
    expect(document.querySelector(`[data-ui-recovery-decision="${unavailable}"]`)).toBeNull();
    expect([...document.querySelectorAll("[data-ui-team-composer] button")].some((button) => button.textContent === "Stop round")).toBe(false);

    const action = requiredElement<HTMLButtonElement>(`[data-ui-team-work] [data-ui-recovery-decision="${decision}"]`);
    await act(async () => { action.click(); });
    expect(actions).toEqual([expect.objectContaining({
      type: "resolve-conversation-recovery",
      input: expect.objectContaining({
        recoveryId: "recovery_react", expectedRecoveryRevision: 2, decision,
      }),
    })]);
  });

  it("does not lose a group completion invalidation overtaken by an action snapshot", async () => {
    const source = runningSnapshot();
    const group = teamSnapshot();
    const initial: Snapshot = {
      ...group,
      team: {
        ...group.team,
        work: [
          {
            participantId: "participant_reviewer",
            sourceMessageId: "team_message_user",
            turnId: "turn_member",
            conversation: source.conversation,
          },
        ],
      },
    };
    const finished: Snapshot = {
      ...initial,
      team: {
        ...initial.team,
        work: [
          {
            participantId: "participant_reviewer",
            sourceMessageId: "team_message_user",
            turnId: "turn_member",
            conversation: {
              ...source.conversation,
              state: "cancelled",
              canCancel: false,
              operation: {
                ...source.conversation.operation!,
                state: "cancelled",
                capabilities: {
                  ...source.conversation.operation!.capabilities,
                  terminal: true,
                  cancellable: false,
                },
              },
            },
          },
        ],
      },
    };
    let listener: ((event: ClientEvent) => void) | undefined;
    let resolveRead!: (snapshot: Snapshot) => void;
    let reads = 0;
    await mount(
      {
        readSnapshot: async () =>
          ++reads === 1
            ? await new Promise<Snapshot>((resolve) => {
                resolveRead = resolve;
              })
            : finished,
        dispatchAction: async (action) => ({ ok: true, action: action.type, snapshot: initial }),
        subscribe: (callback) => {
          listener = callback;
          return () => {};
        },
      },
      initial,
    );
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => reads === 1);
    await act(async () => requiredButton("Stop member").click());
    await act(async () => resolveRead(finished));
    await waitFor(() => reads === 2);
    expect(
      [...document.querySelectorAll("[data-ui-team-reply] button")].some(
        (button) => button.textContent === "Stop member",
      ),
    ).toBe(false);
  });

  it("streams concurrent group members without refetching on tokens or mixing their output", async () => {
    const source = runningSnapshot();
    const group = teamSnapshot();
    const first = {
      ...source.conversation,
      historyRows: [],
      operation: { ...source.conversation.operation!, activeAttemptId: "attempt_react" },
    };
    const second = {
      ...first,
      sessionId: "member_second",
      operationId: "operation_second",
      operation: {
        ...first.operation,
        sessionId: "member_second",
        operationId: "operation_second",
      },
    };
    const snapshot: Snapshot = {
      ...group,
      eventStreamId: "team-stream",
      team: {
        ...group.team,
        work: [
          {
            participantId: "participant_reviewer",
            sourceMessageId: "team_message_user",
            turnId: "turn_member",
            conversation: first,
          },
          {
            participantId: "participant_specialist",
            sourceMessageId: "team_message_user",
            turnId: "turn_second",
            conversation: second,
          },
        ],
      },
    };
    let listener: ((event: ClientEvent) => void) | undefined;
    let reads = 0;
    await mount(
      {
        readSnapshot: async () => {
          reads++;
          return snapshot;
        },
        dispatchAction: async (action) => ({ ok: true, action: action.type, snapshot }),
        subscribe: (callback) => {
          listener = callback;
          return () => {};
        },
      },
      snapshot,
    );
    const delta = (
      sessionId: string,
      operationId: string,
      text: string,
      sequence: number,
    ): ClientEvent => ({
      kind: "assistant-part-delta",
      sessionId,
      operationId,
      attemptId: "attempt_react",
      invocationId: "invocation_react",
      partId: "part_react",
      partType: "text",
      at: sequence,
      sequence,
      text,
    });
    await act(async () =>
      listener?.(delta("session_react", "operation_react", "First member stream", 1)),
    );
    await act(async () =>
      listener?.(delta("member_second", "operation_second", "Second member stream", 2)),
    );
    expect(requiredElement('[data-ui-team-work="participant_reviewer"]').textContent).toContain(
      "First member stream",
    );
    expect(requiredElement('[data-ui-team-work="participant_reviewer"]').textContent).not.toContain(
      "Second member stream",
    );
    expect(requiredElement('[data-ui-team-work="participant_specialist"]').textContent).toContain(
      "Second member stream",
    );
    expect(reads).toBe(0);
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => reads === 1);
    expect(requiredElement('[data-ui-team-work="participant_reviewer"]').textContent).toContain(
      "First member stream",
    );
    expect(requiredElement('[data-ui-team-work="participant_specialist"]').textContent).toContain(
      "Second member stream",
    );
  });

  it("shows assistant working state only while streamed text is transient", async () => {
    const running = runningSnapshot();
    const completed = baseSnapshot();
    let listener: ((event: ClientEvent) => void) | undefined;
    const client: Client = {
      async readSnapshot() {
        return completed;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot: completed };
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, running);
    await waitFor(() => listener !== undefined);

    await act(async () =>
      listener?.({
        kind: "assistant-part-delta",
        operationId: "operation_react",
        sessionId: "session_react",
        text: "Streaming response",
        attemptId: "attempt_react",
        invocationId: "invocation_react",
        partId: "part_react",
        partType: "text",
        at: 1,
        sequence: 1,
      }),
    );

    const transient = requiredElement<HTMLElement>("[data-ui-transient-assistant]");
    expect(transient.querySelector("[data-ui-message-header]")).toBeNull();
    expect(transient.textContent).toContain("Streaming response");

    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => document.querySelector("[data-ui-transient-assistant]") === null);

    const assistant = requiredElement<HTMLElement>("[data-ui-conversation-row=row_assistant]");
    expect(assistant.querySelector("[data-ui-message-header]")).toBeNull();
    expect(assistant.textContent).not.toContain("Working");
  });

  it("refreshes the canonical snapshot for streamed work outside the selected conversation", async () => {
    const initial = runningSnapshot();
    const externalSessionId = "session_schedule_external";
    const externalOperationId = "operation_schedule_external";
    const externalSession = {
      ...initial,
      generatedAt: initial.generatedAt + 1,
      view: {
        ...initial.view,
        sessionCount: initial.view.sessionCount + 1,
        recentSessions: [
          ...initial.view.recentSessions,
          {
            sessionId: externalSessionId,
            label: "Scheduled conversation",
            kind: "agent" as const,
            status: "active" as const,
            revision: 1,
            createdAt: 2,
            updatedAt: 2,
            selected: false,
            archived: false,
          },
        ],
      },
    };
    const selectedExternalSession: Snapshot = {
      ...externalSession,
      conversation: {
        kind: "web.conversation",
        state: "untracked",
        sessionId: externalSessionId,
        message: "No interactive operation is tracked for this conversation.",
        historyRows: [],
        historyPage: {
          limit: 100,
          hasMore: false,
          liveRowsTruncated: false,
        },
        historyExpanded: false,
        canSubmit: true,
        canQueueFollowUp: false,
        canSteer: false,
        canCancel: false,
        canRegenerate: false,
      },
      view: {
        ...externalSession.view,
        title: "Scheduled conversation",
        selection: { kind: "session", sessionId: externalSessionId },
        selectedSessionTitle: "Scheduled conversation",
        recentSessions: externalSession.view.recentSessions.map((session) => ({
          ...session,
          selected: session.sessionId === externalSessionId,
        })),
        conversationState: "untracked",
      },
    };
    let listener: ((event: ClientEvent) => void) | undefined;
    let readCount = 0;
    let canonicalSnapshot: Snapshot = externalSession;
    const client: Client = {
      async readSnapshot() {
        readCount += 1;
        return canonicalSnapshot;
      },
      async dispatchAction(action) {
        expect(action).toEqual({
          type: "select-session",
          sessionId: externalSessionId,
        });
        return { ok: true, action: action.type, snapshot: selectedExternalSession };
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, initial);
    await waitFor(() => listener !== undefined);

    await act(async () =>
      listener?.({
        kind: "assistant-part-delta",
        operationId: externalOperationId,
        sessionId: externalSessionId,
        text: "Scheduled response started",
        attemptId: "attempt_react",
        invocationId: "invocation_react",
        partId: "part_react",
        partType: "text",
        at: 1,
        sequence: 1,
      }),
    );
    await act(async () => {
      await waitFor(
        () => document.querySelector(`[data-ui-session-select="${externalSessionId}"]`) !== null,
      );
    });

    expect(readCount).toBe(1);
    expect(document.querySelector("[data-ui-transient-assistant]")).toBeNull();

    await act(async () =>
      requiredElement<HTMLButtonElement>(`[data-ui-session-select="${externalSessionId}"]`).click(),
    );
    await waitFor(() => document.querySelector("[data-ui-transient-assistant]") !== null);
    expect(document.querySelector("[data-ui-transient-assistant]")?.textContent).toContain(
      "Scheduled response started",
    );

    canonicalSnapshot = selectedExternalSession;
    await act(async () =>
      listener?.({
        kind: "snapshot-invalidated",
        operationId: externalOperationId,
        sessionId: externalSessionId,
      }),
    );
    await waitFor(() => document.querySelector("[data-ui-transient-assistant]") === null);
    expect(readCount).toBe(2);
  });

  it("does not let an advisory stream refresh supersede an in-flight user action", async () => {
    const initial = sessionLibrarySnapshot();
    const secondarySessionId = "session_secondary";
    const selected: Snapshot = {
      ...initial,
      generatedAt: initial.generatedAt + 1,
      view: {
        ...initial.view,
        title: "Provider investigation",
        selection: { kind: "session", sessionId: secondarySessionId },
        selectedSessionTitle: "Provider investigation",
        recentSessions: initial.view.recentSessions.map((session) => ({
          ...session,
          selected: session.sessionId === secondarySessionId,
        })),
      },
    };
    let listener: ((event: ClientEvent) => void) | undefined;
    let resolveSelection: ((result: ActionResult) => void) | undefined;
    let readCount = 0;
    const client: Client = {
      async readSnapshot() {
        readCount += 1;
        return initial;
      },
      dispatchAction(action) {
        expect(action).toEqual({
          type: "select-session",
          sessionId: secondarySessionId,
        });
        return new Promise((resolve) => {
          resolveSelection = resolve;
        });
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, initial);
    await waitFor(() => listener !== undefined);

    await act(async () =>
      requiredElement<HTMLButtonElement>(
        `[data-ui-session-select="${secondarySessionId}"]`,
      ).click(),
    );
    await waitFor(() => resolveSelection !== undefined);
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => readCount === 1);

    await act(async () =>
      resolveSelection?.({
        ok: true,
        action: "select-session",
        snapshot: selected,
      }),
    );
    await waitFor(
      () =>
        document.querySelector(
          `[data-ui-session-select="${secondarySessionId}"][aria-current="true"]`,
        ) !== null,
    );
  });

  it("renders a queued follow-up with its opaque Assistant operation identity", async () => {
    const snapshot = pendingFollowUpSnapshot(runningSnapshot());
    await mount(createClient(snapshot));

    const pending = requiredElement<HTMLElement>(
      '[data-ui-queued-message="operation_follow_up_react"]',
    );
    expect(pending.getAttribute("data-ui-queued-message")).toBe("operation_follow_up_react");
    expect(
      document.querySelector("[data-ui-conversation-queue]")?.closest("[data-ui-composer-dock]"),
    ).not.toBeNull();
    expect(pending.textContent).toContain("Check the release notes next");
    expect(document.body.innerHTML).not.toContain("attemptId");
    expect(document.body.innerHTML).not.toContain("jobId");
  });

  it("renders pending same-turn steering without exposing lower execution identities", async () => {
    const snapshot = pendingSteeringSnapshot(runningSnapshot());
    await mount(createClient(snapshot));

    const pending = requiredElement<HTMLElement>('[data-ui-pending="steering"]');
    expect(pending.getAttribute("data-ui-pending-operation-id")).toBeNull();
    expect(pending.getAttribute("data-ui-pending-state")).toBe("Pending");
    expect(pending.textContent).toContain("Focus on the stable public boundary");
    expect(document.body.innerHTML).not.toContain("steering_react");
    expect(document.body.innerHTML).not.toContain("attemptId");
  });

  it.each(["turn", "session"] as const)(
    "binds directory approval scope %s to the exact displayed approval",
    async (scope) => {
      const source = approvalSnapshot(runningSnapshot(), ["approval_react"]);
      const snapshot: Snapshot = {
        ...source,
        conversation: {
          ...source.conversation,
          operation: {
            ...source.conversation.operation!,
            approvals: {
              ...source.conversation.operation!.approvals!,
              items: source.conversation.operation!.approvals!.items.map((item) => ({
                ...item,
                tool: { ...item.tool, name: "workspace_request_access" },
                presentation: {
                  ...item.presentation,
                  details: [
                    { label: "Scope", value: "turn", labelTruncated: false, valueTruncated: false },
                  ],
                },
              })),
            },
          },
        },
      };
      const actions: Action[] = [];
      await mount(
        createClient(snapshot, async (action) => {
          actions.push(action);
          return { ok: true, action: action.type, snapshot: completedSnapshot() };
        }),
        snapshot,
      );
      await act(async () =>
        requiredButton(scope === "turn" ? "Allow this turn" : "Allow this conversation").click(),
      );
      expect(actions).toEqual([
        {
          type: "resolve-conversation-approval",
          input: {
            sessionId: "session_react",
            approvalId: "approval_react",
            expectedApprovalRevision: 4,
            decision: "approve_once",
            workspaceScope: scope,
            reason:
              scope === "session"
                ? "User allowed this directory for this conversation"
                : "User allowed this request once",
          },
        },
      ]);
    },
  );

  it("renders approval evidence and dispatches exact independent decisions", async () => {
    const snapshot = approvalSnapshot(runningSnapshot());
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        const remaining =
          action.type === "resolve-conversation-approval" &&
          action.input.approvalId === "approval_react"
            ? ["approval_react_2"]
            : [];
        return {
          ok: true,
          action: action.type,
          snapshot: approvalSnapshot(runningSnapshot(), remaining),
        };
      }),
    );

    const approval = requiredElement<HTMLElement>('[data-ui-approval-item="approval_react"]');
    expect(approval.textContent).toContain("Apply workspace change");
    expect(approval.textContent).toContain("Update two reviewed files");
    const details = requiredElement<HTMLElement>("[data-ui-approval-details]");
    expect(disclosureOpen(details)).toBe(false);
    expect(details.textContent).toContain("Files");
    expect(details.textContent).toContain("src/app.ts");

    await act(async () => requiredButton("Allow once").click());
    await waitFor(() => actions.length === 1);
    await act(async () => requiredButton("Deny").click());
    await waitFor(() => actions.length === 2);

    expect(actions).toEqual([
      {
        type: "resolve-conversation-approval",
        input: {
          sessionId: "session_react",
          approvalId: "approval_react",
          expectedApprovalRevision: 4,
          decision: "approve_once",
          reason: "User allowed this request once",
        },
      },
      {
        type: "resolve-conversation-approval",
        input: {
          sessionId: "session_react",
          approvalId: "approval_react_2",
          expectedApprovalRevision: 5,
          decision: "deny",
          reason: "User denied this request",
        },
      },
    ]);
  });

  it("keeps approval actions independent and suppresses duplicate clicks per item", async () => {
    const snapshot = approvalSnapshot(runningSnapshot());
    const actions: Action[] = [];
    const pending = new Map<string, (result: ActionResult) => void>();
    await mount(
      createClient(snapshot, (action) => {
        actions.push(action);
        return new Promise<ActionResult>((resolve) => {
          if (action.type !== "resolve-conversation-approval") {
            throw new Error("unexpected action");
          }
          pending.set(action.input.approvalId, resolve);
        });
      }),
    );

    const first = requiredElement<HTMLElement>('[data-ui-approval-item="approval_react"]');
    const second = requiredElement<HTMLElement>('[data-ui-approval-item="approval_react_2"]');
    expect(first.closest("[data-ui-composer-dock]")).not.toBeNull();
    expect(document.querySelector("[data-ui-conversation-timeline] [data-ui-approval]")).toBeNull();
    expect(first.contains(document.activeElement)).toBe(false);
    const firstAllow = first.querySelector<HTMLButtonElement>(
      '[data-ui-approval-decision="approve_once"]',
    );
    const secondDeny = second.querySelector<HTMLButtonElement>(
      '[data-ui-approval-decision="deny"]',
    );
    if (firstAllow === null || secondDeny === null) throw new Error("approval controls missing");

    await act(async () => firstAllow.click());
    await waitFor(() => actions.length === 1);
    await act(async () => firstAllow.click());
    expect(actions).toHaveLength(1);
    expect(firstAllow.disabled).toBe(true);
    expect(secondDeny.disabled).toBe(false);

    await act(async () => secondDeny.click());
    await waitFor(() => actions.length === 2);
    expect(secondDeny.disabled).toBe(true);

    await act(async () =>
      pending.get("approval_react")?.({
        ok: true,
        action: "resolve-conversation-approval",
        snapshot: approvalSnapshot(runningSnapshot(), ["approval_react_2"]),
      }),
    );
    await waitFor(
      () => document.querySelector('[data-ui-approval-item="approval_react"]') === null,
    );
    expect(document.querySelector('[data-ui-approval-item="approval_react_2"]')).not.toBeNull();

    await act(async () =>
      pending.get("approval_react_2")?.({
        ok: true,
        action: "resolve-conversation-approval",
        snapshot: runningSnapshot(),
      }),
    );
    await waitFor(() => document.querySelector("[data-ui-approval]") === null);
  });

  it("restores an approval item after a failed decision and allows retry", async () => {
    const snapshot = approvalSnapshot(runningSnapshot());
    const actions: Action[] = [];
    let resolveDecision: ((result: ActionResult) => void) | undefined;
    await mount(
      createClient(snapshot, (action) => {
        actions.push(action);
        return new Promise<ActionResult>((resolve) => {
          resolveDecision = resolve;
        });
      }),
    );

    const deny = requiredElement<HTMLButtonElement>(
      '[data-ui-approval-item="approval_react"] [data-ui-approval-decision="deny"]',
    );
    await act(async () => deny.click());
    await waitFor(() => deny.disabled);
    expect(actions).toHaveLength(1);

    await act(async () =>
      resolveDecision?.({
        ok: false,
        action: "resolve-conversation-approval",
        message: "Approval revision is stale",
        snapshot,
      }),
    );
    await waitFor(() => !deny.disabled);
    expect(deny.isConnected).toBe(true);

    await act(async () => deny.click());
    await waitFor(() => actions.length === 2);
    expect(actions[1]).toEqual(actions[0]);
  });

  it("keeps the canonical conversation usable when live updates are unavailable", async () => {
    let listener: ((event: ClientEvent) => void) | undefined;
    let unsubscribeCount = 0;
    let subscribeCount = 0;
    let readCount = 0;
    const snapshot = baseSnapshot();
    const client: Client = {
      async readSnapshot() {
        readCount += 1;
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      subscribe(nextListener) {
        subscribeCount += 1;
        listener = nextListener;
        return () => {
          unsubscribeCount += 1;
        };
      },
    };
    await mount(client);
    await waitFor(() => listener !== undefined);

    await act(async () => listener?.({ kind: "stream-state", state: "unavailable" }));

    expect(document.body.textContent).toContain("Live updates paused");
    expect(document.querySelector("[role=alert]")).toBeNull();
    expect(
      document.querySelector("[data-ui-conversation-row=row_assistant]")?.textContent,
    ).toContain("No <script> can execute.");
    expect(requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]").disabled).toBe(
      false,
    );

    await act(async () => listener?.({ kind: "stream-state", state: "reconnecting" }));
    expect(document.body.textContent).toContain("Reconnecting");

    await act(async () => listener?.({ kind: "stream-state", state: "open" }));
    expect(document.querySelector('[data-ui-action="reconnect-live-updates"]')).toBeNull();

    await act(async () => listener?.({ kind: "stream-state", state: "unavailable" }));
    await act(async () => requiredButton("Reconnect live updates").click());
    await waitFor(
      () => document.querySelector('[data-ui-action="reconnect-live-updates"]') === null,
    );
    expect(readCount).toBe(2);
    expect(subscribeCount).toBe(2);

    await act(async () => mounted.pop()?.unmount());
    expect(unsubscribeCount).toBe(2);
  });

  it("uses the snapshot read for the first mount and refresh for later invalidation", async () => {
    const snapshot = baseSnapshot();
    let initialReadCount = 0;
    let refreshCount = 0;
    let listener: ((event: ClientEvent) => void) | undefined;
    const client: Client = {
      async readInitialSnapshot() {
        initialReadCount += 1;
        return snapshot;
      },
      async readSnapshot() {
        refreshCount += 1;
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };

    await mount(client);
    await waitFor(() => listener !== undefined);
    expect(initialReadCount).toBe(1);
    expect(refreshCount).toBe(0);

    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => refreshCount === 1);
  });

  it("preserves the current timeline and draft across a refresh failure and retry", async () => {
    const snapshot = baseSnapshot();
    let listener: ((event: ClientEvent) => void) | undefined;
    let readCount = 0;
    let subscribeCount = 0;
    const client: Client = {
      async readSnapshot() {
        readCount += 1;
        if (readCount === 1) throw new Error("Snapshot refresh failed");
        return snapshot;
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      subscribe(nextListener) {
        subscribeCount += 1;
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, snapshot);
    await waitFor(() => listener !== undefined);

    const textarea = requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]");
    await setTextarea(textarea, "Keep this draft during refresh recovery");
    await act(async () => listener?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => document.querySelector('[data-ui-availability-state="degraded"]') !== null);

    expect(document.querySelector('[data-ui-conversation-row="row_user"]')?.textContent).toContain(
      "What changed?",
    );
    expect(textarea.value).toBe("Keep this draft during refresh recovery");

    await act(async () => requiredButton("Retry").click());
    await waitFor(() => document.querySelector('[data-ui-availability-state="degraded"]') === null);

    expect(readCount).toBe(2);
    expect(subscribeCount).toBe(2);
    expect(requiredElement<HTMLTextAreaElement>("textarea[aria-label=Message]").value).toBe(
      "Keep this draft during refresh recovery",
    );
    expect(
      document.querySelector('[data-ui-conversation-row="row_assistant"]')?.textContent,
    ).toContain("No <script> can execute.");
  });

  it("coalesces invalidations without losing a wakeup at refresh completion", async () => {
    let listener: ((event: ClientEvent) => void) | undefined;
    let readCount = 0;
    let activeReads = 0;
    let maximumActiveReads = 0;
    const resolutions: Array<(snapshot: Snapshot) => void> = [];
    const snapshot = baseSnapshot();
    const client: Client = {
      readSnapshot() {
        readCount += 1;
        activeReads += 1;
        maximumActiveReads = Math.max(maximumActiveReads, activeReads);
        return new Promise((resolve) => {
          resolutions.push((next) => {
            activeReads -= 1;
            resolve(next);
          });
        });
      },
      async dispatchAction(action) {
        return { ok: true, action: action.type, snapshot };
      },
      subscribe(nextListener) {
        listener = nextListener;
        return () => {};
      },
    };
    await mount(client, snapshot);
    await waitFor(() => listener !== undefined);

    await act(async () => {
      listener?.({ kind: "snapshot-invalidated" });
      listener?.({ kind: "snapshot-invalidated" });
      listener?.({ kind: "snapshot-invalidated" });
    });
    await waitFor(() => readCount === 1);
    await act(async () => resolutions.shift()?.(snapshot));
    await waitFor(() => readCount === 2);
    await act(async () => {
      resolutions.shift()?.(snapshot);
      queueMicrotask(() => listener?.({ kind: "snapshot-invalidated" }));
    });
    await waitFor(() => readCount === 3);
    await act(async () => resolutions.shift()?.(snapshot));
    await waitFor(() => activeReads === 0);

    expect(readCount).toBe(3);
    expect(maximumActiveReads).toBe(1);
    expect(document.querySelector("[role=alert]")).toBeNull();
  });

  it("continues an SSE cursor from the canonical snapshot and reports stream closure", async () => {
    const snapshot = {
      ...baseSnapshot(),
      eventStreamId: "react_stream",
      eventCursor: 3,
    };
    const encoder = new TextEncoder();
    const streamReads = [
      {
        done: false as const,
        value: encoder.encode(
          [
            `data: ${JSON.stringify(surfaceDeltaStreamEvent(3, "covered"))}`,
            "",
            `data: ${JSON.stringify(surfaceDeltaStreamEvent(4, "next"))}`,
            "",
            "",
          ].join("\n"),
        ),
      },
      { done: true as const, value: undefined },
    ];
    const requests: Array<{ readonly url: string; readonly init?: RequestInit }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), ...(init === undefined ? {} : { init }) });
      if (init?.method === "POST") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              kind: "web.response",
              ok: true,
              operation: "refresh",
              snapshot,
            };
          },
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              async read() {
                return streamReads.shift() ?? { done: true as const, value: undefined };
              },
            };
          },
        },
      } as unknown as Response;
    }) as typeof globalThis.fetch;
    const client = createHttpClient({
      requestPath: "/request",
      eventStreamPath: "/events",
      hostSessionToken: "host-session",
      fetch: fetchImpl,
    });

    expect(await client.readSnapshot()).toBe(snapshot);
    const events: ClientEvent[] = [];
    const unsubscribe = client.subscribe?.((event) => events.push(event));
    await waitFor(() => events.length === 3);

    expect(requests[1]?.url).toBe("/events");
    expect(new Headers(requests[1]?.init?.headers).get("last-event-id")).toBe("react_stream:3");
    expect(events).toEqual([
      { kind: "stream-state", state: "open" },
      {
        kind: "assistant-part-delta",
        position: { streamId: "react_stream", sequence: 4 },
        operationId: "operation_react",
        sessionId: "session_react",
        text: "next",
        attemptId: "attempt_react",
        invocationId: "invocation_react",
        partId: "part_react",
        partType: "text",
        at: 4,
        sequence: 4,
      },
      { kind: "stream-state", state: "unavailable" },
    ]);
    unsubscribe?.();
  });

  it("maps the initial snapshot read to the read-only snapshot operation", async () => {
    const snapshot = baseSnapshot();
    const operations: string[] = [];
    const client = createHttpClient({
      requestPath: "/request",
      hostSessionToken: "host-session",
      fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as { readonly operation: string };
        operations.push(request.operation);
        return jsonResponse(200, {
          kind: "web.response",
          ok: true,
          operation: "snapshot",
          snapshot,
        });
      }) as typeof globalThis.fetch,
    });

    expect(await client.readInitialSnapshot?.()).toEqual(snapshot);
    expect(operations).toEqual(["snapshot"]);
  });

  it("adopts a successful action cursor before admitting later SSE events", async () => {
    const initial = {
      ...baseSnapshot(),
      eventStreamId: "react_stream",
      eventCursor: 3,
    };
    const actionSnapshot = {
      ...initial,
      generatedAt: 2,
      eventCursor: 7,
    };
    const encoder = new TextEncoder();
    const streamReads = [
      {
        done: false as const,
        value: encoder.encode(
          [4, 5, 6, 7, 8, 9]
            .map((sequence) => {
              return `data: ${JSON.stringify(surfaceInvalidationStreamEvent(sequence))}\n`;
            })
            .join("\n") + "\n",
        ),
      },
      { done: true as const, value: undefined },
    ];
    const requests: Array<{ readonly url: string; readonly init?: RequestInit }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), ...(init === undefined ? {} : { init }) });
      if (init?.method === "POST") {
        const request = JSON.parse(String(init.body)) as { readonly operation: string };
        if (request.operation === "refresh") {
          return jsonResponse(200, {
            kind: "web.response",
            ok: true,
            operation: "refresh",
            snapshot: initial,
          });
        }
        return jsonResponse(200, {
          kind: "web.response",
          ok: true,
          operation: "dispatchAction",
          actionResult: {
            ok: true,
            action: "start-new-conversation",
            snapshot: actionSnapshot,
          },
        });
      }
      return {
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              async read() {
                return streamReads.shift() ?? { done: true as const, value: undefined };
              },
            };
          },
        },
      } as unknown as Response;
    }) as typeof globalThis.fetch;
    const client = createHttpClient({
      requestPath: "/request",
      eventStreamPath: "/events",
      hostSessionToken: "host-session",
      fetch: fetchImpl,
    });

    expect(await client.readSnapshot()).toEqual(initial);
    expect(
      await client.dispatchAction(
        { type: "start-new-conversation" },
        { requestId: "request_action_cursor" },
      ),
    ).toMatchObject({ ok: true, snapshot: actionSnapshot });
    const events: ClientEvent[] = [];
    const unsubscribe = client.subscribe?.((event) => events.push(event));
    await waitFor(() => events.length === 4);

    expect(new Headers(requests[2]?.init?.headers).get("last-event-id")).toBe("react_stream:7");
    expect(events).toEqual([
      { kind: "stream-state", state: "open" },
      {
        kind: "snapshot-invalidated", cause: "execution_settled",
        position: { streamId: "react_stream", sequence: 8 },
        operationId: "operation_external",
        sessionId: "session_external",
      },
      {
        kind: "snapshot-invalidated", cause: "execution_settled",
        position: { streamId: "react_stream", sequence: 9 },
        operationId: "operation_external",
        sessionId: "session_external",
      },
      { kind: "stream-state", state: "unavailable" },
    ]);
    unsubscribe?.();
  });

  it("aborts the shared SSE request after the final subscriber leaves", async () => {
    let streamSignal: AbortSignal | undefined;
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST")
        return jsonResponse(200, {
          kind: "web.response",
          ok: true,
          operation: "snapshot",
          snapshot: { ...baseSnapshot(), eventStreamId: "abort-test", eventCursor: 5 },
        });
      streamSignal = init?.signal ?? undefined;
      return await new Promise<Response>((_resolve, reject) => {
        streamSignal?.addEventListener(
          "abort",
          () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          },
          { once: true },
        );
      });
    }) as typeof globalThis.fetch;
    const client = createHttpClient({
      requestPath: "/request",
      eventStreamPath: "/events",
      hostSessionToken: "host-session",
      fetch: fetchImpl,
    });
    await client.readInitialSnapshot?.();
    const events: ClientEvent[] = [];
    const unsubscribe = client.subscribe?.((event) => events.push(event));
    await waitFor(() => streamSignal !== undefined);

    unsubscribe?.();
    await waitFor(() => streamSignal?.aborted === true);

    expect(events).toEqual([]);
  });

  it("maps trusted host attachment and Provider endpoints without exposing the host token in bodies", async () => {
    const snapshot = attachmentSnapshot(baseSnapshot());
    const providerList = {
      kind: "assistant-host.configured-provider-list" as const,
      providers: [],
    };
    const requests: Array<{ readonly url: string; readonly init?: RequestInit }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), ...(init === undefined ? {} : { init }) });
      if (String(input) === "/attachments") {
        return jsonResponse(201, {
          ok: true,
          upload: {
            attachment: snapshot.view.conversationAttachments[0],
            attachments: {
              kind: "assistant.conversation-attachments",
              draftKey: "session:session_react",
              sessionId: "session_react",
              attachments: snapshot.view.conversationAttachments,
            },
          },
          snapshot,
        });
      }
      if (String(input) === "/providers" && init?.method === "GET") {
        return jsonResponse(200, { ok: true, providers: providerList });
      }
      throw new Error(`unexpected request ${String(input)}`);
    }) as typeof globalThis.fetch;
    const client = createHttpClient({
      requestPath: "/request",
      attachmentPath: "/attachments",
      providerManagementPath: "/providers",
      hostSessionToken: "trusted-host-token",
      fetch: fetchImpl,
    });

    const upload = await client.uploadAttachment?.({
      content: new Uint8Array([4, 5]),
      mediaType: "image/png",
      label: "proof.png",
      sessionId: "session_react",
    });
    expect(upload?.snapshot).toEqual(snapshot);
    expect(await client.listProviders?.()).toEqual(providerList);
    const headers = new Headers(requests[0]?.init?.headers);
    expect(headers.get("x-wanex-host-session")).toBe("trusted-host-token");
    expect(headers.get("x-wanex-media-type")).toBe("image%2Fpng");
    expect(Array.from(requests[0]?.init?.body as Uint8Array)).toEqual([4, 5]);
    expect(JSON.stringify(requests[0]?.init?.body)).not.toContain("trusted-host-token");
  });

  it("prepares and explicitly releases scoped Resource delivery through the trusted host", async () => {
    const delivery: PreparedResourceDelivery = {
      kind: "web.resource-delivery",
      url: "/resource-delivery?token=opaque",
      resourceId: "resource_audio",
      sha256: "c".repeat(64),
      resourceKind: "audio",
      mediaType: "audio/mpeg",
      sizeBytes: 2_048,
      purpose: "media",
      sessionId: "session_react",
      expiresAt: 90_000,
    };
    const requests: Array<{ readonly url: string; readonly init?: RequestInit }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), ...(init === undefined ? {} : { init }) });
      if (String(input) === "/resource-delivery/prepare") {
        return jsonResponse(200, { ok: true, delivery });
      }
      if (String(input) === delivery.url && init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      throw new Error(`unexpected request ${String(input)}`);
    }) as typeof globalThis.fetch;
    const client = createHttpClient({
      requestPath: "/request",
      resourceDeliveryPreparePath: "/resource-delivery/prepare",
      hostSessionToken: "trusted-host-token",
      fetch: fetchImpl,
    });

    expect(
      await client.prepareResourceDelivery?.({
        resourceId: delivery.resourceId,
        sha256: delivery.sha256,
        purpose: "media",
        sessionId: "session_react",
      }),
    ).toEqual(delivery);
    await client.releaseResourceDelivery?.(delivery);

    expect(requests.map((request) => [request.url, request.init?.method])).toEqual([
      ["/resource-delivery/prepare", "POST"],
      [delivery.url, "DELETE"],
    ]);
    expect(new Headers(requests[1]?.init?.headers).get("x-wanex-host-session")).toBe(
      "trusted-host-token",
    );

    await client.releaseResourceDelivery?.(delivery);
    expect(requests).toHaveLength(2);
  });

  it("rejects unscoped Resource delivery URLs before retaining or releasing them", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, {
        ok: true,
        delivery: {
          kind: "web.resource-delivery",
          url: "https://example.invalid/resource?token=opaque",
          resourceId: "resource_audio",
          sha256: "c".repeat(64),
          resourceKind: "audio",
          mediaType: "audio/mpeg",
          sizeBytes: 2_048,
          purpose: "media",
          sessionId: "session_react",
          expiresAt: 90_000,
        },
      }),
    ) as typeof globalThis.fetch;
    const client = createHttpClient({
      requestPath: "/request",
      resourceDeliveryPreparePath: "/resource-delivery/prepare",
      hostSessionToken: "trusted-host-token",
      fetch: fetchImpl,
    });

    await expect(
      client.prepareResourceDelivery?.({
        resourceId: "resource_audio",
        sha256: "c".repeat(64),
        purpose: "media",
        sessionId: "session_react",
      }),
    ).rejects.toThrow("Resource delivery response is invalid");
    await client.releaseResourceDelivery?.({
      kind: "web.resource-delivery",
      url: "https://example.invalid/resource?token=opaque",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("renders a selected group as a dedicated public timeline without session-only controls", async () => {
    const snapshot = teamSnapshot();
    await mount(createClient(snapshot), snapshot);

    expect(requiredElement<HTMLElement>("[data-ui-selected-session-title]").textContent).toBe(
      "Architecture review",
    );
    expect(document.querySelector("[data-ui-team-timeline]")).not.toBeNull();
    expect(requiredElement<HTMLElement>("[data-ui-team-timeline]").tabIndex).toBe(0);
    requiredElement<HTMLElement>("[data-ui-team-timeline]").focus();
    expect(document.activeElement).toBe(document.querySelector("[data-ui-team-timeline]"));
    expect(document.querySelector("[data-ui-conversation-timeline]")).toBeNull();
    expect(document.querySelector("[data-ui-team-composer]")).not.toBeNull();
    expect(document.querySelector("[data-ui-composer]")).toBeNull();
    expect(document.body.textContent).toContain("Please review the storage boundary.");
    expect(document.body.textContent).toContain("Reviewer");
    expect(document.body.textContent).toContain("1 replied");
    expect(document.body.textContent).not.toContain("Add attachment");
    expect(document.body.textContent).not.toContain("Regenerate");
    expect(document.body.textContent).not.toContain("agent_session_private");
    expect(document.body.innerHTML).not.toContain("agentSessionId");
    expect(
      document.querySelector("[data-ui-assistant-shell]")?.getAttribute("data-ui-operation-id"),
    ).toBeNull();
  });

  it("preserves a rejected group draft and reuses its idempotency key until acceptance", async () => {
    const snapshot = teamSnapshot();
    const actions: Action[] = [];
    let attempt = 0;
    const client = createClient(snapshot, async (action) => {
      actions.push(action);
      if (action.type !== "submit-team-round") {
        return { ok: true, action: action.type, snapshot };
      }
      attempt += 1;
      return attempt === 1
        ? { ok: false, action: action.type, message: "Round admission failed", snapshot }
        : { ok: true, action: action.type, snapshot };
    });
    await mount(client, snapshot);
    const textarea = requiredElement<HTMLTextAreaElement>('textarea[name="team-message"]');
    const form = requiredElement<HTMLFormElement>("[data-ui-team-composer]");

    await setTextarea(textarea, "Compare both implementations");
    await submitForm(form);
    await waitFor(() => document.body.textContent?.includes("Round admission failed") === true);
    expect(textarea.value).toBe("Compare both implementations");

    await submitForm(form);
    await waitFor(() => textarea.value === "");
    const submissions = actions.filter(
      (action): action is Extract<Action, { type: "submit-team-round" }> =>
        action.type === "submit-team-round",
    );
    expect(submissions).toHaveLength(2);
    expect(submissions[0]?.input.text).toBe("Compare both implementations");
    expect(submissions[1]?.input.idempotencyKey).toBe(submissions[0]?.input.idempotencyKey);
  });

  it("adopts an MCP prompt into a rejected group draft with a fresh admission identity and no automatic send", async () => {
    const snapshot = teamSnapshot(), submissions: Extract<Action, { type: "submit-team-round" }>[] = [];
    const client: Client = {
      ...createClient(snapshot, async (action) => {
        if (action.type === "submit-team-round") { submissions.push(action); return { ok: false, action: action.type, message: "Round admission failed", snapshot }; }
        return { ok: true, action: action.type, snapshot };
      }),
      mcpSettings: {
        listServers: async () => ({ kind: "assistant-host.mcp-servers", servers: [{ serverId: "notes", label: "Notes", enabled: true, revision: 1, runtimeState: "ready", configurationState: "valid", toolCount: 0 }] }),
        readDetail: async () => ({ serverId: "notes", label: "Notes", enabled: true, revision: 1, connectTimeoutMs: 10000, requestTimeoutMs: 30000, transport: { kind: "streamable_http", url: "https://notes.example/mcp", headers: [] } }),
        catalog: async () => ({ capabilities: { tools: false, resources: false, prompts: true }, tools: [], resources: [], prompts: [{ name: "review", arguments: [] }] }),
        previewPrompt: async () => ({ text: "Review the release", truncated: false }),
        stageCredential: vi.fn(), saveServer: vi.fn(), updateServer: vi.fn(), setServerEnabled: vi.fn(), removeServer: vi.fn(), reloadServers: vi.fn(),
      },
    };
    await mount(client, snapshot);
    await setTextarea(requiredElement('textarea[name="team-message"]'), "My original question");
    await submitForm(requiredElement("[data-ui-team-composer]"));
    await waitFor(() => submissions.length === 1);
    await openSettings("tool-servers");
    await waitFor(() => document.querySelector("[data-ui-mcp-server]") !== null);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-ui-mcp-server] button')!.click());
    await waitFor(() => document.body.textContent?.includes("review") === true);
    await act(async () => requiredButton("Preview").click());
    await submitForm(requiredElement("[data-ui-mcp-settings] form"));
    await act(async () => requiredButton("Use as draft").click());
    const textarea = requiredElement<HTMLTextAreaElement>('textarea[name="team-message"]');
    expect(textarea.value).toBe("My original question\n\nReview the release");
    expect(submissions).toHaveLength(1);
    await submitForm(requiredElement("[data-ui-team-composer]"));
    await waitFor(() => submissions.length === 2);
    expect(submissions[1]!.input.text).toBe(textarea.value);
    expect(submissions[1]!.input.idempotencyKey).not.toBe(submissions[0]!.input.idempotencyKey);
  });

  it.each(["rejected", "thrown"] as const)("keeps %s group creation failures in the dialog without leaking raw diagnostics", async outcome => {
    const snapshot = teamSnapshot(), actions: Action[] = [];
    const client = createClient(snapshot, async action => {
      actions.push(action);
      if (action.type === "create-team-conversation") {
        if (outcome === "thrown") throw new Error("PRIVATE_GROUP_CREATE");
        return { ok: false, action: action.type, snapshot, message: "PRIVATE_GROUP_CREATE" };
      }
      return { ok: true, action: action.type, snapshot };
    });
    await mount(client, snapshot);
    await act(async () => requiredButton("New group").click());
    await waitFor(() => document.querySelectorAll('[data-ui-team-create-dialog] input[type="checkbox"]').length === 2);
    await act(async () => { for (const item of document.querySelectorAll<HTMLInputElement>('[data-ui-team-create-dialog] input[type="checkbox"]')) item.click(); });
    await setInput(requiredGroupNameInput(), "Retain selected members");
    await submitForm(requiredGroupNameInput().closest("form")!);
    expect(requiredElement('[data-ui-team-create-dialog] [role="alert"]').textContent).toContain("Your selection is retained");
    expect(requiredGroupNameInput().value).toBe("Retain selected members");
    expect(document.querySelectorAll('[data-ui-team-create-dialog] input:checked')).toHaveLength(2);
    expect(document.body.textContent).not.toContain("PRIVATE_GROUP_CREATE");
    expect(document.querySelector('[data-ui-error]')).toBeNull();
    expect(actions.filter(action => action.type === "create-team-conversation")).toHaveLength(1);
  });

  it("creates and selects groups from the shared navigation library", async () => {
    const consoleErrors = vi.spyOn(console, "error");
    const snapshot = teamSnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );

    await act(async () => requiredButton("New group").click());
    await waitFor(
      () =>
        document.querySelectorAll('[data-ui-team-create-dialog] input[type="checkbox"]').length ===
        2,
    );
    await act(async () => {
      for (const item of document.querySelectorAll<HTMLInputElement>(
        '[data-ui-team-create-dialog] input[type="checkbox"]',
      ))
        item.click();
    });
    await act(async () => requiredButton("Coordinated").click());
    const title = requiredGroupNameInput();
    await setInput(title, "Release review");
    await submitForm(requiredGroupNameInput().closest("form")!);
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-team-row]").click());

    const create = actions.find(
      (action): action is Extract<Action, { type: "create-team-conversation" }> =>
        action.type === "create-team-conversation",
    );
    expect(create?.input.mode).toBe("coordinated");
    expect(create?.input.title).toBe("Release review");
    expect(create?.input.idempotencyKey).toMatch(/^team-create:/u);
    expect(actions).toContainEqual({
      type: "select-team-conversation",
      conversationId: "team_review",
    });
    expect(document.querySelector("[data-ui-team-context]")).not.toBeNull();
    expect(
      consoleErrors.mock.calls.filter((call) => /same key|unique.*key/iu.test(call.join(" "))),
    ).toEqual([]);
  });

  it("creates a discussion group after explicit mode and member selection", async () => {
    const snapshot = teamSnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );

    await act(async () => requiredButton("New group").click());
    await waitFor(
      () =>
        document.querySelectorAll('[data-ui-team-create-dialog] input[type="checkbox"]').length ===
        2,
    );
    await act(async () => {
      for (const item of document.querySelectorAll<HTMLInputElement>(
        '[data-ui-team-create-dialog] input[type="checkbox"]',
      ))
        item.click();
    });
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[data-ui-team-mode] button')].find(button => button.textContent === "Discussion")!.click());
    await setInput(requiredGroupNameInput(), "Open review");
    await submitForm(requiredGroupNameInput().closest("form")!);

    expect(actions).toContainEqual(
      expect.objectContaining({
        type: "create-team-conversation",
        input: expect.objectContaining({
          mode: "discussion",
          title: "Open review",
        }),
      }),
    );
  });

  it("keeps a coordinated group without a coordinator visibly blocked", async () => {
    const snapshot = teamSnapshot({ mode: "coordinated" });
    await mount(createClient(snapshot), snapshot);

    expect(document.body.textContent).toContain("Choose a coordinator before sending");
    expect(requiredElement<HTMLButtonElement>('[aria-label="Send to group"]').disabled).toBe(true);
  });

  it("manages group participants through public Assistant identities", async () => {
    const snapshot = teamSnapshot();
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );

    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="toggle-group-details"]').click());
    expect(document.querySelector("[data-ui-team-context]")).not.toBeNull();
    await act(async () => openMenu(requiredButton("Actions for Reviewer")));
    expect(
      [...document.querySelectorAll('[data-ui-participant-menu] [role="menuitem"]')].find(
        (item) => item.textContent === "Make coordinator",
      ),
    ).toBeUndefined();
    await act(async () =>
      requiredElement<HTMLElement>("[data-ui-participant-menu]").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
    );
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-add-team-member]").click());
    await chooseOption(
      requiredElement<HTMLButtonElement>('[data-ui-team-member-form] [role="combobox"]'),
      "asst_architect",
    );
    await submitForm(requiredElement<HTMLFormElement>("[data-ui-team-member-form]"));
    await chooseParticipantAction("Reviewer", "Mute member");
    await act(async () =>
      openMenu(requiredElement<HTMLButtonElement>("[data-ui-group-menu-trigger]")),
    );
    const closeItem = document.querySelector<HTMLElement>('[role="menuitem"][data-tone="danger"]');
    if (!closeItem) throw new Error("close group action was not rendered");
    await act(async () => closeItem.click());
    await waitFor(() => document.body.textContent?.includes("Close this group?") === true);
    const closeButtons = Array.from(document.querySelectorAll("button")).filter((button) =>
      button.textContent?.includes("Close group"),
    );
    await act(async () => closeButtons.at(-1)?.click());
    await waitFor(() => document.querySelector("[data-ui-team-context]") === null);

    expect(actions).toContainEqual({
      type: "add-team-participant",
      input: {
        conversationId: "team_review",
        assistantId: "asst_architect",
        expectedRevision: 1,
        idempotencyKey: expect.any(String),
      },
    });
    expect(actions).toContainEqual({
      type: "update-team-participant",
      input: {
        conversationId: "team_review",
        participantId: "participant_reviewer",
        state: "muted",
      },
    });
    expect(actions).toContainEqual({
      type: "close-team-conversation",
      input: { conversationId: "team_review" },
    });
  });

  it.each([
    { state: "muted" as const, action: "Reactivate member", expected: "active" },
    { state: "active" as const, action: "Remove member", expected: "left" },
  ])(
    "keeps member $action available through the labelled menu",
    async ({ state, action, expected }) => {
      const base = teamSnapshot({ mode: "coordinated" });
      const snapshot: Snapshot = {
        ...base,
        team: {
          ...base.team,
          page: {
            ...base.team.page!,
            participants: base.team.page!.participants.map((member) =>
              member.participantId === "participant_reviewer" ? { ...member, state } : member,
            ),
          },
        },
      };
      const actions: Action[] = [];
      await mount(
        createClient(snapshot, async (action) => {
          actions.push(action);
          return { ok: true, action: action.type, snapshot };
        }),
        snapshot,
      );
      await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="toggle-group-details"]').click());
      await act(async () => openMenu(requiredButton("Actions for Reviewer")));
      if (state === "muted")
        expect(
          [...document.querySelectorAll('[data-ui-participant-menu] [role="menuitem"]')].find(
            (item) => item.textContent === "Make coordinator",
          ),
        ).toBeUndefined();
      await act(async () => participantMenuItem(action).click());
      expect(actions).toContainEqual({
        type: "update-team-participant",
        input: {
          conversationId: "team_review",
          participantId: "participant_reviewer",
          state: expected,
        },
      });
    },
  );

  it("invites an assistant without exposing private recent conversations", async () => {
    const base = teamSnapshot();
    const snapshot: Snapshot = {
      ...base,
      view: {
        ...base.view,
        recentSessions: [
          {
            ...base.view.recentSessions[0]!,
            sessionId: "session_schedule_recent",
            label: "Recent scheduled conversation",
            selected: false,
            updatedAt: 3,
          },
          base.view.recentSessions[0]!,
        ],
      },
    };
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );

    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="toggle-group-details"]').click());
    expect(document.querySelector('[data-ui-select="agentSessionId"]')).toBeNull();
    await act(async () => requiredElement<HTMLButtonElement>("[data-ui-add-team-member]").click());
    await chooseOption(
      requiredElement<HTMLButtonElement>('[data-ui-team-member-form] [role="combobox"]'),
      "asst_architect",
    );
    await submitForm(requiredElement<HTMLFormElement>("[data-ui-team-member-form]"));

    expect(actions).toContainEqual({
      type: "add-team-participant",
      input: {
        conversationId: "team_review",
        assistantId: "asst_architect",
        expectedRevision: 1,
        idempotencyKey: expect.any(String),
      },
    });
  });

  it("assigns and reassigns a coordinator with the canonical expected identity", async () => {
    const initial = teamSnapshot({ mode: "coordinated" });
    const initialActions: Action[] = [];
    await mount(
      createClient(initial, async (action) => {
        initialActions.push(action);
        return { ok: true, action: action.type, snapshot: initial };
      }),
      initial,
    );
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="toggle-group-details"]').click());
    await chooseParticipantAction("Reviewer", "Make coordinator");
    expect(initialActions).toContainEqual({
      type: "set-team-coordinator",
      input: {
        conversationId: "team_review",
        expectedCoordinatorParticipantId: null,
        coordinatorParticipantId: "participant_reviewer",
      },
    });
    await act(async () => mounted.pop()?.unmount());

    const assigned = teamSnapshot({
      mode: "coordinated",
      coordinatorParticipantId: "participant_reviewer",
      secondAgent: true,
    });
    const reassignmentActions: Action[] = [];
    await mount(
      createClient(assigned, async (action) => {
        reassignmentActions.push(action);
        return { ok: true, action: action.type, snapshot: assigned };
      }),
      assigned,
    );
    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="toggle-group-details"]').click());
    await act(async () => openMenu(requiredButton("Actions for Reviewer")));
    for (const action of ["Mute member", "Remove member"]) {
      const item = participantMenuItem(action);
      expect(item.getAttribute("aria-disabled")).toBe("true");
      expect(item.textContent).toContain("Assign another coordinator first.");
      await act(async () => item.click());
    }
    expect(
      reassignmentActions.filter(
        (action) =>
          action.type === "update-team-participant" || action.type === "set-team-coordinator",
      ),
    ).toEqual([]);
    await act(async () =>
      requiredElement<HTMLElement>("[data-ui-participant-menu]").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
    );
    await waitFor(
      () => document.querySelector('[data-ui-participant-menu][data-open]') === null,
    );
    await waitFor(() => document.activeElement === requiredButton("Actions for Reviewer"));
    await chooseParticipantAction("Specialist", "Make coordinator");
    expect(reassignmentActions).toContainEqual({
      type: "set-team-coordinator",
      input: {
        conversationId: "team_review",
        expectedCoordinatorParticipantId: "participant_reviewer",
        coordinatorParticipantId: "participant_specialist",
      },
    });
  });

  it("keeps coordinator management open after a stale assignment failure", async () => {
    const snapshot = teamSnapshot({ mode: "coordinated" });
    await mount(
      createClient(snapshot, async (action) =>
        action.type === "set-team-coordinator"
          ? {
              ok: false,
              action: action.type,
              message: "Coordinator changed concurrently",
              snapshot,
            }
          : { ok: true, action: action.type, snapshot },
      ),
      snapshot,
    );

    await act(async () => requiredElement<HTMLButtonElement>('[data-ui-action="toggle-group-details"]').click());
    await chooseParticipantAction("Reviewer", "Make coordinator");
    await waitFor(
      () =>
        document.body.textContent?.includes(
          "Could not confirm the coordinator change. Review the current group and try again.",
        ) === true,
    );
    expect(document.querySelector("[data-ui-team-context]")).not.toBeNull();
    expect(document.body.textContent).not.toContain("Coordinator changed concurrently");
    expect(snapshot.team.page?.conversation.coordinatorParticipantId).toBeUndefined();
  });

  it("loads earlier group history and queues follow-ups instead of admitting while a round is active", async () => {
    const snapshot = teamSnapshot({ activeRound: true, nextCursor: "team-cursor" });
    const actions: Action[] = [];
    await mount(
      createClient(snapshot, async (action) => {
        actions.push(action);
        return { ok: true, action: action.type, snapshot };
      }),
      snapshot,
    );

    const textarea = requiredElement<HTMLTextAreaElement>('textarea[name="team-message"]');
    await setTextarea(textarea, "A follow-up while agents are busy");
    const queueButton = requiredButton("Queue for next round");
    expect(queueButton.disabled).toBe(false);
    expect(document.body.textContent).toContain("Draft the next message while this round runs");
    await act(async () => queueButton.click());
    expect(document.querySelectorAll("[data-ui-team-queued-item]")).toHaveLength(1);
    expect(actions.some((action) => action.type === "submit-team-round")).toBe(false);
    await act(async () => requiredButton("Load earlier messages").click());
    await waitFor(() => actions.some((action) => action.type === "load-earlier-team-history"));
    expect(actions).toContainEqual({
      type: "load-earlier-team-history",
      input: {
        conversationId: "team_review",
        cursor: "team-cursor",
        limit: 50,
      },
    });
  });
});

/** Primary assignment is inline; secondary mutations retain the shared menu. */
async function chooseParticipantAction(name: string, action: string): Promise<void> {
  if (action === "Make coordinator") {
    const row = [...document.querySelectorAll<HTMLElement>("[data-ui-team-participant]")].find(node => node.textContent?.includes(name))!;
    await act(async () => row.querySelector<HTMLButtonElement>("[data-ui-assign-coordinator]")!.click());
  } else {
    await act(async () => openMenu(requiredButton(`Actions for ${name}`)));
    await act(async () => participantMenuItem(action).click());
  }
}

function participantMenuItem(title: string): HTMLElement {
  const item = [
    ...document.querySelectorAll<HTMLElement>(
      '[data-ui-participant-menu][data-open] [role="menuitem"]',
    ),
  ].find((item) => item.textContent?.startsWith(title));
  if (item === undefined) throw new Error(`Missing member action: ${title}`);
  return item;
}

/** Opens the composer Add menu and activates one item by its visible title. */
async function chooseFromAddMenu(title: string): Promise<void> {
  await act(async () => openMenu(requiredButton("Add")));
  const item = [
    ...document.querySelectorAll<HTMLElement>('[data-ui-add-menu] [role="menuitem"]'),
  ].find((candidate) => candidate.textContent?.startsWith(title));
  if (item === undefined) throw new Error(`Add menu item not found: ${title}`);
  await act(async () => item.click());
}

/** Activate the public menu trigger. */
function openMenu(trigger: HTMLElement): void {
  if (trigger.hasAttribute("data-ui-permission-selector")) {
    trigger.click();
    return;
  }
  trigger.click();
}

async function openSettings(section = "models"): Promise<void> {
  await act(async () => requiredButton("Open settings").click());
  await waitFor(() => document.querySelector(`[data-ui-settings-nav="${section}"]`) !== null);
  await showSettingsSection(section);
}

async function showSettingsSection(section: string): Promise<void> {
  await act(async () =>
    requiredElement<HTMLButtonElement>(`[data-ui-settings-nav="${section}"]`).click(),
  );
}

describe("global display language", () => {
  function localized(source: Snapshot, language: "system" | "en" | "zh-CN"): Snapshot {
    const preferences = { theme: "system", density: "comfortable", language };
    return {
      ...source,
      status: { ...source.status, value: { state: { preferences } } } as Snapshot["status"],
      settings: {
        ...source.settings,
        value: { renderer: { preferences } },
      } as Snapshot["settings"],
    };
  }

  it("switches canonical preferences without resubscribing, replaying tools, resetting the reader or clearing a draft", async () => {
    let snapshot = localized(reasoningSnapshot(runningSnapshot()), "en");
    let listener: ((event: ClientEvent) => void) | undefined;
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((next: (event: ClientEvent) => void) => {
      listener = next;
      return unsubscribe;
    });
    const readSnapshot = vi.fn(async () => snapshot);
    const actions: Action[] = [];
    const dispatchAction: Client["dispatchAction"] = async (action) => {
      actions.push(action);
      if (action.type === "update-preferences" && action.input.preferences.language !== undefined) {
        snapshot = localized(snapshot, action.input.preferences.language);
      }
      return { ok: true, action: action.type, snapshot };
    };
    const node = document.createElement("div");
    document.body.append(node);
    const onLanguageChange = vi.fn();
    await act(async () =>
      mounted.push(
        mountClient({
          root: node,
          client: { ...createClient(snapshot, dispatchAction), readSnapshot, subscribe },
          initialSnapshot: snapshot,
          clientLanguages: ["en"],
          onLanguageChange,
        }),
      ),
    );
    const composer = requiredElement<HTMLTextAreaElement>('textarea[name="text"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        composer,
        "keep my exact draft",
      );
      composer.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const process = requiredElement<HTMLButtonElement>("[data-ui-process-summary] > button");
    await act(async () => process.click());
    const viewport = requiredElement<HTMLElement>("[data-ui-conversation-timeline]");
    await act(async () => requiredButton("Open settings").click());
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-settings-nav="general"]').click(),
    );
    await chooseOption(requiredElement<HTMLButtonElement>('[data-ui-select="language"]'), "zh-CN");
    expect(actions).toEqual([
      { type: "update-preferences", input: { preferences: { language: "zh-CN" } } },
    ]);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(readSnapshot).not.toHaveBeenCalled();
    expect(requiredElement("[data-ui-assistant-shell]").getAttribute("lang")).toBe("zh-CN");
    expect(onLanguageChange).toHaveBeenLastCalledWith("zh-CN");
    expect(requiredElement('[data-ui-settings-nav="general"]').textContent).toContain("通用");
    await act(async () =>
      requiredElement<HTMLButtonElement>('[data-ui-action="close-settings"]').click(),
    );
    expect(requiredElement('textarea[name="text"]')).toBe(composer);
    expect(composer.value).toBe("keep my exact draft");
    expect(requiredElement("[data-ui-process-summary] > button")).toBe(process);
    expect(process.getAttribute("aria-expanded")).toBe("true");
    expect(requiredElement("[data-ui-conversation-timeline]")).toBe(viewport);
    const delta: ClientEvent = {
      kind: "assistant-part-delta",
      operationId: "operation_react",
      sessionId: "session_react",
      attemptId: "attempt_react",
      invocationId: "invocation_live",
      partId: "part_live",
      partType: "text",
      outputPhase: "final_answer",
      text: "Untranslated model output",
      at: 10,
      sequence: 1,
    };
    await act(async () => listener?.(delta));
    expect(document.querySelector("[data-ui-transient-assistant]")?.textContent).toBe(
      "Untranslated model output",
    );
    expect(actions).toHaveLength(1);
    expect(readSnapshot).not.toHaveBeenCalled();
  });

  it("keeps the Goal draft and textarea identity when the display language changes", async () => {
    let snapshot = localized(baseSnapshot(), "en");
    let notify: ((event: ClientEvent) => void) | undefined;
    const actions: Action[] = [];
    await mount({ ...createClient(snapshot, async action => { actions.push(action); return { ok: true, action: action.type, snapshot }; }), readSnapshot: async () => snapshot, subscribe: listener => { notify = listener; return () => {}; } }, snapshot);
    await chooseFromAddMenu("Set goal");
    const editor = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea');
    await setTextarea(editor, "User-authored objective stays intact");
    await act(async () => editor.focus());
    snapshot = localized({ ...snapshot, generatedAt: snapshot.generatedAt + 1, eventCursor: snapshot.eventCursor + 1 }, "zh-CN");
    await act(async () => notify?.({ kind: "snapshot-invalidated" }));
    await waitFor(() => editor.placeholder === "你希望达成什么目标？");
    expect(requiredElement('[data-ui-composer] textarea')).toBe(editor);
    expect(document.activeElement).toBe(editor);
    expect(editor.value).toBe("User-authored objective stays intact");
    expect(actions).toEqual([]);
  });

  it("resolves system language on the device and leaves user-authored English titles intact", async () => {
    const node = document.createElement("div");
    document.body.append(node);
    const snapshot = localized(baseSnapshot(), "system");
    await act(async () =>
      mounted.push(
        mountClient({
          root: node,
          client: createClient(snapshot),
          initialSnapshot: snapshot,
          clientLanguages: ["zh-CN"],
        }),
      ),
    );
    expect(node.querySelector("[data-ui-assistant-shell]")?.getAttribute("lang")).toBe("zh-CN");
    expect(node.textContent).toContain("Renderer architecture");
    expect(node.querySelector("textarea")?.getAttribute("placeholder")).not.toBe("Ask anything...");
  });
});

async function mount(
  client: Client,
  initialSnapshot?: Snapshot,
  onThemeChange?: (theme: Snapshot["view"]["theme"]) => void,
  composerContext?: ReactNode,
  extra: Partial<import("../src/client/contracts.js").AppProps> = {},
): Promise<void> {
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => {
    mounted.push(
      mountClient({
        ...extra,
        root,
        client,
        ...(initialSnapshot === undefined ? {} : { initialSnapshot }),
        ...(onThemeChange === undefined ? {} : { onThemeChange }),
        ...(composerContext === undefined ? {} : { composerContext }),
      }),
    );
  });
}

const teamAssistants = ["Architect", "Writer"].map((name) => ({
  id: `asst_${name.toLowerCase()}`,
  revision: 1,
  name,
  description: "Review work",
  identity: "Review architecture",
  workingRules: "",
  access: "workspace" as const,
  archived: false,
  updatedAt: 1,
}));

function createClient(
  snapshot: Snapshot,
  dispatch: Client["dispatchAction"] = async (action) => ({
    ok: true,
    action: action.type,
    snapshot,
  }),
): Client {
  return {
    async readSnapshot() {
      return snapshot;
    },
    // This fixture owns library reads; the injected handler owns the action under test.
    dispatchAction: async (action, options) =>
      action.type === "list-assistants"
        ? {
            ok: true,
            action: action.type,
            snapshot,
            output: {
              kind: "web.assistant-library",
              result: { kind: "assistant.library", available: true, assistants: teamAssistants },
            },
          }
        : dispatch(action, options),
  };
}

function failedRetrySnapshot(): Snapshot {
  const source = completedSnapshot();
  return {
    ...source,
    conversation: {
      ...source.conversation,
      state: "failed",
      operation: { ...source.conversation.operation!, state: "failed" },
    },
  };
}

function completedSnapshot(): Snapshot {
  const source = baseSnapshot();
  return {
    ...source,
    conversation: {
      ...source.conversation,
      operation: {
        kind: "assistant.conversation-operation",
        operationId: "operation_react",
        sessionId: "session_react",
        state: "succeeded",
        createdAt: 1000,
        updatedAt: 24000,
        finishedAt: 24000,
        transcript: {
          rows: source.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id })),
          totalRows: 2,
          truncated: false,
        },
        capabilities: { terminal: true, regeneratable: true, cancellable: false, steerable: false },
      },
    },
  };
}

function baseSnapshot(): Snapshot {
  return {
    kind: "web.snapshot",
    generatedAt: 1,
    eventCursor: 0,
    descriptor: { ok: true },
    status: { ok: true },
    home: { ok: true },
    settings: { ok: true },
    modelEndpoints: { ok: true },
    commandCatalog: { ok: true },
    pluginManagement: {
      ok: true,
      command: "readPluginManagement",
      value: {
        kind: "assistant.plugin-management.unavailable",
        reason: "not_configured",
        message: "Plugin management is not configured.",
      },
      event: { sequence: 0 },
    },
    scheduleList: {
      ok: true,
      command: "listSchedules",
      value: {
        kind: "assistant.schedule-list",
        availability: {
          kind: "assistant.schedule-availability",
          state: "unavailable",
          reason: "not_configured",
          capabilities: {
            canList: false,
            canCreate: false,
            canEdit: false,
            canSetEnabled: false,
            canRemove: false,
          },
        },
        schedules: [],
      },
      event: { sequence: 0 },
    },
    teamList: {
      ok: true,
      command: "listTeamConversations",
      value: {
        kind: "assistant.team-conversation-list",
        availability: {
          kind: "assistant.team-availability",
          state: "ready",
          reason: "configured",
          capabilities: {
            canList: true,
            canCreateDiscussion: true,
            canCreateCoordinated: true,
            canManageParticipants: true,
            canAssignCoordinator: true,
            canSubmitRound: true,
          },
        },
        conversations: [],
      },
      event: { sequence: 0 },
    },
    events: { ok: true, events: [], latestSequence: 0, truncated: false },
    operationStatus: {
      kind: "web.operation-status",
      state: "idle",
      message: "No operation yet",
    },
    commandPreview: { state: "idle" },
    commandExecution: { state: "idle" },
    executionActivity: { state: "idle" },
    conversation: {
      kind: "web.conversation",
      state: "succeeded",
      operationId: "operation_react",
      sessionId: "session_react",
      historyRows: [
        {
          id: "row_user",
          kind: "message",
          role: "user",
          status: "completed",
          createdAt: 1,
          updatedAt: 1,
          parts: [{ key: "user-text", type: "text", text: "What changed?" }],
          capabilityRequests: [],
        },
        {
          id: "row_assistant",
          kind: "message",
          role: "assistant",
          status: "completed",
          createdAt: 2,
          updatedAt: 2,
          parts: [
            {
              key: "assistant-text",
              type: "text",
              text: "## Result\n\nNo `<script>` can execute.",
            },
          ],
          capabilityRequests: [],
        },
      ],
      historyPage: {
        limit: 100,
        hasMore: false,
        liveRowsTruncated: false,
      },
      historyExpanded: false,
      canSubmit: true,
      canQueueFollowUp: false,
      canSteer: false,
      canCancel: false,
      canRegenerate: true,
    },
    sideQuery: { kind: "web.side-query", state: "idle" },
    plan: {
      kind: "web.plan",
      proposal: { kind: "assistant.plan-proposal.no-selection" },
    },
    goal: {
      kind: "web.goal",
      state: "missing",
      sessionId: "session_react",
    },
    team: {
      kind: "web.team",
      state: "no-selection",
      availability: {
        kind: "assistant.team-availability",
        state: "ready",
        reason: "configured",
        capabilities: {
          canList: true,
          canCreateDiscussion: true,
          canCreateCoordinated: true,
          canManageParticipants: true,
          canAssignCoordinator: true,
          canSubmitRound: true,
        },
      },
      conversations: [],
    },
    attachments: { ok: true },
    workspaceFolders: { ok: true },
    workbench: { kind: "web.workbench", state: "idle" },
    diagnostics: [],
    view: {
      title: "Renderer architecture",
      ready: true,
      mode: "chat",
      layout: "single",
      selection: { kind: "session", sessionId: "session_react" },
      selectedSessionTitle: "Renderer architecture",
      theme: "system",
      density: "comfortable",
      settings: {
        profile: {
          activeModelEndpointId: "endpoint_react",
          agentContextConfigured: true,
          agentContextRevision: 1,
          readiness: {
            status: "ready",
            canRun: true,
            attentionRequired: false,
            message: "Ready",
          },
          endpointCount: 1,
          endpoints: [
            {
              id: "endpoint_react",
              connection: { id: "connection_react", providerId: "openai" },
              protocol: { id: "openai-responses" },
              model: {
                id: "gpt-react",
                operations: ["conversation"],
                inputModalities: ["text"],
                outputModalities: ["text"],
                features: [],
              },
              credentialConfigured: true,
              active: true,
            },
          ],
        },
        renderer: {
          layout: "single",
          mode: "chat",
          theme: "system",
          density: "comfortable",
          availableLayouts: ["single"],
          availableModes: ["chat"],
          availableThemes: ["system"],
          availableDensities: ["comfortable"],
        },
        privacy: {
          exposesStorePath: false,
          exposesServiceBinaryPath: false,
          exposesSecrets: false,
        },
        integration: {
          rendererCalls: "surface-client",
          rendererMayOpenStorage: false,
          rendererMayReceiveStorePath: false,
          rendererMayReceiveServiceBinaryPath: false,
        },
        plugins: {
          state: "unavailable",
          installs: [],
          message: "Plugin management is not configured.",
        },
        schedules: {
          state: "unavailable",
          schedules: [],
          message: "Schedules are not configured for this host.",
        },
      },
      sessionCount: 1,
      recentSessions: [
        {
          sessionId: "session_react",
          label: "Renderer architecture",
          kind: "chat",
          status: "active",
          revision: 1,
          createdAt: 1,
          updatedAt: 2,
          selected: true,
          archived: false,
        },
      ],
      archivedSessions: [],
      commandCount: 1,
      commandPaletteCount: 1,
      eventCount: 0,
      workbenchState: "idle",
      workbenchRowCount: 0,
      conversationCanSubmit: true,
      conversationCanQueueFollowUp: false,
      conversationCanSteer: false,
      conversationCanCancel: false,
      conversationCanRegenerate: true,
      conversationState: "succeeded",
      sideQueryCanStart: false,
      sideQueryState: "idle",
      planGenerationState: "idle",
      planCanGenerate: true,
      goalState: "missing",
      goalCanStart: true,
      groupCount: 0,
      teamState: "no-selection",
      team: {
        kind: "web.team",
        state: "no-selection",
        availability: {
          kind: "assistant.team-availability",
          state: "ready",
          reason: "configured",
          capabilities: {
            canList: true,
            canCreateDiscussion: true,
            canCreateCoordinated: true,
            canManageParticipants: true,
            canAssignCoordinator: true,
            canSubmitRound: true,
          },
        },
        conversations: [],
      },
      conversationAttachments: [],
      workspaceFolders: { available: false, canPick: false, folders: [], recent: [] },
      conversationAttachmentCanUpload: true,
      conversationAttachmentAccept: "image/*",
      conversationAttachmentMessage: "Images and documents",
      latestAssistantText: "No script can execute.",
      latestUserText: "What changed?",
      operationStatus: {
        kind: "web.operation-status",
        state: "idle",
        message: "No operation yet",
      },
      commandPreview: {
        kind: "web.command-preview",
        state: "empty",
        message: "No command preview yet",
        inputAccepted: false,
      },
      commandExecution: {
        kind: "web.command-execution",
        state: "empty",
        message: "No command execution yet",
        references: [],
      },
      executionActivity: { state: "idle" },
      commandPalette: {
        kind: "web.command-palette",
        state: "ready",
        message: "No commands available",
        rows: [],
        diagnostics: [],
      },
      providerRunGate: {
        state: "ready",
        canRun: true,
        attentionRequired: false,
        message: "Ready",
      },
      diagnostics: [],
      actions: [],
    },
  } as unknown as Snapshot;
}

function scheduleSnapshot(): Snapshot {
  const base = baseSnapshot();
  const definition = scheduleDefinition();
  const availability = {
    kind: "assistant.schedule-availability" as const,
    state: "ready" as const,
    reason: "configured" as const,
    capabilities: {
      canList: true,
      canCreate: true,
      canEdit: true,
      canSetEnabled: true,
      canRemove: true,
    },
  };
  const schedule = {
    kind: "assistant.schedule-summary" as const,
    scheduleId: definition.scheduleId,
    title: definition.title,
    enabled: definition.enabled,
    trigger: definition.trigger,
    revision: definition.revision,
    updatedAt: definition.updatedAt,
    status: {
      kind: "assistant.schedule-status" as const,
      scheduleId: definition.scheduleId,
      definitionRevision: definition.revision,
      state: "scheduled" as const,
      nextAt: 1_700_003_600_000,
    },
  };
  return {
    ...base,
    scheduleList: {
      ok: true,
      command: "listSchedules",
      value: {
        kind: "assistant.schedule-list",
        availability,
        schedules: [schedule],
      },
      event: { sequence: 0 },
    },
    view: {
      ...base.view,
      settings: {
        ...base.view.settings,
        schedules: {
          state: "ready",
          availability,
          schedules: [schedule],
        },
      },
    },
  } as unknown as Snapshot;
}

function scheduleDefinition(): ScheduleDefinition {
  return {
    kind: "assistant.schedule-definition",
    scheduleId: "schedule_daily_review",
    title: "Daily review",
    prompt: "Summarize the latest work.",
    enabled: true,
    trigger: {
      kind: "interval",
      anchorAt: 1_700_000_000_000,
      intervalMs: 3_600_000,
    },
    sessionPolicy: { kind: "isolated" },
    modelPolicy: { kind: "active" },
    overlapPolicy: "skip_if_running",
    misfirePolicy: "skip",
    revision: 3,
    createdAt: 1_699_999_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

function extensionSnapshot(
  snapshot: Snapshot,
  override: Partial<{
    readonly state: "installed" | "disabled" | "removed";
    readonly runtimeState: "loaded" | "inactive" | "attention_required";
    readonly diagnostic: {
      readonly code: "catalog_refresh_failed";
      readonly message: string;
    };
  }> = {},
): Snapshot {
  const install = {
    pluginId: "plugin.example",
    displayName: "Example Extension",
    version: "1.0.0",
    state: override.state ?? "installed",
    runtimeState: override.runtimeState ?? "loaded",
    capabilities: ["config.read" as const],
    sourceKind: "local" as const,
    signatureStatus: "unsigned" as const,
    artifactSha256: "e".repeat(64),
    totalBytes: 1_024,
    fileCount: 3,
    commandCount: 1,
    updatedAt: 6_000,
    ...(override.diagnostic === undefined ? {} : { diagnostic: override.diagnostic }),
  };
  const value = {
    kind: "plugin.management.snapshot" as const,
    revision: `plugin-management:sha256:${"a".repeat(64)}`,
    installs: [install],
  };
  return {
    ...snapshot,
    pluginManagement: {
      ok: true,
      command: "readPluginManagement",
      value,
      event: {
        id: "surface-plugin-management-read",
        sequence: 0,
        type: "assistant.surface.command_completed",
        command: "readPluginManagement",
        at: 1,
      },
    },
    view: {
      ...snapshot.view,
      settings: {
        ...snapshot.view.settings,
        plugins: {
          state: "ready",
          revision: value.revision,
          installs: value.installs,
        },
      },
    },
  };
}

function localExtensionReview() {
  return {
    kind: "plugin.management.review-ready" as const,
    review: {
      kind: "plugin.management.local-review" as const,
      reviewId: "review_example",
      expiresAt: Date.now() + 600_000,
      pluginId: "plugin.example",
      displayName: "Example Extension",
      version: "1.0.0",
      sourceKind: "local" as const,
      signatureStatus: "unsigned" as const,
      artifactSha256: "e".repeat(64),
      totalBytes: 1_024,
      fileCount: 3,
      capabilities: ["config.read" as const],
      commands: [{ id: "plugin.example.echo", title: "Echo" }],
      dependencies: [
        {
          name: "host-api",
          distribution: "peer" as const,
          loading: "startup" as const,
          observedBytes: 0,
        },
      ],
    },
  };
}

function pluginMutationAction(
  action: "set-plugin-install-state" | "retry-plugin-refresh",
  snapshot: Snapshot,
): ActionResult {
  const value = snapshot.pluginManagement;
  if (!value.ok || value.value.kind !== "plugin.management.snapshot") {
    throw new Error("configured Plugin management snapshot is missing");
  }
  return {
    ok: true,
    action,
    output: {
      kind: "web.plugin-management-action",
      action,
      result: {
        kind: "plugin.management.applied",
        operation: action === "retry-plugin-refresh" ? "retry_refresh" : "set_state",
        snapshot: value.value,
        catalogRevision: "plugin-catalog:sha256:test",
      },
    },
    snapshot,
  };
}

function teamSnapshot(
  options: {
    readonly activeRound?: boolean;
    readonly activeAgentCount?: number;
    readonly nextCursor?: string;
    readonly mode?: "discussion" | "coordinated";
    readonly coordinatorParticipantId?: string;
    readonly secondAgent?: boolean;
  } = {},
): Snapshot {
  const base = baseSnapshot();
  const activeRound = options.activeRound ?? false;
  const activeAgentCount = options.activeAgentCount ?? (options.secondAgent ? 2 : 1);
  const conversation = {
    conversationId: "team_review",
    title: "Architecture review",
    mode: options.mode ?? "discussion",
    state: "open" as const,
    ...(options.coordinatorParticipantId === undefined
      ? {}
      : { coordinatorParticipantId: options.coordinatorParticipantId }),
    participantCount: options.secondAgent ? 3 : 2,
    activeAgentCount,
    activeRound,
    memberPreviews: [{ assistantId: "asst_reviewer", avatarId: "pearl" as const }],
    createdAt: 1,
    updatedAt: 8,
  };
  const team = {
    kind: "web.team" as const,
    state: "ready" as const,
    availability: base.team.availability,
    conversations: [conversation],
    conversationId: conversation.conversationId,
    page: {
      kind: "assistant.team-conversation-page" as const,
      work: [],
      assistants: [
        ...teamAssistants,
        { ...teamAssistants[0], id: "asst_reviewer", name: "Reviewer" },
      ],
      conversation,
      participants: [
        {
          participantId: "participant_user",
          kind: "user" as const,
          state: "active" as const,
          displayName: "You",
          createdAt: 1,
          updatedAt: 1,
        },
        {
          participantId: "participant_reviewer",
          assistant: { id: "asst_reviewer", revision: 1 },
          kind: "agent" as const,
          state: "active" as const,
          displayName: "Reviewer",
          role: "Architecture",
          createdAt: 2,
          updatedAt: 2,
        },
        ...(options.secondAgent
          ? [
              {
                participantId: "participant_specialist",
                assistant: { id: "asst_writer", revision: 1 },
                kind: "agent" as const,
                state: "active" as const,
                displayName: "Specialist",
                role: "Implementation",
                createdAt: 2,
                updatedAt: 2,
              },
            ]
          : []),
      ],
      messages: [
        {
          messageId: "team_message_user",
          authorParticipantId: "participant_user",
          roundId: "team_round",
          kind: "message" as const,
          status: "sent" as const,
          content: [
            {
              type: "text" as const,
              partId: "team_part_user",
              text: "Please review the storage boundary.",
            },
          ],
          revision: 1,
          createdAt: 3,
          updatedAt: 3,
        },
        {
          messageId: "team_message_agent",
          authorParticipantId: "participant_reviewer",
          parentMessageId: "team_message_user",
          roundId: "team_round",
          kind: "message" as const,
          status: "sent" as const,
          content: [
            {
              type: "text" as const,
              partId: "team_part_agent",
              text: "The storage boundary remains Assistant-owned.",
            },
          ],
          revision: 1,
          createdAt: 6,
          updatedAt: 6,
        },
      ],
      rounds: [
        {
          roundId: "team_round",
          sourceMessageId: "team_message_user",
          status: activeRound ? ("running" as const) : ("completed" as const),
          expected: 1,
          replied: activeRound ? 0 : 1,
          passed: 0,
          failed: 0,
          cancelled: 0,
          createdAt: 4,
          updatedAt: 7,
          ...(activeRound ? {} : { finishedAt: 7 }),
        },
      ],
      deliveries: [
        {
          deliveryId: "team_delivery",
          sourceMessageId: "team_message_user",
          roundId: "team_round",
          participantId: "participant_reviewer",
          status: activeRound ? ("responding" as const) : ("replied" as const),
          ...(activeRound ? {} : { replyMessageId: "team_message_agent", finishedAt: 6 }),
          createdAt: 4,
          updatedAt: 6,
        },
      ],
      observedAt: 8,
      ...(options.nextCursor === undefined ? {} : { nextCursor: options.nextCursor }),
    },
  };
  return {
    ...base,
    status: {
      ...base.status,
      value: {
        state: { selection: { kind: "team", conversationId: conversation.conversationId } },
      },
    },
    teamList: {
      ...base.teamList,
      value: {
        kind: "assistant.team-conversation-list",
        availability: base.team.availability,
        conversations: [conversation],
      },
    },
    team,
    view: {
      ...base.view,
      title: conversation.title,
      selection: { kind: "team", conversationId: conversation.conversationId },
      recentSessions: base.view.recentSessions.map((session) => ({ ...session, selected: false })),
      groupCount: 1,
      teamState: "ready",
      team,
    },
  } as unknown as Snapshot;
}

function commandPaletteSnapshot(): Snapshot {
  const snapshot = baseSnapshot();
  const rows: Snapshot["view"]["commandPalette"]["rows"] = [
    {
      id: "assistant.status",
      name: "status",
      title: "Show status",
      handlerRef: "wanex.assistant.backend.status",
      sourceKind: "builtin",
      sourceId: "wanex.assistant",
      trust: "trusted",
      category: "diagnostics",
      input: { mode: "none" },
    },
    {
      id: "assistant.memory.inspect",
      name: "memory",
      title: "Inspect memory",
      handlerRef: "wanex.assistant.backend.memory.inspect",
      sourceKind: "builtin",
      sourceId: "wanex.assistant",
      trust: "trusted",
      category: "memory",
      input: {
        mode: "generated",
        root: {
          kind: "object",
          path: "/",
          label: "Input",
          required: true,
          minProperties: 0,
          maxProperties: 2,
          properties: [
            {
              kind: "string",
              path: "/query",
              label: "Query",
              required: true,
              minLength: 1,
            },
            {
              kind: "integer",
              path: "/limit",
              label: "Limit",
              required: false,
              minimum: 1,
              maximum: 100,
            },
          ],
        },
      },
    },
    {
      id: "assistant.unsupported",
      name: "unsupported",
      title: "Unsupported input",
      handlerRef: "wanex.assistant.backend.unsupported",
      sourceKind: "builtin",
      sourceId: "wanex.assistant",
      trust: "trusted",
      input: {
        mode: "unsupported",
        reason: "open_object",
        message: "This command input cannot be represented safely",
      },
    },
  ];
  return {
    ...snapshot,
    view: {
      ...snapshot.view,
      commandCount: rows.length,
      commandPaletteCount: rows.length,
      commandPalette: {
        kind: "web.command-palette",
        state: "ready",
        message: `${rows.length} commands available`,
        rows,
        diagnostics: [],
      },
    },
  };
}

function commandPreviewSnapshot(
  snapshot: Snapshot,
  state: "runnable" | "rejected",
  updatedAt: number,
): Snapshot {
  const commandPreview: Snapshot["view"]["commandPreview"] =
    state === "runnable"
      ? {
          kind: "web.command-preview",
          state,
          message: "Command is runnable",
          commandId: "assistant.memory.inspect",
          commandName: "memory",
          commandTitle: "Inspect memory",
          handlerRef: "wanex.assistant.backend.memory.inspect",
          inputAccepted: true,
          updatedAt,
        }
      : {
          kind: "web.command-preview",
          state,
          message: "Input needs attention",
          commandId: "assistant.memory.inspect",
          commandName: "memory",
          commandTitle: "Inspect memory",
          handlerRef: "wanex.assistant.backend.memory.inspect",
          reason: "invalid_input",
          inputAccepted: false,
          inputValidation: {
            source: "schema",
            issues: [
              {
                path: "/query",
                keyword: "minLength",
                message: "Query is required",
              },
            ],
          },
          updatedAt,
        };
  return {
    ...snapshot,
    commandPreview,
    view: { ...snapshot.view, commandPreview },
  };
}

function commandExecutionSnapshot(
  snapshot: Snapshot,
  state: "completed" | "rejected",
  updatedAt: number,
): Snapshot {
  const commandExecution: Snapshot["view"]["commandExecution"] =
    state === "completed"
      ? {
          kind: "web.command-execution",
          state,
          message: "Command completed",
          commandId: "assistant.memory.inspect",
          handlerRef: "wanex.assistant.backend.memory.inspect",
          valueKind: "object",
          references: [],
          updatedAt,
        }
      : {
          kind: "web.command-execution",
          state,
          message: "Execution failed",
          commandId: "assistant.memory.inspect",
          handlerRef: "wanex.assistant.backend.memory.inspect",
          reason: "execution_failed",
          references: [],
          updatedAt,
        };
  return {
    ...snapshot,
    commandExecution,
    view: { ...snapshot.view, commandExecution },
  };
}

function submittedCommandExecutionSnapshot(
  snapshot: Snapshot,
  activityState: "succeeded" | "failed",
  updatedAt: number,
): Snapshot {
  const reference = { kind: "job" as const, id: "job_renderer_command" };
  const commandExecution: Snapshot["view"]["commandExecution"] = {
    kind: "web.command-execution",
    state: "submitted",
    message: "Command submitted",
    commandId: "assistant.memory.inspect",
    handlerRef: "wanex.assistant.backend.memory.inspect",
    valueKind: "plugin-action.submitted",
    references: [reference],
    updatedAt,
  };
  const executionActivity: Snapshot["view"]["executionActivity"] = {
    kind: "web.execution-activity",
    state: activityState,
    message: `Execution ${activityState}`,
    reference,
    jobKind: "plugin.action",
    schedulerState: activityState,
    attempt: 1,
    maxAttempts: 1,
    scheduledAt: 1,
    createdAt: 1,
    updatedAt,
    finishedAt: updatedAt,
    ...(activityState === "failed" ? { failureCategory: "terminal_failure" } : {}),
    refreshedAt: updatedAt,
  };
  return {
    ...snapshot,
    commandExecution,
    executionActivity,
    view: {
      ...snapshot.view,
      commandExecution,
      executionActivity,
    },
  };
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((next, fail) => {
    resolve = next;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function sessionLibrarySnapshot(): Snapshot {
  const snapshot = baseSnapshot();
  return {
    ...snapshot,
    view: {
      ...snapshot.view,
      sessionCount: 2,
      recentSessions: [
        { ...snapshot.view.recentSessions[0]!, revision: 7 },
        {
          sessionId: "session_secondary",
          label: "Provider investigation",
          kind: "chat",
          status: "active",
          revision: 3,
          createdAt: 2,
          updatedAt: 3,
          selected: false,
          archived: false,
        },
      ],
      archivedSessions: [
        {
          sessionId: "session_archived",
          label: "Release history",
          kind: "chat",
          status: "archived",
          revision: 5,
          createdAt: 1,
          updatedAt: 4,
          selected: false,
          archived: true,
        },
      ],
    },
  };
}

function renameLibrarySession(snapshot: Snapshot, sessionId: string, title: string): Snapshot {
  return {
    ...snapshot,
    view: {
      ...snapshot.view,
      recentSessions: snapshot.view.recentSessions.map((session) =>
        session.sessionId === sessionId
          ? { ...session, label: title, revision: session.revision + 1 }
          : session,
      ),
    },
  };
}

function moveLibrarySession(snapshot: Snapshot, sessionId: string, archived: boolean): Snapshot {
  const source = archived ? snapshot.view.recentSessions : snapshot.view.archivedSessions;
  const moved = source.find((session) => session.sessionId === sessionId);
  if (moved === undefined) throw new Error(`missing library session ${sessionId}`);
  const next = {
    ...moved,
    archived,
    selected: false,
    status: archived ? "archived" : "active",
    revision: moved.revision + 1,
  };
  const recentSessions = archived
    ? snapshot.view.recentSessions.filter((session) => session.sessionId !== sessionId)
    : [...snapshot.view.recentSessions, next];
  const archivedSessions = archived
    ? [...snapshot.view.archivedSessions, next]
    : snapshot.view.archivedSessions.filter((session) => session.sessionId !== sessionId);
  return {
    ...snapshot,
    view: {
      ...snapshot.view,
      sessionCount: recentSessions.length,
      recentSessions,
      archivedSessions,
    },
  };
}

function runningSnapshot(): Snapshot {
  const snapshot = baseSnapshot();
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      state: "running",
      canSubmit: false,
      canQueueFollowUp: true,
      canSteer: true,
      canCancel: true,
      operation: {
        kind: "assistant.conversation-operation",
        operationId: "operation_react",
        sessionId: "session_react",
        state: "running",
        createdAt: 1,
        updatedAt: 2,
        transcript: { rows: [], totalRows: 0, truncated: false },
        capabilities: {
          steerable: true,
          cancellable: true,
          regeneratable: false,
          terminal: false,
        },
        steering: { pending: [], truncated: false },
      },
    },
    view: {
      ...snapshot.view,
      conversationCanSubmit: false,
      conversationCanQueueFollowUp: true,
      conversationCanSteer: true,
      conversationCanCancel: true,
      conversationCanRegenerate: false,
      conversationState: "running",
    },
  };
}

function pendingFollowUpSnapshot(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      canQueueFollowUp: true,
      queuedMessages: [
        {
          kind: "assistant.conversation-queue.item",
          operationId: "operation_follow_up_react",
          sessionId: "session_react",
          state: "queued",
          text: "Check the release notes next",
          revision: 1,
          mutable: true,
          canSteer: true,
          attachmentCount: 0,
          createdAt: 3,
          updatedAt: 3,
        },
      ],
    },
  } as Snapshot;
}

function pendingSteeringSnapshot(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      operation: {
        ...snapshot.conversation.operation!,
        steering: {
          pending: [
            {
              steeringId: "steering_react",
              text: "Focus on the stable public boundary",
              textTruncated: false,
              createdAt: 3,
              updatedAt: 3,
            },
          ],
          truncated: false,
        },
      },
    },
  } as Snapshot;
}

function reasoningSnapshot(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      historyRows: snapshot.conversation.historyRows.map((row) =>
        row.id === "row_assistant"
          ? {
              ...row,
              parts: [
                {
                  key: "assistant-reasoning",
                  type: "reasoning" as const,
                  text: "Inspect the stable boundary first.",
                },
                ...row.parts,
              ],
            }
          : row,
      ),
    },
  };
}

function contentActionsSnapshot(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      historyRows: snapshot.conversation.historyRows.map((row) =>
        row.id !== "row_assistant"
          ? row
          : {
              ...row,
              parts: [
                {
                  key: "assistant-private-reasoning",
                  type: "reasoning" as const,
                  text: "private reasoning",
                },
                {
                  key: "assistant-primary-text",
                  type: "text" as const,
                  text: "## Result\n\n```ts\nconst answer = 42;\n```",
                },
                {
                  key: "assistant-private-tool",
                  type: "tool" as const,
                  name: "workspace.private",
                  state: "succeeded" as const,
                },
                {
                  key: "assistant-private-resource",
                  type: "resource" as const,
                  resourceId: "resource_private",
                  sha256: "f".repeat(64),
                  sizeBytes: 32,
                  kind: "artifact" as const,
                  mediaType: "application/json",
                },
                {
                  key: "assistant-secondary-text",
                  type: "text" as const,
                  text: "Final **note**.",
                },
              ],
            },
      ),
    },
  };
}

function toolActivitySnapshot(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      historyRows: snapshot.conversation.historyRows.map((row) =>
        row.id !== "row_assistant"
          ? row
          : {
              ...row,
              parts: [
                {
                  key: "tool-read",
                  type: "tool" as const,
                  name: "workspace.read",
                  state: "succeeded" as const,
                },
                {
                  key: "tool-search",
                  type: "tool" as const,
                  name: "workspace.search",
                  state: "succeeded" as const,
                },
                {
                  key: "tool-separator-one",
                  type: "text" as const,
                  text: "The first inspection finished.",
                },
                {
                  key: "tool-pending",
                  type: "tool" as const,
                  name: "workspace.pending",
                  state: "running" as const,
                },
                {
                  key: "tool-failed",
                  type: "tool" as const,
                  name: "workspace.write",
                  state: "failed" as const,
                },
                {
                  key: "tool-separator-two",
                  type: "text" as const,
                  text: "A final independent step follows.",
                },
                {
                  key: "tool-finalize",
                  type: "tool" as const,
                  name: "workspace.finalize",
                  state: "succeeded" as const,
                  presentation: {
                    summary: "Workspace updated",
                    details: [{ label: "Files", value: "2 changed" }],
                  },
                },
              ],
            },
      ),
    },
  };
}

function truthfulToolStateSnapshot(snapshot: Snapshot): Snapshot {
  const states = [
    ["workspace.waiting", "waiting"],
    ["workspace.cancelled", "cancelled"],
    ["workspace.recovery", "needs_attention"],
  ] as const;
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      historyRows: snapshot.conversation.historyRows.map((row) =>
        row.id !== "row_assistant"
          ? row
          : {
              ...row,
              parts: states.flatMap(([name, state], index) => [
                {
                  key: `tool-state-${index}`,
                  type: "tool" as const,
                  name,
                  state,
                },
                ...(index === states.length - 1
                  ? []
                  : [
                      {
                        key: `tool-state-separator-${index}`,
                        type: "text" as const,
                        text: "Next tool state.",
                      },
                    ]),
              ]),
            },
      ),
    },
  };
}

function approvalSnapshot(
  snapshot: Snapshot,
  approvalIds: readonly string[] = ["approval_react", "approval_react_2"],
): Snapshot {
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      operation: {
        ...snapshot.conversation.operation!,
        approvals: {
          truncated: false,
          items: approvalIds.map((approvalId, index) => ({
            approvalId,
            approvalRevision: index === 0 && approvalId === "approval_react" ? 4 : 5,
            tool: {
              name: index === 0 ? "workspace.apply" : "workspace.write",
              title: index === 0 ? "Apply workspace change" : "Write workspace file",
              risk: "mutating" as const,
              idempotent: false,
            },
            presentation: {
              summary: index === 0 ? "Update two reviewed files" : "Write one reviewed file",
              summaryTruncated: false,
              details: [
                {
                  label: "Files",
                  labelTruncated: false,
                  value: index === 0 ? "src/app.ts\nsrc/app.test.ts" : "src/README.md",
                  valueTruncated: false,
                },
              ],
              detailsTruncated: false,
            },
            attemptCount: 1,
            createdAt: 3,
            updatedAt: 3,
            availableDecisions: ["approve_once", "deny"] as const,
          })),
        },
      },
    },
  } as Snapshot;
}

function attachmentUploadResult(
  snapshot: Snapshot,
): Awaited<ReturnType<NonNullable<Client["uploadAttachment"]>>> {
  return {
    kind: "web.attachment-uploaded",
    attachment: snapshot.view.conversationAttachments[0]!,
    attachments: {
      kind: "assistant.conversation-attachments",
      draftKey: snapshot.conversation.sessionId ?? "new",
      ...(snapshot.conversation.sessionId === undefined
        ? {}
        : { sessionId: snapshot.conversation.sessionId }),
      attachments: snapshot.view.conversationAttachments,
    },
    snapshot,
  };
}

function attachmentSnapshot(snapshot: Snapshot): Snapshot {
  const attachment = {
    kind: "assistant.attachment" as const,
    resourceId: "resource_react",
    resourceKind: "image" as const,
    previewKind: "image" as const,
    state: "available" as const,
    sizeBytes: 3,
    sha256: "a".repeat(64),
    label: "diagram.png",
    mediaType: "image/png",
    addedAt: 3,
  };
  return {
    ...snapshot,
    view: {
      ...snapshot.view,
      conversationAttachments: [attachment],
    },
  };
}

function generatedResourceSnapshot(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      historyRows: snapshot.conversation.historyRows.map((row) =>
        row.id !== "row_assistant"
          ? row
          : {
              ...row,
              parts: [
                ...row.parts,
                {
                  key: "generated-resource",
                  type: "resource" as const,
                  resourceId: "generated_resource_react",
                  sha256: "b".repeat(64),
                  sizeBytes: 4,
                  kind: "image" as const,
                  mediaType: "image/png",
                  origin: "model_output" as const,
                },
              ],
            },
      ),
    },
  };
}

function nonImageResourceSnapshot(snapshot: Snapshot): Snapshot {
  const resources = [
    ["file", "application/octet-stream"],
    ["video", "video/mp4"],
    ["audio", "audio/mpeg"],
    ["document", "application/pdf"],
    ["artifact", "application/json"],
    ["log", "text/plain"],
    ["patch", "text/x-diff"],
    ["url", "text/uri-list"],
  ] as const;
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      historyRows: snapshot.conversation.historyRows.map((row) =>
        row.id !== "row_assistant"
          ? row
          : {
              ...row,
              parts: [
                ...row.parts,
                ...resources.map(([kind, mediaType]) => ({
                  key: `non-image-resource-${kind}`,
                  type: "resource" as const,
                  resourceId: `resource_${kind}`,
                  sha256: "c".repeat(64),
                  sizeBytes: 2_048,
                  kind,
                  mediaType,
                })),
              ],
            },
      ),
    },
  };
}

function mediaDelivery(
  request: {
    readonly resourceId: string;
    readonly sha256: string;
    readonly purpose: "preview" | "media";
    readonly sessionId?: string;
  },
  options: {
    readonly url: string;
    readonly resourceKind: "audio" | "video";
    readonly mediaType: string;
    readonly expiresAt: number;
  },
): PreparedResourceDelivery {
  return {
    kind: "web.resource-delivery",
    url: options.url,
    resourceId: request.resourceId,
    sha256: request.sha256,
    resourceKind: options.resourceKind,
    mediaType: options.mediaType,
    sizeBytes: 2_048,
    purpose: request.purpose,
    ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
    expiresAt: options.expiresAt,
  };
}

function capabilitySnapshot(snapshot: Snapshot): Snapshot {
  const request = {
    kind: "assistant.capability-request",
    operation: "image.generate",
    requirements: [
      {
        requirement: { kind: "model-operation", operation: "image.generate" },
        status: "unconfigured",
        reason: "No image generation endpoint is configured",
      },
    ],
    setupRequired: true,
  };
  const rows = snapshot.conversation.historyRows.map((row) =>
    row.id === "row_assistant" ? { ...row, capabilityRequests: [request] } : row,
  );
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      historyRows: rows,
      operation: {
        kind: "assistant.conversation-operation",
        operationId: "operation_react",
        sessionId: "session_react",
        state: "succeeded",
        createdAt: 1,
        updatedAt: 2,
        transcript: {
          rows: [
            {
              key: "row_assistant",
              kind: "message",
              role: "assistant",
              status: "completed",
              parts: [],
              capabilityRequests: [request],
              createdAt: 2,
              updatedAt: 2,
            },
          ],
          totalRows: 1,
          truncated: false,
        },
        capabilities: {
          steerable: false,
          cancellable: false,
          regeneratable: true,
          terminal: true,
        },
        steering: { pending: [], truncated: false },
      },
    },
  } as unknown as Snapshot;
}

function recoverySnapshot(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      state: "recovery_required",
      canSubmit: false,
      canRegenerate: false,
      operation: {
        kind: "assistant.conversation-operation",
        operationId: "operation_react",
        sessionId: "session_react",
        state: "recovery_required",
        createdAt: 1,
        updatedAt: 2,
        transcript: { rows: [], totalRows: 0, truncated: false },
        capabilities: {
          steerable: false,
          cancellable: false,
          regeneratable: false,
          terminal: false,
        },
        steering: { pending: [], truncated: false },
        recovery: {
          truncated: false,
          items: [
            {
              recoveryId: "recovery_react",
              recoveryRevision: 2,
              tool: {
                name: "workspace.apply",
                title: "Apply workspace change",
                risk: "mutating",
                idempotent: false,
              },
              evidence: {
                message: "Tool process exited before a durable result was recorded",
                messageTruncated: false,
              },
              attemptCount: 1,
              attempts: [
                {
                  attemptNumber: 1,
                  state: "recovery_required",
                  startedAt: 1,
                  updatedAt: 2,
                },
              ],
              attemptsTruncated: false,
              availableDecisions: ["confirm_succeeded", "confirm_failed", "abandon_turn"],
            },
          ],
        },
      },
    },
  } as unknown as Snapshot;
}

function streamingSnapshot(
  snapshot: Snapshot,
  transientAssistantText: string,
  generatedAt: number,
): Snapshot {
  return {
    ...snapshot,
    generatedAt,
    conversation: {
      ...snapshot.conversation,
      state: "running",
      transientAssistant: stream(transientAssistantText, "text", generatedAt),
    },
    view: {
      ...snapshot.view,
      conversationState: "running",
    },
  };
}

function installScrollGeometry(
  element: HTMLDivElement,
  initial: {
    readonly clientHeight: number;
    readonly scrollHeight: number;
    readonly scrollTop: number;
  },
): {
  readonly scrollTop: () => number;
  readonly setScrollHeight: (height: number) => void;
} {
  let scrollHeight = initial.scrollHeight;
  let scrollTop = initial.scrollTop;
  Object.defineProperties(element, {
    clientHeight: {
      configurable: true,
      get: () => initial.clientHeight,
    },
    scrollHeight: {
      configurable: true,
      get: () => scrollHeight,
    },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.max(0, Math.min(value, Math.max(0, scrollHeight - initial.clientHeight)));
      },
    },
  });
  return {
    scrollTop: () => scrollTop,
    setScrollHeight: (height) => {
      scrollHeight = height;
    },
  };
}

async function setTextarea(textarea: HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submitComposer(): Promise<void> {
  const form = requiredElement<HTMLFormElement>("[data-ui-composer]");
  await act(async () => {
    form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  });
}

async function submitForm(form: HTMLFormElement): Promise<void> {
  await act(async () => {
    form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  });
}

async function setInput(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function requiredButton(text: string): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll("button")).find(
    (candidate) =>
      candidate.textContent?.includes(text) || candidate.getAttribute("aria-label")?.includes(text),
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`button ${text} was not rendered`);
  }
  return button;
}

function installClipboard(writeText?: (text: string) => Promise<void>): void {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const navigatorWithClipboard = new Proxy(globalThis.navigator, {
    get: (target, key) => key === "clipboard" ? (writeText === undefined ? undefined : { writeText }) : Reflect.get(target, key, target),
  });
  vi.stubGlobal("navigator", navigatorWithClipboard);
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function requiredGroupNameInput(): HTMLInputElement {
  const label = [
    ...document.querySelectorAll<HTMLLabelElement>("[data-ui-team-create-dialog] label"),
  ].find((candidate) => candidate.textContent?.trim() === "Group name");
  const input = label?.querySelector("input");
  if (input === undefined || input === null)
    throw new Error("missing input with the associated Group name label");
  return input;
}

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector(selector);
  if (element === null) throw new Error(`missing element ${selector}`);
  return element as T;
}

function surfaceDeltaStreamEvent(sequence: number, text: string): unknown {
  return {
    kind: "assistant.surface-stream.event",
    streamId: "react_stream",
    event: {
      id: `surface_delta_${sequence}`,
      sequence,
      type: "assistant.surface.conversation.assistant-part-delta",
      command: "submitConversationOperation",
      at: sequence,
      conversation: {
        kind: "assistant.conversation.assistant-part-delta",
        sequence,
        at: sequence,
        operationId: "operation_react",
        sessionId: "session_react",
        partId: "part_react",
        attemptId: "attempt_react",
        invocationId: "invocation_react",
        partType: "text",
        text,
        truncated: false,
      },
    },
  };
}

function surfaceInvalidationStreamEvent(sequence: number): unknown {
  return {
    kind: "assistant.surface-stream.event",
    streamId: "react_stream",
    event: {
      id: `surface_invalidation_${sequence}`,
      sequence,
      type: "assistant.surface.conversation.operation-invalidated",
      command: "submitConversationOperation",
      at: sequence,
      conversation: {
        kind: "assistant.conversation.operation-invalidated",
        sequence,
        at: sequence,
        operationId: "operation_external",
        sessionId: "session_external",
        cause: "execution_settled",
      },
    },
  };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  if (predicate()) return;
  throw new Error("condition was not reached");
}

function proposalSnapshot(snapshot: Snapshot): Snapshot {
  const rows = snapshot.conversation.historyRows;
  const last = rows.at(-1)!;
  return {
    ...snapshot,
    conversation: {
      ...snapshot.conversation,
      historyRows: [
        ...rows.slice(0, -1),
        {
          ...last,
          workspaceChanges: [
            {
              kind: "assistant.workspace-change",
              changeRef: "change_ref_1",
              changeKind: "proposal",
              folder: "web-app",
              title: "Fix email validation",
              status: "proposed",
              available: true,
              actions: ["approve", "reject"],
              totalFileCount: 1,
              files: [{ path: "src/schema.ts", kind: "update" }],
            },
          ],
        },
      ],
    },
  } as Snapshot;
}

describe("Workspace change review", () => {
  it("reviews a proposal as a diff, approves it with exact identity, and shows conflicts without paths outside the folder", async () => {
    const base = proposalSnapshot(baseSnapshot());
    const actions: Action[] = [];
    await mount(
      createClient(base, async (action) => {
        actions.push(action);
        if (action.type === "read-workspace-change") {
          return {
            ok: true,
            action: action.type,
            snapshot: base,
            output: {
              kind: "web.workspace-change-action",
              action: action.type,
              result: {
                kind: "assistant.workspace-change",
                changeRef: "change_ref_1",
                changeKind: "proposal",
                folder: "web-app",
                title: "Fix email validation",
                status: "proposed",
                available: true,
                actions: ["approve", "reject"],
                totalFileCount: 1,
                files: [
                  {
                    path: "src/schema.ts",
                    kind: "update",
                    before: { text: "const a = 1;\nemail: z.string()\n", truncated: false },
                    after: { text: "const a = 1;\nemail: z.string().email()\n", truncated: false },
                  },
                ],
              },
            },
          } as ActionResult;
        }
        return {
          ok: true,
          action: action.type,
          snapshot: base,
          output: {
            kind: "web.workspace-change-action",
            action: action.type,
            result: {
              kind: "assistant.workspace-change",
              changeRef: "change_ref_1",
              changeKind: "proposal",
              folder: "web-app",
              title: "Fix email validation",
              status: "approved",
              available: true,
              actions: ["apply"],
              totalFileCount: 1,
              files: [{ path: "src/schema.ts", kind: "update" }],
            },
          },
        } as ActionResult;
      }),
    );

    const card = requiredElement<HTMLElement>('[data-ui-workspace-change="proposal"]');
    expect(card.textContent).toContain("Fix email validation");
    expect(card.textContent).toContain("Awaiting review");
    expect(card.textContent).toContain("web-app · Modified");
    expect(card.textContent).toContain("src/schema.ts");
    expect(card.querySelector("[data-ui-diff-file]")).toBeNull();

    await act(async () => requiredButton("Review changes").click());
    const diff = requiredElement<HTMLElement>('[data-ui-diff-file="src/schema.ts"]');
    expect(diff.querySelectorAll('[role="row"]').length).toBeGreaterThan(1);
    expect(diff.textContent).toContain("email: z.string().email()");

    await act(async () => requiredButton("Approve").click());
    expect(actions.map((action) => action.type)).toEqual([
      "read-workspace-change",
      "decide-workspace-change",
    ]);
    expect(actions[1]).toMatchObject({
      input: { sessionId: "session_react", changeRef: "change_ref_1", decision: "approve" },
    });
    expect(card.textContent).toContain("Approved");
    expect(card.textContent).toContain("Apply changes");
    expect(card.textContent).not.toContain("Approve ");
  });

  it("reports a conflict and keeps the change available for another decision", async () => {
    const base = proposalSnapshot(baseSnapshot());
    const row = base.conversation.historyRows.at(-1)!;
    const applying: Snapshot = {
      ...base,
      conversation: {
        ...base.conversation,
        historyRows: [
          ...base.conversation.historyRows.slice(0, -1),
          {
            ...row,
            workspaceChanges: [
              { ...row.workspaceChanges![0]!, status: "approved", actions: ["apply"] },
            ],
          },
        ],
      },
    } as Snapshot;
    await mount(
      createClient(
        applying,
        async (action) =>
          ({
            ok: true,
            action: action.type,
            snapshot: applying,
            output: {
              kind: "web.workspace-change-action",
              action: action.type,
              result: {
                kind: "assistant.workspace-change-mutation",
                outcome: "conflicted",
                change: {
                  ...applying.conversation.historyRows.at(-1)!.workspaceChanges![0]!,
                  status: "conflicted",
                  actions: ["reapply"],
                },
                conflicts: [{ path: "src/schema.ts", reason: "target_changed" }],
                totalConflictCount: 1,
              },
            },
          }) as ActionResult,
      ),
    );

    await act(async () => requiredButton("Apply changes").click());
    const alert = requiredElement<HTMLElement>("[data-ui-workspace-conflicts]");
    expect(alert.textContent).toContain("src/schema.ts");
    expect(alert.textContent).toContain("The file has changed");
    expect(
      requiredElement<HTMLElement>('[data-ui-workspace-change="proposal"]').textContent,
    ).toContain("Conflict");
    expect(requiredButton("Reapply").disabled).toBe(false);
  });
});

async function predictionFixture(
  options: {
    historical?: boolean;
    disabled?: boolean;
    newConversation?: boolean;
    assistants?: boolean;
    reply?: () => Promise<import("@wanex/assistant/surface").ComposerPredictionResult>;
  } = {},
) {
  const base = baseSnapshot();
  let current: Snapshot = {
    ...base,
    ...(options.assistants ? { home: {
      ...base.home,
      value: { conversationAssistant: { assistant: null } },
    } as Snapshot["home"], modelEndpoints: {
      ok: true, command: "listModelEndpoints", value: { endpoints: [] },
      event: { id: "models", sequence: 0, command: "listModelEndpoints", type: "assistant.surface.command_completed", at: 0 },
    } } : {}),
    settings: {
      ...base.settings,
      value: {
        renderer: {
          preferences: {
            theme: "system",
            density: "comfortable",
            composerPredictions: !options.disabled,
          },
        },
      },
    } as Snapshot["settings"],
    conversation: { ...base.conversation, state: options.historical ? "succeeded" : "running" },
  };
  if (options.newConversation) {
    const { sessionId: _session, operationId: _operation, ...conversation } = current.conversation;
    current = {
      ...current,
      view: { ...current.view, selection: undefined },
      conversation: { ...conversation, state: "idle" },
    };
  }
  const listeners = new Set<(event: ClientEvent) => void>();
  const request = vi.fn(
    options.reply ??
      (async () => ({
        kind: "assistant.composer-prediction" as const,
        operationId: "operation_react",
        text: "把方案整理成实施步骤",
      })),
  );
  const cancel = vi.fn(async () => {});
  const dispatch = vi.fn(async (action: Action) => {
    if (action.type === "submit-conversation" && options.newConversation)
      current = {
        ...current,
        view: { ...current.view, selection: base.view.selection },
        conversation: { ...base.conversation, state: "succeeded" },
      };
    return {
      ok: true as const, action: action.type, snapshot: current,
      ...(action.type === "list-assistants" ? { output: {
        kind: "web.assistant-library" as const,
        result: { kind: "assistant.library" as const, available: true as const, assistants: [{
          id: "asst_reviewer", revision: 1, updatedAt: 1, archived: false,
          name: "Reviewer", description: "", identity: "", workingRules: "", access: "read_only" as const,
        }] },
      } } : {}),
    };
  });
  const client: Client = {
    readSnapshot: async () => current,
    dispatchAction: dispatch,
    composerPredictions: { request, cancel },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  await mount(client, current);
  return {
    request,
    cancel,
    dispatch,
    async choose(id: string) {
      const selector = requiredElement<HTMLButtonElement>("[data-ui-assistant-selector]");
      await act(async () => selector.click());
      await waitFor(() => document.querySelector(`[data-ui-assistant-option="${id}"]`) !== null);
      await act(async () => requiredElement<HTMLElement>(`[data-ui-assistant-option="${id}"]`).click());
      expect(selector.textContent).toContain(id === "default" ? "General" : "Reviewer");
    },
    async complete() {
      current = { ...current, conversation: { ...current.conversation, state: "succeeded" } };
      await act(async () => {
        for (const listener of listeners) listener({ kind: "snapshot-invalidated" });
      });
      await act(async () => new Promise((resolve) => setTimeout(resolve, 500)));
    },
  };
}

it("replaces the composer with a pending question and restores the ordinary draft after answering", async () => {
  const base = completedSnapshot();
  const sessionId = base.conversation.sessionId!;
  const drafts = new Map([[sessionId, { text: "Keep my ordinary message" }]]);
  const snapshot: Snapshot = { ...base, conversation: { ...base.conversation, state: "waiting", canSubmit: false, canCancel: true,
    operation: { ...base.conversation.operation!, state: "waiting", userInputs: [{requestId:"question-card",state:"pending",questions:[{id:"scope",question:"Choose a scope",options:[{id:"one",label:"Current page"}]}]}] } } };
  const client = createClient(snapshot, async action => ({ok:true,action:action.type,snapshot:{...base,conversation:{...base.conversation,operation:{...base.conversation.operation!,userInputs:[{requestId:"question-card",state:"answered",questions:[],response:{status:"answered",answers:[{questionId:"scope",optionId:"one"}]}}]}}}}));
  await mount(client,snapshot,undefined,undefined,{drafts});
  expect(document.querySelector("[data-ui-composer-surface]")?.hasAttribute("hidden")).toBe(true);
  expect(document.querySelector("[data-ui-user-input]")?.textContent).toContain("Choose a scope");
  await act(async () => (document.querySelector('[data-ui-user-input] input[type="radio"]') as HTMLInputElement).click());
  await act(async () => (document.querySelector('[data-ui-user-input] button[type="submit"]') as HTMLButtonElement).click());
  await waitFor(() => document.querySelector("[data-ui-user-input]") === null);
  expect(document.querySelector("[data-ui-composer-surface]")?.hasAttribute("hidden")).toBe(false);
  expect((document.querySelector("[data-ui-composer] textarea") as HTMLTextAreaElement).value).toBe("Keep my ordinary message");
});

it("opens unified navigation with the displayed shortcut without consuming IME or dialog input", async () => {
  const snapshot = sessionLibrarySnapshot();
  const actions: Action[] = [];
  await mount(createClient(snapshot, async action => { actions.push(action); return { ok: true, action: action.type, snapshot }; }), snapshot);
  const composer = requiredElement<HTMLTextAreaElement>('[data-ui-composer] textarea');
  const modifier = /Mac|iPhone|iPad/u.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  composer.focus();
  await act(async () => composer.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ...modifier, isComposing: true, bubbles: true })));
  expect(document.querySelector('[data-ui-command-palette]')).toBeNull();
  await act(async () => composer.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ...modifier, bubbles: true, cancelable: true })));
  const search = requiredElement<HTMLInputElement>('[data-ui-command-search]');
  await setInput(search, "Architecture");
  await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })));
  expect(actions).toEqual([]);
  await act(async () => requiredButton("Close commands").click());
  await openSettings("general");
  const settingsControl = requiredElement<HTMLButtonElement>('[data-ui-settings-nav="general"]');
  await act(async () => settingsControl.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ...modifier, bubbles: true, cancelable: true })));
  expect(actions).toEqual([]);
  expect(document.querySelector('[data-ui-command-palette]')).toBeNull();
});

it("keeps one docked side query and its draft when closed and reopened", async () => {
  const base = completedSnapshot();
  const snapshot = { ...base, view: { ...base.view, sideQueryCanStart: true } };
  await mount(createClient(snapshot), snapshot);
  await chooseFromAddMenu("Temporary question");
  expect(document.querySelectorAll('[data-ui-side-query-form]')).toHaveLength(1);
  await setTextarea(requiredElement('[data-ui-side-query-form] textarea'), "Retain question");
  await act(async () => requiredElement<HTMLTextAreaElement>('[data-ui-side-query-form] textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  expect(document.querySelectorAll('[data-ui-side-query-form]')).toHaveLength(0);
  await chooseFromAddMenu("Temporary question");
  expect(document.querySelectorAll('[data-ui-side-query-form]')).toHaveLength(1);
  expect(requiredElement<HTMLTextAreaElement>('[data-ui-side-query-form] textarea').value).toBe("Retain question");
});


it("labels historical replies with their own model instead of the currently selected endpoint", async () => {
  const source = completedSnapshot();
  const user = source.conversation.historyRows.find(row => row.role === "user")!;
  const assistant = source.conversation.historyRows.find(row => row.role === "assistant")!;
  const oldProcess = { key: "old-turn", state: "succeeded", createdAt: 1, finishedAt: 2, modelId: "actual-old-model" };
  const newProcess = { key: "new-turn", state: "succeeded", createdAt: 1000, finishedAt: 24000, modelId: "actual-new-model" };
  const snapshot: Snapshot = { ...source, conversation: { ...source.conversation,
    historyRows: [{ ...user, id: "old-question" }, { ...assistant, id: "old-reply", process: oldProcess }, { ...user, id: "new-question" }, { ...assistant, process: newProcess }],
    operation: { ...source.conversation.operation!, transcript: { ...source.conversation.operation!.transcript,
      rows: source.conversation.operation!.transcript.rows.map(row => ({ ...row, process: newProcess })),
    } },
  } };
  await mount(createClient(snapshot), snapshot);
  expect([...document.querySelectorAll("[data-ui-response-model]")].map(node => node.textContent)).toEqual(["actual-old-model", "actual-new-model"]);
  expect(document.querySelector('[data-ui-role="user"] [data-ui-response-model]')).toBeNull();
});


it("closes only the nested coordinator selector on Escape", async () => {
  const snapshot = teamSnapshot();
  await mount(createClient(snapshot), snapshot);
  await act(async () => requiredButton("New group").click());
  await waitFor(() => document.querySelectorAll('[data-ui-team-create-dialog] input[type="checkbox"]').length === 2);
  await act(async () => { for (const item of document.querySelectorAll<HTMLInputElement>('[data-ui-team-create-dialog] input[type="checkbox"]')) item.click(); });
  const group = requiredElement('[data-ui-team-create-dialog]');
  await act(async () => group.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await waitFor(() => group.querySelector('[data-ui-select-option]') !== null);
  await act(async () => group.querySelector('[data-ui-select-option]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  expect(document.querySelector('[data-ui-team-create-dialog]')).toBe(group);
});
