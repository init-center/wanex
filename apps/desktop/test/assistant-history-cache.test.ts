import { describe, expect, it } from "vite-plus/test";
import { readHistory, writeHistory } from "../src/assistant/history-cache.js";

describe("offline navigation cache", () => {
  it("keeps only validated display fields and drops authority-shaped fields", () => {
    const row = { sessionId: "session", label: "Example", kind: "conversation", status: "active", revision: 1, createdAt: 1, updatedAt: 2, archived: false, selected: true, credential: "never retain", resourceDelivery: "never retain" };
    const storage = { getItem: () => JSON.stringify([["server:a", { fingerprint: "bound endpoint", recent: [row], archived: [], secret: "never retain" }]]), setItem: (_key: string, value: string) => { saved = value; } };
    let saved = "";
    const cached = readHistory(storage);
    expect(cached.get("server:a")?.recent[0]?.selected).toBe(false);
    writeHistory(storage, cached);
    expect(saved).not.toContain("never retain");
    expect(saved).toContain("Example");
  });
  it("treats malformed or unavailable storage as an empty optional index", () => {
    expect(readHistory({ getItem: () => '{', setItem: () => {} }).size).toBe(0);
    expect(readHistory({ getItem: () => { throw new Error("denied"); }, setItem: () => {} }).size).toBe(0);
    expect(() => writeHistory({ getItem: () => null, setItem: () => { throw new Error("quota"); } }, new Map())).not.toThrow();
  });
});
