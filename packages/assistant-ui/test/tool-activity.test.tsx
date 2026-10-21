// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ToolActivity, type ConversationToolPart } from "../src/ui/conversation/tool-activity.js";

const tool = (key:string, action:"read"|"edit"="read",state:ConversationToolPart["state"]="succeeded"):ConversationToolPart => ({key,type:"tool",name:`workspace_${action}`,state,presentation:{summary:action==="read"?"Read file":"Apply changes",action,targets:[`${key}.ts`,`${key}.map`],details:[{label:"Scope",value:"Workspace"}]}});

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

it("shows the trusted Git result inline without offering an empty rich-details disclosure", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"); const root = createRoot(container);
  try {
    await act(async () => root.render(<ToolActivity tools={[{
      key: "git", type: "tool", name: "workspace_git_capability", state: "succeeded", detailRef: "git-ref",
      presentation: { summary: "Inspect Git", action: "inspect", targets: ["project"], details: [{ label: "Git capability", value: "Not a Git repository" }] },
      activityMessages: { summary: { code: "inspect_git" }, details: [{ label: { type: "message", message: { code: "git_capability" } }, value: { type: "message", message: { code: "not_repository" } } }] },
    }]} />));
    expect(container.querySelector("details")).toBeNull();
    expect(container.querySelector(".step-arrow")).toBeNull();
    expect(container.textContent).toContain("not repository");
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
