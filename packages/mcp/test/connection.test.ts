import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { expect, it, vi } from "vite-plus/test"
import { PROTOCOL_VERSION_META_KEY, CLIENT_INFO_META_KEY } from "@modelcontextprotocol/client"
import { NativeExecutionEnvironment, NativeChildSupervisor, type ManagedExecutionProcess } from "@wanex/runtime/execution"
import { connectMcpClient } from "../src/client/connection.js"
import { WanexMcpRuntimeClient } from "../src/client/runtime-client.js"
import type { WanexMcpRuntimeClientOptions } from "../src/client/types.js"

const modern = { supportedVersions: ["2026-07-28"], capabilities: { tools: {} } }
const legacy = { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } }
type Message = { method: string; id?: number; params?: Record<string, unknown> }
async function fixture(handler: (req: IncomingMessage, res: ServerResponse, message?: Message) => void) {
  const requests: { method: string; path: string; message?: Message; authorization?: string }[] = []
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const chunk of req) raw += chunk
    const message = raw ? JSON.parse(raw) as Message : undefined
    requests.push({ method: req.method!, path: req.url!, ...(message ? { message } : {}), ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) })
    handler(req, res, message)
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address(); if (!address || typeof address === "string") throw new Error("No fixture address")
  return { requests, url: `http://127.0.0.1:${address.port}/mcp`, async close() { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) } }
}
function reply(res: ServerResponse, message: Message | undefined, result: unknown) {
  if (message?.id === undefined) { res.writeHead(202); res.end(); return }
  res.writeHead(200, { "content-type": "application/json" })
  res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }))
}
function options(url: string, extra: Partial<WanexMcpRuntimeClientOptions> = {}): WanexMcpRuntimeClientOptions {
  return { id: "fixture", capabilityRevision: "1", transport: { kind: "streamable_http", url }, connectTimeoutMs: 1500, requestTimeoutMs: 1000, ...extra }
}

it("negotiates modern per-request metadata without initialize and never replays a rejected tool call", async () => {
  const remote = { name: "write", inputSchema: { type: "object" } }
  const f = await fixture((_req, res, m) => {
    if (m?.method === "server/discover") reply(res, m, modern)
    else if (m?.method === "tools/list") reply(res, m, { resultType: "complete", tools: [remote], ttlMs: 0, cacheScope: "private" })
    else if (m?.method === "tools/call") {
      res.writeHead(400, { "content-type": "application/json" })
      res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32020, message: "header mismatch", data: { header: "Mcp-Param", expected: "fixed" } } }))
    } else { res.writeHead(405); res.end() }
  })
  const client = new WanexMcpRuntimeClient(options(f.url))
  try {
    await client.start()
    expect(client.status().connection).toEqual({ transport: "streamable_http", protocolVersion: "2026-07-28" })
    const [tool] = await client.discoverTools()
    const result = await tool!.invoke({ principalId: "p", sessionId: "s", inputId: "i", turnId: "t", attemptId: "a", toolCallId: "c", toolName: tool!.name, idempotencyKey: "once", input: {}, resources: { async publish() { throw new Error("not used") }, async reference() { throw new Error("not used") } } })
    expect(result).toMatchObject({ outcome: "ambiguous" })
    const messages = f.requests.flatMap(r => r.message ? [r.message] : [])
    expect(messages.map(m => m.method)).toEqual(["server/discover", "tools/list", "tools/call"])
    for (const message of messages) expect(message.params?._meta).toMatchObject({ [PROTOCOL_VERSION_META_KEY]: "2026-07-28", [CLIENT_INFO_META_KEY]: { name: "wanex-fixture" } })
  } finally { await client.dispose(); await f.close() }
})

