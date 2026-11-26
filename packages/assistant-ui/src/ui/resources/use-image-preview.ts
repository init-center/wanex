import { useEffect, useMemo, useRef, useState } from "react";
import type { Client, PreparedResourceDelivery } from "../../client/contracts.js";

const MAX_DIMENSION_CACHE = 256;
interface ImageDimensions { readonly width: number; readonly height: number }
const dimensionCaches = new WeakMap<Client, Map<string, ImageDimensions>>();

function dimensionCacheFor(client: Client): Map<string, ImageDimensions> {
  let cache = dimensionCaches.get(client);
  if (cache === undefined) {
    cache = new Map();
    dimensionCaches.set(client, cache);
  }
  return cache;
}

function dimensionKey(sessionId: string | undefined, resourceId: string, sha256: string): string {
  return `${sessionId ?? ""}|${resourceId}|${sha256}`;
}

function getCachedDimensions(
  client: Client,
  sessionId: string | undefined,
  resourceId: string,
  sha256: string,
): ImageDimensions | undefined {
  const cache = dimensionCacheFor(client);
  const key = dimensionKey(sessionId, resourceId, sha256);
  const hit = cache.get(key);
  if (hit === undefined) return undefined;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function setCachedDimensions(
  client: Client,
  sessionId: string | undefined,
  resourceId: string,
  sha256: string,
  dimensions: ImageDimensions,
): void {
  if (!Number.isFinite(dimensions.width) || !Number.isFinite(dimensions.height) || dimensions.width <= 0 || dimensions.height <= 0) {
    return;
  }
  const cache = dimensionCacheFor(client);
  const key = dimensionKey(sessionId, resourceId, sha256);
  cache.delete(key);
  cache.set(key, dimensions);
  while (cache.size > MAX_DIMENSION_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export interface ImagePreviewInput {
  readonly client: Client;
  readonly resourceId: string;
  readonly sha256: string;
  readonly sessionId?: string;
}

/** One authorization owner per mounted image, shared by its thumbnail and viewer. */
export function useImagePreview(input: ImagePreviewInput) {
  const { client, resourceId, sha256, sessionId } = input;
  const scope = useMemo(() => ({ client, resourceId, sha256, sessionId }), [client, resourceId, sha256, sessionId]);
  const cachedDimensions = getCachedDimensions(client, sessionId, resourceId, sha256);
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<{
    scope: typeof scope;
    delivery?: PreparedResourceDelivery;
    state: "loading" | "ready" | "failed";
    dimensions?: ImageDimensions;
  }>(() => (cachedDimensions === undefined ? { scope, state: "loading" } : { scope, state: "loading", dimensions: cachedDimensions }));
  const active = useRef<{ scope: typeof scope; delivery: PreparedResourceDelivery | undefined; release: () => void }>(undefined);
  useEffect(() => {
    let live = true;
    const owner: { scope: typeof scope; delivery: PreparedResourceDelivery | undefined; release: () => void } = { scope, delivery: undefined, release: () => {
      const prepared = owner.delivery;
      owner.delivery = undefined;
      if (prepared) void client.releaseResourceDelivery?.(prepared).catch(() => undefined);
    } };
    active.current = owner;
    const initialDimensions = getCachedDimensions(client, sessionId, resourceId, sha256);
    setPreview(initialDimensions === undefined ? { scope, state: "loading" } : { scope, state: "loading", dimensions: initialDimensions });
    if (!client.prepareResourceDelivery) {
      setPreview(initialDimensions === undefined ? { scope, state: "failed" } : { scope, state: "failed", dimensions: initialDimensions });
    } else {
      void client.prepareResourceDelivery({ resourceId, sha256, purpose: "preview", ...(sessionId === undefined ? {} : { sessionId }) }).then(prepared => {
        owner.delivery = prepared;
        if (!live) { owner.release(); return; }
        const knownDimensions = getCachedDimensions(client, sessionId, resourceId, sha256);
        setPreview(knownDimensions === undefined ? { scope, delivery: prepared, state: "loading" } : { scope, delivery: prepared, state: "loading", dimensions: knownDimensions });
      }).catch(() => { if (live) setPreview(initialDimensions === undefined ? { scope, state: "failed" } : { scope, state: "failed", dimensions: initialDimensions }); });
    }
    return () => { live = false; owner.release(); if (active.current === owner) active.current = undefined; };
  }, [attempt, scope, client, resourceId, sessionId, sha256]);
  const current = preview?.scope === scope ? preview : undefined;
  const delivery = current?.delivery;
  return {
    delivery, state: current?.state ?? "loading", dimensions: current?.dimensions ?? cachedDimensions,
    retry: () => setAttempt(value => value + 1),
    loaded: (image: HTMLImageElement) => {
      if (active.current?.scope !== scope || !delivery || active.current.delivery !== delivery) return;
      const dimensions = { width: image.naturalWidth, height: image.naturalHeight };
      setCachedDimensions(client, sessionId, resourceId, sha256, dimensions);
      setPreview({ scope, delivery, state: "ready", dimensions });
    },
    failed: () => {
      if (active.current?.scope !== scope || !delivery || active.current.delivery !== delivery) return;
      active.current.release();
      const knownDimensions = getCachedDimensions(client, sessionId, resourceId, sha256);
      setPreview(knownDimensions === undefined ? { scope, state: "failed" } : { scope, state: "failed", dimensions: knownDimensions });
    },
  };
}
