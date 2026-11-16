// @vitest-environment happy-dom
import { act, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { WorkspacePanel, type PanelPage } from "../src/ui/workbench/panel.js";
import { usePaneMotion } from "../src/ui/workbench/use-pane-motion.js";

it.each([false, true])("restores the original opener across panel tabs and child autofocus (autofocus %s)", async autofocus => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  function Child() {
    const input = useRef<HTMLInputElement>(null);
    useLayoutEffect(() => { if (autofocus) input.current?.focus(); }, []);
    return <input ref={input}/>;
  }
  function Harness() {
    const [open, setOpen] = useState(false);
    const [selected, select] = useState<PanelPage>("results");
    const opener = useRef<HTMLButtonElement>(null);
    return <><button ref={opener} data-open onClick={() => setOpen(true)}>Results</button>
      <WorkspacePanel open={open} visible selected={selected} select={select} close={() => setOpen(false)}
        {...(autofocus ? { opener: opener.current } : {})} hasResults hasGoal hasMembers={false} narrow={false} onAdopt={vi.fn()}>
        {open ? <Child/> : null}
      </WorkspacePanel></>;
  }
  try {
    await act(async () => root.render(<Harness/>));
    const opener = host.querySelector<HTMLButtonElement>("[data-open]")!;
    opener.focus(); await act(async () => opener.click());
    const goal = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')][1]!;
    await act(async () => { goal.focus(); goal.click(); });
    await act(async () => { goal.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true })); });
    expect(host.querySelector('[data-ui-workbench]')?.hasAttribute("hidden")).toBe(false);
    const close = host.querySelector<HTMLButtonElement>('[data-ui-close-workbench]')!;
    await act(async () => { close.focus(); close.click(); });
    expect(document.activeElement).toBe(opener);
    expect(host.querySelector('[data-ui-workbench]')?.hasAttribute("hidden")).toBe(true);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it.each([true, false])("keeps reader state without replaying motion on snapshots (initial %s)", async animateInitial => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), cancel = vi.fn();
  const animate = vi.spyOn(HTMLElement.prototype, "animate").mockReturnValue({ cancel } as unknown as Animation);
  function Reader({ page, reduced = false }: { page: string | undefined; reduced?: boolean }) {
    const ref = useRef<HTMLDivElement>(null); usePaneMotion(ref, page, { animateInitial, from: 28 });
    return <div data-motion={reduced ? "reduce" : "full"}><div ref={ref} style={{ "--dur-slow": "380ms", "--spring-soft": "linear" } as CSSProperties}><input defaultValue="reader draft"/></div></div>;
  }
  try {
    await act(async () => root.render(<Reader page="results"/>));
    const input = host.querySelector("input")!; input.value = "retained selection";
    expect(animate).toHaveBeenCalledTimes(animateInitial ? 1 : 0);
    await act(async () => root.render(<Reader page="results"/>));
    expect(animate).toHaveBeenCalledTimes(animateInitial ? 1 : 0); expect(host.querySelector("input")).toBe(input);
    await act(async () => root.render(<Reader page="goal"/>));
    expect(animate).toHaveBeenCalledTimes(animateInitial ? 2 : 1); expect(cancel).toHaveBeenCalledTimes(animateInitial ? 1 : 0);
    await act(async () => root.render(<Reader page="goal" reduced/>));
    expect(cancel).toHaveBeenCalled();
    expect(animate).toHaveBeenCalledTimes(animateInitial ? 2 : 1);
    await act(async () => root.render(<Reader page={undefined}/>));
    expect(host.querySelector("input")?.value).toBe("retained selection");
    const before = cancel.mock.calls.length;
    await act(async () => root.unmount()); expect(cancel.mock.calls.length).toBeGreaterThan(before);
  } finally { await act(async () => root.unmount()); animate.mockRestore(); host.remove(); vi.unstubAllGlobals(); }
});
