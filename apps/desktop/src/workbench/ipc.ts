import { app, dialog, ipcMain, type BrowserWindow } from "electron";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createWorkbenchOwner } from "./owner.js";
import { WORKBENCH_IPC } from "./bridge.js";

export function installWorkbenchIpc(window: BrowserWindow, appOrigin: string, options: {
  readonly environment: NodeJS.ProcessEnv;
  readonly blockedOrigins?: readonly string[];
  readonly chooseDirectory?: () => Promise<string | undefined>;
  readonly canOpenNativeDialog: boolean;
}) {
  // N-API files are staged outside ASAR; no runtime download or compilation.
  const loadPty = () => createRequire(__filename)(join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "terminal/lib/index.js")) as typeof import("node-pty");
  const owner = createWorkbenchOwner({ window, appOrigin, environment: options.environment, blockedOrigins: options.blockedOrigins ?? [], send: event => window.webContents.send(WORKBENCH_IPC.event, event),
    spawn: (...args) => loadPty().spawn(...args),
    chooseDirectory: options.chooseDirectory ?? (async () => {
      if (!options.canOpenNativeDialog) throw new Error("Native selection is unavailable in background acceptance");
      const result = await dialog.showOpenDialog(window, { properties: ["openDirectory"] });
      return result.canceled ? undefined : result.filePaths[0];
    }),
  });
  const navigate = (_event: Electron.Event, _url: string, _inPlace: boolean, mainFrame: boolean) => { if (mainFrame) owner.reset(); };
  const gone = () => owner.reset();
  window.once("closed", gone);
  window.webContents.on("did-start-navigation", navigate);
  window.webContents.on("render-process-gone", gone);
  ipcMain.handle(WORKBENCH_IPC.request, async (event, value: unknown) => {
    if (window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || new URL(event.senderFrame.url).origin !== appOrigin) throw new Error("Tool request is not from the active app frame");
    return await owner.request(value);
  });
  return () => {
    ipcMain.removeHandler(WORKBENCH_IPC.request);
    window.removeListener("closed", gone);
    if (!window.webContents.isDestroyed()) { window.webContents.removeListener("did-start-navigation", navigate); window.webContents.removeListener("render-process-gone", gone); }
    owner.dispose();
  };
}
