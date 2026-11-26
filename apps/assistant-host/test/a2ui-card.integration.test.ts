import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { A2UI_MEDIA_TYPE, parseA2uiCardDocument } from "@wanex/assistant/ui-cards";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
);

function sseFromChunks(chunks: readonly Record<string, unknown>[]): string {
  return `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
}

describe("A2UI render_ui_card Host integration", () => {
  it("persists an immutable A2UI resource, projects card label in transcript, and authorizes delivery", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wanex-a2ui-host-"));
    let turnCallCount = 0;

    const cardPayload = {
      title: "Latency Breakdown",
      subtitle: "p95 by stage",
      components: [
        { id: "root", type: "Column", children: ["chart", "submit"] },
        {
          id: "chart",
          type: "Chart",
          chartType: "bar",
          title: "Stage p95 (ms)",
          data: [
            { label: "Auth", value: 12 },
            { label: "DB", value: 48 },
          ],
          unit: "ms",
        },
        {
          id: "submit",
          type: "Button",
          label: "Inspect DB",
          action: "inspect_db",
          variant: "primary",
        },
      ],
      dataModel: { selectedStage: "DB" },
    };

    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages?: Array<{ role?: string; content?: unknown }>;
        };
        const rawText = JSON.stringify(body);
        if (rawText.includes("Name the user's conversation from their request.")) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.end(
            sseFromChunks([
              {
                id: "title-1",
                object: "chat.completion.chunk",
                choices: [{ index: 0, delta: { role: "assistant", content: "Latency Check" }, finish_reason: "stop" }],
              },
            ]),
          );
          return;
        }
        turnCallCount += 1;
        res.writeHead(200, { "content-type": "text/event-stream" });
        if (turnCallCount === 1) {
          res.end(
            sseFromChunks([
              {
                id: "cmp-1",
                object: "chat.completion.chunk",
                choices: [
                  {
                    index: 0,
                    delta: {
                      role: "assistant",
                      tool_calls: [
                        {
                          index: 0,
                          id: "call_card_1",
                          type: "function",
                          function: {
                            name: "render_ui_card",
                            arguments: JSON.stringify(cardPayload),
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
              id: "cmp-2",
              object: "chat.completion.chunk",
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "Rendered the interactive latency card above." },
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
      workspace: { hostId: "a2ui-host", taskDirectory: join(dir, "tasks") },
      secretResolver: new SecretResolver([new EnvSecretProvider({ A2UI_TEST_KEY: "test-key" })]),
      modelEndpoints: {
        activeEndpointId: "ep_a2ui",
        endpoints: [
          {
            id: "ep_a2ui",
            connection: {
              id: "conn_a2ui",
              providerId: "openai-compatible",
              baseUrl: `http://127.0.0.1:${address.port}/v1`,
              secretRef: "env://A2UI_TEST_KEY",
            },
            protocol: { id: "openai-chat-completions" },
            model: {
              id: "a2ui-test-model",
              operations: ["conversation"],
              inputModalities: ["text"],
              outputModalities: ["text"],
              features: ["tool_calling"],
              catalog: { source: "custom", catalogId: "a2ui-test-model", revision: "1" },
            },
          },
        ],
      },
    });

    try {
      await host.shell.submitConversationOperation({
        sessionId: "a2ui-session-1",
        text: "Show latency breakdown as an interactive card",
      });

      const deadline = Date.now() + 20_000;
      let tracked = await host.shell.readTrackedConversationOperation({
        sessionId: "a2ui-session-1",
      });
      while (
        tracked.kind === "assistant.conversation-operation.found" &&
        ["queued", "running", "waiting", "cancel_requested"].includes(tracked.operation.state) &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 80));
        tracked = await host.shell.readTrackedConversationOperation({
          sessionId: "a2ui-session-1",
        });
      }

      expect(tracked.kind).toBe("assistant.conversation-operation.found");
      if (tracked.kind !== "assistant.conversation-operation.found") {
        throw new Error("Tracked conversation not found");
      }
      expect(tracked.operation.state).toBe("succeeded");

      const transcript = await host.shell.readSessionTranscript({ sessionId: "a2ui-session-1" });
      expect(transcript.kind).toBe("assistant.session-transcript.found");
      if (transcript.kind !== "assistant.session-transcript.found") {
        throw new Error("Transcript not found");
      }
      const resourceParts = transcript.transcript.rows.flatMap((row) =>
        row.parts.filter((part) => part.type === "resource"),
      );
      const cardPart = resourceParts.find((part) => part.mediaType === A2UI_MEDIA_TYPE);
      expect(cardPart).toBeDefined();
      expect(cardPart?.kind).toBe("artifact");
      expect(cardPart?.label).toBe("Latency Breakdown");

      // Verify authorized preview delivery returns exact SHA-256 verified A2UI 1.0 document
      const prepared = await host.resourceDeliveries.prepare({
        audience: "test-client",
        resourceId: cardPart!.resourceId,
        expectedSha256: cardPart!.sha256,
        purpose: "preview",
        sessionId: "a2ui-session-1",
      });
      expect(prepared.mediaType).toBe(A2UI_MEDIA_TYPE);
      expect(prepared.sizeBytes).toBe(cardPart!.sizeBytes);

      const opened = await host.resourceDeliveries.open({
        audience: "test-client",
        token: prepared.token,
        method: "GET",
      });
      const bytes: Uint8Array[] = [];
      for await (const chunk of opened.body!) {
        bytes.push(chunk);
      }
      const buffer = Buffer.concat(bytes);
      expect(createHash("sha256").update(buffer).digest("hex")).toBe(cardPart!.sha256);

      const doc = parseA2uiCardDocument(buffer.toString("utf8"));
      expect(doc.title).toBe("Latency Breakdown");
      expect(doc.components).toHaveLength(3);
      expect(doc.dataModel).toEqual({ selectedStage: "DB" });

      expect(host.resourceDeliveries.revoke(prepared.token)).toBe(true);
    } finally {
      await createAssistantHostHandle(host).close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("rejects invalid A2UI card input without persisting a resource", async () => {
    const { createRenderUiCardTool } = await import("../src/ui-cards/tool.js");
    const tool = createRenderUiCardTool();
    const published: unknown[] = [];
    await expect(
      tool.invoke({
        toolCallId: "call_bad_1",
        sessionId: "ses_1",
        turnId: "turn_1",
        input: {
          title: "Bad Card",
          components: [{ id: "root", type: "Script", src: "https://evil.example/x.js" }],
        },
        resources: {
          publish: async (req: unknown) => {
            published.push(req);
            throw new Error("should not publish");
          },
        },
      } as never),
    ).rejects.toThrow(/Unsupported A2UI component type/);
    expect(published).toHaveLength(0);
  });
});
