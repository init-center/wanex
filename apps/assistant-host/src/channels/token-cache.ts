const DEFAULT_REFRESH_MARGIN_MS = 60_000;

interface CachedAccessToken {
  readonly token: string;
  readonly expiresAt: number;
}

/**
 * Single-flight access token cache keyed by `channelId`.
 * Concurrent callers refreshing the same channel share one in-flight fetch.
 */
export class ChannelTokenCache {
  readonly #entries = new Map<string, CachedAccessToken>();
  readonly #inFlight = new Map<string, Promise<string>>();
  readonly #now: () => number;
  readonly #refreshMarginMs: number;

  constructor(now: () => number, refreshMarginMs = DEFAULT_REFRESH_MARGIN_MS) {
    this.#now = now;
    this.#refreshMarginMs = refreshMarginMs;
  }

  async getOrFetch(
    channelId: string,
    fetcher: () => Promise<{ readonly token: string; readonly expireSeconds: number }>,
  ): Promise<string> {
    const cached = this.#entries.get(channelId);
    if (cached && cached.expiresAt - this.#refreshMarginMs > this.#now()) {
      return cached.token;
    }
    const existing = this.#inFlight.get(channelId);
    if (existing !== undefined) {
      return await existing;
    }
    const pending = fetcher()
      .then((fetched) => {
        this.#entries.set(channelId, {
          token: fetched.token,
          expiresAt: this.#now() + fetched.expireSeconds * 1_000,
        });
        return fetched.token;
      })
      .finally(() => {
        if (this.#inFlight.get(channelId) === pending) {
          this.#inFlight.delete(channelId);
        }
      });
    this.#inFlight.set(channelId, pending);
    return await pending;
  }

  delete(channelId: string): void {
    this.#entries.delete(channelId);
    this.#inFlight.delete(channelId);
  }

  clear(): void {
    this.#entries.clear();
    this.#inFlight.clear();
  }
}
