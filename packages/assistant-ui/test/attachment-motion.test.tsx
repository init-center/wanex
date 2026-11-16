// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import type { Client } from "../src/client/contracts.js";
import { useAttachmentMotion } from "../src/ui/composer/use-attachment-motion.js";

type Attachment = Snapshot["view"]["conversationAttachments"][number];
const file = (resourceId: string) => ({ resourceId, label: resourceId } as Attachment);
const client = {} as Client;
let root: Root, host: HTMLDivElement, reduced = false;
const playback: { node: Element; finish: () => void; cancel: ReturnType<typeof vi.fn> }[] = [];
function Tray({ files, session = "a", owner = client }: { files: readonly Attachment[]; session?: string; owner?: Client }) {
  const { root: ref, rows, focusOwner } = useAttachmentMotion(files, session, owner);
  return <div data-ui-composer-surface><ol ref={ref}>{rows.map(({ attachment, exiting }) => <li key={attachment.resourceId}
    data-ui-attachment={attachment.resourceId} data-ui-attachment-exiting={exiting ? "" : undefined} inert={exiting} aria-hidden={exiting || undefined}>
    <button type="button" disabled={exiting} onClick={event => { focusOwner.current = event.currentTarget; }}>{attachment.label}</button>
  </li>)}</ol><textarea defaultValue="Keep draft"/><button data-outside>Outside</button></div>;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); reduced = false; playback.length = 0;
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(window, "matchMedia").mockImplementation(() => Object.assign(new EventTarget(), { get matches() { return reduced; } }) as MediaQueryList);
  vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (this: Element) {
    let finish!: () => void, reject!: (error: Error) => void;
    const finished = new Promise<void>((resolve, fail) => { finish = resolve; reject = fail; });
    const cancel = vi.fn(() => reject(new Error("cancelled")));
    playback.push({ node: this, finish, cancel });
    return { finished, cancel } as unknown as Animation;
  });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const render = (files: readonly Attachment[], session?: string, owner?: Client) => act(async () => root.render(<Tray files={files} {...(session ? { session } : {})} {...(owner ? { owner } : {})}/>));

it("keeps the selected file until canonical removal, then retires only its inert presentation", async () => {
  const a = file("a"), b = file("b"), files = [a, b]; await render(files);
  const remove = host.querySelector<HTMLButtonElement>('button')!; remove.focus(); remove.click();
  await render([...files]); // A rejected removal retains the canonical attachment.
  expect(playback).toHaveLength(0); expect(host.querySelectorAll('[data-ui-attachment]')).toHaveLength(2);
  await render([b]);
  const exiting = host.querySelector('[data-ui-attachment="a"]')!;
  expect(exiting.hasAttribute('inert')).toBe(true); expect(exiting.getAttribute('aria-hidden')).toBe('true');
  expect(exiting.querySelector('button')!.disabled).toBe(true);
  expect(document.activeElement?.textContent).toBe('b');
  expect(host.querySelector('textarea')!.value).toBe('Keep draft');
  await act(async () => playback[0]!.finish());
  expect(host.querySelector('[data-ui-attachment="a"]')).toBeNull(); expect(host.querySelector('[data-ui-attachment="b"]')).not.toBeNull();
});
it("cuts over immediately at a session or Client boundary and cancels the old exit", async () => {
  await render([file('a')]); await render([]); expect(playback).toHaveLength(1);
  await render([file('b')], 'b'); expect(playback[0]!.cancel).toHaveBeenCalledOnce();
  expect(host.querySelector('[data-ui-attachment="a"]')).toBeNull();
  await act(async () => playback[0]!.finish()); expect(host.querySelector('[data-ui-attachment="b"]')).not.toBeNull();
  await render([], 'b', {} as Client); expect(host.querySelector('[data-ui-attachment]')).toBeNull();
});
it("removes immediately with reduced motion and does not steal a deliberately moved focus", async () => {
  await render([file('a')]); const remove=host.querySelector('button')!; remove.focus(); remove.click();
  const outside = host.querySelector<HTMLButtonElement>('[data-outside]')!; outside.focus();
  reduced = true; await render([]);
  expect(playback).toHaveLength(0); expect(host.querySelector('[data-ui-attachment]')).toBeNull(); expect(document.activeElement).toBe(outside);
});
