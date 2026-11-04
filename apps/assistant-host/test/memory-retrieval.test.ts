import { expect, it } from "vite-plus/test";
import type { MemoryRecord } from "@wanex/assistant/memories";
import { relevantMemories } from "../src/assistants/memory-retrieval.js";

const record = (id: string, text: string, updatedAt: number): MemoryRecord => ({
  id, text, updatedAt, revision: 1, scope: { kind: "group", id: "g" }, state: "saved",
});

it.each([
  ["Which PostgreSQL extension handles embeddings?", "PostgreSQL uses pgvector for embeddings.", "The design review is on Monday."],
  ["项目部署需要使用哪个区域？", "部署区域确定为上海。", "界面使用圆润的图标。"],
  ["ＯＰＥＮＡＩ endpoint", "OpenAI endpoint is configured per connection.", "Keep a draft while reading results."],
])("retrieves an older relevant fact for %s without recency overriding relevance", (query, relevant, unrelated) => {
  expect(relevantMemories([record("new", unrelated, 100), record("old", relevant, 1)], query).map(item => item.id)).toEqual(["old"]);
  expect(relevantMemories([record("new", unrelated, 100)], query)).toEqual([]);
});

it("ignores function words, punctuation, repeated terms and partial Chinese character overlap", () => {
  const fact = record("a", "We use a blue surface. 上班时间固定。", 1);
  expect(relevantMemories([fact], "What should we do? 请问一下")).toEqual([]);
  expect(relevantMemories([fact], "上海")).toEqual([]);
  expect(relevantMemories([fact], "!!!")).toEqual([]);
  expect(relevantMemories([fact], "blue blue blue")).toEqual(relevantMemories([fact], "blue"));
});

it("uses discriminative terms and deterministic ties within a bounded query", () => {
  const records = [record("b", "PostgreSQL database", 2), record("a", "PostgreSQL database", 2), record("c", "Generic database", 3)];
  expect(relevantMemories(records, "PostgreSQL database").map(item => item.id)).toEqual(["a", "b", "c"]);
  expect(relevantMemories(records, "x".repeat(9000) + " PostgreSQL")).toEqual([]);
});
