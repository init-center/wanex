import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createStorageHandle } from "../src/index.js";

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
);

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, sortJson(item)]),
    );
  }
  return value;
}

function digestJson(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(sortJson(value))).digest("hex");
}

function testTurnBinding(label: string) {
  const endpoint = {
    id: `profile_${label}`,
    connection: { id: `connection_${label}`, providerId: "fake" },
    protocol: { id: "fake" },
    model: {
      id: `model_${label}`,
      operations: ["conversation"],
      inputModalities: ["text"],
      outputModalities: ["text"],
      features: [],
      catalog: {
        source: "builtin",
        catalogId: `storage.test.${label}`,
        revision: "1",
      },
    },
  } as const;
  const modelEndpoint = {
    endpointId: endpoint.id,
    endpointDigest: digestJson(endpoint),
    connection: endpoint.connection,
    protocol: endpoint.protocol,
    model: endpoint.model,
  } as const;
  const binding = {
    createdAt: 1,
    modelEndpoint,
    completion: { maxOutputTokens: 4_096 },
    capabilityRoutes: [],
    resources: [],
    recovery: {
      providerMaxAttempts: 1,
      idempotentToolMaxAttempts: 1,
    },
  };
  return { digest: digestJson(binding), ...binding };
}

describe("session search RPC round-trip", () => {
  it("encodes structured filters and decodes hit metadata end-to-end over system-service", async () => {
    const storeDir = await mkdtemp(join(tmpdir(), "wanex-session-search-"));
    tempDirs.push(storeDir);
    const handle = createStorageHandle({
      kind: "local-system-service",
      mode: "persistent",
      storeDir,
      serviceBin,
    });

    try {
      const store = handle.core;
      const session = await store.createSession({
        id: "ses_rpc_search",
        title: "Telegram 部署排查",
        kind: "agent",
      });

      const submitted = await store.submitSessionTurn({
        sessionId: session.id,
        principalId: "channel:ch_tg_prod:peer_9",
        idempotencyKey: "search_turn_1",
        content: [{ type: "text", id: "p_u1", text: "检查生产 deploy 回滚脚本和 FTS5 索引" }],
        origin: {
          kind: "interactive",
          sourceRef: "assistant",
          metadata: {
            assistantId: "asst_sre",
            assistantRevision: 1,
          },
        },
        executionBinding: testTurnBinding("search"),
        maxSteps: 4,
      });

      const claimed = await store.claimJob({
        workerId: "worker_search",
        leaseMs: 30_000,
      });
      expect(claimed).not.toBeNull();
      const jobId = claimed!.id;
      const leaseToken = claimed!.leaseToken!;

      const attempt = await store.startSessionTurnAttempt({
        sessionId: session.id,
        turnId: submitted.turn.id,
        inputId: submitted.admission.inputId,
        jobId,
        workerId: "worker_search",
        leaseToken,
      });

      const invocation = await store.beginProviderInvocation({
        sessionId: session.id,
        turnId: submitted.turn.id,
        attemptId: attempt.attempt.id,
        inputId: submitted.admission.inputId,
        jobId,
        workerId: "worker_search",
        leaseToken,
        step: 1,
        invocationNumber: 1,
        requestDigest: "search-req-1",
        inputResources: [],
      });

      await store.settleSessionTurn({
        sessionId: session.id,
        turnId: submitted.turn.id,
        attemptId: attempt.attempt.id,
        inputId: submitted.admission.inputId,
        jobId,
        workerId: "worker_search",
        leaseToken,
        outcome: "succeeded",
        providerInvocationId: invocation.id,
        assistantMessage: [
          { type: "text", id: "p_a1", text: "已完成 deploy 回滚脚本检查，FTS5 索引运行正常。" },
        ],
      });

      const multiTermHits = await store.searchSessions({
        query: "deploy 索引",
        includeArchived: true,
        role: "assistant",
        assistantId: "asst_sre",
        sourceKind: "channel",
        channelId: "ch_tg_prod",
        limit: 10,
      });

      expect(multiTermHits).toHaveLength(1);
      expect(multiTermHits[0]).toMatchObject({
        sessionId: session.id,
        matchedIn: "message",
        messageRole: "assistant",
        assistantId: "asst_sre",
        sourceKind: "channel",
        channelId: "ch_tg_prod",
        matchCount: 1,
      });
      expect(multiTermHits[0]?.snippet).toContain("deploy");

      const filterBrowseHits = await store.searchSessions({
        query: "",
        channelId: "ch_tg_prod",
        limit: 10,
      });
      expect(filterBrowseHits).toHaveLength(1);
      expect(filterBrowseHits[0]?.sessionId).toBe(session.id);

      const archived = await store.archiveSession({
        sessionId: session.id,
        expectedRevision: (await store.getSession(session.id))!.revision,
      });
      expect(archived.status).toBe("archived");

      const archivedOnlyHits = await store.searchSessions({
        query: "回滚脚本",
        archivedOnly: true,
        limit: 10,
      });
      expect(archivedOnlyHits).toHaveLength(1);
      expect(archivedOnlyHits[0]?.status).toBe("archived");
    } finally {
      await handle.dispose();
    }
  });
});
