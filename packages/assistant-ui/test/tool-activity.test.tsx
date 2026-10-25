// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ToolActivity, type ConversationToolPart } from "../src/ui/conversation/tool-activity.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";

const tool = (key:string, action:"read"|"edit"="read",state:ConversationToolPart["state"]="succeeded"):ConversationToolPart => ({key,type:"tool",name:`workspace_${action}`,state,presentation:{summary:action==="read"?"Read file":"Apply changes",action,targets:[`${key}.ts`,`${key}.map`],details:[{label:"Scope",value:"Workspace"}]}});

it.each(["en", "zh-CN"] as const)("updates approval, continuation and failure without losing reader choice (%s)", async locale => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"), root = createRoot(container);
  const labels = locale === "en"
    ? ["Waiting for approval", "Approved, waiting to continue", "Could not continue"]
    : ["等待批准", "已批准，等待继续执行", "未能继续执行"];
  try {
    let disclosure: HTMLDetailsElement | null = null;
    for (const [index, state] of (["approval_required", "approved", "not_continued"] as const).entries()) {
      await act(async () => root.render(<AppLanguageProvider locale={locale}><ToolActivity tools={[tool("done", "edit"), tool("pending", "read", state)]} /></AppLanguageProvider>));
      expect(container.querySelector('[data-ui-tool-key="done"]')?.getAttribute("data-ui-tool-state")).toBe("succeeded");
      const row = container.querySelector('[data-ui-tool-key="pending"]')!;
      expect(row.textContent).toContain(labels[index]);
      if (index === 0) {
        disclosure = row.querySelector("details")!;
        await act(async () => { disclosure!.open = true; disclosure!.dispatchEvent(new Event("toggle")); });
      } else {
        expect(row.querySelector("details")).toBe(disclosure);
        expect(disclosure!.open).toBe(true);
      }
    }
    expect(container.textContent).not.toContain(labels[0]);
    expect(container.textContent).not.toContain(labels[1]);
  } finally { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); }
});

it("renders semantic groups and keeps independently expanded operation details through append and settlement",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const container = document.createElement("div");document.body.append(container);
  const root = createRoot(container);
  try {
    const render = async (tools:readonly ConversationToolPart[]) => {await act(async()=>root.render(<ToolActivity tools={tools}/>));};
    await render([tool("a","read","running")]);
    expect(container.querySelector('[data-ui-tool-action="read"]')).not.toBeNull();
    expect(container.textContent).toContain("Running");
    const disclosure=container.querySelector<HTMLDetailsElement>("details")!;
    await act(async()=>{disclosure.open=true;disclosure.dispatchEvent(new Event("toggle"));});
    await render([tool("a"),tool("b","edit","running")]);
    expect(container.querySelector("button")?.textContent).toContain("1 file read · 1 change operation");
    expect(container.querySelector<HTMLDetailsElement>('[data-ui-tool-key="a"] details')!.open).toBe(true);
    await render([tool("a"),tool("b","edit")]);
    expect(container.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector<HTMLDetailsElement>('[data-ui-tool-key="a"] details')!.open).toBe(true);
    await act(async()=>container.querySelector<HTMLButtonElement>("button")!.click());
    await render([tool("a"),tool("b","edit"),tool("c")]);
    expect(container.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
  } finally {await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();}
});

it("keeps semantic icons alongside failed/recovery status and never invents semantics from a tool name",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const container=document.createElement("div");const root=createRoot(container);
  try {
    await act(async()=>root.render(<ToolActivity tools={[tool("a","read","failed"),tool("b","edit","needs_attention"),{key:"unknown",type:"tool",name:"bash",state:"succeeded"}]}/>));
    expect(container.querySelector('[data-ui-tool="workspace_read"] [data-ui-tool-action="read"]')).not.toBeNull();
    expect(container.textContent).toContain("Failed");
    expect(container.textContent).toContain("Needs recovery review");
    expect(container.querySelector('[data-ui-tool="bash"] [data-ui-tool-action="tool"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Ran");
  } finally {await act(async()=>root.unmount());vi.unstubAllGlobals();}
});

it("folds a trusted single-value result without requiring a rich-detail capability", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"); const root = createRoot(container);
  try {
    await act(async () => root.render(<ToolActivity tools={[{
      key: "review", type: "tool", name: "workspace_review_changeset", state: "succeeded", detailRef: "review-ref",
      presentation: { summary: "Review changes", action: "review", targets: ["project"], details: [{ label: "Files", value: "2 changed" }] },
      activityMessages: { summary: { code: "review_changes" }, details: [{ label: { type: "text", text: "Files" }, value: { type: "text", text: "2 changed" } }] },
    }]} />));
    const details = container.querySelector("details")!;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector("dd")?.textContent).toBe("2 changed");
    expect(details.querySelector("ul")?.textContent).toContain("project");
    await act(async () => { details.open = true; details.dispatchEvent(new Event("toggle")); });
    expect(details.open).toBe(true);
  } finally {await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();}
});

it("does not make an unsupported detail reference expandable when it has no semantic result", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"); const root = createRoot(container);
  try {
    await act(async () => root.render(<ToolActivity tools={[{ key: "unknown-detail", type: "tool", name: "custom_tool", state: "succeeded", detailRef: "ref" }]} />));
    expect(container.querySelector("details")).toBeNull();
    expect(container.querySelector(".step-arrow")).toBeNull();
  } finally {await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();}
});

it("preserves authored metadata even when its text happens to match a state label", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"), root = createRoot(container);
  try {
    await act(async () => root.render(<ToolActivity tools={[{
      key: "raw", type: "tool", name: "custom", state: "succeeded",
      presentation: { summary: "Custom operation", details: [{ label: "Document title", value: "Completed" }] },
    }]} />));
    expect(container.querySelector("details")?.open).toBe(false);
    expect(container.querySelector("dd")?.textContent).toBe("Completed");
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});
