import type { Client } from "../../client/contracts.js";
import type { ResourcePresentation } from "../resources/card.js";
import type { CardProtocol } from "./card-context.js";

const MAX_PAYLOAD_ENTRIES = 24;
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
const MAX_HEIGHT_ENTRIES = 128;
const MAX_STATE_ENTRIES = 64;
const MAX_STATE_BYTES = 32 * 1024;

interface PayloadEntry {
  readonly value: unknown;
  readonly bytes: number;
}

interface CardClientCache {
  readonly payloads: Map<string, PayloadEntry>;
  payloadBytes: number;
  readonly heights: Map<string, number>;
  readonly states: Map<string, unknown>;
}

const clientCaches = new WeakMap<Client, CardClientCache>();

function cacheFor(client: Client): CardClientCache {
  let entry = clientCaches.get(client);
  if (entry === undefined) {
    entry = {
      payloads: new Map(),
      payloadBytes: 0,
      heights: new Map(),
      states: new Map(),
    };
    clientCaches.set(client, entry);
  }
  return entry;
}

export function cardPayloadCacheKey(
  protocol: CardProtocol,
  sessionId: string | undefined,
  resource: ResourcePresentation,
): string {
  return [
    protocol,
    sessionId ?? "",
    resource.resourceId,
    resource.sha256,
    String(resource.sizeBytes),
    resource.kind,
    resource.mediaType ?? "",
  ].join("|");
}

export function cardHeightCacheKey(
  protocol: CardProtocol,
  sessionId: string | undefined,
  resource: ResourcePresentation,
  expanded: boolean,
): string {
  return [
    protocol,
    sessionId ?? "",
    resource.resourceId,
    resource.sha256,
    expanded ? "expanded" : "inline",
  ].join("|");
}

export function cardStateCacheKey(
  protocol: CardProtocol,
  sessionId: string | undefined,
  resource: ResourcePresentation,
): string {
  return [protocol, sessionId ?? "", resource.resourceId, resource.sha256].join("|");
}

export function getCachedCardPayload<T>(client: Client, key: string): T | undefined {
  const cache = cacheFor(client);
  const existing = cache.payloads.get(key);
  if (existing === undefined) return undefined;
  cache.payloads.delete(key);
  cache.payloads.set(key, existing);
  return existing.value as T;
}

export function setCachedCardPayload<T>(
  client: Client,
  key: string,
  value: T,
  bytes: number,
): void {
  if (!Number.isFinite(bytes) || bytes < 0 || bytes > MAX_PAYLOAD_BYTES) return;
  const cache = cacheFor(client);
  const previous = cache.payloads.get(key);
  if (previous !== undefined) {
    cache.payloadBytes -= previous.bytes;
    cache.payloads.delete(key);
  }
  cache.payloads.set(key, { value, bytes });
  cache.payloadBytes += bytes;
  while (cache.payloads.size > MAX_PAYLOAD_ENTRIES || cache.payloadBytes > MAX_PAYLOAD_BYTES) {
    const oldestKey = cache.payloads.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = cache.payloads.get(oldestKey);
    cache.payloads.delete(oldestKey);
    if (oldest !== undefined) cache.payloadBytes -= oldest.bytes;
  }
}

export function deleteCachedCardPayload(client: Client, key: string): void {
  const cache = cacheFor(client);
  const previous = cache.payloads.get(key);
  if (previous !== undefined) {
    cache.payloadBytes -= previous.bytes;
    cache.payloads.delete(key);
  }
}

export function getCachedCardHeight(client: Client, key: string): number | undefined {
  const cache = cacheFor(client);
  const existing = cache.heights.get(key);
  if (existing === undefined) return undefined;
  cache.heights.delete(key);
  cache.heights.set(key, existing);
  return existing;
}

export function setCachedCardHeight(client: Client, key: string, height: number): void {
  if (!Number.isFinite(height) || height <= 0) return;
  const cache = cacheFor(client);
  cache.heights.delete(key);
  cache.heights.set(key, height);
  while (cache.heights.size > MAX_HEIGHT_ENTRIES) {
    const oldestKey = cache.heights.keys().next().value;
    if (oldestKey === undefined) break;
    cache.heights.delete(oldestKey);
  }
}

export function getCachedCardState<T>(client: Client, key: string): T | undefined {
  const cache = cacheFor(client);
  const existing = cache.states.get(key);
  if (existing === undefined) return undefined;
  cache.states.delete(key);
  cache.states.set(key, existing);
  return existing as T;
}

export function setCachedCardState<T>(client: Client, key: string, value: T): boolean {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return false;
  }
  if (serialized === undefined || serialized.length > MAX_STATE_BYTES) return false;
  const cache = cacheFor(client);
  cache.states.delete(key);
  cache.states.set(key, value);
  while (cache.states.size > MAX_STATE_ENTRIES) {
    const oldestKey = cache.states.keys().next().value;
    if (oldestKey === undefined) break;
    cache.states.delete(oldestKey);
  }
  return true;
}
