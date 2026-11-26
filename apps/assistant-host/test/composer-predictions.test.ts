import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { modelEndpointToJson, modelEndpointConfigKey } from "@wanex/runtime/provider";
import type { CoreStore } from "@wanex/storage";
import type { ModelEndpoint, RuntimeEvent } from "@wanex/protocol";
import { InMemoryResolvedSecret } from "@wanex/runtime/secrets";
import { createComposerPredictions } from "../src/composer-predictions.js";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture() {
  const requests: Record<string, any>[] = [];
  const accounted: RuntimeEvent[] = [];
  let release: (() => void) | undefined;
  let hold = false;
  let reply = '{"suggestion":"把这个方案整理成实施步骤"}';
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push(JSON.parse(Buffer.concat(chunks).toString()));
    if (hold)
      await new Promise<void>((resolve) => {
        release = resolve;
        res.once("close", resolve);
      });
    if (res.destroyed) return;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: { content: reply }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 12, total_tokens: 112 } })}\n\ndata: [DONE]\n\n`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(async () => {
    release?.();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  let endpoint: ModelEndpoint = {
    id: "model",
    connection: {
      id: "connection",
      providerId: "custom",
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      secretRef: "test:key",
    },
    protocol: { id: "openai-chat-completions" },
    model: {
      id: "custom",
      operations: ["conversation"],
      inputModalities: ["text"],
      outputModalities: ["text"],
      features: [],
      catalog: { source: "custom", catalogId: "prediction-test", revision: "explicit" },
    },
  };
  let selectedAssistant = false;
  let lightweight: string | null = null;
  let revision = 1,
    latest = "turn",
    enabled = true;
  let scope: { kind: string; id: string } | undefined;
  const messages = [
    {
      id: "q",
      sessionId: "session",
      sequence: 1,
      turnId: "turn",
      role: "user",
      status: "completed",
      content: [{ type: "text", id: "q", text: "帮我分析下一步怎么做" }],
    },
    {
      id: "a",
      sessionId: "session",
      sequence: 2,
      turnId: "turn",
      role: "assistant",
      status: "completed",
      outputPhase: "final_answer",
      content: [
        { type: "text", id: "a", text: "先验证方案，再执行。" },
        { type: "resource", resourceId: "must-not-read-image", kind: "image" },
      ],
    },
  ];
  const storage = {
    appendEvent: async (event: RuntimeEvent) => { accounted.push(event); },
    getSession: async () => ({
      id: "session",
      kind: "agent",
      status: "active",
      ...(scope ? { scope } : {}),
    }),
    listSessionTurns: async () => [
      {
        id: latest,
        sessionId: "session",
        state: "succeeded",
        executionBinding: {
          modelEndpoint: { endpointId: selectedAssistant ? "assistant-model" : "model" },
        },
      },
    ],
    readSessionTurnQueue: async () =>
      selectedAssistant
        ? { lookup: { input: { origin: { metadata: { assistantId: "asst_reviewer" } } } } }
        : {},
    readSessionHistory: async () => ({ sessionId: "session", latestTurnId: latest, revisions: [] }),
    listSessionMessages: async () => messages,
    getConfigEntry: async (key: string) => key === "wanex-app.lightweight.endpointId" ? (lightweight === null ? null : { key, revision, value: lightweight }) : ({
      key,
      revision,
      value:
        key === "wanex-app.modelEndpoint.activeEndpointId"
          ? "model"
          : modelEndpointToJson(
              key === modelEndpointConfigKey("light-model") ? { ...endpoint, id: "light-model", model: { ...endpoint.model, id: "light-wire" } } : key === modelEndpointConfigKey("assistant-model")
                ? {
                    ...endpoint,
                    id: "assistant-model",
                    model: { ...endpoint.model, id: "assistant-wire" },
                  }
                : endpoint,
            ),
    }),
  } as unknown as CoreStore;
  const port = createComposerPredictions({
    storage,
    enabled: () => enabled,
    secretResolver: {
      resolve: async () =>
        new InMemoryResolvedSecret({ ref: "test:key", provider: "test", value: "controlled-test" }),
    },
  });
  cleanups.push(() => port.dispose());
  const request = {
    sessionId: "session",
    turnId: "turn",
    operationId: "operation",
    requestId: "reader-1",
  };
  return {
    port,
    request,
    requests,
    accounted,
    messages,
    selectLightweight: () => { lightweight = "light-model"; revision++; },
    selectAssistant: () => {
      selectedAssistant = true;
    },
    setScope: () => {
      scope = { kind: "team", id: "group" };
    },
    setModel: (model: ModelEndpoint["model"]) => {
      endpoint = { ...endpoint, model };
    },
    model: endpoint.model,
    setHold: () => {
      hold = true;
    },
    release: () => release?.(),
    setReply: (text: string) => {
      reply = text;
    },
    changeSource: () => {
      latest = "new-turn";
    },
    changeConfig: () => {
      revision++;
    },
    disable: () => {
      enabled = false;
      port.invalidate();
    },
  };
}

describe("composer predictions at the Provider boundary", () => {
  it("uses the completed assistant's model rather than the global default for its optional suggestion", async () => {
    const f = await fixture();
    f.selectAssistant();
    expect((await f.port.request(f.request)).text).not.toBeNull();
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]).toMatchObject({ model: "assistant-wire" });
  });
  it("prefers the explicit lightweight model to the assistant model and accounts only that request", async () => {
    const f = await fixture();
    f.selectAssistant(); f.selectLightweight();
    expect((await f.port.request(f.request)).text).not.toBeNull();
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]?.model).toBe("light-wire");
    expect(f.accounted.filter(event => (event.payload as { state?: string }).state === "completed")).toHaveLength(1);
  });
  it("uses one bounded text-only request, shares concurrent readers, records separate usage and changes no messages", async () => {
    const f = await fixture(),
      before = structuredClone(f.messages);
    const [a, b] = await Promise.all([
      f.port.request(f.request),
      f.port.request({ ...f.request, requestId: "reader-2" }),
    ]);
    expect(a.text).toBe("把这个方案整理成实施步骤");
    expect(b).toEqual(a);
    expect(a.usage).toMatchObject({ inputTokens: 100, outputTokens: 12 });
    expect(f.accounted.at(-1)).toMatchObject({ scope: { sessionId: "session", turnId: "turn" }, payload: { purpose: "composer_prediction", state: "completed", counts: { inputTokens: 100, outputTokens: 12 } } });
    expect(JSON.stringify(f.accounted)).not.toMatch(/suggestion|帮我|先验证|must-not-read-image/);
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]).toMatchObject({ model: "custom", max_tokens: 256 });
    expect(f.requests[0]!.tools).toBeUndefined();
    expect(JSON.stringify(f.requests)).not.toContain("must-not-read-image");
    expect(f.messages).toEqual(before);
    await f.port.request({ ...f.request, requestId: "reader-3" });
    expect(f.requests).toHaveLength(1);
  });
  it.each(["changeSource", "changeConfig", "disable"] as const)(
    "discards an in-flight result after %s",
    async (change) => {
      const f = await fixture();
      f.setHold();
      const pending = f.port.request(f.request);
      await expect.poll(() => f.requests.length).toBe(1);
      f[change]();
      f.release();
      expect((await pending).text).toBeNull();
    },
  );
  it("cancels a reader without canceling another owner and never retries abandoned work", async () => {
    const f = await fixture();
    f.setHold();
    const a = f.port.request(f.request),
      b = f.port.request({ ...f.request, requestId: "reader-2" });
    await expect.poll(() => f.requests.length).toBe(1);
    f.port.cancel("reader-1");
    f.release();
    expect((await a).text).toBeNull();
    expect((await b).text).not.toBeNull();
    expect(f.requests).toHaveLength(1);
  });
  it("carries assistant dependence as advisory metadata on a single prediction request", async () => {
    const f = await fixture();
    f.setReply('{"suggestion":"继续你刚才暂停的任务","assistantBound":true}');
    expect(await f.port.request(f.request)).toMatchObject({ text: "继续你刚才暂停的任务", assistantBound: true });
    expect(f.requests).toHaveLength(1);
  });
  it.each([
    '{"suggestion":null}',
    '{"suggestion":null,"assistantBound":true}',
    '{"suggestion":"Continue","assistantBound":"true"}',
    '{"suggestion":"line 1\\nline 2"}',
    '{"suggestion":"' + "a".repeat(241) + '"}',
    "not JSON",
  ])("silently rejects unsuitable output: %s", async (reply) => {
    const f = await fixture();
    f.setReply(reply);
    expect((await f.port.request(f.request)).text).toBeNull();
    await f.port.request({ ...f.request, requestId: "again" });
    expect(f.requests).toHaveLength(1);
  });
  it("rejects stale cached source and never regenerates the same turn after model changes", async () => {
    const f = await fixture();
    expect((await f.port.request(f.request)).text).not.toBeNull();
    f.changeConfig();
    expect((await f.port.request({ ...f.request, requestId: "new-reader" })).text).toBeNull();
    expect(f.requests).toHaveLength(1);
  });
  it("handles cancellation before admission, aborts the last reader, and does not retry it", async () => {
    const f = await fixture();
    f.port.cancel("before");
    expect((await f.port.request({ ...f.request, requestId: "before" })).text).toBeNull();
    expect(f.requests).toHaveLength(0);
    f.setHold();
    const pending = f.port.request(f.request);
    await expect.poll(() => f.requests.length).toBe(1);
    f.port.cancel(f.request.requestId);
    expect((await pending).text).toBeNull();
    expect((await f.port.request({ ...f.request, requestId: "again" })).text).toBeNull();
    expect(f.requests).toHaveLength(1);
  });
  it("aborts pending work on owner disposal", async () => {
    const f = await fixture();
    f.setHold();
    const pending = f.port.request(f.request);
    await expect.poll(() => f.requests.length).toBe(1);
    f.port.dispose();
    expect((await pending).text).toBeNull();
  });
  it("honors its deadline without changing the completed conversation", async () => {
    const f = await fixture();
    const before = structuredClone(f.messages);
    f.setHold();
    const pending = f.port.request(f.request);
    await expect.poll(() => f.requests.length).toBe(1);
    expect((await pending).text).toBeNull();
    expect(f.messages).toEqual(before);
    expect(f.requests).toHaveLength(1);
  }, 15000);
  it("does not generate for group-scoped agent sessions or oversized model budgets", async () => {
    const f = await fixture();
    f.setScope();
    expect((await f.port.request(f.request)).text).toBeNull();
    expect(f.requests).toHaveLength(0);
    const g = await fixture();
    g.setModel({ ...g.model, limits: { maxInputTokens: 128 } });
    expect((await g.port.request(g.request)).text).toBeNull();
    expect(g.requests).toHaveLength(0);
  });
  it("uses the lowest declared effort and excludes reasoning and tool payloads from context", async () => {
    const f = await fixture();
    f.setModel({
      ...f.model,
      features: ["reasoning"],
      reasoning: {
        kind: "openai-effort",
        options: [
          { id: "high", value: "high" },
          { id: "low", value: "low" },
        ],
      },
    });
    f.messages.splice(1, 0, {
      ...f.messages[1]!,
      id: "private",
      outputPhase: "commentary",
      content: [{ type: "text", id: "secret", text: "PRIVATE_INTERMEDIATE" }],
    });
    expect((await f.port.request(f.request)).text).not.toBeNull();
    expect(f.requests[0]!.reasoning_effort).toBe("low");
    expect(JSON.stringify(f.requests)).not.toContain("PRIVATE_INTERMEDIATE");
  });
  it("bounds long excerpts while retaining the user's task", async () => {
    const f = await fixture();
    f.messages[1]!.content = [{ type: "text", id: "long", text: "大".repeat(50000) }];
    await f.port.request(f.request);
    const body = JSON.stringify(f.requests[0]);
    expect(Buffer.byteLength(body)).toBeLessThan(9000);
    expect(body).toContain("帮我分析下一步怎么做");
  });
});
