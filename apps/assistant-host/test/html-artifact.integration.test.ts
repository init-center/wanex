import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { HTML_ARTIFACT_MAX_BYTES } from "@wanex/assistant/ui-cards";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";
import { createHtmlArtifactTool } from "../src/ui-cards/html-artifact-tool.js";

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
);

function sseFromChunks(chunks: readonly Record<string, unknown>[]): string {
  return `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
}

describe("create_html_artifact Host integration", () => {
  it("persists an immutable text/html artifact resource, projects title, and authorizes preview delivery", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wanex-html-artifact-"));
    let turnCalls = 0;
    const html = "<!doctype html><html><body><button onclick=\"window.wanexCard.emit('go',{v:1})\">Go</button></body></html>";

    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (JSON.stringify(body).includes("Name the user's conversation from their request.")) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.end(
            sseFromChunks([
              {
                id: "t1",
                object: "chat.completion.chunk",
                choices: [{ index: 0, delta: { role: "assistant", content: "Physics Demo" }, finish_reason: "stop" }],
              },
            ]),
          );
          return;
        }
        turnCalls += 1;
        res.writeHead(200, { "content-type": "text/event-stream" });
        if (turnCalls === 1) {
          res.end(
            sseFromChunks([
              {
                id: "c1",
                object: "chat.completion.chunk",
                choices: [
                  {
                    index: 0,
                    delta: {
                      role: "assistant",
                      tool_calls: [
                        {
                          index: 0,
                          id: "call_html_1",
                          type: "function",
                          function: {
                            name: "create_html_artifact",
                            arguments: JSON.stringify({ title: "Orbit Simulator", html }),
                          },
                        },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
              },
            ]),
          );
          return;
        }
        res.end(
          sseFromChunks([
            {
              id: "c2",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Created the Orbit Simulator HTML artifact." },
                  finish_reason: "stop",
                },
              ],
            },
          ]),
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Failed to bind mock provider");

    const host = await startWorkspaceAssistantHostInternal({
      storage: { kind: "store-dir", storeDir: join(dir, "store"), mode: "persistent" },
      serviceBin,
      workspace: { hostId: "html-host", taskDirectory: join(dir, "tasks") },
      secretResolver: new SecretResolver([new EnvSecretProvider({ HTML_TEST_KEY: "test-key" })]),
      modelEndpoints: {
        activeEndpointId: "ep_html",
        endpoints: [
          {
            id: "ep_html",
            connection: {
              id: "conn_html",
              providerId: "openai-compatible",
              baseUrl: `http://127.0.0.1:${address.port}/v1`,
              secretRef: "env://HTML_TEST_KEY",
            },
            protocol: { id: "openai-chat-completions" },
            model: {
              id: "html-test-model",
              operations: ["conversation"],
              inputModalities: ["text"],
              outputModalities: ["text"],
              features: ["tool_calling"],
              catalog: { source: "custom", catalogId: "html-test-model", revision: "1" },
            },
          },
        ],
      },
    });

    try {
      await host.shell.submitConversationOperation({
        sessionId: "html-session-1",
        text: "Build an orbit simulator canvas card",
      });

      const deadline = Date.now() + 20_000;
      let tracked = await host.shell.readTrackedConversationOperation({ sessionId: "html-session-1" });
      while (
        tracked.kind === "assistant.conversation-operation.found" &&
        ["queued", "running", "waiting", "cancel_requested"].includes(tracked.operation.state) &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 80));
        tracked = await host.shell.readTrackedConversationOperation({ sessionId: "html-session-1" });
      }

      expect(tracked.kind).toBe("assistant.conversation-operation.found");
      if (tracked.kind !== "assistant.conversation-operation.found") throw new Error("Not found");
      expect(tracked.operation.state).toBe("succeeded");

      const transcript = await host.shell.readSessionTranscript({ sessionId: "html-session-1" });
      expect(transcript.kind).toBe("assistant.session-transcript.found");
      if (transcript.kind !== "assistant.session-transcript.found") throw new Error("No transcript");

      const part = transcript.transcript.rows
        .flatMap((row) => row.parts)
        .find((p) => p.type === "resource" && p.kind === "artifact" && p.mediaType === "text/html");
      expect(part).toBeDefined();
      expect(part?.type === "resource" ? part.label : undefined).toBe("Orbit Simulator");
      if (!part || part.type !== "resource") throw new Error("Missing HTML artifact part");

      const prepared = await host.resourceDeliveries.prepare({
        audience: "test-client",
        resourceId: part.resourceId,
        expectedSha256: part.sha256,
        purpose: "preview",
        sessionId: "html-session-1",
      });
      const opened = await host.resourceDeliveries.open({
        audience: "test-client",
        token: prepared.token,
        method: "GET",
      });
      const out: Uint8Array[] = [];
      for await (const chunk of opened.body!) out.push(chunk);
      const buf = Buffer.concat(out);
      expect(createHash("sha256").update(buf).digest("hex")).toBe(part.sha256);
      expect(buf.toString("utf8")).toBe(html);
      expect(host.resourceDeliveries.revoke(prepared.token)).toBe(true);
    } finally {
      await createAssistantHostHandle(host).close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("rejects oversized HTML artifacts without persisting a resource", async () => {
    const tool = createHtmlArtifactTool();
    const published: unknown[] = [];
    await expect(
      tool.invoke({
        toolCallId: "call_huge",
        sessionId: "ses_1",
        turnId: "turn_1",
        input: { title: "Huge", html: "<div>" + "a".repeat(HTML_ARTIFACT_MAX_BYTES) + "</div>" },
        resources: {
          publish: async (req: unknown) => {
            published.push(req);
            throw new Error("should not publish");
          },
        },
      } as never),
    ).rejects.toThrow(/exceeds/i);
    expect(published).toHaveLength(0);
  });

  it("serves /assets/card-sandbox.html with its own opaque sandbox CSP allowing inline card styles and scripts", async () => {
    const { sendCardSandboxDocument } = await import("../src/web-host/response.js");
    let statusCode = 0;
    let headers: Record<string, string> = {};
    let body = "";
    sendCardSandboxDocument({
      writeHead(code: number, h: Record<string, string>) {
        statusCode = code;
        headers = h;
      },
      end(chunk: string) {
        body = chunk;
      },
    } as never);
    expect(statusCode).toBe(200);
    expect(headers["cache-control"]).toBe("private, max-age=3600");
    expect(headers["content-security-policy"]).toContain("sandbox allow-scripts");
    expect(headers["content-security-policy"]).toContain("default-src 'none'");
    expect(headers["content-security-policy"]).toContain("script-src 'unsafe-inline'");
    expect(headers["content-security-policy"]).toContain("style-src 'unsafe-inline'");
    expect(body).toContain("wanex.sandbox.ready");
    expect(body).toContain("wanex.sandbox.load");
  });
});
