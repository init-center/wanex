// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { ApprovalPanel } from "../src/ui/conversation/approval.js";
import { UserInputCard } from "../src/ui/composer/user-input.js";
import { DockedSideQuery } from "../src/ui/conversation-actions/panel.js";
import type { Snapshot } from "../src/application/model.js";

async function harness(run: (host: HTMLElement, render: (node: ReactNode) => Promise<void>) => Promise<void>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try { await run(host, async node => { await act(async () => root.render(<AppLanguageProvider locale="en">{node}</AppLanguageProvider>)); }); }
  finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
}

it("locks duplicate temporary questions, keeps safe local failures and requires explicit retry", async () => {
  await harness(async (host, render) => {
    let finish!: (accepted: boolean) => void;
    const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
    const snapshot = { conversation: { sessionId: "session" }, sideQuery: { state: "idle" }, view: { sideQueryCanStart: true } } as unknown as Snapshot;
    await render(<DockedSideQuery open snapshot={snapshot} busy={false} dispatch={dispatch} draft={{ "aside.question": "Question" }} changeDraft={vi.fn()} onClose={vi.fn()} onAdopt={vi.fn()}/>);
    const form = host.querySelector<HTMLFormElement>("form")!;
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "start-side-query", input: { question: "Question" } });
    await act(async () => finish(false));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm");
    expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Question");
    dispatch.mockRejectedValueOnce(new Error("PRIVATE_ASIDE_ERROR"));
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(host.textContent).not.toContain("PRIVATE_ASIDE_ERROR");
    expect(dispatch).toHaveBeenCalledTimes(2);
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => finish(true));
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(dispatch).toHaveBeenCalledTimes(3);
  });
});

it("keeps exact approval identity, locks synchronous duplicate presses and isolates late failures", async () => {
  await harness(async (host, render) => {
    const pending: ((accepted: boolean) => void)[] = [];
    const dispatch = vi.fn(() => new Promise<boolean>(resolve => pending.push(resolve)));
    const snapshot = (id: string, revision: number) => ({ conversation: { sessionId: "session", operation: { approvals: { items: [{ approvalId: id, approvalRevision: revision,
      tool: { name: "workspace_exec", title: "Run command" }, presentation: { summary: "Execute reviewed command", details: [] }, availableDecisions: ["approve_once", "deny"],
    }] } } } }) as unknown as Snapshot;
    await render(<ApprovalPanel docked snapshot={snapshot("first", 7)} dispatch={dispatch}/>);
    const first = host.querySelector<HTMLButtonElement>('[data-ui-approval-decision="approve_once"]')!;
    first.focus();
    await act(async () => { first.click(); first.click(); });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "resolve-conversation-approval", input: {
      sessionId: "session", approvalId: "first", expectedApprovalRevision: 7, decision: "approve_once", reason: "User allowed this request once",
    } });
    await act(async () => pending[0]!(false));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm");
    expect(first.disabled).toBe(false);
    expect(document.activeElement).toBe(first);
    await act(async () => first.click());
    expect(dispatch).toHaveBeenCalledTimes(2);
    await render(<ApprovalPanel docked snapshot={snapshot("second", 8)} dispatch={dispatch}/>);
    await act(async () => pending[1]!(false));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('[data-ui-approval-decision="approve_once"]')?.disabled).toBe(false);
  });
});

it("offers safe local approval retry after a transport exception without replaying", async () => {
  await harness(async (host, render) => {
    const dispatch = vi.fn(async () => { throw new Error("private diagnostic"); });
    const snapshot = { conversation: { sessionId: "session", operation: { approvals: { items: [{ approvalId: "first", approvalRevision: 7,
      tool: { name: "workspace_exec", title: "Run command" }, presentation: { summary: "Execute reviewed command", details: [] }, availableDecisions: ["deny"],
    }] } } } } as unknown as Snapshot;
    await render(<ApprovalPanel docked snapshot={snapshot} dispatch={dispatch}/>);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-ui-approval-decision="deny"]')!.click());
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain("private diagnostic");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm");
  });
});

it("does not erase a newer answer draft when an old mounted request is acknowledged", async () => {
  await harness(async (host, render) => {
    let finish!: (accepted: boolean) => void;
    const dispatch = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; })), drafts = new Map();
    const request = { requestId: "scope", state: "pending" as const, questions: [{ id: "one", question: "Choose", options: [{ id: "first", label: "First" }] }] };
    const card = (key: string) => <UserInputCard key={key} request={request} sessionId="session" dispatch={dispatch} drafts={drafts} onStop={vi.fn()}/>;
    await render(card("old"));
    await act(async () => host.querySelector('h2')!.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true })));
    await act(async () => { host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
    expect(dispatch).toHaveBeenCalledTimes(1);
    await render(card("new"));
    await act(async () => host.querySelector('h2')!.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true })));
    const newer = drafts.get("user-input:session:scope");
    await act(async () => finish(true));
    expect(drafts.get("user-input:session:scope")).toBe(newer);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  });
});
