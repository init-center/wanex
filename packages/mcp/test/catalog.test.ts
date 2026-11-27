import { createServer } from "node:http";
import { expect, it } from "vite-plus/test";
import { WanexMcpRuntimeClient } from "../src/client/index.js";

it("reads only advertised protocol catalogs, validates preview identities and rejects repeated pagination", async () => {
  const methods: string[] = [];
  let repeated = false;
  const server = createServer(async (request, response) => {
    if (request.method !== "POST") { request.resume(); response.writeHead(405); response.end(); return; }
    let body = ""; for await (const chunk of request) body += chunk;
    const input = JSON.parse(body); methods.push(input.method);
    if (input.id === undefined) { response.writeHead(202); response.end(); return; }
    let result: unknown;
    if (input.method === "initialize") result = { protocolVersion: "2025-03-26", capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: "catalog", version: "1" } };
    else if (input.method === "tools/list") result = { tools: [{ name: "lookup", description: "Look up", inputSchema: { type: "object" } }], ...(repeated ? { nextCursor: "same" } : {}) };
    else if (input.method === "resources/list") result = { resources: [{ name: "Notes", uri: "memo://notes", mimeType: "text/plain" }] };
    else if (input.method === "prompts/list") result = { prompts: [{ name: "review", arguments: [{ name: "topic", required: true }] }] };
    else if (input.method === "resources/read") result = { contents: [{ uri: "memo://notes", text: "Safe preview" }] };
    else if (input.method === "prompts/get") result = { messages: [{ role: "user", content: { type: "text", text: `Review ${input.params.arguments.topic}` } }] };
    response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify({ jsonrpc: "2.0", id: input.id, ...(result === undefined ? { error: { code: -32601, message: "Method not found" } } : { result }) }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error();
  const client = new WanexMcpRuntimeClient({ id: "catalog", capabilityRevision: "1", transport: { kind: "streamable_http", url: `http://127.0.0.1:${address.port}/mcp` }, connectTimeoutMs: 3000, requestTimeoutMs: 3000 });
  try {
    await client.start();
    expect(await client.readCatalog()).toMatchObject({ capabilities: { tools: true, resources: true, prompts: true }, tools: [{ name: "lookup" }], resources: [{ uri: "memo://notes" }], prompts: [{ name: "review" }] });
    expect(await client.previewResource("memo://notes")).toEqual({ text: "Safe preview", truncated: false });
    await expect(client.previewResource("file:///private/secret")).rejects.toThrow("not in");
    await expect(client.previewPrompt("review", {})).rejects.toThrow("Invalid prompt arguments");
    expect(await client.previewPrompt("review", { topic: "changes" })).toEqual({ text: "Review changes", truncated: false });
    const registry = await client.createRegistry();
    expect(registry.list().map(tool => tool.name).sort()).toEqual(["lookup", "mcp_list_resources", "mcp_read_resource"]);
    const invokeBase = (toolName: string, toolCallId: string) => ({
      sessionId: "ses_1",
      turnId: "turn_1",
      attemptId: "att_1",
      inputId: "inp_1",
      principalId: "principal_1",
      toolName,
      toolCallId,
      idempotencyKey: `idem_${toolCallId}`,
      resources: {
        publish: async () => { throw new Error("unused"); },
        reference: async () => { throw new Error("unused"); },
      },
    });
    const listed = await registry.get("mcp_list_resources")!.invoke({
      ...invokeBase("mcp_list_resources", "call_list"),
      input: {},
    });
    expect(listed.outcome).toBe("succeeded");
    if (listed.outcome === "succeeded") {
      expect(JSON.stringify(listed.content)).toContain("memo://notes");
    }
    const readOk = await registry.get("mcp_read_resource")!.invoke({
      ...invokeBase("mcp_read_resource", "call_read"),
      input: { uri: "memo://notes" },
    });
    expect(readOk.outcome).toBe("succeeded");
    if (readOk.outcome === "succeeded") {
      expect(JSON.stringify(readOk.content)).toContain("Safe preview");
    }
    const readBlocked = await registry.get("mcp_read_resource")!.invoke({
      ...invokeBase("mcp_read_resource", "call_blocked"),
      input: { uri: "file:///private/secret" },
    });
    expect(readBlocked.outcome).toBe("failed");
    expect(methods).not.toContain("tools/call");
    expect(methods.filter(m => m === "resources/read")).toHaveLength(2);
    repeated = true;
    await expect(client.readCatalog()).rejects.toThrow("repeated its cursor");
    await expect(client.discoverTools()).rejects.toThrow("repeated its cursor");
  } finally { await client.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
