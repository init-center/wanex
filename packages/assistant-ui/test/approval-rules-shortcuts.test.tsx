// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ApprovalPanel } from "../src/ui/conversation/approval.js";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function approvalSnapshot(items: readonly Record<string, unknown>[]): Snapshot {
  return {
    conversation: {
      sessionId: "ses_approve",
      operation: {
        approvals: { items },
      },
    },
  } as unknown as Snapshot;
}

describe("Phase 2054: Batch deny, session rule buttons, and approval keyboard shortcuts", () => {
  it("supports Deny all batch action and session rule buttons (tool & command prefix)", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const dispatch = vi.fn(async () => true);

    const snapshot = approvalSnapshot([
      {
        approvalId: "apr_sched",
        approvalRevision: 1,
        availableDecisions: ["approve_once", "deny"],
        tool: { name: "manage_schedule", title: "Manage schedule" },
        presentation: { summary: "Create a scheduled task", details: [] },
      },
      {
        approvalId: "apr_exec",
        approvalRevision: 2,
        availableDecisions: ["approve_once", "deny"],
        tool: { name: "workspace_exec", title: "Run command" },
        presentation: { summary: "git status", details: [] },
      },
    ]);

    try {
      await act(async () =>
        root.render(
          <AppLanguageProvider locale="en">
            <ApprovalPanel snapshot={snapshot} dispatch={dispatch} />
          </AppLanguageProvider>,
        ),
      );

      // Session rule buttons render with exact rule kinds
      const toolRuleBtn = host.querySelector<HTMLButtonElement>('[data-ui-approval-rule="session_tool"]');
      const prefixRuleBtn = host.querySelector<HTMLButtonElement>('[data-ui-approval-rule="session_command_prefix"]');
      expect(toolRuleBtn).toBeTruthy();
      expect(prefixRuleBtn).toBeTruthy();

      await act(async () => prefixRuleBtn!.click());
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "resolve-conversation-approval",
          input: expect.objectContaining({
            sessionId: "ses_approve",
            approvalId: "apr_exec",
            expectedApprovalRevision: 2,
            decision: "approve_once",
            rememberRule: "session_command_prefix",
          }),
        }),
      );

      dispatch.mockClear();
      const denyAllBtn = host.querySelector<HTMLButtonElement>('[data-ui-approval-batch="deny"]')!;
      expect(denyAllBtn.textContent).toContain("2");
      await act(async () => denyAllBtn.click());
      expect(dispatch).toHaveBeenCalledTimes(2);
      expect(dispatch).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          type: "resolve-conversation-approval",
          input: expect.objectContaining({ approvalId: "apr_sched", decision: "deny" }),
        }),
      );
      expect(dispatch).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          type: "resolve-conversation-approval",
          input: expect.objectContaining({ approvalId: "apr_exec", decision: "deny" }),
        }),
      );
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("handles Y / N / A keyboard shortcuts safely and ignores typing inside inputs", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const textarea = document.createElement("textarea");
    document.body.append(host, textarea);
    const root = createRoot(host);
    const dispatch = vi.fn(async () => true);

    const snapshot = approvalSnapshot([
      {
        approvalId: "apr_single",
        approvalRevision: 4,
        availableDecisions: ["approve_once", "deny"],
        tool: { name: "manage_schedule", title: "Manage schedule" },
        presentation: { summary: "Create a scheduled task", details: [] },
      },
    ]);

    try {
      await act(async () =>
        root.render(
          <AppLanguageProvider locale="en">
            <ApprovalPanel snapshot={snapshot} dispatch={dispatch} />
          </AppLanguageProvider>,
        ),
      );

      // Typing inside a textarea, terminal, or menu must NOT trigger approval shortcuts
      await act(async () => {
        textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true }));
      });
      const terminal = document.createElement("div");
      terminal.setAttribute("data-ui-terminal", "");
      const terminalChild = document.createElement("div");
      terminal.append(terminalChild);
      document.body.append(terminal);
      await act(async () => {
        terminalChild.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true }));
      });
      terminal.remove();
      // Shift+Y, repeated keys, and IME keyCode 229 must NOT trigger approval shortcuts
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Y", shiftKey: true, bubbles: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", repeat: true, bubbles: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", keyCode: 229, bubbles: true }));
      });
      expect(dispatch).not.toHaveBeenCalled();

      // Rejected hotkey dispatch surfaces an alert instead of failing silently
      dispatch.mockResolvedValueOnce(false);
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true }));
      });
      expect(host.querySelector('[role="alert"]')).toBeTruthy();
      dispatch.mockClear();

      // Pressing Y on window approves once
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true }));
      });
      expect(dispatch).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "resolve-conversation-approval",
          input: expect.objectContaining({ approvalId: "apr_single", decision: "approve_once" }),
        }),
      );

      // Pressing N denies
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
      });
      expect(dispatch).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "resolve-conversation-approval",
          input: expect.objectContaining({ approvalId: "apr_single", decision: "deny" }),
        }),
      );

      // Pressing A remembers session tool rule for single non-directory item
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      });
      expect(dispatch).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "resolve-conversation-approval",
          input: expect.objectContaining({
            approvalId: "apr_single",
            decision: "approve_once",
            rememberRule: "session_tool",
          }),
        }),
      );

      // Closed keep-mounted popups and hidden/inert dialogs must NOT block Y/N/A shortcuts
      const hiddenPortal = document.createElement("div");
      hiddenPortal.hidden = true;
      const closedPopup = document.createElement("div");
      closedPopup.setAttribute("role", "dialog");
      closedPopup.setAttribute("data-closed", "");
      hiddenPortal.append(closedPopup);
      const hiddenWorkbench = document.createElement("aside");
      hiddenWorkbench.hidden = true;
      hiddenWorkbench.setAttribute("inert", "");
      hiddenWorkbench.setAttribute("role", "dialog");
      document.body.append(hiddenPortal, hiddenWorkbench);

      dispatch.mockClear();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true }));
      });
      expect(dispatch).toHaveBeenCalledTimes(1);

      // Real open dialog or settings panel MUST still block Y/N/A shortcuts
      const activeDialog = document.createElement("div");
      activeDialog.setAttribute("role", "dialog");
      document.body.append(activeDialog);
      dispatch.mockClear();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true }));
      });
      expect(dispatch).not.toHaveBeenCalled();
      activeDialog.remove();

      const settingsPanel = document.createElement("section");
      settingsPanel.setAttribute("data-ui-settings-panel", "");
      document.body.append(settingsPanel);
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
      });
      expect(dispatch).not.toHaveBeenCalled();
      settingsPanel.remove();
      hiddenPortal.remove();
      hiddenWorkbench.remove();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      textarea.remove();
    }
  });
});
