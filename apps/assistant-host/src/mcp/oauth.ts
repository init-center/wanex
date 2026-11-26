import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { authorizeMcp, type McpOAuthProvider, type McpOAuthTokens, type McpOAuthClientInformation } from "@wanex/mcp/client";
import type { SecretStorePort } from "@wanex/runtime/secrets";
import type { WanexLocalCredentialPolicy } from "@wanex/local-credential-store";
import type { CoreStore } from "@wanex/storage";
import { decodeLocalMcpServerEntry } from "./codec.js";
import { localMcpServerKey } from "./identity.js";
import type { LocalMcpServerDefinition } from "./model.js";

type Saved = { redirectUrl: string; client?: McpOAuthClientInformation; tokens?: McpOAuthTokens };
type Attempt = { serverId: string; revision: number; server: Server; controller: AbortController; timer: ReturnType<typeof setTimeout>; done: Promise<void>; cancel(): Promise<void>; state: string; outcome: "pending" | "complete" | "failed" | "cancelled"; authorizationUrl?: string };
export interface McpOAuthController {
  provider(definition: LocalMcpServerDefinition): Promise<McpOAuthProvider | undefined>;
  begin(request: { readonly serverId: string; readonly expectedRevision: number }): Promise<{ readonly state: string; readonly authorizationUrl: string }>;
  status(request: { readonly state: string }): { readonly status: Attempt["outcome"] };
  wait(request: { readonly state: string }, signal?: AbortSignal): Promise<{ readonly status: Attempt["outcome"] }>;
  cancel(request: { readonly state: string }): Promise<void>;
  reconcile(): Promise<void>;
  dispose(): Promise<void>;
}
export function createMcpOAuthController(options: { readonly storage: Pick<CoreStore, "getConfigEntry" | "listConfigEntries" | "compareAndApplyConfigMutations">; readonly secrets: SecretStorePort; readonly policy: WanexLocalCredentialPolicy; readonly reload: () => Promise<unknown> }): McpOAuthController {
  const attempts = new Map<string, Attempt>();
  let disposed = false;
  let credentialTail: Promise<unknown> = Promise.resolve();
  const serializeCredentials = <T>(operation: () => Promise<T>): Promise<T> => { const work = credentialTail.then(operation, operation); credentialTail = work.catch(() => undefined); return work; };
  const inFlight = new Set<Promise<unknown>>();
  const track = async <T>(operation: () => Promise<T>): Promise<T> => { const work = operation(); inFlight.add(work); try { return await work; } finally { inFlight.delete(work); } };
  const slot = (definition: LocalMcpServerDefinition) => options.policy.createRef({ connectionId: `mcp-oauth:${definition.serverId}`, revisionId: createHash("sha256").update(JSON.stringify(definition.transport)).digest("hex") });
  const recordKey = (definition: LocalMcpServerDefinition) => "assistant-host.mcp.oauth." + createHash("sha256").update(slot(definition)).digest("hex");
  async function read(definition: LocalMcpServerDefinition): Promise<Saved | undefined> {
    try {
      const record = await options.storage.getConfigEntry(recordKey(definition));
      if (!record || (record.value as { ref?: string }).ref !== slot(definition)) return undefined;
      const secret = await options.secrets.resolve(slot(definition), { credentialId: `mcp-oauth:${definition.serverId}` });
      try { const saved = JSON.parse(secret.reveal()) as Saved; if (!saved || typeof saved.redirectUrl !== "string") throw new Error(); return saved; } finally { secret.dispose(); }
    } catch { return undefined; }
  }
  async function provider(definition: LocalMcpServerDefinition): Promise<McpOAuthProvider | undefined> {
    if (definition.transport.kind !== "streamable_http" || !definition.transport.oauth) return undefined;
    const saved = await read(definition);
    if (!saved) return undefined;
    return makeProvider(definition, saved);
  }
  function makeProvider(definition: LocalMcpServerDefinition, initial: Saved, interactive?: { state: string; redirect(url: URL): void; assert(): Promise<void> }): McpOAuthProvider {
    let saved = initial, verifier: string | undefined;
    const persist = async () => track(() => serializeCredentials(async () => {
      if (disposed) throw new Error("OAuth controller disposed");
      await interactive?.assert();
      const current = await options.storage.getConfigEntry(localMcpServerKey(definition.serverId));
      if (!current || slot(decodeLocalMcpServerEntry(current)) !== slot(definition)) {
        if (interactive) throw new Error("OAuth configuration changed");
        return; // retired clients may finish with in-memory tokens, never recreate retired credentials
      }
      const key = recordKey(definition);
      const existing = await options.storage.getConfigEntry(key);
      const applied = await options.storage.compareAndApplyConfigMutations({ conditions: [{ key: current.key, expectedRevision: current.revision }, { key, expectedRevision: existing?.revision ?? null }], puts: [{ key, value: { serverId: definition.serverId, ref: slot(definition) } }], deletes: [] });
      if (applied.kind !== "applied") throw new Error("OAuth credential ownership changed");
      await interactive?.assert();
      const previous = interactive ? await read(definition) : undefined;
      await options.secrets.put({ ref: slot(definition), value: JSON.stringify(saved) });
      try { await interactive?.assert(); }
      catch (error) {
        if (previous) await options.secrets.put({ ref: slot(definition), value: JSON.stringify(previous) });
        else await options.secrets.delete(slot(definition));
        throw error;
      }
    }));
    return {
      redirectUrl: saved.redirectUrl,
      clientMetadata: { client_name: "Wanex", redirect_uris: [saved.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
      state: () => interactive?.state ?? randomBytes(32).toString("base64url"),
      clientInformation: () => saved.client,
      async saveClientInformation(value) { saved = { ...saved, client: value }; if (!interactive) await persist(); },
      tokens: () => saved.tokens,
      async saveTokens(value) { saved = { ...saved, tokens: value }; await persist(); },
      redirectToAuthorization(url) { if (!interactive) throw new Error("MCP authentication requires user action"); safeAuthUrl(url); interactive.redirect(url); },
      saveCodeVerifier(value) { if (!interactive) throw new Error("MCP authentication requires user action"); verifier = value; },
      codeVerifier() { if (!verifier) throw new Error("OAuth verifier unavailable"); return verifier; },
      async invalidateCredentials(scope) {
        if (scope === "all" || scope === "tokens") { const { tokens: _, ...rest } = saved; saved = rest; }
        if (scope === "all" || scope === "client") { const { client: _, ...rest } = saved; saved = rest; }
        if (scope === "all" || scope === "verifier") verifier = undefined;
        if (!interactive) await persist();
      },
    };
  }
  async function reconcile() {
    for (const attempt of attempts.values()) {
      if (attempt.outcome !== "pending") continue;
      const current = await options.storage.getConfigEntry(localMcpServerKey(attempt.serverId));
      if (!current || current.revision !== attempt.revision) await attempt.cancel();
    }
    let afterKey: string | undefined, seen = 0;
    for (;;) {
    const entries = await options.storage.listConfigEntries({ prefix: "assistant-host.mcp.oauth.", limit: 100, ...(afterKey === undefined ? {} : { afterKey }) });
    if ((seen += entries.length) > 2000) throw new Error("OAuth credential cleanup backlog exceeds limit");
    for (const entry of entries) {
      const row = entry.value as { serverId: string; ref: string };
      if (!row || typeof row.serverId !== "string" || typeof row.ref !== "string" || !options.policy.ownsRef(row.ref)) throw new Error("OAuth credential record invalid");
      const current = await options.storage.getConfigEntry(localMcpServerKey(row.serverId));
      if (current) { const definition = decodeLocalMcpServerEntry(current); if (definition.transport.kind === "streamable_http" && definition.transport.oauth && slot(definition) === row.ref) continue; }
      await options.secrets.delete(row.ref);
      await options.storage.compareAndApplyConfigMutations({ conditions: [{ key: entry.key, expectedRevision: entry.revision }], puts: [], deletes: [entry.key] });
    }
    if (entries.length < 100) break;
    afterKey = entries.at(-1)!.key;
    }
  }
  return {
    reconcile: () => track(() => serializeCredentials(reconcile)),
    provider,
    begin: request => track(async () => {
      if (disposed) throw new Error("OAuth controller disposed");
      for (const [state, attempt] of attempts) if (attempt.outcome !== "pending") attempts.delete(state);
      if (attempts.size >= 4) throw new Error("Too many sign-in attempts");
      const entry = await options.storage.getConfigEntry(localMcpServerKey(request.serverId));
      if (disposed) throw new Error("OAuth controller disposed");
      if (attempts.size >= 4) throw new Error("Too many sign-in attempts");
      if (!entry || entry.revision !== request.expectedRevision) throw new Error("MCP configuration changed");
      const definition = decodeLocalMcpServerEntry(entry);
      if (!definition.enabled || definition.transport.kind !== "streamable_http" || !definition.transport.oauth) throw new Error("Browser authentication is unavailable");
      const url = definition.transport.url;
      safeAuthUrl(new URL(url));
      const state = randomBytes(32).toString("base64url"), controller = new AbortController();
      let complete!: () => void;
      const done = new Promise<void>(resolve => { complete = resolve; });
      let oauthProvider: McpOAuthProvider;
      const assert = async () => {
        const current = await options.storage.getConfigEntry(entry.key);
        if (disposed || controller.signal.aborted || !current || current.revision !== entry.revision || JSON.stringify(current.value) !== JSON.stringify(entry.value)) throw new Error("OAuth configuration changed or cancelled");
      };
      let callbackReceived = false;
      const server = createServer((request, response) => {
        const host = server.address();
        const expectedHost = typeof host === "object" && host ? `127.0.0.1:${host.port}` : "";
        let callback: URL;
        try {
          if ((request.url?.length ?? 0) > 8192) throw new Error("Invalid callback");
          callback = new URL(request.url ?? "/", `http://${expectedHost}`);
        } catch { response.writeHead(400); response.end("Invalid sign-in callback"); return; }
        if (request.method !== "GET" || request.headers.host !== expectedHost || callback.pathname !== "/callback" || callback.searchParams.get("state") !== state || callback.searchParams.getAll("state").length !== 1) { response.writeHead(400); response.end("Invalid sign-in callback"); return; }
        if (callbackReceived || attempt.outcome !== "pending") { response.writeHead(409); response.end("Sign-in callback already received"); return; }
        callbackReceived = true;
        const code = callback.searchParams.get("code");
        if (!code || callback.searchParams.has("error") || code.length > 4096 || callback.searchParams.getAll("code").length !== 1) { response.writeHead(400); response.end("Sign-in was not completed"); void settle("failed"); return; }
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'", "x-content-type-options": "nosniff" });
        response.end("Sign-in received. You can return to Wanex. / 已收到登录结果，请返回 Wanex。");
        void track(async () => {
          try { await assert(); const result = await authorizeMcp(oauthProvider, { serverUrl: url, authorizationCode: code, fetchFn: oauthFetch(controller.signal) }); if (result !== "AUTHORIZED") throw new Error(); await assert(); await options.reload(); await settle("complete"); }
          catch { await settle(controller.signal.aborted ? "cancelled" : "failed"); }
        });
      });
      async function close() {
        clearTimeout(attempt.timer);
        server.closeAllConnections();
        if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
      }
      async function settle(outcome: Attempt["outcome"]) { if (attempt.outcome !== "pending") return; attempt.outcome = outcome; controller.abort(); await close(); complete(); }
      const attempt: Attempt = { serverId: request.serverId, revision: entry.revision, server, controller, state, outcome: "pending", done, timer: setTimeout(() => { void settle("failed"); }, 5 * 60_000), async cancel() { await settle("cancelled"); await done; } };
      attempts.set(state, attempt);
      try {
        await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
        await assert();
        const address = server.address(); if (!address || typeof address === "string") throw new Error("OAuth callback unavailable");
        oauthProvider = makeProvider(definition, { redirectUrl: `http://127.0.0.1:${address.port}/callback` }, { state, assert, redirect: destination => { attempt.authorizationUrl = destination.toString(); } });
        const result = await authorizeMcp(oauthProvider, { serverUrl: url, fetchFn: oauthFetch(controller.signal) });
        if (result !== "REDIRECT" || !attempt.authorizationUrl) throw new Error("OAuth redirect unavailable");
        return { state, authorizationUrl: attempt.authorizationUrl };
      } catch { await settle("failed"); throw new Error("MCP sign-in could not be started"); }
    }),
    status(request) { const attempt = attempts.get(request.state); if (!attempt) throw new Error("Sign-in attempt unavailable"); return { status: attempt.outcome }; },
    async wait(request, signal) {
      const attempt = attempts.get(request.state);
      if (!attempt) throw new Error("Sign-in attempt unavailable");
      if (attempt.outcome !== "pending" || signal?.aborted) return { status: attempt.outcome };
      await new Promise<void>((resolve) => {
        const onAbort = () => resolve();
        signal?.addEventListener("abort", onAbort, { once: true });
        void attempt.done.finally(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        });
      });
      return { status: attempt.outcome };
    },
    async cancel(request) { await attempts.get(request.state)?.cancel(); },
    async dispose() { disposed = true; await Promise.all([...attempts.values()].map(attempt => attempt.cancel())); await Promise.allSettled([...inFlight]); await credentialTail; attempts.clear(); },
  };
}
function safeAuthUrl(url: URL) {
  if (url.username || url.password || !(url.protocol === "https:" || url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) throw new Error("Unsafe OAuth URL");
}
export const oauthTransportFetch: typeof globalThis.fetch = async (input, init) => {
  safeAuthUrl(new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url));
  return fetch(input, { ...init, redirect: "error" });
};
export function oauthFetch(signal?: AbortSignal): typeof globalThis.fetch {
  return async (input, init) => {
    safeAuthUrl(new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url));
    const response = await fetch(input, { ...init, redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : []), ...(init?.signal ? [init.signal] : [])]) });
    if (!response.body) return response;
    const reader = response.body.getReader(); let size = 0; const chunks: Uint8Array[] = [];
    try { for (;;) { const item = await reader.read(); if (item.done) break; size += item.value.length; if (size > 1024 * 1024) throw new Error("OAuth response exceeds limit"); chunks.push(item.value); } }
    finally { await reader.cancel().catch(() => undefined); }
    return new Response([204, 205, 304].includes(response.status) ? null : Buffer.concat(chunks), { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}
