// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { MCP_APP_MEDIA_TYPE, MCP_APP_PROTOCOL_VERSION } from "@wanex/assistant/ui-cards";
import type { Client } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { CardInteractionContext } from "../src/ui/cards/card-context.js";
import { McpAppCard } from "../src/ui/cards/mcp-app-card.js";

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

function makeMcpAppFixture() {
  const payload = {
    protocol: "mcp-app",
    version: "1.0",
    serverId: "srv_demo",
    toolName: "inspect_table",
    title: "SQL Explorer",
    resourceUri: "ui://sql/explorer",
    html: "<!doctype html><html><head></head><body><main>Explorer</main></body></html>",
    toolInput: { table: "orders" },
    toolResult: { content: [{ type: "text", text: "10 rows" }] },
  };
  const bytes = Buffer.from(JSON.stringify(payload), "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    payload,
    bytes,
    resource: {
      resourceId: "res_mcp_1",
      sha256,
      sizeBytes: bytes.byteLength,
      kind: "artifact" as const,
      mediaType: MCP_APP_MEDIA_TYPE,
      label: payload.title,
    },
  };
}

function mockDeliveryClient(
  resource: ReturnType<typeof makeMcpAppFixture>["resource"],
  deliveredBytes: Buffer,
  openExternalUrl = vi.fn(async (_url: string) => {}),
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
      url: "https://delivery.local/mcp-app.json",
      token: "tok_mcp_1",
      resourceId: resource.resourceId,
      sha256: resource.sha256,
      sizeBytes: resource.sizeBytes,
      resourceKind: resource.kind,
      mediaType: resource.mediaType,
      purpose: "preview" as const,
      sessionId: "ses_mcp",
      expiresAt: Date.now() + 60_000,
    })),
    releaseResourceDelivery: vi.fn(async () => {}),
    openExternalUrl,
  } as unknown as Client;
}

describe("McpAppCard JSON-RPC 2.0 host bridge", () => {
  it("renders opaque sandboxed iframe, completes MCP Apps handshake, and governs ui/message, ui/open-link, and tools/call", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = makeMcpAppFixture();
    const openExternalUrl = vi.fn(async (_url: string) => {});
    const submitCardMessage = vi.fn(async (_text: string, _sessionId: string) => {});
    const onHoverChange = vi.fn();
    const client = mockDeliveryClient(fixture.resource, fixture.bytes, openExternalUrl);

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <CardInteractionContext.Provider
            value={{
              activeSessionId: "ses_mcp",
              conversationBusy: false,
              submitCardMessage,
            }}
          >
            <McpAppCard
              client={client}
              resource={fixture.resource}
              sessionId="ses_mcp"
              onHoverChange={onHoverChange}
            />
          </CardInteractionContext.Provider>
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    const iframe = host.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    expect(host.querySelector("[data-ui-card-badge]")).toBeNull();
    expect(host.querySelector('[data-ui-card-body][data-bleed="true"]')).toBeTruthy();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe.getAttribute("src")).toBe("/assets/card-sandbox.html");

    const posted: unknown[] = [];
    const fakeContentWindow = {
      postMessage: vi.fn((msg: unknown) => posted.push(msg)),
    };
    Object.defineProperty(iframe, "contentWindow", {
      value: fakeContentWindow,
      configurable: true,
    });

    // Dedicated sandbox handshake delivers verified HTML with strict CSP
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeContentWindow as unknown as Window,
          data: { type: "wanex.sandbox.ready" },
        }),
      );
    });
    expect(posted.shift()).toMatchObject({
      type: "wanex.sandbox.load",
      html: expect.stringContaining("default-src 'none'"),
    });

    // Verified iframe hover bridges pointer presence out of opaque sandbox
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeContentWindow as unknown as Window,
          data: { type: "wanex.card.hover", hovered: true },
        }),
      );
    });
    expect(onHoverChange).toHaveBeenCalledWith(true);
    expect(host.querySelector('[data-ui-card-frame]')?.getAttribute("data-hovered")).toBe("true");

    // Spoofed message from another window is ignored
    window.dispatchEvent(
      new MessageEvent("message", {
        source: {} as Window,
        data: { jsonrpc: "2.0", id: 99, method: "ui/initialize" },
      }),
    );
    expect(posted).toHaveLength(0);

    // 1. Official ui/initialize handshake
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeContentWindow as unknown as Window,
          data: { jsonrpc: "2.0", id: 1, method: "ui/initialize", params: {} },
        }),
      );
    });
    expect(posted[0]).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: MCP_APP_PROTOCOL_VERSION,
        hostInfo: { name: "Wanex" },
      },
    });

    // 2. ui/notifications/initialized -> host pushes tool-input and tool-result
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeContentWindow as unknown as Window,
          data: { jsonrpc: "2.0", method: "ui/notifications/initialized" },
        }),
      );
    });
    expect(posted.slice(1, 3)).toEqual([
      {
        jsonrpc: "2.0",
        method: "ui/notifications/tool-input",
        params: { arguments: { table: "orders" } },
      },
      {
        jsonrpc: "2.0",
        method: "ui/notifications/tool-result",
        params: { content: [{ type: "text", text: "10 rows" }] },
      },
    ]);

    // 3. ui/notifications/size-changed clamps height cleanly
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeContentWindow as unknown as Window,
          data: { jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 500 } },
        }),
      );
    });
    expect(iframe.style.height).toBe("500px");

    // 4. ui/open-link allows https and rejects javascript:
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeContentWindow as unknown as Window,
          data: { jsonrpc: "2.0", id: 2, method: "ui/open-link", params: { url: "javascript:alert(1)" } },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeContentWindow as unknown as Window,
          data: { jsonrpc: "2.0", id: 3, method: "ui/open-link", params: { url: "https://example.com/docs" } },
        }),
      );
    });
    expect(openExternalUrl).toHaveBeenCalledTimes(1);
    expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/docs");

    // 5. tools/call routes through conversation + Wanex Host permission policy
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeContentWindow as unknown as Window,
          data: {
            jsonrpc: "2.0",
            id: 4,
            method: "tools/call",
            params: { name: "drop_cache", arguments: { force: false } },
          },
        }),
      );
    });
    expect(submitCardMessage).toHaveBeenCalledTimes(1);
    expect(submitCardMessage.mock.calls[0]![0]).toContain("[MCP App Tool Request: SQL Explorer → drop_cache]");
    expect(submitCardMessage.mock.calls[0]![1]).toBe("ses_mcp");

    await act(async () => {
      root.unmount();
    });
  });

  it("rejects tampered MCP App bundles whose SHA-256 does not match", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fixture = makeMcpAppFixture();
    const tampered = Buffer.from(fixture.bytes);
    tampered[tampered.length - 3] = tampered[tampered.length - 3]! ^ 0x01;
    const client = mockDeliveryClient(fixture.resource, tampered);

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <AppLanguageProvider locale="en">
          <McpAppCard client={client} resource={fixture.resource} sessionId="ses_mcp" />
        </AppLanguageProvider>,
      );
    });
    await flushUi();

    expect(host.querySelector('[data-ui-card-error]')).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
  });
});
