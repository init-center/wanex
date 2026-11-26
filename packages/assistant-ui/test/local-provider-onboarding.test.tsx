// @vitest-environment happy-dom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createHttpClient } from "../src/client/http-client.js";
import type { Client, DiscoveredLocalProviderServer } from "../src/client/contracts.js";
import { ProviderOnboardingCard } from "../src/ui/conversation/onboarding.js";
import { ModelSettingsDialog } from "../src/ui/settings/model-dialogs.js";
import type { Snapshot } from "../src/application/model.js";

const roots: Root[] = [];

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));

afterEach(async () => {
  await act(async () => {
    while (roots.length > 0) roots.pop()?.unmount();
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function render(node: ReactNode): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(node);
  });
  return host;
}

describe("Local model auto-discovery & guided onboarding", () => {
  it("surfaces detected local servers on ProviderOnboardingCard and connects in one click", async () => {
    const detected: DiscoveredLocalProviderServer[] = [
      {
        id: "ollama",
        label: "Ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        models: ["qwen2.5:14b", "llama3.3:70b"],
      },
    ];
    const nextSnapshot = { kind: "web.snapshot" } as unknown as Snapshot;
    const configureProviderConnection = vi.fn(async (_command: unknown) => ({
      kind: "web.provider-mutated" as const,
      snapshot: nextSnapshot,
    }));
    const onConnected = vi.fn();
    const client = {
      discoverLocalProviders: vi.fn(async () => detected),
      configureProviderConnection,
      readSnapshot: vi.fn(async () => nextSnapshot),
    } as unknown as Client;

    const host = await render(
      <ProviderOnboardingCard
        status="no_active_endpoint"
        client={client}
        onConnected={onConnected}
        onConnect={vi.fn()}
      />,
    );

    await vi.waitFor(() => {
      expect(host.querySelector('[data-ui-onboarding-local-server="ollama"]')).not.toBeNull();
    });
    expect(host.textContent).toContain("Ollama");
    expect(host.textContent).toContain("2 models");

    const connectBtn = host.querySelector<HTMLButtonElement>(
      '[data-ui-action="onboarding-connect-local"][data-ui-local-server="ollama"]',
    )!;
    await act(async () => {
      connectBtn.click();
    });

    expect(configureProviderConnection).toHaveBeenCalledTimes(1);
    expect(configureProviderConnection.mock.calls[0]?.[0]).toMatchObject({
      action: "connect",
      presetId: "openai-compatible",
      baseUrl: "http://127.0.0.1:11434/v1",
      credential: "ollama",
    });
    expect(onConnected).toHaveBeenCalledWith(nextSnapshot);
  });

  it("shows an accessible error when one-click local onboarding connect fails", async () => {
    const client = {
      discoverLocalProviders: vi.fn(async () => [
        {
          id: "lm-studio" as const,
          label: "LM Studio",
          baseUrl: "http://127.0.0.1:1234/v1",
          models: ["deepseek-r1"],
        },
      ]),
      configureProviderConnection: vi.fn(async () => {
        throw new Error("connection refused");
      }),
    } as unknown as Client;

    const host = await render(
      <ProviderOnboardingCard
        status="no_active_endpoint"
        client={client}
        onConnected={vi.fn()}
        onConnect={vi.fn()}
      />,
    );

    await vi.waitFor(() => {
      expect(host.querySelector('[data-ui-local-server="lm-studio"]')).not.toBeNull();
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-ui-local-server="lm-studio"]')!.click();
    });

    const alert = host.querySelector('[data-ui-onboarding-local-error]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain("LM Studio");
  });

  it("decorates detected local preset chips in ModelSettingsDialog and reports empty manual rescan", async () => {
    let servers: DiscoveredLocalProviderServer[] = [
      {
        id: "ollama",
        label: "Ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        models: ["qwen2.5:14b", "gemma3:12b", "llama3.3:70b"],
      },
    ];
    const onDiscoverLocal = vi.fn(async () => servers);

    await render(
      <ModelSettingsDialog
        editor={{ kind: "connect", preset: "openai-compatible", connectionId: "conn_local" }}
        busy={false}
        failed={false}
        save={vi.fn(async () => undefined)}
        close={vi.fn()}
        onDiscoverLocal={onDiscoverLocal}
      />,
    );

    await vi.waitFor(() => {
      const chip = document.querySelector<HTMLButtonElement>(
        '[data-ui-local-provider-preset="ollama"]',
      );
      expect(chip?.getAttribute("data-detected")).toBe("true");
      expect(chip?.textContent).toContain("Ollama · 3");
    });

    servers = [];
    const scanButton = document.querySelector<HTMLButtonElement>("[data-ui-local-provider-scan]")!;
    await act(async () => {
      scanButton.click();
    });

    await vi.waitFor(() => {
      expect(document.querySelector("[data-ui-local-provider-empty]")).not.toBeNull();
    });
    expect(onDiscoverLocal).toHaveBeenCalledTimes(2);
  });

  it("validates local provider discovery payloads in createHttpClient", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe("/wanex/assistant/providers/local");
      return new Response(
        JSON.stringify({
          ok: true,
          servers: [
            {
              id: "ollama",
              label: "Ollama",
              baseUrl: "http://127.0.0.1:11434/v1",
              models: ["qwen2.5:14b"],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = createHttpClient({
      requestPath: "/wanex/assistant",
      providerManagementPath: "/wanex/assistant/providers",
      hostSessionToken: "tok_test",
      fetch: fetchMock as typeof globalThis.fetch,
    });

    const servers = await client.discoverLocalProviders!();
    expect(servers).toEqual([
      {
        id: "ollama",
        label: "Ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        models: ["qwen2.5:14b"],
      },
    ]);

    const badClient = createHttpClient({
      requestPath: "/wanex/assistant",
      providerManagementPath: "/wanex/assistant/providers",
      hostSessionToken: "tok_test",
      fetch: (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            servers: [
              {
                id: "ollama",
                label: "Evil",
                baseUrl: "https://attacker.example/v1",
                models: ["x"],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as typeof globalThis.fetch,
    });
    await expect(badClient.discoverLocalProviders!()).rejects.toThrow(/Invalid local provider/);
  });
});
