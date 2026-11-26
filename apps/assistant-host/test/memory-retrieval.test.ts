import { expect, it } from "vite-plus/test";
import type { MemoryRecord } from "@wanex/assistant/memories";
import { memoryQueryWithContext, relevantMemories } from "../src/assistants/memory-retrieval.js";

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

it("does not recall a food preference for a computer with the same Chinese name", () => {
  expect(relevantMemories([record("juice", "我喜欢苹果汁", 1)], "苹果电脑怎么截图")).toEqual([]);
});

it("keeps confirmed general preferences available for queries without matching words", () => {
  const language = { ...record("language", "默认用中文回答", 1), applicability: "general" as const };
  expect(relevantMemories([language], "解释这段 Rust 代码")).toEqual([language]);
  expect(relevantMemories([record("legacy", language.text, 1)], "解释这段 Rust 代码")).toEqual([]);
});


it("uses the bounded topic of a short follow-up without adding it to a new request", () => {
  const weather = record("weather", "天气报告列出降雨概率", 1);
  const previous = "查深圳天气，带上降雨概率";
  expect(relevantMemories([weather], memoryQueryWithContext("那明天呢？", previous))).toEqual([weather]);
  expect(relevantMemories([weather], memoryQueryWithContext("解释一下 Rust 生命周期", previous))).toEqual([]);
});
