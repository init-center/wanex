import { expect, it } from "vite-plus/test";
import type { Snapshot } from "@wanex/assistant-ui";
import { ConversationCache } from "../src/renderer/assistant/conversation-cache.js";

it("bounds cache entries and UTF-8 bytes, including replacement and oversized snapshots", () => {
  const item = (value: string) => ({ value }) as unknown as Snapshot;
  const cache = new ConversationCache(2, 80);
  cache.set("a", item("first")); cache.set("b", item("second")); cache.set("c", item("third"));
  expect([...cache].map(([key]) => key)).toEqual(["b", "c"]);
  cache.set("b", item("中".repeat(15)));
  expect([...cache].map(([key]) => key)).toEqual(["c", "b"]);
  cache.set("c", item("中".repeat(20)));
  expect([...cache].map(([key]) => key)).toEqual(["c"]);
  cache.set("huge", item("a".repeat(100)));
  expect(cache.has("huge")).toBe(false); expect(cache.get("c")).toEqual(item("中".repeat(20)));
});
