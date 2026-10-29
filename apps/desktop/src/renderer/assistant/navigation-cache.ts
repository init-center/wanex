import type { DesktopAssistantRendererBridge } from "../../assistant/bridge.js";
import type { HistoryStorage } from "../../assistant/history-cache.js";

/** Desktop origins use ephemeral loopback ports; persistent UI state belongs to Main. */
export async function openNavigationCache(bridge: DesktopAssistantRendererBridge | undefined): Promise<HistoryStorage> {
  let state = await bridge?.readNavigation().catch(() => undefined) ?? { history: "[]", preferredLocation: "local" };
  const save = (): void => { void bridge?.writeNavigation(state).catch(() => {}); };
  return {
    get preferredLocation() { return state.preferredLocation; },
    rememberLocation(key) { state = { ...state, preferredLocation: key }; save(); },
    getItem() { return state.history; },
    setItem(_key, value) { state = { ...state, history: value }; save(); },
  };
}
