import "../../src/assets/styles.css";
import { mountClient } from "../../src/client/mount.js";
import type { Snapshot } from "../../src/application/model.js";
import type { Client } from "../../src/client/contracts.js";
import { baseSnapshot } from "../bilingual/fixture-source.js";

const parameters = new URLSearchParams(location.search);
const theme = parameters.get("theme") === "dark" ? "dark" : "light";
const language = parameters.get("lang") === "zh-CN" ? "zh-CN" : "en";
const base = baseSnapshot();
const preferences = { theme, language };
let snapshot: Snapshot = { ...base,
  status: { ok: true, value: { state: { preferences } } } as Snapshot["status"],
  settings: { ok: true, value: { renderer: { preferences } } } as Snapshot["settings"],
  view: { ...base.view, theme, workspaceFolders: {
    available: true, canPick: true, sessionId: "session_react", recent: [],
    folders: [{ grantId: "grant_icon", name: "Icon 4", displayPath: "/Users/person/Design/Icon 4", access: "read_write" }, { grantId: "grant_downloads", name: "Downloads", displayPath: "/Users/person/Downloads", access: "read" }],
    permissions: {
      hostId: "local-host", revision: 3, preset: "workspace_edit", network: "selected_routes",
      allowedPresets: ["read_only", "workspace_edit", "full_access"], reviewer: "user", enforcement: "library_guard",
      execution: {
        fileSystem: { mode: "workspace_write", scope: "authorized_roots", enforcement: "library_guard" },
        commands: { available: false, mode: "unavailable", scope: "selected_root", programPolicy: "unavailable", enforcement: "none" },
        network: { approval: "selected_routes", commandAccess: "denied" }, approval: { reviewer: "user", outOfScope: "ask" },
      },
    },
  } },
};
const ledger: unknown[] = [];
let failNext = false;
const client: Client = {
  async readSnapshot() { return snapshot; },
  async dispatchAction(action) {
    ledger.push(structuredClone(action));
    await new Promise(resolve => setTimeout(resolve, 80));
    if (failNext) { failNext = false; throw new Error("Private upstream diagnostic must never appear in the row"); }
    const workspace = snapshot.view.workspaceFolders;
    if (action.type === "set-workspace-folder-access") {
      snapshot = { ...snapshot, view: { ...snapshot.view, workspaceFolders: { ...workspace, folders: workspace.folders.map(folder => folder.grantId === action.input.grantId ? { ...folder, access: action.input.access } : folder) } } };
    } else if (action.type === "revoke-workspace-folder") {
      snapshot = { ...snapshot, view: { ...snapshot.view, workspaceFolders: { ...workspace, folders: workspace.folders.filter(folder => folder.grantId !== action.input.grantId) } } };
    } else if (action.type === "grant-workspace-folder") {
      snapshot = { ...snapshot, view: { ...snapshot.view, workspaceFolders: { ...workspace, folders: [...workspace.folders, { grantId: "grant_new", name: "Icon 4", displayPath: "/Users/person/工作项目/客户交付/这是一个很长的文件夹路径用于验证完整显示/Archive/Icon 4", access: "read_write" }] } } };
    } else if (action.type === "configure-workspace-permissions" && workspace.permissions) {
      snapshot = { ...snapshot, view: { ...snapshot.view, workspaceFolders: { ...workspace, permissions: { ...workspace.permissions, preset: action.input.preset } } } };
    } else throw new Error(`Unexpected action: ${action.type}`);
    return { ok: true, action: action.type, snapshot };
  },
};
mountClient({ root: document.getElementById("root")!, client, initialSnapshot: snapshot, clientLanguages: [language] });
Object.assign(window, { permissionProof: { ledger: () => structuredClone(ledger), failNext: () => { failNext = true; } } });
