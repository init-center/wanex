import { describe, expect, it, vi } from "vite-plus/test";
import type { JsonValue } from "@wanex/protocol";
import {
  CHANNELS_CURSORS_KEY,
  CHANNELS_ROUTES_KEY,
  LocalChannelStore,
  channelCursorConfigKey,
  channelRoutesConfigKey,
  type ChannelStoragePort,
} from "../src/channels/store.js";
import { ChannelTokenCache } from "../src/channels/token-cache.js";

function createInMemoryChannelStorage() {
  const entries = new Map<string, { value: JsonValue; revision: number }>();
  const mutatedKeys: string[] = [];
  const storage: ChannelStoragePort = {
    async getConfigEntry(key) {
      const current = entries.get(key);
      if (!current) return null;
      return {
        key,
        value: current.value,
        revision: current.revision,
        createdAt: 0,
        updatedAt: 0,
      };
    },
    async compareAndApplyConfigMutations(mutation) {
      for (const condition of mutation.conditions) {
        const current = entries.get(condition.key);
        const actual = current ? current.revision : null;
        if (actual !== condition.expectedRevision) {
          return {
            kind: "conflict",
            conflicts: [
              {
                key: condition.key,
                expectedRevision: condition.expectedRevision,
                current: current
                  ? {
                      key: condition.key,
                      value: current.value,
                      revision: current.revision,
                      createdAt: 0,
                      updatedAt: 0,
                    }
                  : null,
              },
            ],
          };
        }
      }
      const appliedEntries = [];
      for (const put of mutation.puts) {
        mutatedKeys.push(put.key);
        const prev = entries.get(put.key);
        const nextRevision = (prev?.revision ?? 0) + 1;
        entries.set(put.key, { value: put.value, revision: nextRevision });
        appliedEntries.push({
          key: put.key,
          value: put.value,
          revision: nextRevision,
          createdAt: 0,
          updatedAt: 0,
        });
      }
      for (const key of mutation.deletes) {
        mutatedKeys.push(key);
        entries.delete(key);
      }
      return { kind: "applied", entries: appliedEntries };
    },
  };
  return { storage, entries, mutatedKeys };
}

describe("Wave 4 channel single-flight token cache & per-channel storage isolation", () => {
  it("deduplicates concurrent token refreshes into one single-flight fetch and clears on failure", async () => {
    let now = 1_000_000;
    const cache = new ChannelTokenCache(() => now);
    let resolveFirst!: (value: { token: string; expireSeconds: number }) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<{ token: string; expireSeconds: number }>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const p1 = cache.getOrFetch("ch_1", fetcher);
    const p2 = cache.getOrFetch("ch_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    resolveFirst({ token: "tok_alpha", expireSeconds: 300 });
    expect(await Promise.all([p1, p2])).toEqual(["tok_alpha", "tok_alpha"]);

    // Still cached before refresh margin.
    now += 100_000;
    expect(await cache.getOrFetch("ch_1", fetcher)).toBe("tok_alpha");
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Expired: a failed refresh must clear in-flight state so a subsequent call retries.
    now += 250_000;
    const failFetcher = vi.fn(async () => {
      throw new Error("transient network error");
    });
    await expect(cache.getOrFetch("ch_1", failFetcher)).rejects.toThrow("transient network error");

    const recoverFetcher = vi.fn(async () => ({ token: "tok_beta", expireSeconds: 300 }));
    expect(await cache.getOrFetch("ch_1", recoverFetcher)).toBe("tok_beta");
    expect(recoverFetcher).toHaveBeenCalledTimes(1);
  });

  it("isolates routes and cursors per channelId under v2 keys and reads legacy v1 fallbacks", async () => {
    const { storage, entries, mutatedKeys } = createInMemoryChannelStorage();
    // Seed legacy v1 entries to verify transparent upgrade reads.
    entries.set(CHANNELS_ROUTES_KEY, {
      revision: 1,
      value: {
        "ch_legacy:peer_1": { sessionId: "sess_legacy", updatedAt: 10 },
      },
    });
    entries.set(CHANNELS_CURSORS_KEY, {
      revision: 1,
      value: {
        ch_legacy: { telegramOffset: 42, updatedAt: 10 },
      },
    });

    const store = new LocalChannelStore(storage);
    expect(await store.readRoute("ch_legacy", "peer_1")).toBe("sess_legacy");
    expect((await store.readCursor("ch_legacy"))?.telegramOffset).toBe(42);

    // Concurrent writes to ch_a and ch_b touch distinct v2 keys only.
    mutatedKeys.length = 0;
    await Promise.all([
      store.saveRoute("ch_a", "u1", "sess_a", 100),
      store.saveRoute("ch_b", "u2", "sess_b", 100),
      store.updateCursor("ch_a", () => ({ telegramOffset: 7, updatedAt: 100 })),
      store.updateCursor("ch_b", () => ({ wechatBuf: "buf_b", updatedAt: 100 })),
    ]);

    expect(mutatedKeys).not.toContain(CHANNELS_ROUTES_KEY);
    expect(mutatedKeys).not.toContain(CHANNELS_CURSORS_KEY);
    expect(entries.has(channelRoutesConfigKey("ch_a"))).toBe(true);
    expect(entries.has(channelRoutesConfigKey("ch_b"))).toBe(true);
    expect(entries.has(channelCursorConfigKey("ch_a"))).toBe(true);
    expect(entries.has(channelCursorConfigKey("ch_b"))).toBe(true);

    expect(await store.readRoute("ch_a", "u1")).toBe("sess_a");
    expect(await store.readRoute("ch_b", "u2")).toBe("sess_b");
    expect((await store.readCursor("ch_a"))?.telegramOffset).toBe(7);
    expect((await store.readCursor("ch_b"))?.wechatBuf).toBe("buf_b");

    // Cleaning up ch_a deletes only ch_a's v2 keys while leaving ch_b intact.
    await store.deleteRoutesForChannel("ch_a");
    await store.updateCursor("ch_a", () => undefined);
    expect(entries.has(channelRoutesConfigKey("ch_a"))).toBe(false);
    expect(entries.has(channelCursorConfigKey("ch_a"))).toBe(false);
    expect(await store.readRoute("ch_b", "u2")).toBe("sess_b");
    expect((await store.readCursor("ch_b"))?.wechatBuf).toBe("buf_b");
  });
});
