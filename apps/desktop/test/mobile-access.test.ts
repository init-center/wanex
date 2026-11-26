// @vitest-environment happy-dom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installDesktopMobileAccessIpc } from "../src/mobile/ipc.js";
import {
  DESKTOP_MOBILE_IPC,
  type DesktopMobileAccessRendererBridge,
  type MobileAccessState,
} from "../src/mobile/bridge.js";
import { DesktopLanguageProvider } from "../src/renderer/i18n.js";
import { MobileAccessSection } from "../src/renderer/server/mobile-access.js";
import { encodeQrMatrix, encodeQrSvg, gfMul, rsEncode } from "../src/renderer/server/qr-svg.js";

let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Phase 2070: ISO 18004 QR Code SVG encoder", () => {
  it("produces mathematically valid Reed-Solomon syndromes and ISO finder/timing/dark-module geometry", () => {
    // Verify RS(26, 16) parity: evaluating the full codeword polynomial at alpha^0..alpha^9 equals 0.
    const sample = new Uint8Array([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17]);
    const ec = rsEncode(sample, 10);
    expect(ec).toHaveLength(10);
    const full = new Uint8Array([...sample, ...ec]);
    // alpha = 2 in GF(256) with polynomial 0x11d.
    let alphaPow = 1;
    for (let rootIdx = 0; rootIdx < 10; rootIdx += 1) {
      let acc = 0;
      for (let i = 0; i < full.length; i += 1) {
        acc = gfMul(acc, alphaPow) ^ full[i]!;
      }
      expect(acc).toBe(0);
      alphaPow = gfMul(alphaPow, 2);
    }

    const pairUrl = "http://192.168.1.42:18790/pair#AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    const matrix = encodeQrMatrix(pairUrl);
    expect(matrix.version).toBeGreaterThanOrEqual(4);
    expect(matrix.version).toBeLessThanOrEqual(6);
    expect(matrix.size).toBe(matrix.version * 4 + 17);
    // Verify top-left 7x7 finder center and fixed dark module.
    expect(matrix.modules[3]![3]).toBe(1);
    expect(matrix.modules[0]![0]).toBe(1);
    expect(matrix.modules[1]![1]).toBe(0);
    expect(matrix.modules[matrix.size - 8]![8]).toBe(1);

    const svg = encodeQrSvg(pairUrl);
    expect(svg.viewBoxSize).toBe(matrix.size + 8);
    expect(svg.pathData.startsWith("M")).toBe(true);
  });
});

describe("Phase 2070: Desktop Mobile Access IPC authorization", () => {
  it("authorizes only the active Desktop window and rejects foreign senders", async () => {
    const handlers = new Map<string, (event: { readonly sender: unknown }, value?: unknown) => Promise<unknown>>();
    const send = vi.fn();
    const ownerWebContents = { send };
    const foreignWebContents = {};
    const state: MobileAccessState = {
      enabled: true,
      running: true,
      port: 18790,
      lanAddresses: [{ interfaceName: "en0", address: "192.168.1.42" }],
      urls: ["http://192.168.1.42:18790"],
      devices: [],
    };
    let subscribedListener: ((s: MobileAccessState) => void) | undefined;

    const cleanup = installDesktopMobileAccessIpc({
      ipcMain: {
        handle: (channel, fn) => {
          handlers.set(channel, fn);
        },
        removeHandler: (channel) => {
          handlers.delete(channel);
        },
      },
      mobileAccess: {
        restore: vi.fn(async () => state),
        readState: vi.fn(async () => state),
        setEnabled: vi.fn(async () => state),
        createPairing: vi.fn(async () => ({
          challengeId: "c1",
          code: "123456",
          originUrl: "http://192.168.1.42:18790",
          pairUrl: "http://192.168.1.42:18790/pair#token12345678901234",
          expiresAt: Date.now() + 300_000,
        })),
        revokeDevice: vi.fn(async () => state),
        subscribe: (fn) => {
          subscribedListener = fn;
          return () => {
            subscribedListener = undefined;
          };
        },
        close: vi.fn(async () => {}),
      },
      getWindow: () => ({ webContents: ownerWebContents, isDestroyed: () => false }),
    });

    await expect(
      handlers.get(DESKTOP_MOBILE_IPC.readState)!({ sender: ownerWebContents }),
    ).resolves.toEqual(state);
    await expect(
      handlers.get(DESKTOP_MOBILE_IPC.readState)!({ sender: foreignWebContents }),
    ).rejects.toThrow(/active Desktop window/);

    subscribedListener?.(state);
    expect(send).toHaveBeenCalledWith(DESKTOP_MOBILE_IPC.changedEvent, state);

    cleanup();
    expect(handlers.size).toBe(0);
  });
});

