// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { idleConversation } from "../src/application/conversation/projection.js";
import type { ConversationViewModel } from "../src/application/model.js";
import { ConversationActivity } from "../src/ui/conversation/activity.js";
import { MessageActions } from "../src/ui/conversation/message-actions.js";
import { stream } from "./support/stream.js";
import type { DispatchAction } from "../src/ui/shared/action.js";

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals(); container.remove();
});
const running = (): ConversationViewModel => ({ ...idleConversation("session"), operationId: "operation", state: "running", canCancel: true });
const render = async (conversation: ConversationViewModel, dispatch: DispatchAction = async () => true) => {
  await act(async () => root.render(<ConversationActivity conversation={conversation} dispatch={dispatch} />));
};

describe("one assistant activity area", () => {
  it("shows delegated progress once and retains a later failed admission beside completed children", async () => {
    const parts = [{ key: "delegate", type: "tool" as const, name: "agent_delegate", state: "waiting" as const }];
    await act(async () => root.render(<ConversationActivity conversation={{ ...running(), state: "waiting" }}
      dispatch={async () => true} parts={parts}
      childTasks={[{ id: "child", name: "Review", state: "running", text: "", truncated: false }]} />));
    expect(container.textContent).toContain("Working on delegated tasks");
    expect(container.querySelector("[data-ui-tool]")).toBeNull();
    expect(container.querySelector("[data-ui-process-summary] > button")).toBeNull();
    await act(async () => root.render(<ConversationActivity conversation={running()}
      dispatch={async () => true} parts={[{ ...parts[0]!, state: "failed" }]}
      childTasks={[{ id: "child", name: "Review", state: "succeeded", text: "Done", truncated: false }]} />));
    expect(container.querySelector("[data-ui-tool]")).not.toBeNull();
    expect(container.textContent).toContain("Delegate tasks");
    expect(container.textContent).not.toContain("Working on delegated tasks");
  });
  it.each(["running", "approval_required", "approved", "waiting"] as const)("uses authoritative %s tools rather than stale streamed reasoning for activity", async state => {
    const parts = [
      { key: "tool", type: "tool" as const, name: "workspace_read_text", state },
      { key: "stream:0", type: "reasoning" as const, text: "Earlier thought" },
    ];
    await act(async () => root.render(<ConversationActivity conversation={{ ...running(), transientAssistant: stream("Earlier thought", "reasoning") }} dispatch={async () => true} parts={parts} />));
    const toggle = container.querySelector<HTMLButtonElement>('[data-ui-process-summary] > button')!;
    expect(toggle.textContent).toContain(state === "running" ? "Executing tools" : state === "approval_required" ? "Waiting for approval" : "Waiting to continue");
    expect(toggle.querySelector(state === "running" ? '[data-ui-moon=working]' : '[data-ui-moon=waiting]')).not.toBeNull();
    expect(toggle.querySelector('[data-ui-icon=Brain], [data-ui-icon=LoaderCircle]')).toBeNull();
    expect(Boolean(toggle.querySelector('[role="status"]')?.className)).toBe(state === "running");
    if (toggle.getAttribute("aria-expanded") === "false") await act(async () => toggle.click());
    expect(container.querySelector('[data-ui-reasoning]')?.getAttribute("aria-busy")).toBe("false");
    expect(container.querySelectorAll('details[data-ui-reasoning]')).toHaveLength(0);
    expect(container.querySelector('[data-ui-conversation-progress]')).toBeNull();
  });
  it.each([true, false])("retains explicit reader choice through further reasoning and settlement (open=%s)", async open => {
    const parts = [{key:"stream:0",type:"reasoning" as const,text:"First thought"}];
    const show = async (state: string, next = parts) => act(async () => root.render(<ConversationActivity
      conversation={{ ...running(), transientAssistant: stream("Second thought", "reasoning") }} dispatch={async () => true} parts={next}
      process={{state,createdAt:1000,...(state === "succeeded" ? {finishedAt:24000} : {})}} />));
    await show("running");
    const toggle = container.querySelector<HTMLButtonElement>('[data-ui-process-summary] > button')!;
    await act(async () => { toggle.click(); if (open) toggle.click(); });
    await show("running", [...parts, {key:"second",type:"reasoning",text:"Second thought"}]);
    expect(toggle.getAttribute("aria-expanded")).toBe(String(open));
    await show("succeeded");
    expect(container.querySelector('[data-ui-process-summary] > button')).toBe(toggle);
    expect(toggle.textContent).toBe("Completed · Total time 23s");
    expect(toggle.getAttribute("aria-expanded")).toBe(String(open));
    expect(container.querySelectorAll('[aria-busy="true"]')).toHaveLength(0);
  });
  it("keeps the slow response hint without a duplicate progress spinner or empty disclosure", async () => {
    vi.useFakeTimers();
    try {
      await render(running());
      expect(container.querySelector('[data-ui-process-summary] > button')).toBeNull();
      expect(container.querySelectorAll('[data-ui-moon="working"]')).toHaveLength(1);
      await act(async () => vi.advanceTimersByTime(15_000));
      expect(container.textContent).toContain("taking longer than usual");
      expect(container.querySelectorAll('[data-ui-moon="working"]')).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
  it("uses one process entry across reasoning, tools and further reasoning in chronological order", async () => {
    const parts = [
      { key: "first", type: "reasoning" as const, text: "First thought" },
      { key: "comment", type: "text" as const, text: "Inspect the files", outputPhase: "commentary" as const },
      { key: "tool", type: "tool" as const, name: "workspace_read_text", state: "succeeded" as const },
      { key: "stream:0", type: "reasoning" as const, text: "Second thought" },
    ];
    await act(async () => root.render(<ConversationActivity conversation={{ ...running(), transientAssistant: stream("Second thought", "reasoning") }} dispatch={async () => true} parts={parts} />));
    const toggle = container.querySelector<HTMLButtonElement>('[data-ui-process-summary] > button')!;
    expect(toggle).not.toBeNull();
    expect(toggle.textContent).toContain("Thinking");
    expect(toggle.getAttribute("aria-label")).toBe("Thinking · 1 step");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelectorAll('[data-ui-process-summary] > button')).toHaveLength(1);
    expect(container.querySelectorAll('details[data-ui-reasoning]')).toHaveLength(0);
    expect(container.textContent).toMatch(/First thought.*Inspect the files.*Workspace read text.*Second thought/s);
    const reasoning = container.querySelectorAll('[aria-label="Reasoning content"]');
    expect([...reasoning].map(node => node.getAttribute("aria-busy"))).toEqual(["false", "true"]);
  });
  it("keeps reader-open tool details visible when the enclosing response settles", async () => {
    const parts = [{key:"read",type:"tool" as const,name:"workspace_read_text",state:"running" as const,presentation:{summary:"Read file",action:"read" as const,targets:["README.md"],details:[{label:"Current activity",value:"Scanning README.md"}]}}];
    await act(async()=>root.render(<ConversationActivity conversation={running()} dispatch={async()=>true} parts={parts}/>));
    const toggle = container.querySelector<HTMLButtonElement>('[data-ui-process-summary] > button')!;
    await act(async()=>{ toggle.click(); toggle.click(); });
    expect(container.textContent).toContain("Scanning README.md");
    await act(async()=>root.render(<ConversationActivity conversation={{...running(),state:"succeeded"}} dispatch={async()=>true} parts={[{...parts[0]!,state:"succeeded"}]} process={{state:"succeeded",createdAt:1000,finishedAt:2000}}/>));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Scanning README.md");
    expect(toggle.closest("[hidden]")).toBeNull();
  });
  it("does not promote recovered or historical tool failures to whole-response attention", async () => {
    const parts = [
      { key: "failed", type: "tool" as const, name: "workspace_request_access", state: "failed" as const },
      { key: "waiting", type: "tool" as const, name: "workspace_request_access", state: "waiting" as const },
      { key: "succeeded", type: "tool" as const, name: "workspace_request_access", state: "succeeded" as const },
      { key: "answer", type: "text" as const, text: "The request is complete.", outputPhase: "final_answer" as const },
    ];
    await act(async () => root.render(<ConversationActivity
      conversation={{ ...running(), state: "succeeded" }}
      dispatch={async () => true}
      parts={parts}
      process={{ state: "succeeded", createdAt: 1000, finishedAt: 24000 }}
    />));
    const toggle = container.querySelector<HTMLButtonElement>('[data-ui-process-summary] > button')!;
    expect(toggle.textContent).toBe("Completed · Total time 23s · 3 steps");
    expect(toggle.textContent).not.toContain("Some steps need attention");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });
  it("transitions from waiting to real reasoning without an empty disclosure or duplicate loader", async () => {
    await render(running());
    expect(container.querySelectorAll('[data-ui-conversation-activity]')).toHaveLength(1);
    expect(container.textContent).toContain("Waiting for response");
    expect(container.querySelector('[data-ui-reasoning]')).toBeNull();
    expect(container.querySelector('[data-ui-process-indicator="model"] [data-ui-moon=working]')).not.toBeNull();
    expect(container.querySelector('[data-ui-icon=Brain], [data-ui-icon=LoaderCircle]')).toBeNull();
    await render({ ...running(), transientAssistant: stream("Actual returned reasoning", "reasoning") });
    const disclosure = container.querySelector<HTMLButtonElement>('[data-ui-process-summary] > button')!;
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(disclosure.textContent).toContain("Thinking");
    expect(disclosure.querySelector('[data-ui-process-indicator="model"] [data-ui-moon=working]')).not.toBeNull();
    expect(disclosure.querySelectorAll('[data-ui-process-indicator] [data-ui-icon=ChevronDown]')).toHaveLength(1);
    expect(disclosure.querySelector(':scope > svg')).toBeNull();
    expect(container.querySelector('[data-ui-conversation-progress]')).toBeNull();
    expect(container.querySelector('[data-ui-reasoning]')?.textContent).toContain("Actual returned reasoning");
    await render({ ...running(), transientAssistant: {
      ...stream("Actual returned reasoning", "reasoning", 2), phase: "text",
    } });
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-ui-conversation-progress]')).toBeNull();
    expect(disclosure.querySelector('[data-ui-icon=Brain], [data-ui-icon=LoaderCircle]')).toBeNull();
  });

  it.each(["queued", "cancel_requested"] as const)("keeps %s distinct from model thinking without a rotating loader", async state => {
    await render({ ...running(), state });
    const indicator = container.querySelector('[data-ui-process-indicator="waiting"]');
    expect(indicator?.querySelector('[data-ui-moon=waiting]')).not.toBeNull();
    expect(container.querySelector('[data-ui-icon=Atom], [data-ui-icon=Brain], [data-ui-icon=LoaderCircle]')).toBeNull();
    expect(container.querySelector('[data-ui-process-summary] > button')).toBeNull();
  });

  it("renders streamed reasoning Markdown and retains code controls and the reader through an unfinished fence", async () => {
    const source = '## Check the file\n\n- Read **the baseline** with `workspace_read_text`\n- Compare the result\n\n```typescript\nconst answer = 42;';
    await render({ ...running(), transientAssistant: stream(source, "reasoning") });
    const viewport = container.querySelector<HTMLElement>('[data-ui-reasoning]')!;
    expect(viewport.querySelector('h2')?.textContent).toBe("Check the file");
    expect(viewport.querySelectorAll('li')).toHaveLength(2);
    expect(viewport.querySelector('strong')?.textContent).toBe("the baseline");
    expect(viewport.querySelector('li code')?.textContent).toBe("workspace_read_text");
    expect(viewport.querySelector('pre code')?.textContent).toBe("const answer = 42;\n");
    expect(viewport.getAttribute("data-ui-reasoning-expanded")).toBe("true");
    expect(container.querySelector(`[aria-controls="${viewport.id}"]`)).toBeNull();
    const wrap = viewport.querySelector<HTMLButtonElement>('[data-ui-code-wrap]')!;
    Object.defineProperties(viewport, { scrollHeight: { configurable: true, value: 800 }, clientHeight: { configurable: true, value: 200 } });
    viewport.scrollTop = 100;
    await act(async () => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 })); wrap.focus(); wrap.click(); });
    await render({ ...running(), transientAssistant: stream(source + '\nconsole.log(answer);\n```\n\nReady.', "reasoning", 2) });
    expect(container.querySelector('[data-ui-reasoning]')).toBe(viewport);
    expect(viewport.scrollTop).toBe(100);
    expect(viewport.querySelector('[data-ui-code-wrap]')).toBe(wrap);
    expect(wrap.getAttribute('aria-pressed')).toBe("true");
    expect(document.activeElement).toBe(wrap);
    expect(viewport.querySelector('pre code')?.textContent).toBe("const answer = 42;\nconsole.log(answer);\n");
  });

  it("renders stored reasoning with the same safe GFM and MathML boundary as replies", async () => {
    const text = '| Step | State |\n| --- | --- |\n| Read | Done |\n\n- [x] Checked\n\n$E=mc^2$\n\n![private](https://external.invalid/image.png)\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[unsafe](javascript:alert%281%29)';
    await act(async () => root.render(<ConversationActivity conversation={{ ...running(), state: "succeeded" }}
      dispatch={async () => true} parts={[{ key: "stored", type: "reasoning", text }]} />));
    const viewport = container.querySelector('[data-ui-reasoning]')!;
    expect(viewport.getAttribute("aria-busy")).toBe("false");
    expect(viewport.querySelectorAll('table td')).toHaveLength(2);
    expect(viewport.querySelector<HTMLInputElement>('input[type="checkbox"]')?.disabled).toBe(true);
    await vi.waitFor(() => {
      expect(viewport.querySelector('math')).not.toBeNull();
    });
    expect(viewport.querySelector('img, script, [onerror], a[href^="javascript:"]')).toBeNull();
  });

  it("flows live reasoning without a toggle, preserving the same reader as the stream grows", async () => {
    await render({ ...running(), transientAssistant: stream("First thought", "reasoning") });
    const viewport = container.querySelector<HTMLElement>('[data-ui-reasoning]')!;
    expect(viewport.getAttribute("data-ui-reasoning-expanded")).toBe("true");
    expect(viewport.hasAttribute("inert")).toBe(false);
    expect(container.querySelector(`[aria-controls="${viewport.id}"]`)).toBeNull();
    viewport.focus();
    await render({ ...running(), transientAssistant: stream("First thought\nAnother thought", "reasoning", 2) });
    expect(container.querySelector('[data-ui-reasoning]')).toBe(viewport);
    expect(viewport.getAttribute("data-ui-reasoning-expanded")).toBe("true");
    expect(document.activeElement).toBe(viewport);
  });

  it("shows completed tool rows while the response is still running and does not open their output bodies", async () => {
    const parts = ["README.md", "src/index.ts"].map((path, index) => ({
      key: `tool-${index}`, type: "tool" as const, name: "workspace_read_text", state: "succeeded" as const,
      presentation: { summary: "Read file", action: "read" as const, targets: [path], details: [{ label: "Output", value: "Captured output" }] },
    }));
    await act(async () => root.render(<ConversationActivity conversation={running()} dispatch={async () => true} parts={parts} />));
    expect(container.querySelector('[data-ui-process-summary] > button')?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-ui-tool-group-toggle]')?.getAttribute("aria-expanded")).toBe("true");
    for (const row of container.querySelectorAll('[data-ui-tool]')) expect(row.closest("[hidden]")).toBeNull();
    expect(container.querySelectorAll('details[open]')).toHaveLength(0);
    const group = container.querySelector<HTMLButtonElement>('[data-ui-tool-group-toggle]')!;
    await act(async () => group.click());
    await act(async () => root.render(<ConversationActivity conversation={running()} dispatch={async () => true} parts={[...parts, { ...parts[0]!, key: "next", state: "running" }]} />));
    expect(group.getAttribute("aria-expanded")).toBe("false");
  });

  it.each(["", " \n "])("does not turn empty reasoning %j into a disclosure", async text => {
    await render({ ...running(), transientAssistant: stream(text, "reasoning") });
    expect(container.querySelector('[data-ui-process-summary] > button')).toBeNull();
    expect(container.querySelector('[data-ui-reasoning]')).toBeNull();
  });

  it("keeps a completed process visible without an answer, including commentary-only output", async () => {
    const parts = [
      { key: "reason", type: "reasoning" as const, text: "Inspecting the file." },
      { key: "comment", type: "text" as const, outputPhase: "commentary" as const, text: "Reading README.md" },
    ];
    const show = (next = parts) => act(async () => root.render(<ConversationActivity
      conversation={{ ...running(), state: "succeeded" }} dispatch={async () => true} parts={next} />));
    await show();
    expect(container.querySelector('[data-ui-reasoning]')?.closest("[hidden]")).toBeNull();
    expect(container.querySelector('[data-ui-process-summary] > button')?.getAttribute("aria-expanded")).toBe("true");
  });

  it("honors upward input before a reasoning delta and does not count automatic scrolling as reader interaction", async () => {
    const show = async (text: string, state: ConversationViewModel["state"] = "running") => act(async () => root.render(<ConversationActivity
      conversation={{ ...running(), state, transientAssistant: stream(text, "reasoning") }} dispatch={async () => true}
      parts={[{ key: "stream:0", type: "reasoning", text }, { key: "answer", type: "text", text: "Answer" }]} />));
    await show("First thought");
    const viewport = container.querySelector<HTMLElement>('[data-ui-reasoning]')!;
    Object.defineProperties(viewport, { scrollHeight: { configurable: true, value: 800 }, clientHeight: { configurable: true, value: 200 } });
    await show("More thought");
    await act(async () => viewport.dispatchEvent(new Event("scroll")));
    await show("More thought", "succeeded");
    expect(container.querySelector('[data-ui-process-summary] > button')?.getAttribute("aria-expanded")).toBe("false");
    await show("Next thought");
    const current = container.querySelector<HTMLElement>('[data-ui-reasoning]')!;
    Object.defineProperties(current, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { configurable: true, value: 200 } });
    current.scrollTop = 600;
    await act(async () => current.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 })));
    await show("New text before the native scroll event");
    expect(current.scrollTop).toBe(600);
    await show("New text before the native scroll event", "succeeded");
    expect(container.querySelector('[data-ui-process-summary] > button')?.getAttribute("aria-expanded")).toBe("true");
  });

  it("places retry beside the failure, suppresses duplicate clicks, and keeps it retryable after rejection", async () => {
    let resolve: ((accepted: boolean) => void) | undefined;
    const dispatch = vi.fn<DispatchAction>(() => new Promise<boolean>(done => { resolve = done; }));
    const base = running();
    const failed = { ...base, state: "failed" as const, canRegenerate: true, operation: { kind: "assistant.conversation-operation" as const, sessionId: "session", operationId: "operation", state: "failed" as const, createdAt: 1, updatedAt: 2, transcript: { rows: [], totalRows: 0, truncated: false }, capabilities: { terminal: true, cancellable: false, regeneratable: true, steerable: false }, error: { code: "provider_server" as const, category: "runtime" as const, message: "The model service returned an error." } } };
    await act(async () => root.render(<><ConversationActivity conversation={failed} dispatch={dispatch} />
      <MessageActions rowId="operation" conversation={failed} dispatch={dispatch} /></>));
    const retry = container.querySelector<HTMLButtonElement>('[data-ui-action="regenerate-conversation"]')!;
    await act(async () => { retry.click(); retry.click(); });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "regenerate-conversation", input: { sessionId: "session", operationId: "operation" } });
    expect(retry.disabled).toBe(true);
    await act(async () => resolve!(false));
    expect(retry.disabled).toBe(false);
    expect(container.textContent).toContain("retry could not be started");
    expect(container.textContent).toContain("model service returned an error");
  });

  it("does not turn ambiguous recovery into a retry action", async () => {
    const dispatch = vi.fn<DispatchAction>(async () => true);
    await render({ ...running(), state: "recovery_required", canRegenerate: true }, dispatch);
    expect(container.textContent).toContain("needs recovery review");
    expect(container.querySelector('[data-ui-action="regenerate-conversation"]')).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });
});


it("shows one reconnect status and keeps the turn active without a slow-response duplicate", async () => {
  vi.useFakeTimers();
  try {
    await render({ ...running(), transientAssistant: { ...stream("", "text"), parts: [], phase: "reconnecting", reconnect: { retryCount: 2, maxRetries: 5 } } });
    expect(container.querySelector("[data-ui-process-summary]")?.textContent).toContain("Reconnecting 2/5");
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(container.querySelector('[data-ui-conversation-progress]')).toBeNull();
    expect(container.querySelector('[data-ui-conversation-failure]')).toBeNull();
    await render({ ...running(), transientAssistant: stream("Fresh thought", "reasoning") });
    expect(container.textContent).not.toContain("Reconnecting");
    expect(container.textContent).toContain("Thinking");
  } finally { vi.useRealTimers(); }
});
