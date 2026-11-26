// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Client } from "../src/client/contracts.js";
import type { ConversationHistoryRow, ConversationViewModel, Snapshot } from "../src/application/model.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { CommandPalette } from "../src/ui/commands/palette.js";
import { applyAtFileMention, atFileToken, ComposerFileMentionList } from "../src/ui/composer/file-mentions.js";
import { ApprovalPanel } from "../src/ui/conversation/approval.js";
import { ChildTasks } from "../src/ui/conversation/child-tasks.js";
import { codeBlockFilename, formatConversationMarkdown } from "../src/ui/conversation/export-markdown.js";
import { MarkdownCodeBlock } from "../src/ui/conversation/markdown-code.js";
import { FileDiffView } from "../src/ui/conversation/file-diff.js";
import { findConversationMatches } from "../src/ui/conversation/find-bar.js";
import { ForkConversationDialog } from "../src/ui/conversation/fork-dialog.js";
import { BranchLinksPill, ForkOriginDivider } from "../src/ui/conversation/fork-lineage.js";
import { buildSplitDiffRows, collapseDiffRows, lineDiffFull } from "../src/ui/conversation/line-diff.js";
import { MessageActions } from "../src/ui/conversation/message-actions.js";
import { ProviderOnboardingCard } from "../src/ui/conversation/onboarding.js";
import { QuestionEditor } from "../src/ui/conversation/question-editor.js";
import { formatQuoteBlock } from "../src/ui/conversation/quote-selection.js";
import { ConversationTimeline } from "../src/ui/conversation/timeline.js";
import { GoalJourney } from "../src/ui/conversation-actions/goal.js";
import { useNavigationShortcuts } from "../src/ui/navigation/shortcuts.js";
import { captureReturnFocus, resolveReturnFocus } from "../src/ui/shared/active-layer.js";
import { ShortcutsDialog } from "../src/ui/navigation/shortcuts-dialog.js";
import {
  createSessionHistory,
  recordSelectionHistory,
  stepSessionHistoryBack,
  stepSessionHistoryForward,
} from "../src/ui/navigation/session-history.js";
import { SessionRow } from "../src/ui/navigation/session-row.js";
import { StatusToast } from "../src/ui/primitives/toast.js";
import { chooseOption } from "./support/select.js";
import { canReadText } from "../src/ui/resources/text.js";
import { ArchivedSection } from "../src/ui/settings/archived.js";
import { AppearanceSection } from "../src/ui/settings/appearance.js";
import { ModelSettingsDialog } from "../src/ui/settings/model-dialogs.js";
import { ModelsSection } from "../src/ui/settings/models.js";
import { SkillsSection } from "../src/ui/settings/skills.js";
import { stripSkillFrontmatter } from "../src/ui/settings/use-skills.js";
import { UsageSection } from "../src/ui/settings/usage.js";
import { estimateModelCostUsd, estimateSummaryCost, evaluateMonthlyBudget, formatUsageSummaryCsv } from "../src/ui/settings/usage-pricing.js";
import { WorkspacePanel } from "../src/ui/workbench/panel.js";
import { WorkbenchFileContext } from "../src/ui/workbench/open-file-context.js";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Phase 2028 P0 fixes", () => {
  it("triggers Cmd/Ctrl+K and Cmd/Ctrl+N when focus rests on document.body", async () => {
    const openSearch = vi.fn();
    const startNew = vi.fn();
    function Harness() {
      const ref = useRef<HTMLElement>(null);
      useNavigationShortcuts({ navigationRef: ref, inactive: false, openSearch, startNew });
      return (
        <main data-ui-assistant-shell>
          <aside ref={ref} />
        </main>
      );
    }
    await act(async () => root.render(<Harness />));
    const isMac = /Mac|iPhone|iPad/u.test(window.navigator.platform);
    const mod = isMac ? { metaKey: true, ctrlKey: false } : { metaKey: false, ctrlKey: true };
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, ...mod }));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, ...mod }));
    expect(openSearch).toHaveBeenCalledTimes(1);
    expect(startNew).toHaveBeenCalledTimes(1);
  });

  it("ignores keep-mounted hidden/closed popups and closed narrow panels while still blocking open dialogs/settings", async () => {
    const openSearch = vi.fn();
    const startNew = vi.fn();
    const toggleWorkbench = vi.fn();
    function Harness({
      dialogOpen = false,
      settingsOpen = false,
      drawerOpen = false,
    }: {
      readonly dialogOpen?: boolean;
      readonly settingsOpen?: boolean;
      readonly drawerOpen?: boolean;
    }) {
      const ref = useRef<HTMLElement>(null);
      useNavigationShortcuts({
        navigationRef: ref,
        inactive: false,
        openSearch,
        startNew,
        toggleWorkbench,
      });
      return (
        <div data-ui-outer-wrapper>
          <main data-ui-assistant-shell>
            <aside
              ref={ref}
              data-ui-session-drawer
              role={drawerOpen ? "dialog" : undefined}
              aria-modal={drawerOpen ? "true" : undefined}
            >
              <button type="button" data-ui-drawer-btn>
                Drawer item
              </button>
            </aside>
            <aside hidden inert role="dialog" data-ui-workbench>
              Closed narrow workbench
            </aside>
            <div hidden>
              <div role="dialog" data-closed="" data-ui-composer-model-popup>
                Closed keep-mounted model picker
              </div>
            </div>
            {dialogOpen ? (
              <div role="dialog" data-ui-real-modal>
                Open modal
              </div>
            ) : null}
            {settingsOpen ? <section data-ui-settings-panel>Settings</section> : null}
          </main>
        </div>
      );
    }

    const isMac = /Mac|iPhone|iPad/u.test(window.navigator.platform);
    const mod = isMac ? { metaKey: true, ctrlKey: false } : { metaKey: false, ctrlKey: true };

    await act(async () => root.render(<Harness />));
    // Focus on document.body, document, and outer wrapper should all invoke Cmd/Ctrl+K
    // even when closed keep-mounted popups and hidden narrow workbench dialogs exist in DOM.
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, ...mod }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, ...mod }));
    host
      .querySelector("[data-ui-outer-wrapper]")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, ...mod }));
    expect(openSearch).toHaveBeenCalledTimes(3);

    // Open mobile sidebar drawer still allows Cmd/Ctrl+K and Cmd/Ctrl+N (shown inside drawer),
    // while keeping conversation/workbench shortcuts blocked behind the drawer.
    await act(async () => root.render(<Harness drawerOpen />));
    const drawerBtn = host.querySelector<HTMLButtonElement>("[data-ui-drawer-btn]")!;
    drawerBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, ...mod }));
    drawerBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, ...mod }));
    drawerBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, ...mod }));
    expect(openSearch).toHaveBeenCalledTimes(4);
    expect(startNew).toHaveBeenCalledTimes(1);
    expect(toggleWorkbench).not.toHaveBeenCalled();

    // Real open modal dialog must still block shortcuts from document.body.
    await act(async () => root.render(<Harness dialogOpen />));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, ...mod }));
    expect(openSearch).toHaveBeenCalledTimes(4);

    // Open settings panel must still block shortcuts from document.body.
    await act(async () => root.render(<Harness settingsOpen />));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, ...mod }));
    expect(openSearch).toHaveBeenCalledTimes(4);
  });

  it("never captures or returns document roots or pointer-clicked passive scroll surfaces for dialog return focus", () => {
    // Document body / html must never be returned to Base UI finalFocus
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(captureReturnFocus()).toBeNull();
    expect(resolveReturnFocus(document.body)).toBe(false);
    expect(resolveReturnFocus(document.documentElement)).toBe(false);
    expect(resolveReturnFocus(null)).toBe(false);

    // Real interactive button is captured and resolved when enabled/visible
    const btn = document.createElement("button");
    host.append(btn);
    btn.focus();
    expect(captureReturnFocus()).toBe(btn);
    expect(resolveReturnFocus(btn)).toBe(btn);
    btn.disabled = true;
    expect(resolveReturnFocus(btn)).toBe(false);
    btn.disabled = false;
    btn.hidden = true;
    expect(resolveReturnFocus(btn)).toBe(false);
    btn.hidden = false;
    btn.remove();
    expect(resolveReturnFocus(btn)).toBe(false);

    // Passive reading timeline focused without :focus-visible (pointer click) is skipped,
    // while keyboard-focused (:focus-visible) timeline IS preserved.
    const timeline = document.createElement("div");
    timeline.tabIndex = 0;
    timeline.setAttribute("data-ui-conversation-timeline", "");
    host.append(timeline);
    timeline.focus();
    const originalMatches = timeline.matches.bind(timeline);
    let focusVisible = false;
    vi.spyOn(timeline, "matches").mockImplementation((selector: string) =>
      selector === ":focus-visible" ? focusVisible : originalMatches(selector),
    );
    expect(captureReturnFocus()).toBeNull();
    focusVisible = true;
    expect(captureReturnFocus()).toBe(timeline);
    expect(resolveReturnFocus(timeline)).toBe(timeline);
  });

  it("assigns the scheduled state slot to scheduled sessions without a live marker", async () => {
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ul>
            <SessionRow
              session={{
                kind: "agent",
                status: "active",
                createdAt: Date.now(),
                sessionId: "ses_schedule_daily",
                label: "Daily brief",
                revision: 1,
                updatedAt: Date.now(),
                selected: false,
                archived: false,
                pinned: false,
              }}
              menuOpen={false}
              editing={false}
              setMenuOpen={vi.fn()}
              pendingActionTypes={new Set()}
              dispatch={vi.fn(async () => true)}
              onSelect={vi.fn()}
            />
          </ul>
        </AppLanguageProvider>,
      ),
    );
    const stateSlot = host.querySelector('[data-ui-session-select="ses_schedule_daily"] > [data-ui-session-state]');
    expect(stateSlot?.getAttribute("data-ui-session-state")).toBe("scheduled");
  });

  it("expands collapsed unchanged diff lines when clicking a gap row", async () => {
    const before = Array.from({ length: 24 }, (_, i) => `line ${i + 1}`).join("\n");
    const after = Array.from({ length: 24 }, (_, i) => (i === 12 ? "edited line" : `line ${i + 1}`)).join("\n");
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <FileDiffView
            path="src/demo.ts"
            before={{ text: before, truncated: false }}
            after={{ text: after, truncated: false }}
          />
        </AppLanguageProvider>,
      ),
    );
    const gap = host.querySelector<HTMLButtonElement>('[data-ui-diff-gap="0"]');
    expect(gap).not.toBeNull();
    expect(host.textContent).not.toContain("line 1\n");
    await act(async () => gap!.click());
    expect(host.querySelector('[data-ui-diff-gap="0"]')).toBeNull();
    expect(host.textContent).toContain("line 1");
  });

  it("shows host-managed notice instead of infinite loading when listProviders is absent", async () => {
    const remoteClient: Client = {
      readSnapshot: vi.fn(),
      dispatchAction: vi.fn(),
    };
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ModelsSection client={remoteClient} onSnapshot={vi.fn()} onError={vi.fn()} />
        </AppLanguageProvider>,
      ),
    );
    expect(host.querySelector("[data-ui-provider-loading]")).toBeNull();
    expect(host.querySelector("[data-ui-provider-managed]")?.textContent).toContain(
      "Provider setup is managed by this host.",
    );
  });

  it("supports extended Cmd/Ctrl shortcuts (B, comma, J) and resizable workbench keyboard controls", async () => {
    const toggleSidebar = vi.fn();
    const openSettings = vi.fn();
    const toggleWorkbench = vi.fn();
    const onResizeWidth = vi.fn();
    function Harness() {
      const ref = useRef<HTMLElement>(null);
      useNavigationShortcuts({
        navigationRef: ref,
        inactive: false,
        openSearch: vi.fn(),
        startNew: vi.fn(),
        toggleSidebar,
        openSettings,
        toggleWorkbench,
      });
      return (
        <main data-ui-assistant-shell>
          <aside ref={ref} />
          <WorkspacePanel
            open
            visible
            selected="results"
            select={vi.fn()}
            close={vi.fn()}
            hasResults
            hasGoal={false}
            hasMembers={false}
            narrow={false}
            onAdopt={vi.fn()}
            panelWidth={420}
            onResizeWidth={onResizeWidth}
          >
            <div>Content</div>
          </WorkspacePanel>
        </main>
      );
    }
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <Harness />
        </AppLanguageProvider>,
      ),
    );
    const isMac = /Mac|iPhone|iPad/u.test(window.navigator.platform);
    const mod = isMac ? { metaKey: true, ctrlKey: false } : { metaKey: false, ctrlKey: true };
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true, ...mod }));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: ",", bubbles: true, ...mod }));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, ...mod }));
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(toggleWorkbench).toHaveBeenCalledTimes(1);

    const handle = host.querySelector<HTMLElement>("[data-ui-workbench-resize]")!;
    expect(handle).not.toBeNull();
    await act(async () => {
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(onResizeWidth).toHaveBeenNthCalledWith(1, 444);
    expect(onResizeWidth).toHaveBeenNthCalledWith(2, undefined);
  });

  it("admits expanded developer text MIME types and surfaces Goal criteria, boundaries, constraints and max attempts", async () => {
    expect(
      canReadText({
        resourceId: "res_1",
        sha256: "a".repeat(64),
        kind: "file",
        label: "index.ts",
        mediaType: "text/typescript",
        sizeBytes: 128,
      }),
    ).toBe(true);
    expect(
      canReadText({
        resourceId: "res_2",
        sha256: "b".repeat(64),
        kind: "file",
        label: "config.yaml",
        mediaType: "text/yaml",
        sizeBytes: 64,
      }),
    ).toBe(true);

    const snapshot = {
      goal: {
        state: "ready",
        goal: {
          goalId: "goal_1",
          sessionId: "ses_1",
          revision: 2,
          objective: "Ship release cleanly",
          state: "active",
          reason: { code: "started" },
          attemptCount: 2,
          attempts: [],
          successCriteria: [{ id: "c1", description: "All checks pass" }],
          boundaries: ["Only touch UI package"],
          constraints: ["Zero new dependencies"],
          stopPolicy: { maxAttempts: 6 },
          canPause: true,
          canResume: false,
          canCancel: true,
        },
      },
    } as unknown as Snapshot;

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <GoalJourney snapshot={snapshot} busy={false} dispatch={vi.fn(async () => true)} />
        </AppLanguageProvider>,
      ),
    );
    expect(host.textContent).toContain("2 / 6");
    const criteria = host.querySelector("[data-ui-goal-criteria]")?.textContent ?? "";
    expect(criteria).toContain("All checks pass");
    expect(criteria).toContain("Only touch UI package");
    expect(criteria).toContain("Zero new dependencies");
  });

  it("formats Markdown quotes and portable conversation exports while skipping superseded/tool rows", () => {
    expect(formatQuoteBlock("Line 1\r\n\r\nLine 2")).toBe("> Line 1\n>\n> Line 2");
    const rows = [
      {
        id: "r1",
        role: "user",
        status: "completed",
        createdAt: Date.UTC(2026, 10, 23, 8, 30),
        updatedAt: Date.UTC(2026, 10, 23, 8, 30),
        superseded: false,
        parts: [{ type: "text", key: "p1", text: "How do I test this?" }],
        capabilityRequests: [],
      },
      {
        id: "r2",
        role: "tool",
        status: "completed",
        createdAt: Date.UTC(2026, 10, 23, 8, 30),
        updatedAt: Date.UTC(2026, 10, 23, 8, 30),
        superseded: false,
        parts: [{ type: "text", key: "p2", text: "Internal tool noise" }],
        capabilityRequests: [],
      },
      {
        id: "r3",
        role: "assistant",
        status: "completed",
        createdAt: Date.UTC(2026, 10, 23, 8, 31),
        updatedAt: Date.UTC(2026, 10, 23, 8, 31),
        superseded: false,
        parts: [
          { type: "text", key: "p3", text: "Run `pnpm test`." },
          { type: "resource", key: "p4", kind: "file", resourceId: "res_1", sha256: "a".repeat(64), sizeBytes: 10, label: "report.md" },
        ],
        capabilityRequests: [],
      },
    ] as unknown as ConversationHistoryRow[];
    const md = formatConversationMarkdown({
      title: "Testing Guide",
      rows,
      labels: { untitled: "New conversation", user: "You", assistant: "Assistant", system: "System" },
    });
    expect(md).toContain("# Testing Guide");
    expect(md).toContain("## You · 2026-11-23 08:30 UTC");
    expect(md).toContain("Run `pnpm test`.");
    expect(md).toContain("> [file] report.md");
    expect(md).not.toContain("Internal tool noise");
  });

  it("surfaces structured context-capacity numbers and a direct Compact button", async () => {
    const onCompact = vi.fn();
    const conversation = {
      sessionId: "ses_cap",
      operationId: "op_cap",
      state: "failed",
      canContinue: false,
      canRegenerate: false,
      queuedMessages: [],
      operation: {
        error: {
          code: "conversation_context_capacity_exceeded",
          category: "capacity",
          message: "Context limit exceeded",
          modelEndpointId: "ep_1",
          capacity: {
            reasons: ["input_tokens_exceeded"],
            inputTokens: 132000,
            inputTokenCeiling: 128000,
            inputResources: 0,
            requestedOutputTokens: 4096,
            compactionAttempted: false,
          },
        },
      },
    } as unknown as ConversationViewModel;
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <MessageActions
            rowId="row_cap"
            conversation={conversation}
            dispatch={vi.fn(async () => true)}
            onCompact={onCompact}
          />
        </AppLanguageProvider>,
      ),
    );
    expect(host.textContent).toContain("132,000");
    expect(host.textContent).toContain("128,000");
    const compactBtn = host.querySelector<HTMLButtonElement>('[data-ui-action="compact-from-capacity"]');
    expect(compactBtn).not.toBeNull();
    await act(async () => compactBtn!.click());
    expect(onCompact).toHaveBeenCalledTimes(1);
  });

  it("batch-approves multiple pending requests sequentially with exact revisions and stops on failure", async () => {
    const dispatch = vi.fn(async () => true);
    const snapshot = {
      conversation: {
        sessionId: "ses_batch",
        operation: {
          approvals: {
            items: [
              {
                approvalId: "apr_1",
                approvalRevision: 3,
                availableDecisions: ["approve_once", "deny"],
                tool: { name: "workspace_read", title: "Read file" },
                presentation: { summary: "Read a.ts", details: [] },
              },
              {
                approvalId: "apr_2",
                approvalRevision: 5,
                availableDecisions: ["approve_once", "deny"],
                tool: { name: "workspace_write", title: "Write file" },
                presentation: { summary: "Write b.ts", details: [] },
              },
            ],
          },
        },
      },
    } as unknown as Snapshot;
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ApprovalPanel snapshot={snapshot} dispatch={dispatch} />
        </AppLanguageProvider>,
      ),
    );
    const batchBtn = host.querySelector<HTMLButtonElement>('[data-ui-approval-batch="approve_once"]');
    expect(batchBtn?.textContent).toContain("2");
    await act(async () => batchBtn!.click());
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenNthCalledWith(1, expect.objectContaining({
      type: "resolve-conversation-approval",
      input: expect.objectContaining({ sessionId: "ses_batch", approvalId: "apr_1", expectedApprovalRevision: 3, decision: "approve_once" }),
    }));
    expect(dispatch).toHaveBeenNthCalledWith(2, expect.objectContaining({
      type: "resolve-conversation-approval",
      input: expect.objectContaining({ sessionId: "ses_batch", approvalId: "apr_2", expectedApprovalRevision: 5, decision: "approve_once" }),
    }));
  });

  it("renders a concise multi-agent progress summary when 2+ delegated tasks exist", async () => {
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ChildTasks
            tasks={[
              { id: "t1", name: "Research API", state: "running", text: "", truncated: false },
              { id: "t2", name: "Audit CSS", state: "succeeded", text: "Looks good", truncated: false },
              { id: "t3", name: "Check build", state: "failed", text: "", truncated: false },
            ]}
          />
        </AppLanguageProvider>,
      ),
    );
    const summary = host.querySelector("[data-ui-child-tasks-summary]");
    expect(summary?.textContent).toBe("1 working · 1 completed · 1 failed");
  });

  it("offers Ollama / LM Studio / vLLM quick-fill chips in custom provider connect dialog", async () => {
    const save = vi.fn(async () => {});
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ModelSettingsDialog
            editor={{ kind: "connect", preset: "openai-compatible", connectionId: "conn_local" }}
            busy={false}
            failed={false}
            save={save}
            close={vi.fn()}
          />
        </AppLanguageProvider>,
      ),
    );
    const ollamaBtn = document.body.querySelector<HTMLButtonElement>('[data-ui-local-provider-preset="ollama"]');
    expect(ollamaBtn).not.toBeNull();
    await act(async () => ollamaBtn!.click());
    const baseUrlInput = document.body.querySelector<HTMLInputElement>('input[name="baseUrl"]');
    const keyInput = document.body.querySelector<HTMLInputElement>('input[name="credential"]');
    expect(baseUrlInput?.value).toBe("http://127.0.0.1:11434/v1");
    expect(keyInput?.value).toBe("ollama");
    expect(document.body.textContent).toContain("placeholder key");
  });

  it("previews archived conversations read-only with Restore and Export actions", async () => {
    const readConversation = vi.fn(async ({ sessionId }: { readonly sessionId: string }) => ({
      kind: "web.conversation-read" as const,
      sessionId,
      conversation: {
        sessionId,
        historyRows: [
          {
            id: "m1",
            role: "user",
            status: "completed",
            createdAt: Date.UTC(2026, 10, 23, 9, 0),
            updatedAt: Date.UTC(2026, 10, 23, 9, 0),
            superseded: false,
            parts: [{ type: "text", key: "p1", text: "Archived user question" }],
            capabilityRequests: [],
          },
          {
            id: "m2",
            role: "assistant",
            status: "completed",
            createdAt: Date.UTC(2026, 10, 23, 9, 1),
            updatedAt: Date.UTC(2026, 10, 23, 9, 1),
            superseded: false,
            parts: [{ type: "text", key: "p2", text: "Archived assistant reply" }],
            capabilityRequests: [],
          },
        ],
      },
    }));
    const dispatch = vi.fn(async () => true);
    const client = { readConversation } as unknown as Client;
    const snapshot = {
      view: {
        archivedSessions: [
          {
            sessionId: "ses_arch_1",
            label: "Old Architecture Discussion",
            kind: "agent",
            status: "archived",
            revision: 4,
            createdAt: Date.UTC(2026, 10, 20, 11, 0),
            updatedAt: Date.UTC(2026, 10, 20, 12, 0),
            selected: false,
            archived: true,
          },
        ],
      },
    } as unknown as Snapshot;

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ArchivedSection client={client} snapshot={snapshot} dispatch={dispatch} />
        </AppLanguageProvider>,
      ),
    );
    const previewBtn = host.querySelector<HTMLButtonElement>('[data-ui-archive-preview="ses_arch_1"]');
    expect(previewBtn).not.toBeNull();
    await act(async () => {
      previewBtn!.click();
      await Promise.resolve();
    });
    expect(readConversation).toHaveBeenCalledWith({ sessionId: "ses_arch_1" }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(document.body.textContent).toContain("Archived user question");
    expect(document.body.textContent).toContain("Archived assistant reply");
    expect(document.body.querySelector("[data-ui-archived-preview-export]")).not.toBeNull();
    const restoreBtn = document.body.querySelector<HTMLButtonElement>("[data-ui-archived-preview-restore]");
    expect(restoreBtn).not.toBeNull();
    await act(async () => restoreBtn!.click());
    expect(dispatch).toHaveBeenCalledWith({
      type: "restore-session",
      input: { sessionId: "ses_arch_1", expectedRevision: 4 },
    });
  });

  it("surfaces debounced full-text message search hits in CommandPalette for active and archived sessions", async () => {
    vi.useFakeTimers();
    try {
      const searchConversations = vi.fn(async () => ({
        kind: "web.conversation-search" as const,
        hits: [
          {
            sessionId: "ses_hit_active",
            title: "Runtime Plan",
            status: "active" as const,
            revision: 2,
            updatedAt: 2000,
            matchedIn: "message" as const,
            snippet: "…matched fts5 trigram query here…",
            messageId: "msg_1",
            messageRole: "assistant" as const,
            messageSequence: 3,
            messageCreatedAt: 1999,
          },
          {
            sessionId: "ses_hit_arch",
            title: "Old Billing",
            status: "archived" as const,
            revision: 5,
            updatedAt: 1500,
            matchedIn: "message" as const,
            snippet: "…fts5 archived invoice…",
            messageId: "msg_2",
            messageRole: "user" as const,
            messageSequence: 1,
            messageCreatedAt: 1499,
          },
        ],
      }));
      const dispatch = vi.fn(async () => true);
      const onPreviewArchived = vi.fn();
      const onClose = vi.fn();
      const client = { searchConversations } as unknown as Client;
      const snapshot = {
        conversation: { sessionId: "ses_current" },
        view: {
          recentSessions: [],
          archivedSessions: [],
          commandPalette: { rows: [] },
          commandPreview: { updatedAt: 0 },
          commandExecution: { updatedAt: 0 },
          executionActivity: [],
        },
        team: { conversations: [] },
      } as unknown as Snapshot;

      await act(async () =>
        root.render(
          <AppLanguageProvider locale="en">
            <CommandPalette
              client={client}
              snapshot={snapshot}
              open
              busy={false}
              dispatch={dispatch}
              returnFocusRef={{ current: null }}
              onClose={onClose}
              onPreviewArchived={onPreviewArchived}
            />
          </AppLanguageProvider>,
        ),
      );
      const input = document.body.querySelector<HTMLInputElement>("[data-ui-command-search]");
      expect(input).not.toBeNull();
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(input, "fts5");
        input!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(200);
        await Promise.resolve();
      });
      expect(searchConversations).toHaveBeenCalledWith(
        { query: "fts5", includeArchived: true, limit: 20 },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      const activeHit = document.body.querySelector<HTMLButtonElement>('[data-ui-search-result="search-message:ses_hit_active"]');
      const archivedHit = document.body.querySelector<HTMLButtonElement>('[data-ui-search-result="search-archived:ses_hit_arch"]');
      expect(activeHit?.textContent).toContain("matched fts5 trigram query here");
      expect(activeHit?.querySelector("mark")?.textContent?.toLowerCase()).toBe("fts5");
      expect(archivedHit?.textContent).toContain("Archived");
      await act(async () => archivedHit!.click());
      expect(onPreviewArchived).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: "ses_hit_arch", revision: 5 }),
        { sequence: 1, query: "fts5" },
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("exposes Files & Git tool tab alongside Terminal and Browser in WorkspacePanel", async () => {
    const renderedKinds: string[] = [];
    const onSelect = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <WorkspacePanel
            open
            visible
            selected="results"
            select={onSelect}
            close={vi.fn()}
            hasResults
            hasGoal={false}
            hasMembers={false}
            narrow={false}
            onAdopt={vi.fn()}
            tools={{
              render: ({ kind }) => {
                renderedKinds.push(kind);
                return <div data-ui-rendered-kind={kind}>{kind}</div>;
              },
            }}
          >
            <div>Results body</div>
          </WorkspacePanel>
        </AppLanguageProvider>,
      ),
    );
    const addBtn = host.querySelector<HTMLButtonElement>("[data-ui-workbench-add]");
    expect(addBtn).not.toBeNull();
    await act(async () => addBtn!.click());
    const menuItems = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(menuItems.map((item) => item.textContent?.trim())).toEqual(["Files & Git", "Terminal", "Browser"]);
    await act(async () => menuItems[0]!.click());
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/^tool_/));
    expect(renderedKinds).toContain("files");
  });

  it("estimates hosted model reference costs without inventing prices for local or unknown models", () => {
    const gptCost = estimateModelCostUsd({
      providerId: "openai",
      modelId: "gpt-4o",
      requests: 3,
      inputTokens: 1_000_000,
      outputTokens: 100_000,
      totalTokens: 1_100_000,
      cacheReadTokens: 400_000,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
    });
    // 600K uncached input * $2.5 + 400K cached * $1.25 + 100K output * $10 = $1.50 + $0.50 + $1.00 = $3.00
    expect(gptCost).toBeCloseTo(3.0, 5);

    const localCost = estimateModelCostUsd({
      providerId: "ollama",
      modelId: "gpt-4o",
      requests: 1,
      inputTokens: 100_000,
      outputTokens: 50_000,
      totalTokens: 150_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
    });
    expect(localCost).toBeUndefined();

    const summaryCost = estimateSummaryCost([
      {
        providerId: "openai",
        modelId: "gpt-4o",
        requests: 3,
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        totalTokens: 1_100_000,
        cacheReadTokens: 400_000,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
      },
      {
        providerId: "ollama",
        modelId: "qwen3:8b",
        requests: 2,
        inputTokens: 5_000,
        outputTokens: 2_000,
        totalTokens: 7_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
      },
    ]);
    expect(summaryCost).toMatchObject({
      hasEstimate: true,
      pricedModels: 1,
      unpricedModels: 1,
    });
    expect(summaryCost.totalUsd).toBeCloseTo(3.0, 5);
  });

  it("renders UsageSection KPIs, daily chart, model breakdown, and range switching", async () => {
    const readUsageSummary = vi.fn(async (request?: { readonly sinceMs?: number }) => {
      if (request?.sinceMs !== undefined && request.sinceMs > Date.now() - 2 * 86_400_000) {
        return {
          kind: "web.usage-summary" as const,
          summary: {
            sinceMs: request.sinceMs,
            totals: {
              requests: 0,
              sessions: 0,
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              reasoningTokens: 0,
            },
            byModel: [],
            byDay: [],
          },
        };
      }
      return {
        kind: "web.usage-summary" as const,
        summary: {
          ...(request?.sinceMs === undefined ? {} : { sinceMs: request.sinceMs }),
          totals: {
            requests: 12,
            sessions: 4,
            inputTokens: 80_000,
            outputTokens: 20_000,
            totalTokens: 100_000,
            cacheReadTokens: 20_000,
            cacheWriteTokens: 0,
            reasoningTokens: 4_000,
          },
          byModel: [
            {
              providerId: "anthropic",
              modelId: "claude-sonnet-4",
              requests: 10,
              inputTokens: 70_000,
              outputTokens: 15_000,
              totalTokens: 85_000,
              cacheReadTokens: 20_000,
              cacheWriteTokens: 0,
              reasoningTokens: 4_000,
            },
            {
              providerId: "ollama",
              modelId: "qwen3:8b",
              requests: 2,
              inputTokens: 10_000,
              outputTokens: 5_000,
              totalTokens: 15_000,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              reasoningTokens: 0,
            },
          ],
          byDay: [
            { day: "2026-11-22", requests: 5, inputTokens: 30_000, outputTokens: 8_000, totalTokens: 38_000 },
            { day: "2026-11-23", requests: 7, inputTokens: 50_000, outputTokens: 12_000, totalTokens: 62_000 },
          ],
        },
      };
    });
    const client = {
      readSnapshot: vi.fn(),
      dispatchAction: vi.fn(),
      readUsageSummary,
    } as unknown as Client;

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <UsageSection client={client} />
        </AppLanguageProvider>,
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(host.querySelector("[data-ui-usage-total-tokens]")?.textContent).toBe("100.0K");
    expect(host.querySelector("[data-ui-usage-requests]")?.textContent).toBe("12");
    expect(host.querySelector("[data-ui-usage-cache-rate]")?.textContent).toBe("25%");
    expect(host.querySelector("[data-ui-usage-estimated-cost]")?.textContent).toMatch(/^~\$/);
    expect(host.querySelector("[data-ui-usage-daily]")).not.toBeNull();
    expect(host.querySelector("[data-ui-usage-models]")?.textContent).toContain("claude-sonnet-4");
    expect(host.querySelector("[data-ui-usage-models]")?.textContent).toContain("qwen3:8b");

    // Switch to "Today" → empty state
    const todayButton = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (btn) => btn.textContent?.trim() === "Today",
    );
    expect(todayButton).toBeDefined();
    await act(async () => {
      todayButton!.click();
      await Promise.resolve();
    });
    expect(host.querySelector("[data-ui-usage-empty]")).not.toBeNull();
    expect(readUsageSummary).toHaveBeenCalledTimes(2);
  });

  it("renders syntax-highlighted FileDiffView with stats and Unified/Split toggle", async () => {
    const beforeText = "export function greet(name: string) {\n  return `hi ${name}`;\n}\n";
    const afterText = "export function greet(name: string): string {\n  const trimmed = name.trim();\n  return `hello ${trimmed}`;\n}\n";
    const split = buildSplitDiffRows(collapseDiffRows(lineDiffFull(beforeText, afterText)));
    expect(split.some((row) => row.kind === "pair" && row.left?.kind === "del" && row.right?.kind === "add")).toBe(true);

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <FileDiffView
            path="src/greet.ts"
            before={{ text: beforeText, truncated: false }}
            after={{ text: afterText, truncated: false }}
          />
        </AppLanguageProvider>,
      ),
    );

    const figure = host.querySelector<HTMLElement>('[data-ui-diff-file="src/greet.ts"]');
    expect(figure?.getAttribute("data-ui-diff-mode")).toBe("unified");
    const stats = host.querySelector("[data-ui-diff-stats]");
    expect(stats?.textContent).toContain("+3");
    expect(stats?.textContent).toContain("−2");
    expect(host.querySelectorAll(".hljs-keyword").length).toBeGreaterThan(0);

    const toggle = host.querySelector<HTMLButtonElement>("[data-ui-diff-toggle]");
    expect(toggle).not.toBeNull();
    await act(async () => toggle!.click());
    expect(figure?.getAttribute("data-ui-diff-mode")).toBe("split");
    expect(host.querySelectorAll('[data-ui-diff-kind="del"]').length).toBe(2);
    expect(host.querySelectorAll('[data-ui-diff-kind="add"]').length).toBe(3);

    await act(async () => toggle!.click());
    expect(figure?.getAttribute("data-ui-diff-mode")).toBe("unified");
  });

  it("edits single-file personal skills inline with CAS fencing and hides edit when supporting files exist", async () => {
    expect(stripSkillFrontmatter("---\nname: demo\ndescription: \"Hi\"\n---\nLine 1\nLine 2\n")).toBe("Line 1\nLine 2");

    let conflictOnce = true;
    const singleSkill = {
      id: "skill_single",
      name: "daily-notes",
      description: "Summarize notes",
      scope: "personal" as const,
      enabled: true,
      revision: 3,
      path: "/skills/daily-notes/SKILL.md",
      instructions: "---\nname: daily-notes\ndescription: \"Summarize notes\"\n---\nKeep it crisp.\n",
      files: ["SKILL.md"],
    };
    const multiSkill = {
      id: "skill_multi",
      name: "bundle-tool",
      description: "Has script",
      scope: "personal" as const,
      enabled: true,
      revision: 1,
      path: "/skills/bundle-tool/SKILL.md",
      instructions: "---\nname: bundle-tool\ndescription: \"Has script\"\n---\nRun script.\n",
      files: ["SKILL.md", "scripts/run.sh"],
    };

    const previewMock = vi.fn(async () => ({
      token: "tok_edit_1",
      name: "daily-notes",
      description: "Summarize daily notes",
      instructions: "",
      files: ["SKILL.md"],
      byteLength: 80,
    }));
    const importMock = vi.fn(async () => {
      if (conflictOnce) {
        conflictOnce = false;
        return { kind: "skill.conflict" as const };
      }
      return { kind: "skill.saved" as const };
    });

    const library = {
      list: vi.fn(async () => ({ folders: [], skills: [singleSkill, multiSkill] })),
      detail: vi.fn(async ({ id }: { readonly id: string }) => (id === singleSkill.id ? singleSkill : multiSkill)),
      preview: previewMock,
      import: importMock,
      setEnabled: vi.fn(async () => ({ kind: "skill.saved" as const })),
      remove: vi.fn(async () => ({ kind: "skill.removed" as const })),
    };

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <SkillsSection library={library as never} navigationGuard={{ current: undefined }} />
        </AppLanguageProvider>,
      ),
    );
    await act(async () => { await Promise.resolve(); });

    // Multi-file skill must NOT expose inline edit
    const multiButton = host.querySelector<HTMLButtonElement>('[data-ui-skill-id="skill_multi"]');
    expect(multiButton).not.toBeNull();
    await act(async () => {
      multiButton!.click();
      await Promise.resolve();
    });
    expect(document.body.querySelector("[data-ui-skill-edit]")).toBeNull();
    const closeBtn = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Close");
    await act(async () => closeBtn!.click());

    // Single-file personal skill exposes inline edit with CAS fencing
    const singleButton = host.querySelector<HTMLButtonElement>('[data-ui-skill-id="skill_single"]');
    await act(async () => {
      singleButton!.click();
      await Promise.resolve();
    });
    const editBtn = document.body.querySelector<HTMLButtonElement>("[data-ui-skill-edit]");
    expect(editBtn).not.toBeNull();
    await act(async () => editBtn!.click());

    const form = document.body.querySelector<HTMLFormElement>("[data-ui-skill-edit-form]");
    expect(form).not.toBeNull();
    const textarea = form!.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(textarea.value).toBe("Keep it crisp.");

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(textarea, "Keep it crisp and actionable.");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // First submit hits conflict: dialog stays open with user's draft intact
    await act(async () => {
      form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(importMock).toHaveBeenCalledWith({ token: "tok_edit_1", expectedRevision: 3 });
    expect(document.body.querySelector("[data-ui-skill-edit-form]")).not.toBeNull();
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("changed");
    expect(document.body.querySelector<HTMLTextAreaElement>("[data-ui-skill-edit-form] textarea")?.value).toBe("Keep it crisp and actionable.");

    // Second submit succeeds, closes dialog, and surfaces shared StatusToast
    await act(async () => {
      form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.body.querySelector("[data-ui-skill-edit-form]")).toBeNull();
    expect(host.querySelector("[data-ui-skill-status]")?.textContent).toContain("Skill saved");
  });

  it("renders ProviderOnboardingCard with status-aware guidance and invokes onConnect", async () => {
    const onConnect = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ProviderOnboardingCard status="missing_active_endpoint" onConnect={onConnect} />
        </AppLanguageProvider>,
      ),
    );
    expect(host.querySelector('[data-ui-provider-onboarding="missing_active_endpoint"]')).not.toBeNull();
    expect(host.textContent).toContain("Connect an AI model to get started");
    expect(host.textContent).toContain("Ollama");
    const cta = host.querySelector<HTMLButtonElement>('[data-ui-action="onboarding-connect-provider"]');
    expect(cta).not.toBeNull();
    await act(async () => cta!.click());
    expect(onConnect).toHaveBeenCalledTimes(1);

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ProviderOnboardingCard status="missing_required_credential" onConnect={onConnect} />
        </AppLanguageProvider>,
      ),
    );
    expect(host.textContent).toContain("API key required to continue");
  });

  it("renders StatusToast with action button and cleans up auto-dismiss timer", async () => {
    vi.useFakeTimers();
    try {
      const onDismiss = vi.fn();
      const onAction = vi.fn();
      await act(async () =>
        root.render(
          <StatusToast
            message="Conversation exported as Markdown"
            dataAttr="data-ui-export-status"
            autoDismissMs={3000}
            onDismiss={onDismiss}
            action={{ label: "Open", onClick: onAction, dataAttr: "data-ui-toast-open" }}
          />,
        ),
      );
      const toast = host.querySelector("[data-ui-export-status]");
      expect(toast?.getAttribute("role")).toBe("status");
      expect(toast?.textContent).toContain("Conversation exported as Markdown");
      const actionBtn = host.querySelector<HTMLButtonElement>("[data-ui-toast-open]");
      await act(async () => actionBtn!.click());
      expect(onAction).toHaveBeenCalledTimes(1);
      await act(async () => { vi.advanceTimersByTime(3000); });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps Settings topbar reopen button above macOS drag regions without a full-width ::before overlay", async () => {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const css = await readFile(join(import.meta.dirname, "../src/ui/settings/styles.module.css"), "utf8");
    expect(css).not.toContain(".settings-page::before");
    expect(css).toMatch(/\.settings-page\s*\{[^}]*transition:[^}]*grid-template-columns/);
    expect(css).toMatch(/\.settings-topbar\s*\{[^}]*position:\s*relative/);
    expect(css).toContain(".settings-nav::before");
    expect(css).toMatch(/\.settings-nav-toggle\s*\{[^}]*z-index:\s*1/);
  });

  it("formats UsageSummary as RFC 4180 CSV with UTF-8 BOM and triggers Export CSV toast", async () => {
    const csv = formatUsageSummaryCsv({
      totals: {
        requests: 2,
        sessions: 1,
        inputTokens: 1000,
        outputTokens: 500,
        totalTokens: 1500,
        cacheReadTokens: 200,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
      },
      byModel: [
        {
          providerId: "openai",
          modelId: 'gpt-4o,"test"',
          requests: 2,
          inputTokens: 1000,
          outputTokens: 500,
          totalTokens: 1500,
          cacheReadTokens: 200,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
        },
      ],
      byDay: [
        { day: "2026-11-23", requests: 2, inputTokens: 1000, outputTokens: 500, totalTokens: 1500 },
      ],
    });
    expect(csv.startsWith("\uFEFFsection,key,provider,")).toBe(true);
    expect(csv).toContain('"gpt-4o,""test"""');
    expect(csv).toContain("day,2026-11-23,,2,1000,500,,,,1500,");

    const client = {
      readSnapshot: vi.fn(),
      dispatchAction: vi.fn(),
      readUsageSummary: vi.fn(async () => ({
        kind: "web.usage-summary" as const,
        summary: {
          totals: { requests: 1, sessions: 1, inputTokens: 100, outputTokens: 50, totalTokens: 150, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
          byModel: [{ providerId: "openai", modelId: "gpt-4o", requests: 1, inputTokens: 100, outputTokens: 50, totalTokens: 150, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }],
          byDay: [{ day: "2026-11-23", requests: 1, inputTokens: 100, outputTokens: 50, totalTokens: 150 }],
        },
      })),
    } as unknown as Client;

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <UsageSection client={client} />
        </AppLanguageProvider>,
      ),
    );
    await act(async () => { await Promise.resolve(); });
    const exportBtn = host.querySelector<HTMLButtonElement>("[data-ui-usage-export]");
    expect(exportBtn).not.toBeNull();
    await act(async () => exportBtn!.click());
    expect(host.querySelector("[data-ui-usage-status]")?.textContent).toContain("CSV");
  });

  it("renders reading textSize preference in AppearanceSection and dispatches update-preferences", async () => {
    const dispatch = vi.fn(async () => true);
    const snapshot = {
      view: {
        theme: "system",
        palette: "moon",
        density: "comfortable",
        motion: "full",
        textSize: "default",
      },
    } as unknown as Snapshot;

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <AppearanceSection snapshot={snapshot} dispatch={dispatch} />
        </AppLanguageProvider>,
      ),
    );
    const largeBtn = host.querySelector<HTMLButtonElement>('[data-ui-preference="textSize"][data-ui-preference-value="large"]');
    expect(largeBtn).not.toBeNull();
    expect(largeBtn?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => largeBtn!.click());
    expect(dispatch).toHaveBeenCalledWith({
      type: "update-preferences",
      input: { preferences: { textSize: "large" } },
    });
  });

  it("tests provider connections with latency and model count in ModelSettingsDialog", async () => {
    let shouldFail = false;
    const discover = vi.fn(async () => {
      if (shouldFail) throw new Error("provider authentication failed (401)");
      return {
        kind: "assistant-host.provider-model-list" as const,
        source: "provider" as const,
        models: [{ id: "llama3.3" }, { id: "qwen3:8b" }],
      };
    });

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ModelSettingsDialog
            editor={{ kind: "connect", preset: "openai-compatible", connectionId: "conn_test" }}
            busy={false}
            failed={false}
            save={vi.fn(async () => {})}
            close={vi.fn()}
            onTestConnection={discover}
          />
        </AppLanguageProvider>,
      ),
    );

    const testBtn = document.body.querySelector<HTMLButtonElement>("[data-ui-provider-test]");
    expect(testBtn?.disabled).toBe(true);

    // Click Ollama preset chip to populate URL + placeholder key
    const ollamaChip = document.body.querySelector<HTMLButtonElement>('[data-ui-local-provider-preset="ollama"]');
    await act(async () => ollamaChip!.click());
    expect(testBtn?.disabled).toBe(false);

    await act(async () => {
      testBtn!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(discover).toHaveBeenCalledWith({
      presetId: "openai-compatible",
      baseUrl: "http://127.0.0.1:11434/v1",
      credential: "ollama",
    });
    const ok = document.body.querySelector('[data-ui-provider-test-result="ok"]');
    expect(ok?.textContent).toContain("2 models");
    expect(ok?.textContent).toContain("ms");

    // Failure case shows auth error
    shouldFail = true;
    await act(async () => {
      testBtn!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const err = document.body.querySelector('[data-ui-provider-test-result="error"]');
    expect(err?.textContent).toContain("API key");
  });

  it("detects @ file mention tokens safely, applies replacement at caret, and renders ComposerFileMentionList", async () => {
    // Ignores emails and mid-word @
    expect(atFileToken("contact foo@bar.com", 19)).toBeUndefined();
    expect(atFileToken("check @src/app.ts later", 10)).toBeUndefined();
    // Matches start-of-line and whitespace-delimited @ queries
    expect(atFileToken("@usage", 6)).toEqual({ start: 0, end: 6, query: "usage" });
    const tok = atFileToken("please review @file-diff", 24)!;
    expect(tok).toEqual({ start: 14, end: 24, query: "file-diff" });
    expect(applyAtFileMention("please review @file-diff", tok, "src/ui/file-diff.tsx")).toEqual({
      nextText: "please review @src/ui/file-diff.tsx ",
      nextCaret: 36,
    });

    const onSelect = vi.fn();
    function Harness() {
      const ref = useRef<HTMLTextAreaElement | null>(null);
      return (
        <>
          <textarea ref={ref} defaultValue="check @app" />
          <ComposerFileMentionList
            anchor={ref}
            listId="mentions-test"
            index={0}
            hits={[
              { folderName: "wanex", relativePath: "src/app.ts", name: "app.ts", insertPath: "src/app.ts" },
              { folderName: "wanex", relativePath: "src/app.css", name: "app.css", insertPath: "src/app.css" },
            ]}
            onHover={vi.fn()}
            onDismiss={vi.fn()}
            onSelect={onSelect}
          />
        </>
      );
    }
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <Harness />
        </AppLanguageProvider>,
      ),
    );
    const option = document.body.querySelector<HTMLButtonElement>('[data-ui-file-mention="src/app.ts"]');
    expect(option).not.toBeNull();
    expect(option?.getAttribute("aria-selected")).toBe("true");
    await act(async () => option!.click());
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ insertPath: "src/app.ts" }));
  });

  it("renders branch action, branch links pill, and provenance divider with source navigation", async () => {
    const onFork = vi.fn();
    const onSelectSession = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <MessageActions
            rowId="row_fork_1"
            text="Original reply"
            onFork={onFork}
            dispatch={vi.fn(async () => true)}
            trailing={
              <BranchLinksPill
                branches={[
                  { sessionId: "ses_b1", title: "Option B", status: "active", createdAt: 200 },
                  { sessionId: "ses_b2", title: "Old Branch", status: "archived", createdAt: 100 },
                ]}
                onSelectSession={onSelectSession}
              />
            }
          />
          <ForkOriginDivider
            fork={{
              sourceSessionId: "ses_origin",
              sourceSessionTitle: "Architecture Plan",
              sourceSessionStatus: "active",
              sourceDeleted: false,
              forkedMessageCount: 4,
              forkedAt: 300,
            }}
            onSelectSession={onSelectSession}
          />
          <ForkOriginDivider
            fork={{
              sourceSessionId: "ses_gone",
              sourceDeleted: true,
              forkedMessageCount: 2,
              forkedAt: 400,
            }}
            onSelectSession={onSelectSession}
          />
        </AppLanguageProvider>,
      ),
    );

    const forkBtn = host.querySelector<HTMLButtonElement>('[data-ui-action="fork-session"]');
    expect(forkBtn).not.toBeNull();
    await act(async () => forkBtn!.click());
    expect(onFork).toHaveBeenCalledTimes(1);

    const pill = host.querySelector<HTMLButtonElement>('[data-ui-branch-links]');
    expect(pill?.textContent).toContain("2 branches");
    await act(async () => pill!.click());
    const branchMenu = document.body.querySelector('[data-ui-branch-links-menu]');
    expect(branchMenu?.textContent).toContain("Option B");
    expect(branchMenu?.textContent).toContain("Archived");

    const openOriginBtn = host.querySelector<HTMLButtonElement>('[data-ui-fork-open-source="ses_origin"]');
    expect(openOriginBtn).not.toBeNull();
    await act(async () => openOriginBtn!.click());
    expect(onSelectSession).toHaveBeenCalledWith("ses_origin");

    const dividers = host.querySelectorAll('[data-ui-fork-origin-divider]');
    expect(dividers).toHaveLength(2);
    expect(dividers[1]?.textContent).toContain("deleted");
    expect(dividers[1]?.querySelector("button")).toBeNull();

    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const convCss = readFileSync(join(import.meta.dirname, "../src/ui/conversation/styles.module.css"), "utf8");
    const forkCss = readFileSync(join(import.meta.dirname, "../src/ui/conversation/fork.module.css"), "utf8");
    expect(convCss).toContain(".message-actions > button:not([data-ui-branch-links])");
    expect(convCss).not.toContain(".message-actions:has([data-ui-branch-links]) > button");
    expect(forkCss).toContain("white-space: nowrap");
    expect(forkCss).toContain("var(--line)");
    expect(forkCss).not.toContain("var(--hair)");
  });

  it("shows honest no-rollback notice and safe read-only folder default in ForkConversationDialog", async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ForkConversationDialog
            folders={[
              { grantId: "g1", name: "wanex", displayPath: "/repo/wanex", access: "read_write" },
            ]}
            effectsPossible
            busy={false}
            onConfirm={onConfirm}
            onClose={onClose}
          />
        </AppLanguageProvider>,
      ),
    );
    const notice = document.body.querySelector('[data-ui-fork-effects-notice]');
    expect(notice?.textContent).toContain("not rolled back");
    const readOption = document.body.querySelector<HTMLButtonElement>('[data-ui-fork-folder-option="read"]');
    const sameOption = document.body.querySelector<HTMLButtonElement>('[data-ui-fork-folder-option="same"]');
    expect(readOption?.getAttribute("aria-checked")).toBe("true");
    await act(async () => sameOption!.click());
    expect(sameOption?.getAttribute("aria-checked")).toBe("true");
    const confirmBtn = document.body.querySelector<HTMLButtonElement>('[data-ui-fork-confirm]');
    await act(async () => confirmBtn!.click());
    expect(onConfirm).toHaveBeenCalledWith("same");
  });

  it("shows subtle branch marker and Branch menu action on flat sidebar SessionRow", async () => {
    const onFork = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ul>
            <SessionRow
              session={{
                sessionId: "ses_branch_row",
                label: "Refactor (Branch)",
                kind: "agent",
                status: "active",
                revision: 1,
                createdAt: 1000,
                updatedAt: 2000,
                selected: false,
                archived: false,
                forkedFromSessionId: "ses_root",
              }}
              dispatch={vi.fn(async () => true)}
              pendingActionTypes={new Set()}
              menuOpen={true}
              editing={false}
              setMenuOpen={vi.fn()}
              onFork={onFork}
            />
          </ul>
        </AppLanguageProvider>,
      ),
    );
    expect(host.querySelector('[data-ui-session-branch="true"]')).not.toBeNull();
    const menu = document.body.querySelector('[data-ui-session-menu="ses_branch_row"]');
    expect(menu?.textContent).toContain("Branch");
  });

  it("renders sibling branch switcher inside ForkOriginDivider and switches laterally", async () => {
    const onSelectSession = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ForkOriginDivider
            fork={{
              sourceSessionId: "ses_origin",
              sourceSessionTitle: "Main Thread",
              sourceSessionStatus: "active",
              sourceDeleted: false,
              forkedMessageCount: 2,
              forkedAt: 300,
              siblings: [
                { sessionId: "ses_sib_1", title: "Alt Strategy", status: "active", createdAt: 310 },
              ],
            }}
            onSelectSession={onSelectSession}
          />
        </AppLanguageProvider>,
      ),
    );
    const sibBtn = host.querySelector<HTMLButtonElement>("[data-ui-sibling-branches]");
    expect(sibBtn?.textContent).toContain("1 other branch");
    await act(async () => sibBtn!.click());
    const sibMenu = document.body.querySelector("[data-ui-sibling-branches-menu]");
    expect(sibMenu?.textContent).toContain("Alt Strategy");
    const sibItem = sibMenu?.querySelector<HTMLButtonElement>('button[role="menuitem"]');
    await act(async () => sibItem!.click());
    expect(onSelectSession).toHaveBeenCalledWith("ses_sib_1");
  });

  it("offers Send in new branch in QuestionEditor and invokes onBranchAndSend with edited text", async () => {
    const onBranchAndSend = vi.fn(async () => true);
    const onSent = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <QuestionEditor
            text="Original question"
            value="Updated branch question"
            source={{
              rowId: "m_1",
              cursor: "cur_1",
              expectedHistoryRevision: "rev_1",
            }}
            sessionId="ses_1"
            disabled={false}
            stale={false}
            effectsPossible={false}
            dispatch={vi.fn(async () => true)}
            onDraftChange={vi.fn()}
            onCancel={vi.fn()}
            onSent={onSent}
            onBranchAndSend={onBranchAndSend}
          />
        </AppLanguageProvider>,
      ),
    );
    const branchSendBtn = host.querySelector<HTMLButtonElement>("[data-ui-branch-and-send]");
    expect(branchSendBtn).not.toBeNull();
    expect(branchSendBtn?.textContent).toContain("Send in new branch");
    await act(async () => branchSendBtn!.click());
    expect(onBranchAndSend).toHaveBeenCalledWith("Updated branch question");
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it("highlights matching message row when ConversationTimeline receives a jumpTarget", async () => {
    const onJumpHandled = vi.fn();
    const snapshot = {
      conversation: {
        sessionId: "ses_jump",
        state: "idle",
        canSubmit: true,
        canCancel: false,
        canQueueFollowUp: false,
        historyExpanded: false,
        historyPage: { hasMore: false, limit: 20, liveRowsTruncated: false },
        historyRows: [
          {
            id: "row_u1",
            sequence: 1,
            role: "user",
            status: "completed",
            createdAt: 1000,
            updatedAt: 1000,
            superseded: false,
            parts: [{ type: "text", key: "t1", text: "First prompt" }],
            capabilityRequests: [],
          },
          {
            id: "row_a2",
            sequence: 2,
            role: "assistant",
            status: "completed",
            createdAt: 1001,
            updatedAt: 1001,
            superseded: false,
            parts: [{ type: "text", key: "t2", text: "Exact search hit target" }],
            capabilityRequests: [],
          },
        ],
      },
      view: {
        workspaceFolders: { available: false, canPick: false, folders: [] },
        theme: "light",
      },
      status: { ok: false },
      settings: { ok: false },
      plan: { proposal: { kind: "assistant.plan-proposal.none" } },
      workspaceFolders: { available: false, folders: [] },
    } as unknown as Snapshot;

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ConversationTimeline
            snapshot={snapshot}
            dispatch={vi.fn(async () => true)}
            client={{} as unknown as Client}
            onSnapshot={vi.fn()}
            onError={vi.fn()}
            jumpTarget={{ sessionId: "ses_jump", sequence: 2, nonce: 1 }}
            onJumpHandled={onJumpHandled}
          />
        </AppLanguageProvider>,
      ),
    );
    expect(onJumpHandled).toHaveBeenCalledTimes(1);
    const highlighted = host.querySelector('[data-ui-search-target="true"]');
    expect(highlighted).not.toBeNull();
    expect(highlighted?.textContent).toContain("Exact search hit target");
  });

  it("matches non-superseded conversation text and steps through ConversationFindBar with Enter / Shift+Enter / Escape", async () => {
    const openFind = vi.fn();
    function ShortcutHarness() {
      const ref = useRef<HTMLElement>(null);
      useNavigationShortcuts({
        navigationRef: ref,
        inactive: false,
        openSearch: vi.fn(),
        startNew: vi.fn(),
        openFind,
      });
      return (
        <main data-ui-assistant-shell>
          <aside ref={ref}>Nav</aside>
          <div data-ui-terminal>
            <input data-ui-term-input />
          </div>
        </main>
      );
    }
    await act(async () => root.render(<ShortcutHarness />));
    const isMac = /Mac|iPhone|iPad/u.test(window.navigator.platform);
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "f", metaKey: isMac, ctrlKey: !isMac, bubbles: true }),
    );
    expect(openFind).toHaveBeenCalledTimes(1);
    const termInput = host.querySelector<HTMLInputElement>("[data-ui-term-input]")!;
    termInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "f", metaKey: isMac, ctrlKey: !isMac, bubbles: true }),
    );
    expect(openFind).toHaveBeenCalledTimes(1);

    const historyRows: ConversationHistoryRow[] = [
      {
        id: "r1",
        kind: "message",
        sequence: 1,
        role: "user",
        status: "completed",
        createdAt: 1000,
        updatedAt: 1000,
        superseded: false,
        parts: [{ type: "text", key: "p1", text: "Explain SQLite WAL mode" }],
        capabilityRequests: [],
      },
      {
        id: "r_old",
        kind: "message",
        sequence: 2,
        role: "user",
        status: "completed",
        createdAt: 1001,
        updatedAt: 1001,
        superseded: true,
        parts: [{ type: "text", key: "p2", text: "Superseded SQLite mention" }],
        capabilityRequests: [],
      },
      {
        id: "r3",
        kind: "message",
        sequence: 3,
        role: "assistant",
        status: "completed",
        createdAt: 1002,
        updatedAt: 1002,
        superseded: false,
        parts: [{ type: "text", key: "p3", text: "SQLite WAL allows concurrent readers." }],
        capabilityRequests: [],
      },
    ];
    expect(findConversationMatches(historyRows, "sqlite")).toEqual(["r1", "r3"]);
    expect(findConversationMatches(historyRows, "   ")).toEqual([]);

    const onCloseFind = vi.fn();
    const snapshot = {
      conversation: {
        sessionId: "ses_find",
        state: "idle",
        canSubmit: true,
        canCancel: false,
        canQueueFollowUp: false,
        historyExpanded: false,
        historyPage: { hasMore: false, limit: 20, liveRowsTruncated: false },
        historyRows,
      },
      view: {
        workspaceFolders: { available: false, canPick: false, folders: [] },
        theme: "light",
      },
      status: { ok: false },
      settings: { ok: false },
      plan: { proposal: { kind: "assistant.plan-proposal.none" } },
      workspaceFolders: { available: false, folders: [] },
    } as unknown as Snapshot;

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ConversationTimeline
            snapshot={snapshot}
            dispatch={vi.fn(async () => true)}
            client={{} as unknown as Client}
            onSnapshot={vi.fn()}
            onError={vi.fn()}
            findOpen
            findOpenNonce={1}
            onCloseFind={onCloseFind}
          />
        </AppLanguageProvider>,
      ),
    );

    const input = host.querySelector<HTMLInputElement>("[data-ui-find-input]");
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input!, "sqlite");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector("[data-ui-find-count]")?.textContent).toBe("1 / 2");
    expect(host.querySelector('[data-ui-find-active="true"]')?.textContent).toContain("Explain SQLite WAL mode");

    await act(async () => {
      input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(host.querySelector("[data-ui-find-count]")?.textContent).toBe("2 / 2");
    expect(host.querySelector('[data-ui-find-active="true"]')?.textContent).toContain("concurrent readers");

    await act(async () => {
      input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
    });
    expect(host.querySelector("[data-ui-find-count]")?.textContent).toBe("1 / 2");

    await act(async () => {
      input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onCloseFind).toHaveBeenCalledTimes(1);
  });

  it("tracks bounded session navigation history and triggers Cmd+/, Cmd+[, Cmd+] and ShortcutsDialog", async () => {
    let history = createSessionHistory();
    history = recordSelectionHistory(history, { kind: "session", sessionId: "s1" });
    history = recordSelectionHistory(history, { kind: "session", sessionId: "s1" });
    expect(history.entries).toHaveLength(1);
    history = recordSelectionHistory(history, { kind: "session", sessionId: "s2" });
    history = recordSelectionHistory(history, { kind: "team", conversationId: "g1" });
    expect(history.index).toBe(2);

    const back1 = stepSessionHistoryBack(history);
    expect(back1.target).toEqual({ kind: "session", sessionId: "s2" });
    const back2 = stepSessionHistoryBack(back1.state);
    expect(back2.target).toEqual({ kind: "session", sessionId: "s1" });
    expect(stepSessionHistoryBack(back2.state).target).toBeUndefined();

    const fwd1 = stepSessionHistoryForward(back2.state);
    expect(fwd1.target).toEqual({ kind: "session", sessionId: "s2" });
    const branched = recordSelectionHistory(fwd1.state, { kind: "session", sessionId: "s3" });
    expect(branched.entries).toEqual([
      { kind: "session", sessionId: "s1" },
      { kind: "session", sessionId: "s2" },
      { kind: "session", sessionId: "s3" },
    ]);
    expect(stepSessionHistoryForward(branched).target).toBeUndefined();

    let capped = createSessionHistory();
    for (let i = 0; i < 80; i += 1) {
      capped = recordSelectionHistory(capped, { kind: "session", sessionId: `s_${i}` });
    }
    expect(capped.entries).toHaveLength(64);
    expect(capped.entries[0]).toEqual({ kind: "session", sessionId: "s_16" });

    const openShortcuts = vi.fn();
    const navigateBack = vi.fn();
    const navigateForward = vi.fn();
    function NavHarness() {
      const ref = useRef<HTMLElement>(null);
      useNavigationShortcuts({
        navigationRef: ref,
        inactive: false,
        openSearch: vi.fn(),
        startNew: vi.fn(),
        openShortcuts,
        navigateBack,
        navigateForward,
      });
      return (
        <main data-ui-assistant-shell>
          <aside ref={ref}>Nav</aside>
        </main>
      );
    }
    await act(async () => root.render(<NavHarness />));
    const isMac = /Mac|iPhone|iPad/u.test(window.navigator.platform);
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "/", metaKey: isMac, ctrlKey: !isMac, bubbles: true }),
    );
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "[", metaKey: isMac, ctrlKey: !isMac, bubbles: true }),
    );
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "]", metaKey: isMac, ctrlKey: !isMac, bubbles: true }),
    );
    expect(openShortcuts).toHaveBeenCalledTimes(1);
    expect(navigateBack).toHaveBeenCalledTimes(1);
    expect(navigateForward).toHaveBeenCalledTimes(1);

    const onClose = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <ShortcutsDialog sendKey="mod-enter" onClose={onClose} />
        </AppLanguageProvider>,
      ),
    );
    const dialog = document.body.querySelector("[data-ui-shortcuts-dialog]");
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Find in conversation");
    expect(dialog?.textContent).toContain("Previous visited conversation");
    expect(dialog?.textContent).toContain("Mention workspace files");
  });

  it("downloads fenced code blocks with inferred filenames and exports single replies via MessageActions", async () => {
    expect(codeBlockFilename("typescript")).toBe("snippet.ts");
    expect(codeBlockFilename("py")).toBe("snippet.py");
    expect(codeBlockFilename("rust")).toBe("snippet.rs");
    expect(codeBlockFilename("Dockerfile")).toBe("Dockerfile");
    expect(codeBlockFilename("mermaid")).toBe("diagram.mmd");
    expect(codeBlockFilename("")).toBe("snippet.txt");

    const createObjectURL = vi.fn(() => "blob:wanex-test");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clicked: { download: string }[] = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download });
    };
    try {
      const onExport = vi.fn();
      await act(async () =>
        root.render(
          <AppLanguageProvider locale="en">
            <MarkdownCodeBlock language="rust" source={"fn main() {}"} index="0" />
            <MessageActions
              rowId="m_exp"
              text="Structured Markdown reply"
              onExport={onExport}
              dispatch={vi.fn(async () => true)}
            />
          </AppLanguageProvider>,
        ),
      );
      const dlCodeBtn = host.querySelector<HTMLButtonElement>("[data-ui-code-download]");
      expect(dlCodeBtn).not.toBeNull();
      await act(async () => dlCodeBtn!.click());
      expect(clicked).toEqual([{ download: "snippet.rs" }]);

      const exportReplyBtn = host.querySelector<HTMLButtonElement>('[data-ui-action="export-reply"]');
      expect(exportReplyBtn).not.toBeNull();
      await act(async () => exportReplyBtn!.click());
      expect(onExport).toHaveBeenCalledTimes(1);
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });

  it("wires FileDiffView open-in-workbench button and WorkspacePanel files tab fileRequest forwarding", async () => {
    const onOpenWorkbench = vi.fn();
    const renderedRequests: unknown[] = [];
    const select = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <WorkbenchFileContext.Provider value={onOpenWorkbench}>
            <FileDiffView
              path="src/app.ts"
              folderName="wanex"
              before={{ text: "const a = 1;\n", truncated: false }}
              after={{ text: "const a = 2;\n", truncated: false }}
            />
          </WorkbenchFileContext.Provider>
          <WorkspacePanel
            open
            visible
            selected="results"
            select={select}
            close={vi.fn()}
            hasResults
            hasGoal={false}
            hasMembers={false}
            narrow={false}
            onAdopt={vi.fn()}
            fileRequest={{ relativePath: "src/app.ts", folderName: "wanex", nonce: 1 }}
            tools={{
              render: (input) => {
                renderedRequests.push(input);
                return <div data-ui-mock-tool={input.kind}>{input.requestedFile?.relativePath}</div>;
              },
            }}
          >
            <div>Results</div>
          </WorkspacePanel>
        </AppLanguageProvider>,
      ),
    );
    const openBtn = host.querySelector<HTMLButtonElement>('[data-ui-open-in-workbench="src/app.ts"]');
    expect(openBtn).not.toBeNull();
    await act(async () => openBtn!.click());
    expect(onOpenWorkbench).toHaveBeenCalledWith({ relativePath: "src/app.ts", folderName: "wanex" });
    expect(select).toHaveBeenCalledWith(expect.stringMatching(/^tool_/u));
    expect(renderedRequests).toContainEqual(
      expect.objectContaining({
        kind: "files",
        requestedFile: { relativePath: "src/app.ts", folderName: "wanex", nonce: 1 },
      }),
    );
  });

  it("commits persisted Workbench panel width on double-click reset and keyboard resize", async () => {
    const onResizeWidth = vi.fn();
    const onResizeCommit = vi.fn();
    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <WorkspacePanel
            open
            visible
            selected="results"
            select={vi.fn()}
            close={vi.fn()}
            hasResults
            hasGoal={false}
            hasMembers={false}
            narrow={false}
            onAdopt={vi.fn()}
            panelWidth={500}
            onResizeWidth={onResizeWidth}
            onResizeCommit={onResizeCommit}
          >
            <div>Results</div>
          </WorkspacePanel>
        </AppLanguageProvider>,
      ),
    );
    const handle = host.querySelector<HTMLDivElement>("[data-ui-workbench-resize]");
    expect(handle).not.toBeNull();
    await act(async () => {
      handle!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(onResizeCommit).toHaveBeenCalledWith(524);
    await act(async () => {
      handle!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(onResizeCommit).toHaveBeenLastCalledWith(undefined);
  });

  it("evaluates monthly reference budget thresholds and saves/clears budget in UsageSection", async () => {
    expect(evaluateMonthlyBudget(10, undefined)).toBeUndefined();
    expect(evaluateMonthlyBudget(10, 50)).toEqual({ percent: 20, clampedPercent: 20, tone: "normal" });
    expect(evaluateMonthlyBudget(42, 50)).toEqual({ percent: 84, clampedPercent: 84, tone: "warn" });
    expect(evaluateMonthlyBudget(60, 50)).toEqual({ percent: 120, clampedPercent: 100, tone: "exceeded" });

    const dispatch = vi.fn(async () => true);
    const client = {
      readUsageSummary: vi.fn(async () => ({
        kind: "web.usage-summary" as const,
        summary: {
          totals: {
            requests: 10,
            sessions: 2,
            inputTokens: 1_000_000,
            outputTokens: 200_000,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            reasoningTokens: 0,
            totalTokens: 1_200_000,
          },
          byModel: [
            {
              providerId: "openai",
              modelId: "gpt-4o",
              requests: 10,
              inputTokens: 1_000_000,
              outputTokens: 200_000,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              reasoningTokens: 0,
              totalTokens: 1_200_000,
            },
          ],
          byDay: [],
        },
      })),
    } as unknown as Client;
    const snapshot = {
      status: {
        ok: true,
        value: { state: { preferences: { theme: "light", density: "comfortable", monthlyBudgetUsd: 4 } } },
      },
      settings: { ok: false },
    } as unknown as Snapshot;

    await act(async () =>
      root.render(
        <AppLanguageProvider locale="en">
          <UsageSection client={client} snapshot={snapshot} dispatch={dispatch} />
        </AppLanguageProvider>,
      ),
    );
    const alert = host.querySelector("[data-ui-usage-budget-alert]");
    expect(alert?.textContent).toContain("Exceeded");
    const clearBtn = host.querySelector<HTMLButtonElement>("[data-ui-usage-budget-clear]");
    expect(clearBtn).not.toBeNull();
    await act(async () => clearBtn!.click());
    expect(dispatch).toHaveBeenCalledWith({
      type: "update-preferences",
      input: { preferences: { monthlyBudgetUsd: null } },
    });
  });

  it("supports structured search filters, filter-only browsing, badges, and highlight marks in CommandPalette", async () => {
    vi.useFakeTimers();
    try {
      const searchConversations = vi.fn(async () => ({
        kind: "web.conversation-search" as const,
        hits: [
          {
            sessionId: "ses_tg_filtered",
            title: "Telegram Deploy Notes",
            status: "active" as const,
            revision: 3,
            updatedAt: 5_000,
            matchedIn: "message" as const,
            snippet: "Review deploy rollback steps with care",
            messageId: "msg_tg_2",
            messageRole: "assistant" as const,
            messageSequence: 4,
            messageCreatedAt: 4_900,
            assistantId: "asst_reviewer",
            sourceKind: "channel" as const,
            channelId: "ch_tg_1",
            matchCount: 3,
          },
        ],
      }));
      const dispatchAction = vi.fn(async () => ({
        ok: true,
        action: "list-assistants",
        output: {
          kind: "web.assistant-library",
          result: {
            kind: "assistant.library",
            available: true,
            assistants: [
              {
                id: "asst_reviewer",
                name: "Code Reviewer",
                archived: false,
                revision: 1,
                updatedAt: 1,
                description: "",
                identity: "",
                workingRules: "",
                access: "read_only",
                toolPreferences: {
                  workspaceRead: true,
                  workspaceWrite: false,
                  workspaceExecute: false,
                  delegation: false,
                },
              },
            ],
          },
        },
      }));
      const listChannels = vi.fn(async () => [
        {
          channelId: "ch_tg_1",
          platform: "telegram" as const,
          label: "My Telegram",
          enabled: true,
          state: "online" as const,
          ownerBound: true,
          dmPolicy: "owner_only" as const,
          allowedPeerIds: [],
          allowGroups: false,
          supportsProactivePush: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ]);
      const onSelectSearchHit = vi.fn();
      const client = {
        searchConversations,
        dispatchAction,
        channelSettings: { listChannels },
      } as unknown as Client;
      const snapshot = {
        conversation: { sessionId: "ses_current" },
        view: {
          recentSessions: [],
          archivedSessions: [],
          commandPalette: { rows: [] },
          commandPreview: { updatedAt: 0 },
          commandExecution: { updatedAt: 0 },
          executionActivity: [],
        },
        team: { conversations: [] },
      } as unknown as Snapshot;

      await act(async () =>
        root.render(
          <AppLanguageProvider locale="en">
            <CommandPalette
              client={client}
              snapshot={snapshot}
              open
              busy={false}
              dispatch={vi.fn(async () => true)}
              returnFocusRef={{ current: null }}
              onClose={vi.fn()}
              onSelectSearchHit={onSelectSearchHit}
            />
          </AppLanguageProvider>,
        ),
      );

      const toggle = document.body.querySelector<HTMLButtonElement>("[data-ui-search-filter-toggle]");
      expect(toggle).not.toBeNull();
      await act(async () => {
        toggle!.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      const roleSelect = document.body.querySelector<HTMLButtonElement>('[data-ui-search-filter="role"]');
      const sourceSelect = document.body.querySelector<HTMLButtonElement>('[data-ui-search-filter="source"]');
      expect(roleSelect).not.toBeNull();
      expect(sourceSelect).not.toBeNull();
      expect(document.body.querySelector("select")).toBeNull();

      // Filter-only browse with empty query via Lunar Select dropdowns
      await chooseOption(roleSelect!, "assistant");
      await act(async () => {
        vi.advanceTimersByTime(50);
        await Promise.resolve();
      });
      await chooseOption(sourceSelect!, "channel:ch_tg_1");
      await act(async () => {
        vi.advanceTimersByTime(200);
        await Promise.resolve();
      });

      expect(searchConversations).toHaveBeenLastCalledWith(
        expect.objectContaining({
          query: "",
          includeArchived: true,
          role: "assistant",
          sourceKind: "channel",
          channelId: "ch_tg_1",
          limit: 20,
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );

      // Type multi-term query and verify highlight marks + metadata badges + jump callback
      const input = document.body.querySelector<HTMLInputElement>("[data-ui-command-search]")!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(input, "deploy rollback");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(200);
        await Promise.resolve();
      });

      const hit = document.body.querySelector<HTMLButtonElement>('[data-ui-search-result="search-message:ses_tg_filtered"]');
      expect(hit).not.toBeNull();
      expect(hit!.textContent).toContain("Assistant");
      expect(hit!.textContent).toContain("My Telegram");
      expect(hit!.textContent).toContain("Code Reviewer");
      expect(hit!.textContent).toContain("3 matches");
      const marks = [...hit!.querySelectorAll("mark")].map((node) => node.textContent?.toLowerCase());
      expect(marks).toContain("deploy");
      expect(marks).toContain("rollback");

      await act(async () => hit!.click());
      expect(onSelectSearchHit).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: "ses_tg_filtered", messageSequence: 4 }),
        "deploy rollback",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies inline keyword highlights on ConversationTimeline jumpTarget and ArchivedSection FTS5 preview", async () => {
    vi.useFakeTimers();
    const highlights = new Map<string, { readonly ranges: Range[] }>();
    class FakeHighlight {
      readonly ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    }
    vi.stubGlobal("CSS", { highlights });
    vi.stubGlobal("Highlight", FakeHighlight);

    try {
      // 1. Live ConversationTimeline jump highlights multi-term query inside target row
      const timelineSnapshot = {
        conversation: {
          sessionId: "ses_jump_hl",
          state: "idle",
          canSubmit: true,
          canCancel: false,
          canQueueFollowUp: false,
          historyExpanded: false,
          historyPage: { hasMore: false, limit: 20, liveRowsTruncated: false },
          historyRows: [
            {
              id: "msg_j1",
              role: "user",
              sequence: 1,
              status: "completed",
              createdAt: 1000,
              updatedAt: 1000,
              superseded: false,
              parts: [{ key: "p1", type: "text", text: "Deploy pipeline check" }],
              capabilityRequests: [],
            },
            {
              id: "msg_j2",
              role: "assistant",
              sequence: 2,
              status: "completed",
              createdAt: 2000,
              updatedAt: 2000,
              superseded: false,
              parts: [{ key: "p2", type: "text", text: "Always verify deploy hooks before rollback completes." }],
              capabilityRequests: [],
            },
          ],
        },
        view: {
          workspaceFolders: { available: false, canPick: false, folders: [] },
          theme: "light",
          motion: "reduce",
        },
        status: { ok: false },
        settings: { ok: false },
        plan: { proposal: { kind: "assistant.plan-proposal.none" } },
        workspaceFolders: { available: false, folders: [] },
      } as unknown as Snapshot;

      await act(async () =>
        root.render(
          <AppLanguageProvider locale="en">
            <ConversationTimeline
              snapshot={timelineSnapshot}
              dispatch={vi.fn(async () => true)}
              client={{} as unknown as Client}
              onSnapshot={vi.fn()}
              onError={vi.fn()}
              jumpTarget={{ sessionId: "ses_jump_hl", sequence: 2, nonce: 1, query: "deploy rollback" }}
              onJumpHandled={vi.fn()}
            />
          </AppLanguageProvider>,
        ),
      );
      const activeHighlight = highlights.get("wanex-find-active");
      expect(activeHighlight).toBeDefined();
      expect(activeHighlight!.ranges.length).toBeGreaterThanOrEqual(2);

      // 2. ArchivedSection runs FTS5 archived search and forwards highlightSequence + highlightQuery to preview
      const searchConversations = vi.fn(async () => ({
        kind: "web.conversation-search" as const,
        hits: [
          {
            sessionId: "ses_arch_fts",
            title: "Q4 Notes",
            status: "archived" as const,
            revision: 2,
            updatedAt: 3_000,
            matchedIn: "message" as const,
            snippet: "Hidden keyword invoice audit inside body",
            messageId: "msg_a2",
            messageRole: "assistant" as const,
            messageSequence: 2,
            messageCreatedAt: 2_900,
          },
        ],
      }));
      const readConversation = vi.fn(async () => ({
        kind: "web.conversation-read" as const,
        sessionId: "ses_arch_fts",
        conversation: {
          sessionId: "ses_arch_fts",
          historyRows: [
            {
              id: "msg_a1",
              role: "user" as const,
              sequence: 1,
              createdAt: 2_000,
              parts: [{ key: "k1", type: "text" as const, text: "Check notes" }],
            },
            {
              id: "msg_a2",
              role: "assistant" as const,
              sequence: 2,
              createdAt: 2_900,
              parts: [{ key: "k2", type: "text" as const, text: "Hidden keyword invoice audit inside body" }],
            },
          ],
        },
      }));
      const archiveSnapshot = {
        view: {
          archivedSessions: [
            {
              sessionId: "ses_arch_fts",
              label: "Q4 Notes",
              kind: "agent",
              status: "archived",
              revision: 2,
              createdAt: 1_000,
              updatedAt: 3_000,
              selected: false,
              archived: true,
            },
          ],
        },
      } as unknown as Snapshot;

      await act(async () =>
        root.render(
          <AppLanguageProvider locale="en">
            <ArchivedSection
              client={{ searchConversations, readConversation } as unknown as Client}
              snapshot={archiveSnapshot}
              dispatch={vi.fn(async () => true)}
            />
          </AppLanguageProvider>,
        ),
      );
      const searchInput = host.querySelector<HTMLInputElement>('input[type="search"]')!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(searchInput, "invoice audit");
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(200);
        await Promise.resolve();
      });

      expect(searchConversations).toHaveBeenCalledWith(
        { query: "invoice audit", includeArchived: true, archivedOnly: true, limit: 50 },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      const snippetEl = host.querySelector("[data-ui-archive-snippet]");
      expect(snippetEl?.textContent).toContain("invoice audit");
      expect([...snippetEl!.querySelectorAll("mark")].map((m) => m.textContent?.toLowerCase())).toEqual([
        "invoice",
        "audit",
      ]);

      const previewBtn = host.querySelector<HTMLButtonElement>('[data-ui-archive-preview="ses_arch_fts"]')!;
      await act(async () => {
        previewBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      const targetMessage = document.body.querySelector('[data-ui-archived-sequence="2"]');
      expect(targetMessage?.getAttribute("data-ui-search-target")).toBe("true");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    }
  });
});
