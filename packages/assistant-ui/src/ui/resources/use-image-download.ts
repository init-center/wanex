import { useCallback, useEffect, useRef, useState } from "react";
import type { Client } from "../../client/contracts.js";
import { readImageDownload } from "./image-download.js";

export function useImageDownload(client: Client, resourceId: string, sha256: string, sessionId?: string) {
  const pending = useRef<AbortController | undefined>(undefined);
  const urls = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setBusy(false); setFailed(false);
    const ownedUrls = urls.current;
    return () => {
      pending.current?.abort(); pending.current = undefined;
      for (const [url, timer] of ownedUrls) { clearTimeout(timer); URL.revokeObjectURL(url); }
      ownedUrls.clear();
    };
  }, [client, resourceId, sha256, sessionId]);
  const save = useCallback(async () => {
    if (pending.current !== undefined) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setFailed(false);
    try {
      const result = await readImageDownload(client, { resourceId, sha256, ...(sessionId === undefined ? {} : { sessionId }) }, controller.signal);
      controller.signal.throwIfAborted();
      const url = URL.createObjectURL(result.blob);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = result.filename;
      document.body.append(anchor); anchor.click(); anchor.remove();
      const timer = setTimeout(() => { URL.revokeObjectURL(url); urls.current.delete(url); }, 60_000);
      urls.current.set(url, timer);
    } catch { if (!controller.signal.aborted) setFailed(true); }
    finally { if (pending.current === controller) { pending.current = undefined; setBusy(false); } }
  }, [client, resourceId, sha256, sessionId]);
  return { busy, failed, save };
}
