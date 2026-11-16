import { useEffect, useMemo, useRef, useState } from "react";
import type { Client, PreparedResourceDelivery } from "../../client/contracts.js";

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
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<{
    scope: typeof scope;
    delivery?: PreparedResourceDelivery;
    state: "loading" | "ready" | "failed";
    dimensions?: { width: number; height: number };
  }>();
  const active = useRef<{ scope: typeof scope; delivery: PreparedResourceDelivery | undefined; release: () => void }>(undefined);
  useEffect(() => {
    let live = true;
    const owner: { scope: typeof scope; delivery: PreparedResourceDelivery | undefined; release: () => void } = { scope, delivery: undefined, release: () => {
      const prepared = owner.delivery;
      owner.delivery = undefined;
      if (prepared) void client.releaseResourceDelivery?.(prepared).catch(() => undefined);
    } };
    active.current = owner;
    setPreview({ scope, state: "loading" });
    if (!client.prepareResourceDelivery) setPreview({ scope, state: "failed" });
    else void client.prepareResourceDelivery({ resourceId, sha256, purpose: "preview", ...(sessionId === undefined ? {} : { sessionId }) }).then(prepared => {
      owner.delivery = prepared;
      if (!live) { owner.release(); return; }
      setPreview({ scope, delivery: prepared, state: "loading" });
    }).catch(() => { if (live) setPreview({ scope, state: "failed" }); });
    return () => { live = false; owner.release(); if (active.current === owner) active.current = undefined; };
  }, [attempt, scope, client, resourceId, sessionId, sha256]);
  const current = preview?.scope === scope ? preview : undefined;
  const delivery = current?.delivery;
  return {
    delivery, state: current?.state ?? "loading", dimensions: current?.dimensions,
    retry: () => setAttempt(value => value + 1),
    loaded: (image: HTMLImageElement) => {
      if (active.current?.scope !== scope || !delivery || active.current.delivery !== delivery) return;
      setPreview({ scope, delivery, state: "ready", dimensions: { width: image.naturalWidth, height: image.naturalHeight } });
    },
    failed: () => {
      if (active.current?.scope !== scope || !delivery || active.current.delivery !== delivery) return;
      active.current.release();
      setPreview({ scope, state: "failed" });
    },
  };
}
