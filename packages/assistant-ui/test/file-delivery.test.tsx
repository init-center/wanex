// @vitest-environment happy-dom
import { createHash, webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { ResourceText } from "../src/ui/resources/text.js";
import { ResourceCard } from "../src/ui/resources/card.js";
import { useResultsSelection } from "../src/ui/resources/reader.js";
import { ResultReaderContext } from "../src/ui/resources/results.js";
import type { Client } from "../src/client/contracts.js";

let root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); const host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
it.each(["text/markdown", "text/html", "Text/Html"])("a delivered %s uses its filename as the single actionable card and opens the exact version", async (mediaType) => {
  const open = vi.fn();
  const resource = { resourceId: "document", sha256: "a".repeat(64), sizeBytes: 80, mediaType, kind: "document" as const, label: "天气报告.md" };
  await act(async () => root.render(<ResultReaderContext.Provider value={open}><ResourceCard client={{} as Client} sessionId="session" resource={resource} /></ResultReaderContext.Provider>));
  const button = document.querySelector<HTMLButtonElement>("button")!;
  expect(button.getAttribute("aria-label")).toBe("天气报告.md");
  expect(document.querySelectorAll("button")).toHaveLength(1);
  expect(document.body.textContent).not.toContain("text/markdown");
  await act(async () => button.click());
  expect(open).toHaveBeenCalledWith(JSON.stringify(["session", "document", "a".repeat(64)]));
});
it("reader restores the opener after the main content stops being inert, without stealing external focus", async () => {
  function Harness() {
    const reader = useResultsSelection("session");
    return <><main inert={reader.open ? true : undefined}><button data-opener onClick={() => reader.show("result")}>Open file</button></main>
      <button data-outside onClick={() => reader.close()}>Outside</button>
      {reader.open ? <aside data-ui-results-reader><button data-close onClick={reader.close}>Close</button></aside> : null}</>;
  }
  await act(async () => root.render(<Harness />));
  const opener = document.querySelector<HTMLButtonElement>("[data-opener]")!;
  await act(async () => { opener.focus(); opener.click(); });
  const close = document.querySelector<HTMLButtonElement>("[data-close]")!;
  await act(async () => { close.focus(); close.click(); });
  expect(document.activeElement).toBe(opener);
  expect(opener.closest("[inert]")).toBeNull();
  await act(async () => opener.click());
  const outside = document.querySelector<HTMLButtonElement>("[data-outside]")!;
  await act(async () => { outside.focus(); outside.click(); });
  expect(document.activeElement).toBe(outside);
});

it("reads HTML as escaped immutable source and never creates executable elements", async () => {
  const source = '<script>window.untrusted=true</script><img src="https://invalid.test/x" onerror="alert(1)">';
  const bytes = new TextEncoder().encode(source);
  const resource = {resourceId:"html",sha256:createHash("sha256").update(bytes).digest("hex"),sizeBytes:bytes.byteLength,mediaType:"Text/Html",kind:"document" as const,label:"report.html"};
  const releaseResourceDelivery = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("crypto",webcrypto);
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:true,body:new ReadableStream({start(controller){controller.enqueue(bytes);controller.close();}})}));
  const client = {prepareResourceDelivery:vi.fn().mockResolvedValue({resourceId:resource.resourceId,sha256:resource.sha256,sessionId:"session",purpose:"preview",sizeBytes:resource.sizeBytes,mediaType:resource.mediaType,resourceKind:resource.kind,url:"http://127.0.0.1/source"}),releaseResourceDelivery} as unknown as Client;
  await act(async () => root.render(<ResourceText client={client} resource={resource} sessionId="session"/>));
  await act(async () => {await new Promise(resolve=>setTimeout(resolve,20));});
  expect(document.querySelector("pre")?.textContent).toBe(source);
  expect(document.querySelectorAll("script,img,iframe")).toHaveLength(0);
  expect(releaseResourceDelivery).toHaveBeenCalledTimes(1);
});

it("copies only verified source, locks a pending clipboard write and does not fetch again", async () => {
  const source = "# 已验证的内容\n\n<script>never execute</script>";
  const bytes = new TextEncoder().encode(source);
  const resource = { resourceId: "copy", sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.byteLength, mediaType: "text/markdown", kind: "document" as const };
  let written!: () => void;
  const writeText = vi.fn(() => new Promise<void>(resolve => { written = resolve; }));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(bytes)));
  const prepareResourceDelivery = vi.fn(async () => ({ ...resource, resourceKind: resource.kind, purpose: "preview", sessionId: "session", url: "/copy" }));
  const releaseResourceDelivery = vi.fn(async () => {});
  const client = { prepareResourceDelivery, releaseResourceDelivery } as unknown as Client;
  const actions = document.createElement("header"); document.body.append(actions);
  await act(async () => root.render(<ResourceText client={client} resource={resource} sessionId="session" actions={actions}/>));
  await vi.waitFor(() => expect(actions.querySelector("[data-ui-copy-resource]")).not.toBeNull());
  const copy = actions.querySelector<HTMLButtonElement>("button")!;
  await act(async () => { copy.click(); copy.click(); });
  expect(copy.disabled).toBe(true);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(source);
  await act(async () => written());
  expect(copy.dataset.uiCopyState).toBe("succeeded");
  expect(prepareResourceDelivery).toHaveBeenCalledExactlyOnceWith({ resourceId: "copy", sha256: resource.sha256, purpose: "preview", sessionId: "session" });
  expect(releaseResourceDelivery).toHaveBeenCalledOnce();
  expect(document.querySelector("script")).toBeNull();
});

it("removes copying authority immediately when the session changes and ignores the late preview", async () => {
  const bytes = new TextEncoder().encode("Old session's private text");
  const resource = { resourceId: "copy", sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.byteLength, mediaType: "text/plain", kind: "document" as const };
  const actions = document.createElement("header"); document.body.append(actions);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(bytes)));
  const writeText = vi.fn(); vi.stubGlobal("navigator", { clipboard: { writeText } });
  let finishOld!: (delivery: unknown) => void;
  const prepareResourceDelivery = vi.fn(async ({ sessionId }) => sessionId === "old"
    ? new Promise(resolve => { finishOld = resolve; }) : { ...resource, resourceKind: resource.kind, purpose: "preview", sessionId: "wrong", url: "/private" });
  const releaseResourceDelivery = vi.fn(async () => {});
  const client = { prepareResourceDelivery, releaseResourceDelivery } as unknown as Client;
  await act(async () => root.render(<ResourceText client={client} resource={resource} sessionId="old" actions={actions}/>));
  await act(async () => root.render(<ResourceText client={client} resource={resource} sessionId="new" actions={actions}/>));
  await act(async () => finishOld({ ...resource, resourceKind: resource.kind, purpose: "preview", sessionId: "old", url: "/private" }));
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(actions.querySelector<HTMLButtonElement>("button")?.disabled).toBe(true);
  expect(document.body.textContent).not.toContain("Old session's private text");
  expect(writeText).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(releaseResourceDelivery).toHaveBeenCalledTimes(2);
});
