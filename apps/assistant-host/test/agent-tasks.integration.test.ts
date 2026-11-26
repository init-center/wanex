import { handleSessionTitleRequest } from "./support/session-title.js";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { createWorkspaceAccessStore } from "../src/workspace/access.js";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createStorageTestStore } from "@wanex/storage/testing";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";

vi.mock(import("../src/public-query/http.js"), async (original) => ({
  ...await original(),
  readPublicUrl: async url => (await import("./support/public-query.js")).publicQueryFixture(url),
  readWeatherUrl: async url => (await import("./support/public-query.js")).publicQueryFixture(url),
}));
afterEach(() => vi.unstubAllGlobals());

it.each(["success", "failure", "cancel", "revoke", "disabled", "queries", "partial-forecast", "fetch", "search", "search-web"] as const)(
  "runs durable isolated read-only children: %s",
  async (mode) => {
    const forecasts = mode === "queries" || mode === "partial-forecast";
    const period = mode === "partial-forecast" ? { date: "tomorrow", days: 5 } : { date: "tomorrow" };
    const when = mode === "partial-forecast" ? "从明天起五天" : "明天";
    const dir = await mkdtemp(join(tmpdir(), "wanex-agent-tasks-"));
    const searchRoot = join(dir, "search");
    if (mode === "search") {
      await mkdir(searchRoot);
      await writeFile(join(searchRoot, "settings.txt"), "Example setting\nlookup-marker = 19\n");
    }
    const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service");
    const requests: {
      model: string;
      messages: { role: string; content?: unknown }[];
      tools?: { function: { name: string } }[];
    }[] = [];
    const searchService = vi.fn(async () => Response.json({
      results: [{ url: "https://example.com/read", title: "Fixture article", content: "Source preview" }],
    }));
    if (mode === "search-web") {
      const fetch = globalThis.fetch;
      vi.stubGlobal("fetch", (url: string, options?: RequestInit) => url === "https://api.tavily.com/search"
        ? searchService() : fetch(url, options));
    }
    let parentRootId = "missing";
    let releaseChildren!: () => void;
    const childrenMayFinish = new Promise<void>((resolve) => {
      releaseChildren = resolve;
    });
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (handleSessionTitleRequest(body, res)) return;
      requests.push(body);
      const child = body.messages.some(
        (message: { role: string; content?: unknown }) =>
          message.role === "user" &&
          JSON.stringify(message.content).includes("Complete only this delegated read-only task"),
      );
      const collected = body.messages.some((message: { role: string }) => message.role === "tool");
      if (child && (mode === "cancel" || mode === "revoke")) await childrenMayFinish;
      if (child && mode === "failure" && JSON.stringify(body.messages).includes("review-second")) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "fixture-upstream-secret-do-not-show" } }));
        return;
      }
      const queryChild = child && forecasts && !collected;
      const searchChild = child && mode === "search" && !collected;
      const queryCity = JSON.stringify(body.messages).includes("深圳") ? "深圳" : "桂林";
      const toolResults = body.messages.filter((message: { role: string }) => message.role === "tool").length;
      const web = [
        { name: "web_search", input: { query: "example source" } },
        { name: "web_fetch", input: { url: "https://example.com/read" } },
        { name: "web_fetch", input: { url: "https://example.com/other" } },
      ][toolResults];
      const delta =
        mode === "search-web"
          ? web === undefined ? { role: "assistant", content: "Verified source: https://example.com/read" }
            : { role: "assistant", tool_calls: [{
              index: 0, id: `web-${toolResults}`, type: "function",
              function: { name: web.name, arguments: JSON.stringify(web.input) },
            }] }
        : mode === "disabled"
          ? { role: "assistant", content: "direct answer without delegation" }
          : mode === "fetch" && !collected
            ? { role: "assistant", tool_calls: [{
                index: 0, id: "read-public", type: "function",
                function: { name: "web_fetch", arguments: JSON.stringify({ url: "https://example.com/read" }) },
              }] }
          : mode === "fetch"
            ? { role: "assistant", content: "finished reading the public article" }
            : searchChild
              ? { role: "assistant", tool_calls: [{
                  index: 0, id: "search-file", type: "function",
                  function: { name: "workspace_search_text", arguments: JSON.stringify({ rootId: "fixtures", query: "lookup-marker" }) },
                }] }
            : child && mode === "revoke" && !collected
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "read-revoked",
                    type: "function",
                    function: {
                      name: "workspace_read_text",
                      arguments: JSON.stringify({ rootId: parentRootId, path: "note.txt" }),
                    },
                  },
                ],
              }
            : queryChild
              ? { role: "assistant", tool_calls: [{
                  index: 0, id: "city-forecast", type: "function",
                  function: { name: "weather_forecast", arguments: JSON.stringify({ city: queryCity, countryCode: "CN", ...period }) },
                }] }
            : child
              ? {
                  role: "assistant",
                  content: JSON.stringify(body.messages).includes("review-first")
                    ? "first-child-result"
                    : "second-child-result",
                }
              : collected
                ? { role: "assistant", content: "parent-final-from-child-results" }
                : {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "delegate-1",
                        type: "function",
                        function: {
                          name: "agent_delegate",
                          arguments: JSON.stringify({
                            tasks: forecasts
                              ? ["深圳", "桂林"].map(city => ({
                                  name: city, task: "查询" + city + when + "的天气", requiredTools: ["weather_forecast"],
                                }))
                              : mode === "search" ? [{ name: "Find setting", task: "Find the lookup-marker in the fixture folder" }] : [
                              {
                                name: "First review",
                                task: "review-first",
                                context: "child-context-184",
                              },
                              {
                                name: "Second review",
                                task: "review-second",
                                context: "child-context-184",
                              },
                            ],
                          }),
                        },
                      },
                    ],
                  };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        `data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing address");
    const host = await startWorkspaceAssistantHostInternal({
      storage: { kind: "store-dir", storeDir: dir, mode: "persistent" },
      serviceBin,
      ...(mode === "search-web" ? { tavilyApiKey: "fixture-search-key" } : {}),
      workspace: {
        hostId: "agent-task-test", taskDirectory: join(dir, "tasks"),
        ...(mode === "search" ? { initialRoots: [{ id: "fixtures", path: searchRoot }] } : {}),
      },
      secretResolver: new SecretResolver([
        new EnvSecretProvider({ WANEX_CHILD_TEST: "fixture-only" }),
      ]),
      modelEndpoints: {
        activeEndpointId: "task-model",
        endpoints: [
          {
            id: "task-model",
            connection: {
              id: "task-connection",
              providerId: "openai-compatible",
              baseUrl: `http://127.0.0.1:${address.port}/v1`,
              secretRef: "env://WANEX_CHILD_TEST",
            },
            protocol: { id: "openai-chat-completions" },
            model: {
              id: "task-wire",
              operations: ["conversation"],
              inputModalities: ["text"],
              outputModalities: ["text"],
              features: ["tool_calling"],
              catalog: { source: "custom", catalogId: "child-fixture", revision: "1" },
            },
          },
        ],
      },
    });
    const storage = createStorageTestStore({
      kind: "local-system-service",
      mode: "persistent",
      storeDir: dir,
      serviceBin,
    });
    try {
      if (mode === "disabled")
        await host.shell.assistants.save({
          id: "asst_solo",
          expectedRevision: null,
          archived: false,
          definition: {
            name: "Solo",
            description: "",
            identity: "Review directly",
            workingRules: "",
            access: "read_only",
            toolPreferences: {
              workspaceRead: true,
              workspaceWrite: false,
              workspaceExecute: false,
              delegation: false,
            },
          },
        });
      const submitted = await host.shell.submitConversationOperation({
        ...(mode === "disabled" ? { assistantId: "asst_solo" } : {}),
        sessionId: "parent",
        text: mode === "fetch" ? "请读 https://example.com/read。" : forecasts ? "让两个子代理分别查询深圳、桂林" + when + "的天气" : "private-parent-text-943; compare two reviews",
      });
      if (submitted.kind !== "assistant.conversation-operation.found")
        throw new Error("parent missing");
      if (mode === "cancel" || mode === "revoke") {
        await expect
          .poll(
            () =>
              requests.filter((request) =>
                request.messages.some(
                  (message) =>
                    message.role === "user" &&
                    JSON.stringify(message.content).includes(
                      "Complete only this delegated read-only task",
                    ),
                ),
              ).length,
            { timeout: 20000 },
          )
          .toBe(2);
        const progress = await host.shell.readTrackedConversationOperation({ sessionId: "parent" });
        expect(progress.kind).toBe("assistant.conversation-operation.found");
        if (progress.kind === "assistant.conversation-operation.found")
          expect(progress.operation.childTasks?.map((task) => task.state).sort()).toEqual([
            "running",
            "running",
          ]);
        if (mode === "cancel")
          await host.shell.cancelTrackedConversationOperation({
            operationId: submitted.operation.operationId,
            sessionId: "parent",
            reason: "user stop",
          });
        else {
          const grants = await createWorkspaceAccessStore(host.runtime.storage, {
            hostId: "agent-task-test",
          }).listGrants({ sessionId: "parent" });
          parentRootId = grants[0]!.root.id;
          await host.workspace!.folders.revokeFolder({
            sessionId: "parent",
            grantId: grants[0]!.id,
            idempotencyKey: "revoke-parent",
          });
        }
        releaseChildren();
      }
      if (mode === "revoke") {
        await expect
          .poll(
            async () =>
              (await storage.listSessionTurns({ sessionId: "parent", limit: 1 }))[0]?.state,
            { timeout: 20000 },
          )
          .toBe("failed");
        const children = (await storage.listSessions({})).filter(
          (session) => session.scope?.kind === "agent_task",
        );
        for (const session of children) {
          expect(["failed", "succeeded"]).toContain(
            (await storage.listSessionTurns({ sessionId: session.id }))[0]?.state,
          );
          const reads = (await storage.listToolExecutions({ sessionId: session.id })).filter(
            (tool) => tool.toolName === "workspace_read_text",
          );
          expect(reads.every((tool) => tool.state !== "succeeded")).toBe(true);
          expect(
            await createWorkspaceAccessStore(storage, { hostId: "agent-task-test" }).listGrants({
              sessionId: session.id,
            }),
          ).toEqual([]);
        }
        expect(requests).toHaveLength(3);
        return;
      }
      if (mode !== "cancel")
        await expect
          .poll(
            async () =>
              (await storage.listSessionTurns({ sessionId: "parent", limit: 1 }))[0]?.state,
            { timeout: 20000 },
          )
          .toBe("succeeded");
      if (mode === "cancel") {
        await expect
          .poll(
            async () =>
              (await storage.listSessionTurns({ sessionId: "parent", limit: 1 }))[0]?.state,
            { timeout: 20000 },
          )
          .toBe("cancelled");
        expect(requests).toHaveLength(3);
        const children = (await storage.listSessions({})).filter(
          (session) => session.scope?.kind === "agent_task",
        );
        for (const session of children)
          expect((await storage.listSessionTurns({ sessionId: session.id }))[0]?.state).toBe(
            "cancelled",
          );
        return;
      }
      if (mode === "disabled") {
        expect(requests).toHaveLength(1);
        expect(requests[0]?.tools?.some((tool) => tool.function.name === "agent_delegate")).toBe(
          false,
        );
        expect(
          (await storage.listSessions({})).filter(
            (session) => session.scope?.kind === "agent_task",
          ),
        ).toEqual([]);
        return;
      }
      if (mode === "fetch") {
        expect(requests).toHaveLength(2);
        const record = (await storage.listToolExecutions({ sessionId: "parent" })).find(item => item.toolName === "web_fetch");
        expect(record?.state).toBe("succeeded");
        expect(JSON.stringify(record?.content)).toContain("Verified public article");
        expect(JSON.stringify(requests.at(-1)?.messages)).toContain("https://example.com/read");
        expect(requests[0]?.tools?.map(tool => tool.function.name)).not.toContain("web_search");
        return;
      }
      if (mode === "search-web") {
        expect(searchService).toHaveBeenCalledTimes(1);
        const calls = await storage.listToolExecutions({ sessionId: "parent" });
        expect(calls.map(call => [call.toolName, call.state])).toEqual([
          ["web_search", "succeeded"], ["web_fetch", "succeeded"], ["web_fetch", "failed"],
        ]);
        expect(JSON.stringify(calls)).not.toContain("fixture-search-key");
        expect(JSON.stringify(calls[1]?.content)).toContain("Verified public article");
        expect(JSON.stringify(calls[2]?.content)).toContain("destination_blocked");
        return;
      }
      if (mode === "search") {
        const children = (await storage.listSessions({})).filter(session => session.scope?.kind === "agent_task");
        expect(children).toHaveLength(1);
        const call = (await storage.listToolExecutions({ sessionId: children[0]!.id }))
          .find(item => item.toolName === "workspace_search_text");
        expect(call).toMatchObject({ state: "succeeded", content: [{ type: "json", value: {
          matches: [{ path: "settings.txt", line: 2, preview: "lookup-marker = 19" }],
        } }] });
        const tools = requests[1]?.tools?.map(tool => tool.function.name);
        expect(tools).toContain("workspace_search_text");
        expect(tools).not.toContain("workspace_exec");
        return;
      }
      if (forecasts) {
        expect(requests).toHaveLength(6);
        const children = requests.filter(request => request.messages.some(message => message.role === "user" &&
          JSON.stringify(message.content).includes("Complete only this delegated read-only task")));
        expect(children).toHaveLength(4);
        for (const child of children) {
          const names = child.tools?.map(item => item.function.name) ?? [];
          expect(names).toContain("weather_forecast");
          expect(names).not.toContain("web_fetch");
          expect(names).not.toContain("workspace_exec");
        }
        const final = requests.at(-1);
        expect(JSON.stringify(final?.messages)).toContain("queryOutcome");
        const operation = await host.shell.readTrackedConversationOperation({ sessionId: "parent" });
        expect(operation).toMatchObject({
          kind: "assistant.conversation-operation.found", operation: {
            childTasks: [
              { name: "深圳", state: "succeeded", queryOutcome: mode === "partial-forecast" ? "partial" : "found" },
              { name: "桂林", state: "succeeded", queryOutcome: "timeout" },
            ],
          },
        });
        expect(JSON.stringify(children.flatMap(child => child.messages))).toContain("19");
        return;
      }
      expect(requests).toHaveLength(4);
      expect(requests[0]?.tools?.some((tool) => tool.function.name === "agent_delegate")).toBe(
        true,
      );
      const children = requests.filter(
        (request) =>
          JSON.stringify(request.messages).includes("child-context-184") &&
          !request.messages.some((message) => message.role === "tool"),
      );
      expect(children).toHaveLength(2);
      for (const child of children) {
        expect(child.model).toBe("task-wire");
        expect(JSON.stringify(child.messages)).not.toContain("private-parent-text-943");
        expect(
          child.tools?.some((tool) =>
            [
              "agent_delegate",
              "team_delegate",
              "workspace_exec",
              "workspace_apply_changeset",
              "workspace_request_access",
            ].includes(tool.function.name),
          ),
        ).toBe(false);
      }
      const execution = (await storage.listToolExecutions({ sessionId: "parent" })).find(
        (item) => item.toolName === "agent_delegate",
      );
      expect(execution?.state).toBe("succeeded");
      expect(JSON.stringify(execution?.content)).toContain("first-child-result");
      if (mode === "success")
        expect(JSON.stringify(execution?.content)).toContain("second-child-result");
      if (mode === "failure") {
        expect(JSON.stringify(execution?.content)).toContain('"state":"failed"');
        expect(JSON.stringify(execution?.content)).not.toContain("fixture-upstream-secret");
      }
      const sessions = await storage.listSessions({});
      const childSessions = sessions.filter((session) => session.scope?.kind === "agent_task");
      expect(childSessions).toHaveLength(2);
      expect(await readdir(join(dir, "tasks"))).toHaveLength(1);
      for (const session of childSessions)
        expect(
          await createWorkspaceAccessStore(storage, { hostId: "agent-task-test" }).listGrants({
            sessionId: session.id,
          }),
        ).toEqual([]);
      expect(new Set(childSessions.map((session) => session.id)).size).toBe(2);
      expect(
        (await storage.listSessions({ unscopedOnly: true })).map((session) => session.id),
      ).toEqual(["parent"]);
      for (const session of childSessions)
        expect(await storage.listSessionTurns({ sessionId: session.id })).toHaveLength(1);
      const transcript = await host.shell.readSessionTranscript({ sessionId: "parent" });
      expect(JSON.stringify(transcript)).toContain("parent-final-from-child-results");
      if (transcript.kind !== "assistant.session-transcript.found")
        throw new Error("missing transcript");
      expect(transcript.transcript.rows.at(-1)?.childTasks).toHaveLength(2);
      expect(transcript.transcript.rows.at(-1)?.childTasks?.map((task) => task.state)).toEqual(
        mode === "success" ? ["succeeded", "succeeded"] : ["succeeded", "failed"],
      );
      expect(JSON.stringify(transcript)).not.toContain(
        '"role":"assistant","content":"first-child-result"',
      );
    } finally {
      releaseChildren();
      await createAssistantHostHandle(host).close();
      await storage.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
