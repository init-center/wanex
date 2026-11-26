// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { Activity, act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Client } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { CardInteractionContext, PopoutCardContext } from "../src/ui/cards/card-context.js";
import { HtmlArtifactCard } from "../src/ui/cards/html-artifact-card.js";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function flushUi(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

function makeFixture(html = "<!doctype html><html><body><h1>Wave Sim</h1></body></html>") {
  const bytes = Buffer.from(html, "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    bytes,
    resource: {
      resourceId: "res_html_1",
      sha256,
      sizeBytes: bytes.byteLength,
      kind: "artifact" as const,
      mediaType: "text/html",
      label: "Wave Simulator",
    },
  };
}

function mockClient(
  resource: ReturnType<typeof makeFixture>["resource"],
  deliveredBytes: Buffer,
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(deliveredBytes));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    }),
  );
  return {
    prepareResourceDelivery: vi.fn(async () => ({
      url: "https://delivery.local/artifact.html",
      token: "tok_html_1",
      resourceId: resource.resourceId,
      sha256: resource.sha256,
      sizeBytes: resource.sizeBytes,
      resourceKind: resource.kind,
      mediaType: resource.mediaType,
      purpose: "preview" as const,
      sessionId: "ses_html",
      expiresAt: Date.now() + 60_000,
    })),
    releaseResourceDelivery: vi.fn(async () => {}),
  } as unknown as Client;
}

