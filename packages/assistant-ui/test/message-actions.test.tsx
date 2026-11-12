// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vite-plus/test";
import { MessageActions } from "../src/ui/conversation/message-actions.js";
import { ProcessSummary, elapsedLabel } from "../src/ui/conversation/process-summary.js";
import { Reasoning } from "../src/ui/conversation/reasoning.js";
import { projectMessageClipboardText } from "../src/ui/conversation/content.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { idleConversation } from "../src/application/conversation/projection.js";

let root: Root;
let node: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true); node=document.createElement("div");document.body.append(node);root=createRoot(node); });
afterEach(async () => { await act(async()=>root.unmount());node.remove();vi.unstubAllGlobals(); });

it("copies a saved partial answer without claiming completion or including public reasoning", () => {
  expect(projectMessageClipboardText({id:"partial",role:"assistant",kind:"message",status:"partial",createdAt:1,updatedAt:2,capabilityRequests:[],parts:[
    {key:"text",type:"text",text:"Saved partial answer",outputPhase:"partial_answer"},
    {key:"reasoning",type:"reasoning",text:"Not answer text"},
  ]})).toBe("Saved partial answer");
});

it.each(["en", "zh-CN"] as const)("offers a distinct single continuation after truncation in %s, including reasoning-only replies", async locale => {
  const dispatch = vi.fn(async () => true);
  const conversation = { ...idleConversation("session"), operationId: "operation", state: "failed" as const, canContinue: true, canRegenerate: false };
  await act(async () => root.render(<AppLanguageProvider locale={locale}>
    <ProcessSummary state="failed" termination="output_limit" hasDetails hasAnswer={false}><Reasoning text="Preserved reasoning" active={false} visible /></ProcessSummary>
    <MessageActions rowId="reply" conversation={conversation} dispatch={dispatch} />
  </AppLanguageProvider>));
  expect(node.textContent).toContain(locale === "en" ? "Unfinished · Output limit reached" : "未完成 · 达到输出上限");
  expect(node.textContent).not.toContain(locale === "en" ? "Completed" : "已完成");
  expect(node.querySelector("[data-ui-copy-message]")).toBeNull();
  expect(node.querySelector("[data-ui-action='regenerate-conversation']")).toBeNull();
  const button = node.querySelector<HTMLButtonElement>("[data-ui-action='continue-conversation']")!;
  expect(button.textContent).toBe(locale === "en" ? "Continue" : "继续");
  await act(async () => { button.click(); button.click(); });
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "continue-conversation", input: { sessionId: "session", operationId: "operation" } });
});

it("renders a persisted timestamp, full date, and message actions below content without a client clock", async () => {
  const timestamp=Date.UTC(2026,9,15,6,13);
  const render=()=>root.render(<MessageActions rowId="reply" text="Answer" timestamp={timestamp} dispatch={async()=>true}/>);
  await act(async()=>render());
  const time=node.querySelector("time")!;
  expect(time.dateTime).toBe("2026-10-15T06:13:00.000Z");
  expect(time.title).toBe(new Date(timestamp).toLocaleString());
  expect(node.querySelector("footer [data-ui-copy-message='reply']")).not.toBeNull();
  const before=node.innerHTML;
  await act(async()=>render());
  expect(node.innerHTML).toBe(before);
  await act(async()=>root.render(<MessageActions rowId="missing" dispatch={async()=>true}/>));
  expect(node.querySelector("time")).toBeNull();
});

it("uses total durable elapsed time, omits invalid evidence and avoids empty disclosures", async () => {
  expect(elapsedLabel(1000,150000)).toBe("Total time 2m 29s");
  expect(elapsedLabel(1000,1001)).toBe("Total time <1s");
  for (const [start,end] of [[1000,999],[NaN,2000],[1000,undefined]]) expect(elapsedLabel(start,end)).toBeUndefined();
  await act(async()=>root.render(<ProcessSummary hasAnswer state="succeeded" createdAt={1000} finishedAt={24000} hasDetails={false}>{null}</ProcessSummary>));
  expect(node.textContent).toBe("Completed in 23s");
  expect(node.querySelector("button")).toBeNull();
});

it("collapses completed process by default and preserves reader-open reasoning across settlement", async () => {
  const render=(state:string,key="completed")=>root.render(<ProcessSummary hasAnswer key={key} state={state} createdAt={1000} finishedAt={24000} hasDetails>
    {visible => <Reasoning text="Public reasoning" active={state==="running"} visible={visible}/>}</ProcessSummary>);
  await act(async()=>render("succeeded"));
  expect(node.querySelector("[hidden]")).not.toBeNull();
  expect(node.querySelector("button")?.textContent).toContain("Completed in 23s");
  await act(async()=>node.querySelector("button")!.click());
  expect(node.querySelector("[hidden]")).toBeNull();
  expect(node.querySelector("details")).toBeNull();
  expect(node.querySelector('[aria-label="Reasoning content"]')?.textContent).toBe("Public reasoning");
  await act(async()=>render("running","active"));
  const toggle=node.querySelector("button")!;
  await act(async()=>{ toggle.click(); toggle.click(); });
  await act(async()=>render("succeeded","active"));
  expect(node.querySelector("[hidden]")).toBeNull();
  expect(node.querySelector("details")).toBeNull();
  expect(node.querySelector('[aria-label="Reasoning content"]')?.textContent).toBe("Public reasoning");
});


it("shows editing on questions, omits regeneration on successful answers and keeps failure retry", async () => {
  const { idleConversation } = await import("../src/application/conversation/projection.js");
  const edit = vi.fn();
  await act(async () => root.render(<MessageActions rowId="question" text="Question" onEdit={edit} dispatch={async () => true} />));
  await act(async () => node.querySelector<HTMLButtonElement>("[data-ui-edit-question]")!.click());
  expect(edit).toHaveBeenCalledTimes(1);
  const conversation = { ...idleConversation("session"), operationId: "operation", state: "succeeded" as const, canRegenerate: true };
  await act(async () => root.render(<MessageActions rowId="answer" conversation={conversation} dispatch={async () => true} />));
  expect(node.querySelector("[data-ui-action='regenerate-conversation']")).toBeNull();
  await act(async () => root.render(<MessageActions rowId="answer" conversation={{ ...conversation, state: "failed" }} dispatch={async () => true} />));
  expect(node.querySelector("[data-ui-action='regenerate-conversation']")).not.toBeNull();
});
