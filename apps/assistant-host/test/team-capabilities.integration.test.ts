import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createHostSurfaceClient } from "@wanex/assistant-ui/host";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
);

async function startFixtureHost(directory: string, port: number) {
  return await startWorkspaceAssistantHostInternal({
    storage: { kind: "store-dir", storeDir: join(directory, "store"), mode: "persistent" },
    serviceBin,
    workspace: { hostId: "team-caps", taskDirectory: join(directory, "tasks") },
    secretResolver: new SecretResolver([
      new EnvSecretProvider({ FIXTURE_TEAM_CAP_KEY: "test-key" }),
    ]),
    modelEndpoints: {
      activeEndpointId: "ep_fixture",
      endpoints: [
        {
          id: "ep_fixture",
          connection: {
            id: "conn_fixture",
            providerId: "openai-compatible",
            baseUrl: `http://127.0.0.1:${port}/v1`,
            secretRef: "env://FIXTURE_TEAM_CAP_KEY",
          },
          protocol: { id: "openai-chat-completions" },
          model: {
            id: "fixture-model",
            operations: ["conversation"],
            inputModalities: ["text", "image"],
            outputModalities: ["text"],
            features: ["tool_calling"],
            catalog: { source: "custom", catalogId: "fixture-model", revision: "1" },
          },
        },
      ],
    },
  });
}

describe("Team group capabilities integration", () => {
  it("supports durable group rename, pinnedGroups persistence, group attachments, and explicit discussionStyle", async () => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-team-caps-"));
    let releaseFirst = () => {};
    let requests = 0;
    const server = createServer(async (request, response) => {
      for await (const _chunk of request) void _chunk;
      requests += 1;
      const current = requests;
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (current === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      response.end(
        `data: ${JSON.stringify({
          choices: [{ delta: { role: "assistant", content: `reply-${current}` }, finish_reason: "stop" }],
        })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture server");

    let host: Awaited<ReturnType<typeof startFixtureHost>> | undefined;
    try {
      host = await startFixtureHost(directory, address.port);
      const client = createHostSurfaceClient({ surface: host.surface });

      for (const name of ["alpha", "beta"]) {
        await host.shell.assistants.save({
          id: `asst_${name}`,
          expectedRevision: null,
          archived: false,
          definition: {
            name,
            description: "",
            identity: `${name}-identity`,
            workingRules: "Reply concisely.",
            access: "read_only",
          },
        });
      }

      const created = await client.createTeamConversation({
        mode: "discussion",
        title: "Original Group",
        members: [
          { assistantId: "asst_alpha", expectedRevision: 1 },
          { assistantId: "asst_beta", expectedRevision: 1 },
        ],
        idempotencyKey: "team-caps-create",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error(created.error.message);
      const conversationId = created.value.conversationId;

      // 1. Durable rename + pinnedGroups preference
      const renamed = await client.renameTeamConversation({
        conversationId,
        title: "Renamed Architecture Crew",
      });
      expect(renamed.ok).toBe(true);
      if (renamed.ok) expect(renamed.value.title).toBe("Renamed Architecture Crew");

      const pinned = await client.updatePreferences({
        preferences: { pinnedGroups: [conversationId] },
      });
      expect(pinned.ok).toBe(true);

      const listed = await client.listTeamConversations();
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.value.conversations[0]?.title).toBe("Renamed Architecture Crew");
      }

      // 2. Group attachment upload (targeting team:<conversationId> automatically when selected)
      const validPng = new Uint8Array(
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64",
        ),
      );
      const uploaded = await host.attachments.uploadAttachment({
        content: validPng,
        mediaType: "image/png",
        kind: "image",
        label: "diagram.png",
      });
      expect(uploaded.attachments.draftKey).toBe(`team:${conversationId}`);
      expect(uploaded.attachments.attachments).toHaveLength(1);
      const resourceId = uploaded.attachment.resourceId;

      // 3. Explicit discussionStyle: "independent" (concurrent) + attachment with empty text
      const parallelSubmitted = await client.submitTeamRound({
        conversationId,
        text: "",
        attachmentResourceIds: [resourceId],
        discussionStyle: "independent",
        idempotencyKey: "team-caps-parallel",
      });
      expect(parallelSubmitted.ok).toBe(true);
      if (!parallelSubmitted.ok) throw new Error(parallelSubmitted.error.message);
      expect(parallelSubmitted.value.message.discussionStyle).toBe("independent");
      expect(parallelSubmitted.value.message.content).toEqual([
        expect.objectContaining({
          type: "resource",
          resourceId,
          kind: "image",
          mediaType: "image/png",
        }),
      ]);
      // Draft cleared after submission
      expect(host.shell.readConversationAttachments().attachments).toEqual([]);

      // Both members should dispatch concurrently without waiting for releaseFirst
      await expect.poll(() => requests, { timeout: 10_000 }).toBe(2);
      releaseFirst();

      const readPage = async () => {
        const res = await client.readTeamConversation({ conversationId });
        if (!res.ok || res.value.kind !== "assistant.team-conversation.found") {
          throw new Error("Missing group page");
        }
        return res.value.page;
      };
      await expect.poll(async () => (await readPage()).conversation.activeRound, { timeout: 10_000 }).toBe(false);

      // Verify renamed title & pinnedGroups persist across full Host restart!
      await createAssistantHostHandle(host).close();
      host = undefined;

      host = await startFixtureHost(directory, address.port);
      const clientAfterRestart = createHostSurfaceClient({ surface: host.surface });
      const afterRestartPage = await clientAfterRestart.readTeamConversation({ conversationId });
      expect(afterRestartPage.ok).toBe(true);
      if (afterRestartPage.ok && afterRestartPage.value.kind === "assistant.team-conversation.found") {
        expect(afterRestartPage.value.page.conversation.title).toBe("Renamed Architecture Crew");
      }
      expect(host.shell.status().state.preferences.pinnedGroups).toEqual([conversationId]);
    } finally {
      releaseFirst();
      if (host) await createAssistantHostHandle(host).close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);
});
