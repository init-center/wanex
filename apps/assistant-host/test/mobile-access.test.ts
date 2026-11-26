import { describe, expect, it, vi } from "vite-plus/test";
import type { JsonValue } from "@wanex/protocol";
import {
  MOBILE_ACCESS_DEVICES_KEY,
  createLocalMobileAccessPort,
} from "../src/web-host/mobile-access.js";
import { createWebNodeRequestHandler } from "../src/web-host/index.js";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

function createMockConfigStorage() {
  const entries = new Map<string, { value: JsonValue; revision: number }>();
  return {
    entries,
    storage: {
      getConfigEntry: vi.fn(async (key: string) => {
        const found = entries.get(key);
        return found === undefined
          ? null
          : { key, value: found.value, revision: found.revision, updatedAt: 1 };
      }),
      compareAndApplyConfigMutations: vi.fn(
        async (mutation: {
          conditions: readonly { key: string; expectedRevision: number | null }[];
          puts: readonly { key: string; value: JsonValue }[];
          deletes: readonly string[];
        }) => {
          for (const cond of mutation.conditions) {
            const current = entries.get(cond.key)?.revision ?? null;
            if (current !== cond.expectedRevision) {
              return { kind: "conflict" as const, conflicts: [] };
            }
          }
          for (const put of mutation.puts) {
            const prev = entries.get(put.key)?.revision ?? 0;
            entries.set(put.key, { value: put.value, revision: prev + 1 });
          }
          for (const del of mutation.deletes) {
            entries.delete(del);
          }
          return { kind: "applied" as const, entries: [] };
        },
      ),
    },
  };
}

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  const buf = Buffer.from(bytes);
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function extractCookies(response: Response): string {
  const raw = response.headers.getSetCookie();
  return raw.map((item) => item.split(";")[0]!).join("; ");
}

