// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { ContentCopyButton } from "../src/ui/conversation/content-copy.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";

let root: Root, node: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  node = document.createElement("div"); document.body.append(node); root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount()); node.remove();
  expect(document.querySelector('[data-ui-copy-toast]')).toBeNull();
  expect(vi.getTimerCount()).toBe(0); vi.useRealTimers(); vi.unstubAllGlobals();
});
async function mount(writeText: (text: string) => Promise<void>) {
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await act(async () => root.render(<AppLanguageProvider locale="en"><footer>
    <ContentCopyButton kind="message" label="Copy message" qaValue="reply" getText={() => "Exact **answer**"}/><time>12:00</time>
  </footer></AppLanguageProvider>));
  return node.querySelector('button')!;
}
it("keeps pending acknowledgement silent and locks writes; success never inserts footer text", async () => {
  let release!: () => void;
  const write = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
  const button = await mount(write), time = node.querySelector('time');
  await act(async () => { button.click(); button.click(); });
  expect(write).toHaveBeenCalledExactlyOnceWith("Exact **answer**");
  expect(button.dataset.uiCopyState).toBe("pending");
  expect(document.querySelector('[data-ui-copy-toast]')).toBeNull();
  await act(async () => release());
  expect(button.dataset.uiCopyState).toBe("succeeded");
  expect(node.querySelector('footer')?.textContent).toBe("12:00");
  expect(node.querySelector('time')).toBe(time);
  expect(document.querySelector('[data-ui-copy-toast][role="status"]')?.textContent).toBe("Copied");
  await act(async () => vi.advanceTimersByTimeAsync(1490));
  expect(button.dataset.uiCopyState).toBe("idle");
  expect(document.querySelector('[data-ui-copy-toast]')).not.toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(710));
  expect(document.querySelector('[data-ui-copy-toast] [data-leaving]')).not.toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(160));
  expect(document.querySelector('[data-ui-copy-toast]')).toBeNull();
});
it("reports failure without success and lets an explicit retry replace the notice", async () => {
  const write = vi.fn().mockRejectedValueOnce(new Error("private clipboard failure")).mockResolvedValueOnce(undefined);
  const button = await mount(write);
  await act(async () => button.click());
  expect(button.dataset.uiCopyState).toBe("failed");
  expect(document.querySelector('[data-ui-copy-toast][role="alert"]')?.textContent).toBe("Copy failed. Try again");
  expect(document.body.textContent).not.toContain("private clipboard failure");
  await act(async () => button.click());
  expect(document.querySelectorAll('[data-ui-copy-toast]')).toHaveLength(1);
  expect(document.querySelector('[data-ui-copy-toast]')?.textContent).toBe("Copied");
});
it("does not resurrect a notice when an unmounted write eventually succeeds", async () => {
  let release!: () => void;
  const button = await mount(() => new Promise<void>(resolve => { release = resolve; }));
  await act(async () => button.click());
  await act(async () => root.render(null));
  await act(async () => release());
  expect(document.querySelector('[data-ui-copy-toast]')).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
it("stacks independent acknowledgements in one themed portal and removes its empty host", async () => {
  const { PortalContainerProvider } = await import("../src/ui/primitives/portal.js");
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => {}) } });
  await act(async () => root.render(<PortalContainerProvider value={node}><ContentCopyButton kind="message" label="Copy message" qaValue="first" getText={() => "First"}/><ContentCopyButton kind="code" label="Copy code" qaValue="second" getText={() => "Second"}/></PortalContainerProvider>));
  await act(async () => node.querySelector<HTMLButtonElement>('[data-ui-copy-message]')!.click());
  await act(async () => node.querySelector<HTMLButtonElement>('[data-ui-copy-code]')!.click());
  const notices = node.querySelectorAll('[data-ui-copy-toast]');
  expect(notices).toHaveLength(2);
  const host = notices[0]!.parentElement!;
  expect(notices[1]!.parentElement).toBe(host);
  expect(host.parentElement).toBe(node);
  await act(async () => vi.advanceTimersByTimeAsync(2360));
  expect(host.isConnected).toBe(false);
});
it("lets question copy acknowledge through its icon while still reporting clipboard failure", async () => {
  const write = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
  vi.stubGlobal('navigator', { clipboard: { writeText: write } });
  await act(async () => root.render(<ContentCopyButton kind="message" label="Copy question" qaValue="question" getText={() => 'Question'} successMessage={false}/>));
  const button = node.querySelector('button')!;
  await act(async () => button.click());
  expect(button.dataset.uiCopyState).toBe('succeeded');
  expect(document.querySelector('[data-ui-copy-toast]')).toBeNull();
  await act(async () => button.click());
  expect(document.querySelector('[data-ui-copy-toast][role="alert"]')).not.toBeNull();
});
