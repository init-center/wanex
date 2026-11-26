import assert from "node:assert/strict";
import { once } from "node:events";
import { app, BrowserWindow, ipcMain } from "electron";
import { installWorkbenchIpc } from "../../src/workbench/ipc.js";
import { WORKBENCH_IPC } from "../../src/workbench/bridge.js";
import {
  closeWanexDesktopOwnedResources,
  createWanexDesktopOwnedLifecycle,
} from "../../src/lifecycle.js";

app.setPath("userData", process.env.WANEX_CLOSE_ACCEPTANCE!);
if (process.platform === "darwin") app.setActivationPolicy("accessory");
app.on("window-all-closed", () => {});
const evidence = { shown: 0, focused: 0, journeys: [] as string[] };
function create() {
  const window = new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.on("show", () => evidence.shown++);
  window.on("focus", () => evidence.focused++);
  const dispose = installWorkbenchIpc(window, "http://127.0.0.1:1", {
    environment: {},
    canOpenNativeDialog: false,
  });
  return { window, dispose };
}
async function main() {
  await app.whenReady();
  const first = create();
  const firstClosed = once(first.window, "closed");
  first.window.close();
  await firstClosed;
  assert.equal(first.window.isDestroyed(), true);
  first.dispose();
  first.dispose();
  evidence.journeys.push("window-close-before-cleanup");
  const second = create();
  first.dispose();
  assert.throws(() => ipcMain.handle(WORKBENCH_IPC.request, () => {}), /second handler/);
  evidence.journeys.push("reopen-retains-new-handler-after-old-cleanup");
  const closed: string[] = [];
  const lifecycle = createWanexDesktopOwnedLifecycle(() =>
    closeWanexDesktopOwnedResources({
      detach: [
        second.dispose,
        () => {
          second.window.destroy();
        },
      ],
      renderer: async () => {
        closed.push("renderer");
      },
      assistantLocations: async () => {
        await Promise.resolve();
        closed.push("locations");
      },
      serverConnections: async () => {
        closed.push("connections");
      },
      assistant: async () => {
        closed.push("assistant");
      },
    }),
  );
  await Promise.all([lifecycle.close(), lifecycle.close()]);
  assert.equal(lifecycle.state, "closed");
  assert.equal(second.window.isDestroyed(), true);
  assert.equal(closed.length, 4);
  assert.ok(closed.indexOf("locations") < closed.indexOf("connections"));
  evidence.journeys.push("cleanup-before-window-destruction-and-repeated-close");
  const third = create();
  third.window.destroy();
  third.dispose();
  evidence.journeys.push("fresh-window-after-complete-cleanup");
  assert.equal(evidence.shown, 0);
  assert.equal(evidence.focused, 0);
  console.log(JSON.stringify({ ...evidence, electron: process.versions.electron }));
  app.exit(0);
}
void main().catch((error) => {
  console.error(error);
  app.exit(1);
});
