import { createServer, request as httpRequest } from "node:http";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { authorizeMcp } from "@wanex/mcp/client";
import { createStorageTestStore } from "@wanex/storage/testing";
import { InMemoryResolvedSecret, type SecretStorePort } from "@wanex/runtime/secrets";
import { wanexLocalCredentialPolicy } from "@wanex/local-credential-store";
import { createMcpOAuthController } from "../src/mcp/oauth.js";
import { encodeLocalMcpServerDefinition } from "../src/mcp/codec.js";
import { localMcpServerKey } from "../src/mcp/identity.js";

it("uses explicit browser OAuth with state/PKCE, secret-only tokens and cancelled callback cleanup", async () => {
  let origin = "", redirect = "", tokenRequests = 0, reloads = 0, verifier = "", holdToken = false, releaseToken = () => {};
  const oauthServer = createServer(async (request, response) => {
    let body = ""; for await (const chunk of request) body += chunk;
    response.setHeader("content-type", "application/json");
    if (request.url?.startsWith("/.well-known/oauth-protected-resource")) response.end(JSON.stringify({ resource: origin + "/mcp", authorization_servers: [origin] }));
    else if (request.url?.startsWith("/.well-known/")) response.end(JSON.stringify({ issuer: origin, authorization_endpoint: origin + "/authorize", token_endpoint: origin + "/token", registration_endpoint: origin + "/register", response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] }));
    else if (request.url === "/register") { redirect = JSON.parse(body).redirect_uris[0]; response.writeHead(201); response.end(JSON.stringify({ client_id: "fixture-client", redirect_uris: [redirect], token_endpoint_auth_method: "none" })); }
    else if (request.url === "/token") { tokenRequests++; const params = new URLSearchParams(body); verifier = params.get("code_verifier") ?? ""; const payload = JSON.stringify({ access_token: holdToken ? "cancelled-token" : "private-oauth-token", refresh_token: "private-refresh-token", token_type: "Bearer", expires_in: 3600 }); if (holdToken) releaseToken = () => response.end(payload); else response.end(payload); }
    else { response.writeHead(404); response.end("{}"); }
  });
  await new Promise<void>(resolve => oauthServer.listen(0, "127.0.0.1", resolve));
  const address = oauthServer.address(); if (!address || typeof address === "string") throw new Error(); origin = `http://127.0.0.1:${address.port}`;
  const dir = await mkdtemp(join(tmpdir(), "wanex-oauth-")); await mkdir(join(dir, "store"));
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") });
  const records = new Map<string,string>();
  const secrets: SecretStorePort = { scheme: "memory", async put(r) { records.set(r.ref, r.value); }, async delete(ref) { records.delete(ref); }, async resolve(ref) { const value = records.get(ref); if (!value) throw new Error(); return new InMemoryResolvedSecret({ ref, provider: "memory", value }); } };
  let controller = createMcpOAuthController({ storage, secrets, policy: wanexLocalCredentialPolicy({ namespace: "a".repeat(64), scheme: "memory" }), reload: async () => { reloads++; } });
  try {
    const definition = { kind: "assistant-host.mcp-server" as const, serverId: "oauth", label: "OAuth", enabled: true, capabilityRevision: "1", connectTimeoutMs: 3000, requestTimeoutMs: 3000, transport: { kind: "streamable_http" as const, url: origin + "/mcp", oauth: true, headers: [] } };
    await storage.applyConfigMutations({ puts: [{ key: localMcpServerKey("oauth"), value: encodeLocalMcpServerDefinition(definition) }], deletes: [] });
    expect(await controller.provider(definition)).toBeUndefined();
    const started = await controller.begin({ serverId: "oauth", expectedRevision: 1 });
    const authorization = new URL(started.authorizationUrl);
    expect(authorization.searchParams.get("state")).toBe(started.state);
    expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorization.searchParams.get("code_challenge")).toBeTruthy();
    expect(await new Promise<number | undefined>((resolve, reject) => {
      const callback = new URL(redirect);
      const malformed = httpRequest({ hostname: callback.hostname, port: callback.port, method: "GET", path: "http://[invalid" }, response => { response.resume(); resolve(response.statusCode); });
      malformed.once("error", reject); malformed.end();
    })).toBe(400);
    expect((await fetch(redirect + "?state=wrong&code=code")).status).toBe(400);
    expect(tokenRequests).toBe(0);
    const waitResult = controller.wait({ state: started.state });
    expect((await fetch(redirect + `?state=${started.state}&code=code`)).status).toBe(200);
    await expect(waitResult).resolves.toEqual({ status: "complete" });
    expect(controller.status({ state: started.state }).status).toBe("complete");
    expect(verifier.length).toBeGreaterThan(32);
    expect(reloads).toBe(1);
    expect(tokenRequests).toBe(1);
    expect(JSON.stringify(await storage.listConfigEntries({ prefix: "assistant-host.mcp.", limit: 100 }))).not.toContain("private-oauth-token");
    expect([...records.values()].join()).toContain("private-oauth-token");
    expect(await (await controller.provider(definition))!.tokens()).toMatchObject({ access_token: "private-oauth-token" });
    // Restart restores only the secret-backed provider, then SDK refreshes without a browser.
    await controller.dispose();
    controller = createMcpOAuthController({ storage, secrets, policy: wanexLocalCredentialPolicy({ namespace: "a".repeat(64), scheme: "memory" }), reload: async () => { reloads++; } });
    const restored = (await controller.provider(definition))!;
    expect(await authorizeMcp(restored, { serverUrl: origin + "/mcp" })).toBe("AUTHORIZED");
    expect(tokenRequests).toBe(2);
    expect(reloads).toBe(1);
    // Cancel after the callback, while the OAuth server is holding the token response.
    holdToken = true;
    const exchanging = await controller.begin({ serverId: "oauth", expectedRevision: 1 });
    await fetch(redirect + `?state=${exchanging.state}&code=held`);
    await expect.poll(() => tokenRequests).toBe(3);
    await controller.cancel({ state: exchanging.state }); releaseToken(); holdToken = false;
    expect(controller.status({ state: exchanging.state }).status).toBe("cancelled");
    await controller.dispose();
    expect([...records.values()].join()).not.toContain("cancelled-token");
    controller = createMcpOAuthController({ storage, secrets, policy: wanexLocalCredentialPolicy({ namespace: "a".repeat(64), scheme: "memory" }), reload: async () => { reloads++; } });
    const cancelled = await controller.begin({ serverId: "oauth", expectedRevision: 1 });
    const callback = redirect;
    const abortedWait = new AbortController();
    const waitAborted = controller.wait({ state: cancelled.state }, abortedWait.signal);
    abortedWait.abort();
    await expect(waitAborted).resolves.toEqual({ status: "pending" });
    const waitCancel = controller.wait({ state: cancelled.state });
    await controller.cancel({ state: cancelled.state });
    await expect(waitCancel).resolves.toEqual({ status: "cancelled" });
    expect(controller.status({ state: cancelled.state }).status).toBe("cancelled");
    await expect(fetch(callback + `?state=${cancelled.state}&code=late`)).rejects.toThrow();
    expect(tokenRequests).toBe(3);
    expect(await (await controller.provider(definition))!.tokens()).toMatchObject({ access_token: "private-oauth-token" });
    const changed = { ...definition, capabilityRevision: "2", transport: { ...definition.transport, url: origin + "/other" } };
    await storage.applyConfigMutations({ puts: [{ key: localMcpServerKey("oauth"), value: encodeLocalMcpServerDefinition(changed) }], deletes: [] });
    await controller.reconcile();
    expect(records.size).toBe(0);
    expect(await controller.provider(changed)).toBeUndefined();
  } finally { await controller.dispose(); await storage.dispose(); oauthServer.closeAllConnections(); await new Promise<void>(resolve => oauthServer.close(() => resolve())); await rm(dir, { recursive: true, force: true }); }
});

it("rejects redirects and bounds OAuth response bodies before JSON decoding", async () => {
  const { oauthFetch } = await import("../src/mcp/oauth.js");
  let targetReads = 0;
  const server = createServer((request, response) => {
    if (request.url === "/redirect") { response.writeHead(302, { location: "/target" }); response.end(); }
    else if (request.url === "/target") { targetReads++; response.end("private"); }
    else { response.writeHead(200); response.end("x".repeat(1024 * 1024 + 1)); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error();
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    await expect(oauthFetch()(origin + "/redirect")).rejects.toThrow();
    expect(targetReads).toBe(0);
    await expect(oauthFetch()(origin + "/large")).rejects.toThrow("exceeds limit");
    await expect(oauthFetch()("http://untrusted.example/authorize")).rejects.toThrow("Unsafe OAuth URL");
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
