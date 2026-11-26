import { createServer } from "node:http";
import { describe, expect, it } from "vite-plus/test";
import type { MemoryRecord } from "@wanex/assistant/memories";
import { createLocalMemoryRanker, rankMemories } from "../src/assistants/local-memory-ranker.js";

const engineer: MemoryRecord = {
  id: "engineer", revision: 1, state: "saved", updatedAt: 1,
  scope: { kind: "user", id: "self" }, text: "用户的职业是开发工程师。",
};
const juice: MemoryRecord = { ...engineer, id: "juice", text: "用户喜欢苹果汁。" };

describe("Local semantic memory ranking", () => {
  it("recalls a paraphrase, excludes a near keyword, and refreshes revised embeddings", async () => {
    const requests: string[][] = [];
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const { input } = JSON.parse(Buffer.concat(chunks).toString()) as { input: string[] };
      requests.push(input);
      const data = input.map((text, index) => ({
        index,
        embedding: text.includes("开发工程师") || text.includes("我是做什么的") ? [1, 0, 0]
          : text.includes("苹果汁") ? [0, 1, 0] : [0, 0, 1],
      })).reverse();
      response.end(JSON.stringify({ data }));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Local fixture did not listen");
    const ranker = createLocalMemoryRanker({
      url: `http://127.0.0.1:${address.port}/v1/embeddings`, model: "fixture",
    });
    try {
      expect(await rankMemories([engineer, juice], "你知道我是做什么的吗？", ranker)).toEqual([engineer]);
      expect(await rankMemories([engineer, juice], "怎么买苹果电脑？", ranker)).toEqual([]);
      expect(requests[1]).toHaveLength(1);
      const edited = { ...engineer, revision: 2, text: "用户的职业是教师。" };
      expect(await rankMemories([edited, juice], "你知道我是做什么的吗？", ranker)).toEqual([]);
      expect(requests[2]).toContain(edited.text);
      expect(await rankMemories([juice], "你知道我是做什么的吗？", ranker)).toEqual([]);
    } finally {
      ranker.close();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it("reranks the shortlist before accepting ambiguous semantic matches", async () => {
    const ranker = {
      close() {},
      async score() { return new Map([[engineer, 0.39], [juice, 0.41]]); },
      async rerank() { return new Map([[engineer, 0.01], [juice, 0.00001]]); },
    };
    expect(await rankMemories([engineer, juice], "你知道我是做什么的吗？", ranker, { explicit: true })).toEqual([engineer]);
    expect(await rankMemories([engineer, juice], "你知道我是做什么的吗？", { ...ranker, rerank: async () => undefined })).toEqual([]);
    expect(await rankMemories([engineer, juice], "？", ranker)).toEqual([]);
    expect(await rankMemories([engineer, juice], "如何检查 PostgreSQL 的索引碎片？", ranker)).toEqual([]);
  });

  it("restricts inference to a configured local service", () => {
    expect(() => createLocalMemoryRanker({ url: "https://example.com/v1/embeddings", model: "fixture" })).toThrow(/loopback/u);
    expect(() => createLocalMemoryRanker({ url: "http://127.0.0.1.example.com/v1/embeddings", model: "fixture" })).toThrow(/loopback/u);
  });
});
