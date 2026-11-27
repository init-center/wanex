import { app, dialog, ipcMain, shell, type BrowserWindow } from "electron";
import { createRequire } from "node:module";
import { join } from "node:path";
import { isOwnedMainFrame } from "../ipc-guard.js";
import { createWorkbenchOwner } from "./owner.js";
import { WORKBENCH_IPC } from "./bridge.js";

export function installWorkbenchIpc(window: BrowserWindow, appOrigin: string, options: {
  readonly environment: NodeJS.ProcessEnv;
  readonly blockedOrigins?: readonly string[];
  readonly chooseDirectory?: () => Promise<string | undefined>;
  readonly resolveAuthorizedDirectory?: (candidatePath: string, sessionId?: string) => Promise<string | undefined>;
  readonly canOpenNativeDialog: boolean;
}) {
  const contents = window.webContents;
  let disposed = false;
  // N-API files are staged outside ASAR; no runtime download or compilation.
  const loadPty = () => createRequire(__filename)(join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "terminal/lib/index.js")) as typeof import("node-pty");
  const owner = createWorkbenchOwner({ window, appOrigin, environment: options.environment, blockedOrigins: options.blockedOrigins ?? [],
    ...(options.resolveAuthorizedDirectory ? { resolveAuthorizedDirectory: options.resolveAuthorizedDirectory } : {}),
    send: event => { if (!disposed && !contents.isDestroyed()) contents.send(WORKBENCH_IPC.event, event); },
    spawn: (...args) => loadPty().spawn(...args),
    chooseDirectory: options.chooseDirectory ?? (async () => {
      if (!options.canOpenNativeDialog) throw new Error("Native selection is unavailable in background acceptance");
      const result = await dialog.showOpenDialog(window, { properties: ["openDirectory"] });
      return result.canceled ? undefined : result.filePaths[0];
    }),
    revealItem: (absolutePath) => {
      if (!options.canOpenNativeDialog) throw new Error("Native reveal is unavailable in background acceptance");
      shell.showItemInFolder(absolutePath);
    },
  });
  const navigate = (_event: Electron.Event, _url: string, _inPlace: boolean, mainFrame: boolean) => { if (mainFrame) owner.reset(); };
  const gone = () => owner.reset();
  window.once("closed", dispose);
  contents.on("did-start-navigation", navigate);
  contents.on("render-process-gone", gone);
  ipcMain.handle(WORKBENCH_IPC.request, async (event, value: unknown) => {
    if (
      disposed ||
      contents.isDestroyed() ||
      !isOwnedMainFrame(window, event) ||
      event.senderFrame === null ||
      new URL(event.senderFrame.url).origin !== appOrigin
    ) {
      throw new Error("Tool request is not from the active app frame");
    }
    return await owner.request(value);
  });
  return dispose;

  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      ipcMain.removeHandler(WORKBENCH_IPC.request);
      window.removeListener("closed", dispose);
      // EventEmitter listeners belong to these captured objects, even after their
      // native peers are gone. Do not read the destroyed BrowserWindow getter.
      contents.removeListener("did-start-navigation", navigate);
      contents.removeListener("render-process-gone", gone);
    } finally { owner.dispose(); }
  }
}