it.each(["auto", "legacy"] as const)("connects a legacy HTTP server using %s negotiation", async preference => {
  const f = await fixture((_req, res, m) => {
    if (m?.method === "server/discover") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "unknown" } })) }
    else reply(res, m, legacy)
  })
  let result: Awaited<ReturnType<typeof connectMcpClient>> | undefined
  try {
    result = await connectMcpClient(options(f.url, { protocolVersion: preference }))
    expect(result.connection.protocolVersion).toBe("2025-11-25")
    expect(f.requests.flatMap(r => r.message ? [r.message.method] : [])).toEqual([...(preference === "auto" ? ["server/discover"] : []), "initialize", "notifications/initialized"])
  } finally { await result?.client.close(); await f.close() }
})

it("does not downgrade a pinned modern connection", async () => {
  const f = await fixture((_req, res, m) => { res.writeHead(404); res.end(); expect(m?.method).toBe("server/discover") })
  try { await expect(connectMcpClient(options(f.url, { protocolVersion: "2026-07-28" }))).rejects.toMatchObject({ category: "protocol_unsupported" }); expect(f.requests).toHaveLength(1) }
  finally { await f.close() }
})

it.each(["auto", "sse"] as const)("supports legacy SSE with %s transport and cleans up its stream", async mode => {
  let stream: ServerResponse | undefined
  const f = await fixture((req, res, m) => {
    if (req.method === "GET") { stream = res; res.writeHead(200, { "content-type": "text/event-stream" }); res.write("event: endpoint\ndata: /messages\n\n") }
    else if (req.url === "/mcp") { res.writeHead(405); res.end() }
    else { res.writeHead(202); res.end(); if (m?.id !== undefined) stream!.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: legacy })}\n\n`) }
  })
  let result: Awaited<ReturnType<typeof connectMcpClient>> | undefined
  try {
    result = await connectMcpClient(options(f.url, { transport: { kind: "streamable_http", url: f.url, mode, headers: { authorization: "Bearer private" } } }))
    expect(result.connection).toEqual({ transport: "sse", protocolVersion: "2025-11-25" })
    expect(f.requests.filter(r => r.path === "/mcp" && r.method === "POST")).toHaveLength(mode === "auto" ? 2 : 0)
    expect(f.requests.every(r => r.authorization === "Bearer private")).toBe(true)
    expect(f.requests.some(r => r.path === "/messages" && r.message?.method === "initialize")).toBe(true)
  } finally { await result?.client.close(); await f.close() }
})

it.each([401, 403, 500, 503])("does not switch to SSE on HTTP %i and returns safe diagnostics", async status => {
  const f = await fixture((_req, res) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "private upstream body" })) })
  try {
    await expect(connectMcpClient(options(f.url))).rejects.toMatchObject({ category: status === 401 ? "authentication_required" : status === 403 ? "access_denied" : "endpoint_unavailable" })
    expect(f.requests.map(r => r.method)).toEqual(["POST"])
  } finally { await f.close() }
})

it("does not fall back to SSE after a structured protocol rejection", async () => {
  const f = await fixture((_req, res, m) => { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: m?.id, error: { code: -32600, message: "private rejection" } })) })
  try {
    await expect(connectMcpClient(options(f.url))).rejects.toMatchObject({ category: "connect_failed" })
    expect(f.requests.every(r => r.method === "POST")).toBe(true)
  } finally { await f.close() }
})

it("does not fall back from an explicitly selected Streamable HTTP transport", async () => {
  const f = await fixture((_req, res) => { res.writeHead(405); res.end() })
  try {
    await expect(connectMcpClient(options(f.url, { transport: { kind: "streamable_http", url: f.url, mode: "streamable_http" } }))).rejects.toMatchObject({ category: "endpoint_unavailable" })
    expect(f.requests.every(r => r.method === "POST")).toBe(true)
  } finally { await f.close() }
})

it("reports network failure without claiming a protocol mismatch or retrying another transport", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("private-network-detail"))
  await expect(connectMcpClient(options("https://unavailable.example/mcp", { transport: { kind: "streamable_http", url: "https://unavailable.example/mcp", fetch } }))).rejects.toMatchObject({ category: "connect_failed" })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it.each(["auto", "sse"] as const)("bounds a hanging %s connection", async mode => {
  const f = await fixture((req, res) => { if (req.method === "GET") { res.writeHead(200, { "content-type": "text/event-stream" }); res.write(": no endpoint\n\n") } })
  try { await expect(connectMcpClient(options(f.url, { connectTimeoutMs: 120, transport: { kind: "streamable_http", url: f.url, mode } }))).rejects.toMatchObject({ category: "connection_timeout" }) }
  finally { await f.close() }
})

it("blocks SSE endpoint origin changes before forwarding credentials", async () => {
  const other = await fixture((_req, res) => res.end())
  const f = await fixture((_req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.write(`event: endpoint\ndata: ${other.url}\n\n`) })
  try {
    await expect(connectMcpClient(options(f.url, { transport: { kind: "streamable_http", url: f.url, mode: "sse", headers: { authorization: "Bearer private" } } }))).rejects.toMatchObject({ category: "connect_failed" })
    expect(other.requests).toEqual([])
  } finally { await f.close(); await other.close() }
})

it.each(["modern", "close-probe", "late-probe", "hang", "pinned-hang"] as const)("keeps %s stdio processes under execution ownership", async behavior => {
  const cwd = fileURLToPath(new URL("./fixtures", import.meta.url))
  const serviceBin = fileURLToPath(new URL(`../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`, import.meta.url))
  const environment = new NativeExecutionEnvironment({ environmentId: `mcp-${behavior}`, strategy: { kind: "supervised", childSupervisor: new NativeChildSupervisor({ serviceBin }) }, managedProcess: true })
  const scope = await environment.bind({ scopeId: "test", policy: { revision: 1, filesystem: { roots: [{ id: "fixture", effects: ["read"] }], maxReadBytes: 1, maxDirectoryEntries: 1 }, process: { oneShot: false, managed: true, cleanup: "durable_supervisor", environmentVariables: [] }, network: "unrestricted", isolation: "none", pty: false }, fileSystemRoots: [{ id: "fixture", path: cwd }], supervisorClaim: { runId: `mcp-${behavior}`, attemptId: "test", claimToken: createHash("sha256").update(behavior).digest("hex") } })
  const children: ManagedExecutionProcess[] = []
  const start = vi.fn(async (request: Parameters<typeof scope.process.start>[0]) => { const child = await scope.process.start(request); children.push(child); return child })
  const program = `import readline from 'node:readline'; readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.method==='server/discover'&&'${behavior}'==='close-probe')process.exit(0);if('${behavior}'.endsWith('hang'))return;if(m.id===undefined)return;const result=m.method==='server/discover'?${JSON.stringify(modern)}:${JSON.stringify(legacy)};const respond=()=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');if('${behavior}'==='late-probe')setTimeout(respond,m.method==='server/discover'?1000:200);else respond()})`
  let result: Awaited<ReturnType<typeof connectMcpClient>> | undefined
  try {
    const request = options("", { ...(behavior === "pinned-hang" ? { protocolVersion: "2026-07-28" } : {}), connectTimeoutMs: behavior.endsWith("hang") ? 400 : behavior === "late-probe" ? 1800 : 3000, transport: { kind: "stdio", command: process.execPath, args: ["--input-type=module", "-e", program], cwd, execution: { binding: scope.binding, process: { execute: scope.process.execute.bind(scope.process), start } } } })
    if (behavior.endsWith("hang")) await expect(connectMcpClient(request)).rejects.toMatchObject({ category: "connection_timeout" })
    else { result = await connectMcpClient(request); expect(result.connection.protocolVersion).toBe(behavior === "modern" ? "2026-07-28" : "2025-11-25") }
    expect(start).toHaveBeenCalledTimes(behavior === "close-probe" ? 2 : 1)
  } finally { await result?.client.close(); for (const child of children) expect((await child.wait()).cleanup).toBe("completed"); await environment.close() }
})
