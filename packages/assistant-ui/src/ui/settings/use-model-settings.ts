import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ProviderConnectionCommand } from "@wanex/assistant/provider-configuration";
import type { Client, ProviderList, ProviderConnectionMutationResult } from "../../client/contracts.js";
import { ProviderModelDiscoveryError } from "../../client/model-discovery.js";
import type { Snapshot } from "../../application/model.js";

/** One request owner for the connection graph. A refresh never replaces live DOM
 * with an empty list, and a failed write is followed by reads, never replayed. */
export function useModelSettings(client: Client, onSnapshot: (snapshot: Snapshot) => void) {
  const owner = useRef({ client, generation: 0, mounted: true });
  const request = useRef(0);
  const locked = useRef(false);
  const [providers, setProviders] = useState<ProviderList>();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failureCode, setFailureCode] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  useLayoutEffect(() => {
    owner.current = { client, generation: owner.current.generation + 1, mounted: true };
    locked.current = false; request.current++;
    setProviders(undefined); setLoading(false); setBusy(false); setFailed(false); setFailureCode(undefined); setLoadFailed(false);
    return () => { owner.current.mounted = false; request.current++; };
  }, [client]);
  const current = (source: typeof owner.current) => source === owner.current && source.mounted;
  const load = useCallback(async () => {
    if (!client.listProviders) return;
    const source = owner.current, id = ++request.current;
    setLoading(true); setLoadFailed(false);
    try { const result = await client.listProviders(); if (current(source) && id === request.current) setProviders(result); }
    catch { if (current(source) && id === request.current) setLoadFailed(true); }
    finally { if (current(source) && id === request.current) setLoading(false); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  async function mutate(run: () => Promise<ProviderConnectionMutationResult>, acknowledged?: () => void) {
    if (locked.current) return undefined;
    locked.current = true; const source = owner.current;
    request.current++; setBusy(true); setFailed(false); setFailureCode(undefined);
    try {
      let result: ProviderConnectionMutationResult;
      try { result = await run(); }
      catch (error) {
        if (current(source)) { setFailed(true); setFailureCode(error instanceof ProviderModelDiscoveryError ? error.code : undefined); await load(); }
        return undefined;
      }
      if (!current(source)) return undefined;
      if (result.providers) setProviders(result.providers);
      acknowledged?.();
      if (result.snapshot) onSnapshot(result.snapshot);
      if (!result.providers) await load();
      if (!current(source)) return undefined;
      if (!result.snapshot && result.readbackFailed) {
        try { const snapshot = await client.readSnapshot(); if (current(source)) onSnapshot(snapshot); }
        catch { if (current(source)) setLoadFailed(true); }
      }
      return current(source) ? result : undefined;
    } catch {
      // Acknowledged persistence cannot become a failed mutation because a
      // presentation callback/readback failed. Only retry observation.
      if (current(source)) setLoadFailed(true);
      return undefined;
    } finally { if (current(source)) { locked.current = false; setBusy(false); } }
  }
  return { providers, loading, loadFailed, busy, failed, failureCode, load,
    isBusy: () => locked.current,
    configure: (command: ProviderConnectionCommand, acknowledged?: () => void) => client.configureProviderConnection
      ? mutate(() => client.configureProviderConnection!(command), acknowledged) : Promise.resolve(undefined),
    remove: (connectionId: string, acknowledged?: () => void) => client.removeProvider
      ? mutate(() => client.removeProvider!({ connectionId }), acknowledged) : Promise.resolve(undefined),
  };
}
