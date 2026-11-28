import type { StorageWireTransport } from "@wanex/storage"
import type { RemoteStorageAuthenticatedSubject } from "./remote-storage.js"

const DEFAULT_MAX_TRANSPORTS = 64

export interface StorageWireTransportPoolOptions<
  TSubject extends RemoteStorageAuthenticatedSubject = RemoteStorageAuthenticatedSubject
> {
  readonly keyForSubject?: (subject: TSubject) => string
  readonly maxTransports?: number
  readonly createTransport: (
    subject: TSubject
  ) => StorageWireTransport | Promise<StorageWireTransport>
}

export interface StorageWireTransportPool<
  TSubject extends RemoteStorageAuthenticatedSubject = RemoteStorageAuthenticatedSubject
> {
  resolveStorageWireTransport(subject: TSubject): Promise<StorageWireTransport>
  close(): Promise<void>
}

export function createStorageWireTransportPool<
  TSubject extends RemoteStorageAuthenticatedSubject = RemoteStorageAuthenticatedSubject
>(
  options: StorageWireTransportPoolOptions<TSubject>
): StorageWireTransportPool<TSubject> {
  const maxTransports = options.maxTransports ?? DEFAULT_MAX_TRANSPORTS
  if (!Number.isSafeInteger(maxTransports) || maxTransports <= 0) {
    throw new Error("storage transport pool maxTransports must be a positive integer")
  }
  const transports = new Map<string, Promise<StorageWireTransport>>()
  let closed = false

  const evictIfNeeded = (preserveKey: string): void => {
    while (transports.size > maxTransports) {
      const oldestKey = transports.keys().next().value
      if (oldestKey === undefined || oldestKey === preserveKey) break
      const entry = transports.get(oldestKey)
      transports.delete(oldestKey)
      if (entry !== undefined) {
        void entry
          .then((transport) => transport.close?.())
          .catch(() => undefined)
      }
    }
  }

  const resolveStorageWireTransport = async (
    subject: TSubject
  ): Promise<StorageWireTransport> => {
    if (closed) {
      throw new Error("storage transport pool is closed")
    }
    const key = normalizeTransportPoolKey(
      options.keyForSubject?.(subject) ?? subject.subjectId
    )
    const existing = transports.get(key)
    if (existing !== undefined) {
      // Refresh LRU insertion order.
      transports.delete(key)
      transports.set(key, existing)
      return await existing
    }
    const created = Promise.resolve(options.createTransport(subject)).then(
      async (transport) => {
        if (closed) {
          transports.delete(key)
          await transport.close?.()
          throw new Error("storage transport pool is closed")
        }
        return transport
      },
      (error: unknown) => {
        if (transports.get(key) === created) {
          transports.delete(key)
        }
        throw error
      }
    )
    transports.set(key, created)
    evictIfNeeded(key)
    return await created
  }

  return {
    resolveStorageWireTransport,
    async close() {
      closed = true
      const pending = [...transports.values()]
      transports.clear()
      const settled = await Promise.allSettled(pending)
      await Promise.all(
        settled.map(async (result) => {
          if (result.status === "fulfilled") {
            await result.value.close?.()
          }
        })
      )
    }
  }
}

function normalizeTransportPoolKey(key: string): string {
  if (key.length === 0) {
    throw new Error("storage transport pool key must not be empty")
  }
  return key
}
