import { randomBytes, randomUUID } from "node:crypto";
import { dialog, ipcMain, shell, type BrowserWindow } from "electron";
import { NativeChildSupervisor } from "@wanex/runtime/execution";
import { isOwnedMainFrame } from "../ipc-guard.js";
import { createDesktopIpcRegistry } from "../ipc-registry.js";
import { createWorkbenchOwner, type WorkbenchTerminalSpawner } from "./owner.js";
import { WORKBENCH_IPC } from "./bridge.js";

const WORKBENCH_TERMINAL_CAPTURE_LIMIT_BYTES = 64 * 1024;
const WORKBENCH_TERMINAL_TERMINATION_GRACE_MS = 500;

export function createNativeWorkbenchTerminalSpawner(serviceBin: string): WorkbenchTerminalSpawner {
  let supervisor: NativeChildSupervisor | undefined;
  return async (request) => {
    if (!serviceBin || serviceBin.trim().length === 0) {
      throw new Error("System Service binary is unavailable for Workbench terminal");
    }
    supervisor ??= new NativeChildSupervisor({ serviceBin });
    const attemptId = randomUUID();
    return await supervisor.startTerminal({
      claim: {
        runId: "desktop-workbench",
        attemptId,
        claimToken: randomBytes(32).toString("hex"),
      },
      childId: request.id,
      program: request.program,
      args: request.args,
      cwd: request.cwd,
      environment: request.environment,
      stdin: new Uint8Array(0),
      inputMode: "open",
      stdoutLimitBytes: WORKBENCH_TERMINAL_CAPTURE_LIMIT_BYTES,
      stderrLimitBytes: 0,
      terminationGraceMs: WORKBENCH_TERMINAL_TERMINATION_GRACE_MS,
      terminal: {
        columns: request.columns,
        rows: request.rows,
      },
      streamUnbounded: true,
    });
  };
}

export function installWorkbenchIpc(window: BrowserWindow, appOrigin: string, options: {
  readonly environment: NodeJS.ProcessEnv;
  readonly serviceBin?: string;
  readonly spawnTerminal?: WorkbenchTerminalSpawner;
  readonly blockedOrigins?: readonly string[];
  readonly chooseDirectory?: () => Promise<string | undefined>;
  readonly resolveAuthorizedDirectory?: (candidatePath: string, sessionId?: string) => Promise<string | undefined>;
  readonly canOpenNativeDialog: boolean;
}) {
  const contents = window.webContents;
  let disposed = false;
  const spawnTerminal: WorkbenchTerminalSpawner =
    options.spawnTerminal ??
    createNativeWorkbenchTerminalSpawner(options.serviceBin ?? options.environment.WANEX_SYSTEM_SERVICE_BIN ?? "");
  const owner = createWorkbenchOwner({
    window,
    appOrigin,
    environment: options.environment,
    blockedOrigins: options.blockedOrigins ?? [],
    ...(options.resolveAuthorizedDirectory ? { resolveAuthorizedDirectory: options.resolveAuthorizedDirectory } : {}),
    send: event => { if (!disposed && !contents.isDestroyed()) contents.send(WORKBENCH_IPC.event, event); },
    spawnTerminal,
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
  const registry = createDesktopIpcRegistry(ipcMain);
  registry.handleCustom(WORKBENCH_IPC.request, async (event, value: unknown) => {
    const senderFrame = event.senderFrame as { readonly url?: string } | null | undefined;
    if (
      disposed ||
      contents.isDestroyed() ||
      !isOwnedMainFrame(window, event) ||
      senderFrame === null ||
      senderFrame === undefined ||
      typeof senderFrame.url !== "string" ||
      new URL(senderFrame.url).origin !== appOrigin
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
      registry.dispose();
      window.removeListener("closed", dispose);
      // EventEmitter listeners belong to these captured objects, even after their
      // native peers are gone. Do not read the destroyed BrowserWindow getter.
      contents.removeListener("did-start-navigation", navigate);
      contents.removeListener("render-process-gone", gone);
    } finally { owner.dispose(); }
  }
}
