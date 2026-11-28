import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { BrowserWindow } from "electron";
import type { IPty } from "node-pty";

const sharedSession = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const session = {
    on(event: string, fn: (...args: unknown[]) => void) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(fn);
      return session;
    },
    listenerCount(event: string) {
      return listeners.get(event)?.size ?? 0;
    },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    clearStorageData: vi.fn(async () => {}),
    webRequest: {
      onBeforeRequest: vi.fn((handler: (details: { url: string }, cb: (res: { cancel: boolean }) => void) => void) => {
        session.webRequest.handler = handler;
      }),
      handler: undefined as ((details: { url: string }, cb: (res: { cancel: boolean }) => void) => void) | undefined,
    },
  };
  return session;
});

vi.mock("electron", () => ({
  WebContentsView: class {
    webContents: Record<string, unknown>;
    visible = false;
    constructor() {
      const wc: Record<string, unknown> = {
        on: () => wc,
        dead: false,
        url: "",
      };
      wc.isDestroyed = () => Boolean(wc.dead);
      wc.close = () => {
        wc.dead = true;
      };
      wc.getURL = () => String(wc.url);
      wc.getTitle = () => "Fixture";
      wc.isLoading = () => false;
      wc.navigationHistory = { canGoBack: () => false, canGoForward: () => false };
      wc.setWindowOpenHandler = () => {};
      wc.session = sharedSession;
      wc.loadURL = vi.fn(async (url: string) => {
        wc.url = url;
      });
      this.webContents = wc;
    }
    setVisible(value: boolean) {
      this.visible = value;
    }
    setBounds() {}
  },
}));

import { createWorkbenchOwner } from "../src/workbench/owner.js";
import { desktopRendererAssets } from "../src/renderer-assets.js";

afterEach(() => {
  vi.clearAllMocks();
});

describe("Wave 3 Desktop regressions", () => {
  it("registers persistent workbench session handlers once across window reopens and updates active origin policy", async () => {
    const makeWindow = () =>
      ({
        isDestroyed: () => false,
        contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
        getContentBounds: () => ({ width: 1200, height: 800 }),
      }) as unknown as BrowserWindow;

    const owner1 = createWorkbenchOwner({
      window: makeWindow(),
      appOrigin: "http://127.0.0.1:4100",
      chooseDirectory: async () => undefined,
      send: () => {},
      spawn: vi.fn() as unknown as typeof import("node-pty").spawn,
      environment: {},
    });
    await owner1.request({ type: "browser-create", id: "tool_browser1" });
    const willDownloadCountAfterFirst = sharedSession.listenerCount("will-download");
    expect(willDownloadCountAfterFirst).toBe(1);
    expect(sharedSession.webRequest.onBeforeRequest).toHaveBeenCalledTimes(1);

    const checkUrl = (url: string) => {
      let result: { cancel: boolean } | undefined;
      sharedSession.webRequest.handler?.({ url }, (res) => {
        result = res;
      });
      return result;
    };
    expect(checkUrl("http://127.0.0.1:4100/secret")).toEqual({ cancel: true });
    expect(checkUrl("http://127.0.0.1:4200/other")).toEqual({ cancel: false });

    owner1.dispose();
    // After dispose, the inactive session policy denies requests until a new owner attaches.
    expect(checkUrl("https://example.com")).toEqual({ cancel: true });

    const owner2 = createWorkbenchOwner({
      window: makeWindow(),
      appOrigin: "http://127.0.0.1:4200",
      chooseDirectory: async () => undefined,
      send: () => {},
      spawn: vi.fn(() => ({}) as IPty) as unknown as typeof import("node-pty").spawn,
      environment: {},
    });
    await owner2.request({ type: "browser-create", id: "tool_browser2" });
    // Listener count did NOT grow on reopen!
    expect(sharedSession.listenerCount("will-download")).toBe(1);
    expect(sharedSession.webRequest.onBeforeRequest).toHaveBeenCalledTimes(1);
    // Updated appOrigin policy from owner2 is active.
    expect(checkUrl("http://127.0.0.1:4200/secret")).toEqual({ cancel: true });
    expect(checkUrl("https://example.com")).toEqual({ cancel: false });
    owner2.dispose();
  });

  it("desktopRendererAssets rejects path traversal and non-asset paths", () => {
    expect(desktopRendererAssets.scriptModule).toBe(true);
    expect(desktopRendererAssets.readAsset?.("/assets/../main.cjs")).toBeNull();
    expect(desktopRendererAssets.readAsset?.("/assets/chunks/../../package.json")).toBeNull();
    expect(desktopRendererAssets.readAsset?.("/assets/foo.ts")).toBeNull();
    expect(desktopRendererAssets.readAsset?.("/main.cjs")).toBeNull();
  });
});
