import "../../src/assets/styles.css";
import { mountClient } from "../../src/client/mount.js";
import type { Client } from "../../src/client/contracts.js";
import type { Action, Snapshot } from "../../src/application/model.js";
import { baseSnapshot, recoverySnapshot } from "../bilingual/fixture-source.js";

const parameters = new URLSearchParams(location.search);
const theme = parameters.get("theme") === "dark" ? "dark" : "light";
const language = parameters.get("lang") === "zh-CN" ? "zh-CN" : "en";
const requests: Action[] = [];
const localize = (source: Snapshot): Snapshot => ({
  ...source,
  status: { ...source.status, value: { ...(source.status.ok ? source.status.value : {}), state: {
    ...(source.status.ok ? source.status.value?.state : {}), preferences: { theme, density: "comfortable", language },
  } } } as Snapshot["status"],
  view: { ...source.view, theme },
});
let snapshot = localize(recoverySnapshot(baseSnapshot()));
const client: Client = {
  async readSnapshot() { return snapshot; },
  async dispatchAction(action) {
    requests.push(action);
    if (action.type !== "resolve-conversation-recovery" || action.input.sessionId !== "session_react" ||
      action.input.recoveryId !== "recovery_react" || action.input.expectedRecoveryRevision !== 2 ||
      !["confirm_succeeded", "confirm_failed", "abandon_turn"].includes(action.input.decision)) throw new Error("Unexpected recovery action");
    snapshot = localize(baseSnapshot());
    return { ok: true, action: action.type, snapshot };
  },
};
const mounted = mountClient({ root: document.getElementById("root")!, client, initialSnapshot: snapshot });
Object.assign(window, { recoveryProof: { requests, unmount: () => mounted.unmount() } });