describe("HtmlArtifactCard sandbox and wanexCard bridge", () => {
  it("renders zero-network opaque iframe, supports resize & emit, and ignores spoofed or tool messages", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = makeFixture();
    const client = mockClient(fixture.resource, fixture.bytes);
    const submitCardMessage = vi.fn(async (_text: string, _sessionId: string) => {});
    const openCardPopout = vi.fn();
    const onHoverChange = vi.fn();

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <PopoutCardContext.Provider value={{ openCardPopout }}>
            <CardInteractionContext.Provider
              value={{
                activeSessionId: "ses_html",
                conversationBusy: false,
                submitCardMessage,
              }}
            >
              <HtmlArtifactCard
                client={client}
                resource={fixture.resource}
                sessionId="ses_html"
                onHoverChange={onHoverChange}
              />
            </CardInteractionContext.Provider>
          </PopoutCardContext.Provider>
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    const iframe = host.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    expect(host.querySelector("[data-ui-card-floating-actions]")).toBeTruthy();
    expect(host.querySelector("[data-ui-card-badge]")).toBeNull();
    expect(host.querySelector('[data-ui-card-body][data-bleed="true"]')).toBeTruthy();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe.getAttribute("src")).toBe("/assets/card-sandbox.html");

    const posted: unknown[] = [];
    const fakeWin = {
      postMessage: vi.fn((msg: unknown) => posted.push(msg)),
    };
    Object.defineProperty(iframe, "contentWindow", { value: fakeWin, configurable: true });

    // Dedicated sandbox handshake delivers verified HTML with strict CSP + wanexCard bridge
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.sandbox.ready" },
        }),
      );
    });
    expect(posted[0]).toMatchObject({ type: "wanex.sandbox.load" });
    const loadedHtml = (posted[0] as { readonly html: string }).html;
    expect(loadedHtml).toContain("default-src 'none'");
    expect(loadedHtml).toContain("wanexCard");
    expect(loadedHtml).not.toContain("light-dark(");
    expect(loadedHtml).not.toContain("var(--tint)");

    // Spoofed event.source ignored (for both emit and hover)
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: {} as Window,
          data: { type: "wanex.card.emit", action: "evil", payload: {} },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          source: {} as Window,
          data: { type: "wanex.card.hover", hovered: true },
        }),
      );
    });
    expect(submitCardMessage).not.toHaveBeenCalled();
    expect(onHoverChange).not.toHaveBeenCalled();
    expect(host.querySelector('[data-ui-card-frame]')?.getAttribute("data-hovered")).toBeNull();

    // Verified iframe hover bridges pointer presence out of opaque sandbox to CardFrame & pop-out shell
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.card.hover", hovered: true },
        }),
      );
    });
    expect(onHoverChange).toHaveBeenCalledWith(true);
    expect(host.querySelector('[data-ui-card-frame]')?.getAttribute("data-hovered")).toBe("true");

    // JSON-RPC tools/call is completely ignored (zero tool access!)
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "workspace_exec" } },
        }),
      );
    });
    expect(submitCardMessage).not.toHaveBeenCalled();

    // Bounded resize works: fits <= MAX_HEIGHT without enabling root scrollbar,
    // flips scrollable on when > MAX_HEIGHT, and returns to fit mode when shrinking back.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.card.resize", height: 420 },
        }),
      );
    });
    expect(iframe.style.height).toBe("420px");
    expect(posted.some((m) => (m as { type?: string }).type === "wanex.sandbox.scroll")).toBe(false);

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.card.resize", height: 1200 },
        }),
      );
    });
    expect(iframe.style.height).toBe("960px");
    expect(posted).toContainEqual({ type: "wanex.sandbox.scroll", scrollable: true });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.card.resize", height: 500 },
        }),
      );
    });
    expect(iframe.style.height).toBe("500px");
    expect(posted).toContainEqual({ type: "wanex.sandbox.scroll", scrollable: false });

    // Explicit wanex.card.emit sends structured message back to bound session
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.card.emit", action: "apply_wave", payload: { freq: 440 } },
        }),
      );
    });
    expect(submitCardMessage).toHaveBeenCalledTimes(1);
    expect(submitCardMessage.mock.calls[0]![0]).toContain("[HTML Card Action: Wave Simulator · apply_wave]");
    expect(submitCardMessage.mock.calls[0]![0]).toContain('"freq":440');
    expect(submitCardMessage.mock.calls[0]![1]).toBe("ses_html");

    // Pop-out button opens detached window with protocol "html-artifact"
    const popoutBtn = host.querySelector('[data-ui-card-action="popout"]') as HTMLButtonElement;
    await act(async () => {
      popoutBtn.click();
    });
    expect(openCardPopout).toHaveBeenCalledWith(
      expect.objectContaining({
        protocol: "html-artifact",
        sessionId: "ses_html",
        resourceId: fixture.resource.resourceId,
      }),
    );

    await act(async () => {
      root.unmount();
    });
  });

  it("rejects tampered HTML artifact bytes whose SHA-256 does not match", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = makeFixture();
    const tampered = Buffer.from(fixture.bytes);
    tampered[0] = tampered[0]! ^ 0x01;
    const client = mockClient(fixture.resource, tampered);

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <HtmlArtifactCard client={client} resource={fixture.resource} sessionId="ses_html" />
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    expect(host.querySelector('[data-ui-card-error]')).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
  });

  it("preserves hovered state when parent re-renders with a fresh CardInteractionContext object", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = makeFixture();
    const client = mockClient(fixture.resource, fixture.bytes);
    const submitCardMessage = vi.fn(async (_text: string, _sessionId: string) => {});

    function ParentShell() {
      const [hovered, setHovered] = useState(false);
      return (
        <AppLanguageProvider locale="en">
          <div data-parent-hovered={hovered ? "true" : "false"}>
            {/* Deliberately pass a fresh context object literal on every render */}
            <CardInteractionContext.Provider
              value={{
                activeSessionId: "ses_html",
                conversationBusy: false,
                submitCardMessage,
              }}
            >
              <HtmlArtifactCard
                client={client}
                resource={fixture.resource}
                sessionId="ses_html"
                onHoverChange={setHovered}
              />
            </CardInteractionContext.Provider>
          </div>
        </AppLanguageProvider>
      );
    }

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(<ParentShell />);
    });
    await flushUi();

    const iframe = host.querySelector("iframe") as HTMLIFrameElement;
    const fakeWin = { postMessage: vi.fn() };
    Object.defineProperty(iframe, "contentWindow", { value: fakeWin, configurable: true });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.card.hover", hovered: true },
        }),
      );
    });
    // Wait past the 160ms leave-grace window to prove cleanup did NOT reset hover back to false
    await act(async () => {
      await new Promise((r) => setTimeout(r, 220));
    });

    expect(host.querySelector("[data-parent-hovered]")?.getAttribute("data-parent-hovered")).toBe("true");
    expect(host.querySelector("[data-ui-card-frame]")?.getAttribute("data-hovered")).toBe("true");

    // Moving pointer into the parent document clears iframeHovered so the pill never sticks open
    await act(async () => {
      window.dispatchEvent(new Event("pointermove"));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 220));
    });
    expect(host.querySelector("[data-parent-hovered]")?.getAttribute("data-parent-hovered")).toBe("false");
    expect(host.querySelector("[data-ui-card-frame]")?.getAttribute("data-hovered")).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it("caches verified payload, measured height, and wanexCard state across remounts without refetching or layout shift", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = makeFixture();
    const client = mockClient(fixture.resource, fixture.bytes);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <HtmlArtifactCard client={client} resource={fixture.resource} sessionId="ses_html" />
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    expect(client.prepareResourceDelivery).toHaveBeenCalledTimes(1);
    const firstIframe = host.querySelector("iframe") as HTMLIFrameElement;
    const firstWin = { postMessage: vi.fn() };
    Object.defineProperty(firstIframe, "contentWindow", { value: firstWin, configurable: true });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: firstWin as unknown as Window,
          data: { type: "wanex.sandbox.ready" },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          source: firstWin as unknown as Window,
          data: { type: "wanex.card.resize", height: 540 },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          source: firstWin as unknown as Window,
          data: { type: "wanex.card.state", state: { pendulumLength: 1.75 } },
        }),
      );
    });
    expect(firstIframe.style.height).toBe("540px");
    expect(firstIframe.getAttribute("data-ready")).toBe("true");

    // Unmount and remount with the same client + resource (cold eviction or virtual list re-entry)
    await act(async () => {
      root.render(<div />);
    });
    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <HtmlArtifactCard client={client} resource={fixture.resource} sessionId="ses_html" />
        </AppLanguageProvider>,
      );
    });

    // Zero loading state, zero duplicate delivery fetch, exact 540px height on frame 1!
    expect(host.querySelector("[data-ui-card-loading]")).toBeNull();
    expect(client.prepareResourceDelivery).toHaveBeenCalledTimes(1);
    const secondIframe = host.querySelector("iframe") as HTMLIFrameElement;
    expect(secondIframe).toBeTruthy();
    expect(secondIframe.style.height).toBe("540px");

    const posted: unknown[] = [];
    const secondWin = { postMessage: vi.fn((msg: unknown) => posted.push(msg)) };
    Object.defineProperty(secondIframe, "contentWindow", { value: secondWin, configurable: true });
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: secondWin as unknown as Window,
          data: { type: "wanex.sandbox.ready" },
        }),
      );
    });
    expect(posted[0]).toMatchObject({ type: "wanex.sandbox.load" });
    expect((posted[0] as { readonly html: string }).html).toContain('"pendulumLength":1.75');

    await act(async () => {
      root.unmount();
    });
  });

  it("hot-updates theme and pauses/resumes visibility under React Activity without reloading the iframe", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = makeFixture();
    const client = mockClient(fixture.resource, fixture.bytes);
    const host = document.createElement("div");
    host.dataset.uiAssistantShell = "";
    host.dataset.theme = "light";
    document.body.append(host);
    const root = createRoot(host);

    const renderWithMode = async (mode: "visible" | "hidden") => {
      await act(async () => {
        root.render(
          <AppLanguageProvider locale="en">
            <Activity mode={mode}>
              <HtmlArtifactCard client={client} resource={fixture.resource} sessionId="ses_html" />
            </Activity>
          </AppLanguageProvider>,
        );
      });
    };

    await renderWithMode("visible");
    await flushUi();

    const iframe = host.querySelector("iframe") as HTMLIFrameElement;
    const posted: Array<Record<string, unknown>> = [];
    const fakeWin = { postMessage: vi.fn((msg: Record<string, unknown>) => posted.push(msg)) };
    Object.defineProperty(iframe, "contentWindow", { value: fakeWin, configurable: true });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.sandbox.ready" },
        }),
      );
    });
    expect(posted.filter((m) => m.type === "wanex.sandbox.load")).toHaveLength(1);

    // Flip shell theme while visible: posts wanex.sandbox.theme WITHOUT remounting iframe
    await act(async () => {
      host.dataset.theme = "dark";
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(host.querySelector("iframe")).toBe(iframe);
    expect(posted.some((m) => m.type === "wanex.sandbox.theme")).toBe(true);
    expect(posted.filter((m) => m.type === "wanex.sandbox.load")).toHaveLength(1);

    // Hide via React <Activity mode="hidden">: pauses background animation without unmounting iframe
    await renderWithMode("hidden");
    expect(host.querySelector("iframe")).toBe(iframe);
    expect(posted.some((m) => m.type === "wanex.sandbox.visibility" && m.hidden === true)).toBe(true);

    // Show via React <Activity mode="visible">: keeps exact same iframe, resumes visibility, never reloads!
    await renderWithMode("visible");
    expect(host.querySelector("iframe")).toBe(iframe);
    expect(posted.some((m) => m.type === "wanex.sandbox.visibility" && m.hidden === false)).toBe(true);
    expect(posted.filter((m) => m.type === "wanex.sandbox.load")).toHaveLength(1);

    await act(async () => {
      root.unmount();
    });
  });

  it("uses committed light shell theme on initial boot even when OS prefers-color-scheme is dark", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query.includes("prefers-color-scheme: dark"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    const fixture = makeFixture();
    const client = mockClient(fixture.resource, fixture.bytes);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    // Mount the assistant shell AND HtmlArtifactCard in the exact same initial React render
    // so [data-ui-assistant-shell data-theme="light"] does NOT exist in the DOM yet during render 1.
    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <main data-ui-assistant-shell="" data-theme="light" data-palette="moon">
            <HtmlArtifactCard client={client} resource={fixture.resource} sessionId="ses_html" />
          </main>
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    const iframe = host.querySelector("iframe") as HTMLIFrameElement;
    const posted: Array<Record<string, unknown>> = [];
    const fakeWin = { postMessage: vi.fn((msg: Record<string, unknown>) => posted.push(msg)) };
    Object.defineProperty(iframe, "contentWindow", { value: fakeWin, configurable: true });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as unknown as Window,
          data: { type: "wanex.sandbox.ready" },
        }),
      );
    });

    const loadMsg = posted.find((m) => m.type === "wanex.sandbox.load") as
      | { readonly html: string }
      | undefined;
    expect(loadMsg).toBeTruthy();
    expect(loadMsg!.html).toContain("color-scheme:light");
    expect(loadMsg!.html).toContain("--bg:#ffffff");
    expect(loadMsg!.html).not.toContain("color-scheme:dark");
    expect(loadMsg!.html).not.toContain("--bg:#151619");

    await act(async () => {
      root.unmount();
    });
  });
});