describe("Phase 2070: PWA assets, manifest, and service worker", () => {
  it("serves installable PWA manifest, vector + PNG Moon icons, safe SW, and PWA HTML tags", async () => {
    const handler = createWebNodeRequestHandler({
      controller: {
        snapshot: () => ({ kind: "web.snapshot" }),
        refresh: async () => ({ kind: "web.snapshot" }),
        reconcileEvents: async () => ({ kind: "web.snapshot" }),
        dispatchAction: async () => ({ ok: true }),
      } as never,
      surfaceEvents: {
        readSurfaceEvents: async () => ({ kind: "assistant.events", events: [], cursor: 0 }),
        subscribeSurfaceEvents: () => () => {},
      } as never,
      attachments: { uploadAttachment: vi.fn() } as never,
      resourceDeliveries: { close: vi.fn() } as never,
      browserAssets: {
        clientScript: "console.log('client');",
        stylesheet: "body{}",
        diagramScript: "console.log('diagram');",
      },
    });

    const server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;

      const doc = await fetch(`${base}/`);
      expect(doc.status).toBe(200);
      const csp = doc.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("manifest-src 'self'");
      expect(csp).toContain("worker-src 'self'");
      const html = await doc.text();
      expect(html).toContain('viewport-fit=cover');
      expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest">');
      expect(html).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png">');
      expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes">');

      const manifestRes = await fetch(`${base}/manifest.webmanifest`);
      expect(manifestRes.status).toBe(200);
      expect(manifestRes.headers.get("content-type")).toContain("application/manifest+json");
      const manifest = (await manifestRes.json()) as {
        name: string;
        display: string;
        icons: Array<{ src: string }>;
      };
      expect(manifest.name).toBe("Wanex");
      expect(manifest.display).toBe("standalone");
      expect(manifest.icons.map((i) => i.src)).toContain("/assets/icon-192.png");
      expect(manifest.icons.map((i) => i.src)).toContain("/assets/icon-512.png");

      const swRes = await fetch(`${base}/sw.js`);
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get("service-worker-allowed")).toBe("/");
      expect(await swRes.text()).toContain("skipWaiting");

      const svgRes = await fetch(`${base}/assets/icon.svg`);
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get("content-type")).toContain("image/svg+xml");
      expect(await svgRes.text()).toContain("wanex-crescent");

      const applePng = new Uint8Array(await (await fetch(`${base}/assets/apple-touch-icon.png`)).arrayBuffer());
      expect(readPngDimensions(applePng)).toEqual({ width: 180, height: 180 });
      const png192 = new Uint8Array(await (await fetch(`${base}/assets/icon-192.png`)).arrayBuffer());
      expect(readPngDimensions(png192)).toEqual({ width: 192, height: 192 });
      const png512 = new Uint8Array(await (await fetch(`${base}/assets/icon-512.png`)).arrayBuffer());
      expect(readPngDimensions(png512)).toEqual({ width: 512, height: 512 });
    } finally {
      handler.closeActiveStreams();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("Phase 2070: opt-in LAN mobile access, pairing, least privilege, and instant revocation", () => {
  it("stays disabled by default, pairs via single-use QR token or 6-digit code, hashes device tokens, blocks admin routes, and revokes instantly", async () => {
    const { entries, storage } = createMockConfigStorage();
    const stateUpdates: Array<{ enabled: boolean; devices: number }> = [];
    const port = createLocalMobileAccessPort({
      controller: {
        snapshot: () => ({ kind: "web.snapshot", status: { ok: true } }),
        refresh: async () => ({ kind: "web.snapshot", status: { ok: true } }),
        reconcileEvents: async () => ({ kind: "web.snapshot", status: { ok: true } }),
        dispatchAction: async () => ({ ok: true }),
      } as never,
      surfaceEvents: {
        readSurfaceEvents: async () => ({ kind: "assistant.events", events: [], cursor: 0 }),
        subscribeSurfaceEvents: () => () => {},
      } as never,
      attachments: { uploadAttachment: vi.fn() } as never,
      resourceDeliveries: { close: vi.fn() } as never,
      audioTranscription: {
        readConfig: vi.fn(async () => ({
          config: { mode: "auto" as const, credentialConfigured: false },
          readiness: { ready: false, source: "none" as const, reason: "no_transcription_provider" as const },
        })),
        saveConfig: vi.fn(),
        transcribeAudio: vi.fn(async () => ({
          kind: "assistant-host.audio-transcribed" as const,
          text: "hello mobile",
          modelId: "gpt-transcribe",
          providerId: "openai",
        })),
      },
      storage,
      browserAssets: {
        clientScript: "console.log('client');",
        stylesheet: "body{}",
        diagramScript: "console.log('diagram');",
      },
      bindHostname: "127.0.0.1",
      defaultPort: 0,
      discoverLanAddresses: () => [{ interfaceName: "en0", address: "192.168.1.42" }],
    });

    const unsub = port.subscribe((next) => {
      stateUpdates.push({ enabled: next.enabled, devices: next.devices.length });
    });

    try {
      // Disabled by default: zero open port.
      const initial = await port.restore();
      expect(initial.enabled).toBe(false);
      expect(initial.running).toBe(false);
      expect(initial.urls).toEqual([]);
      await expect(port.createPairing()).rejects.toThrow(/Enable mobile access/);

      // Opt-in enable binds listener.
      const enabled = await port.setEnabled(true);
      expect(enabled.enabled).toBe(true);
      expect(enabled.running).toBe(true);
      expect(enabled.port).toBeGreaterThan(0);
      expect(enabled.urls).toEqual([`http://192.168.1.42:${enabled.port}`]);

      const localBase = `http://127.0.0.1:${enabled.port}`;

      // Unpaired GET / renders pairing gate with zero leaked tokens.
      const gate = await fetch(`${localBase}/`);
      expect(gate.status).toBe(200);
      const gateHtml = await gate.text();
      expect(gateHtml).toContain("data-pair-form");
      expect(gateHtml).not.toContain("data-host-session-token");

      // Unpaired API call rejected with 401.
      const unauthApi = await fetch(`${localBase}/wanex/assistant/request`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "web.read" }),
      });
      expect(unauthApi.status).toBe(401);

      // Mint pairing challenge and verify brute-force protection (5 failed attempts invalidate it).
      const bruteChallenge = await port.createPairing();
      expect(bruteChallenge.code).toMatch(/^\d{6}$/);
      expect(bruteChallenge.pairUrl).toContain(`http://192.168.1.42:${enabled.port}/pair#`);
      for (let i = 0; i < 5; i += 1) {
        const wrongCode = bruteChallenge.code === "000000" ? "111111" : "000000";
        const failRes = await fetch(`${localBase}/wanex/mobile/pair`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: wrongCode }),
        });
        expect(failRes.status).toBe(401);
      }
      // Now even the real code is rejected because the challenge was invalidated.
      const afterBrute = await fetch(`${localBase}/wanex/mobile/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: bruteChallenge.code }),
      });
      expect(afterBrute.status).toBe(401);

      // Fresh challenge: pair via QR fragment token.
      const challenge = await port.createPairing();
      const qrToken = new URL(challenge.pairUrl).hash.slice(1);
      const pairRes = await fetch(`${localBase}/wanex/mobile/pair`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1",
        },
        body: JSON.stringify({ token: qrToken }),
      });
      expect(pairRes.status).toBe(200);
      const pairedBody = (await pairRes.json()) as { ok: true; device: { deviceId: string; name: string } };
      expect(pairedBody.device.name).toBe("iPhone · Safari");

      const rawCookieHeader = pairRes.headers.getSetCookie().find((c) => c.startsWith("wanex_mobile_device="))!;
      expect(rawCookieHeader).toContain("HttpOnly");
      expect(rawCookieHeader).toContain("SameSite=Strict");
      const rawDeviceSecret = rawCookieHeader.split(";")[0]!.slice("wanex_mobile_device=".length);

      // Plaintext secret is NEVER stored in SQLite; only SHA-256 hash is persisted.
      const storedDevicesJson = JSON.stringify(entries.get(MOBILE_ACCESS_DEVICES_KEY)?.value ?? {});
      expect(storedDevicesJson).not.toContain(rawDeviceSecret);
      expect(storedDevicesJson).toContain(pairedBody.device.deviceId);

      // Single-use token replay fails.
      const replay = await fetch(`${localBase}/wanex/mobile/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: qrToken }),
      });
      expect(replay.status).toBe(401);

      // Paired device loads GET / and receives scoped app document (no host-admin provider/MCP/skill routes!).
      const deviceCookies = extractCookies(pairRes);
      const appRes = await fetch(`${localBase}/`, { headers: { cookie: deviceCookies } });
      expect(appRes.status).toBe(200);
      const appHtml = await appRes.text();
      const csrfToken = appHtml.match(/data-host-session-token="([^"]+)"/)?.[1];
      expect(csrfToken).toBeTruthy();
      expect(appHtml).not.toContain("data-provider-management-path");
      expect(appHtml).not.toContain("data-mcp-settings-path");
      expect(appHtml).not.toContain("data-skill-settings-path");
      expect(appHtml).toContain("data-audio-transcription-path");

      // Paired device can query app endpoint with cookie + CSRF header.
      const apiOk = await fetch(`${localBase}/wanex/assistant/request`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: deviceCookies,
          "x-wanex-host-session": csrfToken!,
        },
        body: JSON.stringify({ kind: "web.read" }),
      });
      expect(apiOk.status).toBe(200);

      // Missing CSRF header rejected even with valid device cookie.
      const missingCsrf = await fetch(`${localBase}/wanex/assistant/request`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: deviceCookies,
        },
        body: JSON.stringify({ kind: "web.read" }),
      });
      expect(missingCsrf.status).toBe(403);

      // Least privilege: mobile cannot mutate host voice settings via PUT or access /providers.
      const forbiddenVoicePut = await fetch(`${localBase}/wanex/assistant/audio-transcribe`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          cookie: deviceCookies,
          "x-wanex-host-session": csrfToken!,
        },
        body: JSON.stringify({ mode: "auto" }),
      });
      expect(forbiddenVoicePut.status).toBe(403);
      const missingProviders = await fetch(`${localBase}/wanex/assistant/providers`, {
        headers: { cookie: deviceCookies, "x-wanex-host-session": csrfToken! },
      });
      expect(missingProviders.status).toBe(404);

      // Revoking the device immediately rejects further requests with 401.
      const afterRevoke = await port.revokeDevice(pairedBody.device.deviceId);
      expect(afterRevoke.devices).toEqual([]);
      const revokedApi = await fetch(`${localBase}/wanex/assistant/request`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: deviceCookies,
          "x-wanex-host-session": csrfToken!,
        },
        body: JSON.stringify({ kind: "web.read" }),
      });
      expect(revokedApi.status).toBe(401);
      expect(stateUpdates.some((u) => u.devices === 1)).toBe(true);
    } finally {
      unsub();
      await port.close();
    }
  });
});
