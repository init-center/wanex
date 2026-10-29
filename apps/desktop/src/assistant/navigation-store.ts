import type { LocalConfigurationPort } from "@wanex/assistant-host";
import { readHistory } from "./history-cache.js";

const KEY = "desktop.navigation";
export interface DesktopNavigationState { readonly history: string; readonly preferredLocation: string; }
export interface DesktopNavigationStore {
  read(): Promise<DesktopNavigationState>;
  write(state: DesktopNavigationState): Promise<void>;
  flush(): Promise<void>;
}
export function sanitizeNavigationState(value: unknown): DesktopNavigationState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid navigation index");
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => key !== "history" && key !== "preferredLocation") ||
    typeof record.history !== "string" || record.history.length > 2_000_000 ||
    typeof record.preferredLocation !== "string" || !/^(local|server:[a-zA-Z0-9_-]{1,128})$/u.test(record.preferredLocation)) throw new Error("Invalid navigation index");
  const history = record.history;
  return { history: JSON.stringify([...readHistory({ getItem: () => history, setItem() {} })]), preferredLocation: record.preferredLocation };
}
export function createDesktopNavigationStore(configuration: LocalConfigurationPort): DesktopNavigationStore {
  let tail = Promise.resolve();
  return {
    async read() {
      const saved = await configuration.getConfig(KEY);
      try { return sanitizeNavigationState(saved); }
      catch { return { history: "[]", preferredLocation: "local" }; }
    },
    write(state) {
      const safe = sanitizeNavigationState(state);
      const operation = tail.then(async () => {
        const current = await configuration.getConfigEntry(KEY);
        const result = await configuration.compareAndApplyConfigMutations({
          conditions: [{ key: KEY, expectedRevision: current?.revision ?? null }],
          puts: [{ key: KEY, value: { ...safe } }], deletes: [],
        });
        if (result.kind !== "applied") throw new Error("Navigation index changed concurrently");
      });
      tail = operation.catch(() => {});
      return operation;
    },
    async flush() { await tail; },
  };
}
