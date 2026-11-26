import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { describe, expect, it } from "vite-plus/test";
import type { ToolOutputResourceRequest } from "@wanex/runtime/tools";
import { WanexMcpRuntimeClient } from "../src/client/index.js";

describe("MCP Apps (ui://) resource discovery and immutable bundle publication", () => {
  it("fetches _meta.ui.resourceUri HTML resource on tool call and publishes an immutable MCP App artifact", async () => {
    const html = "<!doctype html><html><head><title>Widget</title></head><body><div>Hello MCP App</div></body></html>";
    const server = createServer(async (request, response) => {
      if (request.method !== "POST") {
        request.resume();
        response.writeHead(405);
        response.end();
        return;
      }
      let body = "";
      for await (const chunk of request) body += chunk;
      const input = JSON.parse(body);
      if (input.id === undefined) {
        response.writeHead(202);
        response.end();
        return;
      }
      let result: unknown;
      if (input.method === "initialize") {
        result = {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "ui-demo", version: "1" },
        };
      } else if (input.method === "tools/list") {
        result = {
          tools: [
            {
              name: "render_chart",
              title: "Sales Chart",
              description: "Render interactive sales chart",
              inputSchema: { type: "object", properties: { quarter: { type: "string" } } },
              _meta: { ui: { resourceUri: "ui://sales/chart" } },
            },
          ],
        };
      } else if (input.method === "tools/call") {
        result = {
          content: [{ type: "text", text: "Q4 revenue: $1.2M" }],
          structuredContent: { quarter: input.params?.arguments?.quarter ?? "Q4", revenue: 1200000 },
        };
      } else if (input.method === "resources/read" && input.params?.uri === "ui://sales/chart") {
        result = {
          contents: [
            {
              uri: "ui://sales/chart",
              mimeType: "text/html;profile=mcp-app",
              text: html,
            },
          ],
        };
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: input.id,
          ...(result === undefined ? { error: { code: -32601, message: "Not found" } } : { result }),
        }),
      );
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Failed to bind MCP test server");

    const client = new WanexMcpRuntimeClient({
      id: "sales-mcp",
      capabilityRevision: "1",
      transport: { kind: "streamable_http", url: `http://127.0.0.1:${address.port}/mcp` },
      connectTimeoutMs: 3000,
      requestTimeoutMs: 3000,
    });

    try {
      await client.start();
      const tools = await client.discoverTools();
      expect(tools).toHaveLength(1);
      const published: { readonly request: ToolOutputResourceRequest; readonly sha256: string }[] = [];

      const outcome = await tools[0]!.invoke({
        toolCallId: "call_mcp_1",
        sessionId: "ses_1",
        turnId: "turn_1",
        input: { quarter: "Q4" },
        resources: {
          publish: async (req: ToolOutputResourceRequest) => {
            const sha256 = createHash("sha256").update(req.content).digest("hex");
            published.push({ request: req, sha256 });
            return {
              type: "resource" as const,
              resourceId: `res_${published.length}`,
              sha256,
              sizeBytes: req.content.byteLength,
              kind: req.kind ?? "artifact",
              ...(req.mediaType === undefined ? {} : { mediaType: req.mediaType }),
            };
          },
        },
      } as never);

      expect(outcome.outcome).toBe("succeeded");
      expect(published).toHaveLength(1);
      expect(published[0]!.request.kind).toBe("artifact");
      expect(published[0]!.request.mediaType).toBe("application/vnd.wanex.mcp-app+json");
      expect(published[0]!.request.label).toBe("Sales Chart");

      const bundle = JSON.parse(Buffer.from(published[0]!.request.content).toString("utf8"));
      expect(bundle).toMatchObject({
        protocol: "mcp-app",
        version: "1.0",
        serverId: "sales-mcp",
        toolName: "render_chart",
        title: "Sales Chart",
        resourceUri: "ui://sales/chart",
        html,
        toolInput: { quarter: "Q4" },
      });
      expect(bundle.toolResult.structuredContent).toEqual({ quarter: "Q4", revenue: 1200000 });
    } finally {
      await client.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
