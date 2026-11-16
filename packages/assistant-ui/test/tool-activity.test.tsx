import { disclosureOpen, setDisclosureOpen } from "./support/disclosure.js";
// @vitest-environment happy-dom
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ToolActivity, type ConversationToolPart } from "../src/ui/conversation/tool-activity.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";

const tool = (key:string, action:"read"|"edit"="read",state:ConversationToolPart["state"]="succeeded"):ConversationToolPart => ({key,type:"tool",name:`workspace_${action}`,state,presentation:{summary:action==="read"?"Read file":"Apply changes",action,targets:[`${key}.ts`,`${key}.map`],details:[{label:"Scope",value:"Workspace"}]}});

it("commits inherited expansion immediately and retains an explicit reader choice", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"), root = createRoot(container);
  const committed: (string | null | undefined)[] = [];
  function Owner({ open }: { open: boolean }) {
    useLayoutEffect(() => { committed.push(container.querySelector('[data-ui-tool-group-toggle]')?.getAttribute('aria-expanded')); });
    return <ToolActivity tools={[tool("a"), tool("b")]} expandedByDefault={open}/>;
  }
  try {
    await act(async () => root.render(<Owner open={false}/>));
    await act(async () => root.render(<Owner open/>));
    expect(committed).toEqual(["false", "true"]);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-ui-tool-group-toggle]')!.click());
    await act(async () => root.render(<Owner open={false}/>));
    await act(async () => root.render(<Owner open/>));
    expect(container.querySelector('[data-ui-tool-group-toggle]')?.getAttribute('aria-expanded')).toBe('false');
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

it.each(["en", "zh-CN"] as const)("updates approval, continuation and failure without losing reader choice (%s)", async locale => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"), root = createRoot(container);
  const labels = locale === "en"
    ? ["Waiting for approval", "Approved, waiting to continue", "Could not continue"]
    : ["等待批准", "已批准，等待继续执行", "未能继续执行"];
  try {
    let disclosure: HTMLElement | null = null;
    for (const [index, state] of (["approval_required", "approved", "not_continued"] as const).entries()) {
      await act(async () => root.render(<AppLanguageProvider locale={locale}><ToolActivity tools={[tool("done", "edit"), tool("pending", "read", state)]} /></AppLanguageProvider>));
      expect(container.querySelector('[data-ui-tool-key="done"]')?.getAttribute("data-ui-tool-state")).toBe("succeeded");
      const row = container.querySelector('[data-ui-tool-key="pending"]')!;
      expect(row.textContent).toContain(labels[index]);
      if (index === 0) {
        disclosure = row.querySelector("[data-ui-disclosure]")!;
        await act(async () => { setDisclosureOpen(disclosure, true);  });
      } else {
        expect(row.querySelector("[data-ui-disclosure]")).toBe(disclosure);
        expect(disclosureOpen(disclosure)).toBe(true);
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
    const disclosure=container.querySelector<HTMLElement>("[data-ui-disclosure]")!;
    await act(async()=>{setDisclosureOpen(disclosure, true);});
    await render([tool("a"),tool("b","edit","running")]);
    expect(container.querySelector("button")?.textContent).toContain("1 file read · 1 change operation");
    expect(disclosureOpen(container.querySelector('[data-ui-tool-key="a"] [data-ui-disclosure]'))).toBe(true);
    await render([tool("a"),tool("b","edit")]);
    expect(container.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
    expect(disclosureOpen(container.querySelector('[data-ui-tool-key="a"] [data-ui-disclosure]'))).toBe(true);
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
    const details = container.querySelector("[data-ui-disclosure]")!;
    expect(details).not.toBeNull();
    expect(disclosureOpen(details)).toBe(false);
    expect(details.querySelector("dd")?.textContent).toBe("2 changed");
    expect(details.querySelector("ul")?.textContent).toContain("project");
    await act(async () => { setDisclosureOpen(details, true);  });
    expect(disclosureOpen(details)).toBe(true);
  } finally {await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();}
});

it("does not make an unsupported detail reference expandable when it has no semantic result", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"); const root = createRoot(container);
  try {
    await act(async () => root.render(<ToolActivity tools={[{ key: "unknown-detail", type: "tool", name: "custom_tool", state: "succeeded", detailRef: "ref" }]} />));
    expect(container.querySelector("[data-ui-disclosure]")).toBeNull();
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
    expect(disclosureOpen(container.querySelector("[data-ui-disclosure]"))).toBe(false);
    expect(container.querySelector("dd")?.textContent).toBe("Completed");
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});


it("marks only completed successful tool rows with a check", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"), root = createRoot(container);
  try {
    await act(async () => root.render(<ToolActivity tools={[tool("ok"), tool("failed", "read", "failed"), tool("live", "read", "running")]} expandedByDefault/>));
    expect(container.querySelectorAll('[data-ui-tool-success]')).toHaveLength(1);
    expect(container.querySelector('[data-ui-tool-key="ok"] [data-ui-tool-success]')?.getAttribute('aria-label')).toBe("Completed");
    expect(container.querySelector('[data-ui-tool-key="failed"] [role="status"]')).not.toBeNull();
    expect(container.querySelector('[data-ui-tool-key="live"] [role="status"]')).not.toBeNull();
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});