describe("Phase 2070: MobileAccessSection UI flow", () => {
  it("toggles LAN access, renders QR & 6-digit pairing dialog, reflects paired device, and revokes it", async () => {
    let listener: ((state: MobileAccessState) => void) | undefined;
    const offState: MobileAccessState = {
      enabled: false,
      running: false,
      lanAddresses: [{ interfaceName: "en0", address: "192.168.1.42" }],
      urls: [],
      devices: [],
    };
    const onState: MobileAccessState = {
      enabled: true,
      running: true,
      port: 18790,
      lanAddresses: [{ interfaceName: "en0", address: "192.168.1.42" }],
      urls: ["http://192.168.1.42:18790"],
      devices: [],
    };
    const pairedState: MobileAccessState = {
      ...onState,
      devices: [
        {
          deviceId: "dev_phone_1",
          name: "iPhone · Safari",
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
        },
      ],
    };

    const client: DesktopMobileAccessRendererBridge = {
      readState: vi.fn(async () => offState),
      setEnabled: vi.fn(async (enabled) => (enabled ? onState : offState)),
      createPairing: vi.fn(async () => ({
        challengeId: "ch_1",
        code: "482917",
        originUrl: "http://192.168.1.42:18790",
        pairUrl: "http://192.168.1.42:18790/pair#AbCdEfGhIjKlMnOpQrStUvWx",
        expiresAt: Date.now() + 300_000,
      })),
      revokeDevice: vi.fn(async () => onState),
      subscribeChanged: (fn) => {
        listener = fn;
        return () => {
          listener = undefined;
        };
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        createElement(DesktopLanguageProvider, {
          locale: "en",
          children: createElement(MobileAccessSection, { client }),
        }),
      );
    });

    const toggle = document.querySelector<HTMLInputElement>("[data-ui-mobile-toggle]")!;
    expect(toggle.checked).toBe(false);
    await act(async () => {
      toggle.click();
    });
    expect(client.setEnabled).toHaveBeenCalledWith(true);
    expect(document.querySelector("[data-ui-mobile-address-row]")?.textContent).toContain(
      "http://192.168.1.42:18790",
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-ui-mobile-pair]")!.click();
    });
    expect(document.querySelector("[data-ui-mobile-qr] svg path")).not.toBeNull();
    expect(document.querySelector("[data-ui-mobile-code]")?.textContent).toBe("482 917");

    // Simulate live phone pairing push event.
    await act(async () => {
      listener?.(pairedState);
    });
    expect(document.querySelector("[data-ui-mobile-pair-success]")?.textContent).toContain(
      "iPhone · Safari",
    );
    expect(document.querySelector('[data-ui-mobile-device="dev_phone_1"]')).not.toBeNull();

    // Revoke paired phone.
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-mobile-revoke="dev_phone_1"]')!.click();
    });
    expect(client.revokeDevice).toHaveBeenCalledWith("dev_phone_1");
    expect(document.querySelector('[data-ui-mobile-device="dev_phone_1"]')).toBeNull();
  });
});
