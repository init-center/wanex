// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { McpSection } from "../src/ui/settings/mcp.js";
import type { McpServerList, McpSettingsClient } from "../src/client/contracts.js";
let root: Root;
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
it("retries the exact failed server once, preserves the peer, and never falls back to reconnecting all", async () => {
  const servers: McpServerList = {
    kind: "assistant-host.mcp-servers",
    servers: [
      {
        serverId: "notes",
        label: "Notes",
        enabled: true,
        revision: 7,
        runtimeState: "failed",
        runtimeFailure: "connection_timeout",
        configurationState: "valid",
        toolCount: 0,
      },
      {
        serverId: "peer",
        label: "Peer",
        enabled: true,
        revision: 2,
        runtimeState: "ready",
        configurationState: "valid",
        toolCount: 3,
      },
    ],
  };
  let reject!: (reason: unknown) => void;
  const reloadServers = vi
    .fn<McpSettingsClient["reloadServers"]>()
    .mockImplementationOnce(
      () =>
        new Promise((_, no) => {
          reject = no;
        }),
    )
    .mockResolvedValue({ reloadOutcome: "published", servers });
  const settings: McpSettingsClient = {
    listServers: vi.fn(async () => servers),
    reloadServers,
    stageCredential: vi.fn(),
    saveServer: vi.fn(),
    updateServer: vi.fn(),
    removeServer: vi.fn(),
    setServerEnabled: vi.fn(),
  };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <AppLanguageProvider locale="en">
        <McpSection settings={settings} />
      </AppLanguageProvider>,
    ),
  );
  const peer = document.querySelector('[data-ui-mcp-server="peer"]');
  const retry = document.querySelector<HTMLButtonElement>('[data-ui-mcp-reconnect="notes"]');
  expect(retry).not.toBeNull();
  await act(async () => {
    retry!.click();
    retry!.click();
  });
  expect(reloadServers.mock.calls).toEqual([[{ serverId: "notes", expectedRevision: 7 }]]);
  expect(peer).toBe(document.querySelector('[data-ui-mcp-server="peer"]'));
  expect(document.querySelector('[data-ui-mcp-server="notes"]')!.textContent).toContain(
    "Connecting",
  );
  expect(document.querySelector('[data-ui-mcp-server="notes"] [role="status"]')!.getAttribute("data-state")).toBe("connecting");
  expect(retry!.textContent).toBe("Retry");
  await act(async () => reject(new Error("private transport failure")));
  expect(document.body.textContent).not.toContain("private transport failure");
  await act(async () =>
    document.querySelector<HTMLButtonElement>("[data-ui-mcp-error] button")!.click(),
  );
  expect(reloadServers.mock.calls).toEqual([
    [{ serverId: "notes", expectedRevision: 7 }],
    [{ serverId: "notes", expectedRevision: 7 }],
  ]);
});
