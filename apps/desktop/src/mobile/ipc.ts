import type { LocalMobileAccessPort } from "@wanex/assistant-host";
import { assertOwnedMainFrame, type IpcSenderEvent } from "../ipc-guard.js";
import { DESKTOP_MOBILE_IPC } from "./bridge.js";

const MOBILE_OWNER_ERROR =
  "Mobile access request did not originate from the active Desktop window";

export interface DesktopMobileIpcMain {
  handle(
    channel: string,
    listener: (event: IpcSenderEvent, value?: unknown) => Promise<unknown>,
  ): void;
  removeHandler(channel: string): void;
}

export interface DesktopMobileIpcWindow {
  readonly webContents: {
    readonly mainFrame?: unknown;
    send?(channel: string, value: unknown): void;
  };
  isDestroyed(): boolean;
}

export function installDesktopMobileAccessIpc(options: {
  readonly ipcMain: DesktopMobileIpcMain;
  readonly mobileAccess: LocalMobileAccessPort;
  readonly getWindow: () => DesktopMobileIpcWindow | undefined;
}): () => void {
  const unsubscribe = options.mobileAccess.subscribe((state) => {
    const owner = options.getWindow();
    if (owner === undefined || owner.isDestroyed()) return;
    try {
      owner.webContents.send?.(DESKTOP_MOBILE_IPC.changedEvent, state);
    } catch {
      // Ignore disposed window sends during shutdown.
    }
  });

  options.ipcMain.handle(DESKTOP_MOBILE_IPC.readState, async (event) => {
    assertOwnedMainFrame(options.getWindow(), event, MOBILE_OWNER_ERROR);
    return await options.mobileAccess.readState();
  });

  options.ipcMain.handle(DESKTOP_MOBILE_IPC.setEnabled, async (event, value) => {
    assertOwnedMainFrame(options.getWindow(), event, MOBILE_OWNER_ERROR);
    if (typeof value !== "boolean") {
      throw new Error("Mobile access enabled flag must be a boolean");
    }
    return await options.mobileAccess.setEnabled(value);
  });

  options.ipcMain.handle(DESKTOP_MOBILE_IPC.createPairing, async (event, value) => {
    assertOwnedMainFrame(options.getWindow(), event, MOBILE_OWNER_ERROR);
    if (value !== undefined && value !== null && typeof value !== "string") {
      throw new Error("Mobile access host address must be a string");
    }
    const hostAddress = typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
    return await options.mobileAccess.createPairing(
      hostAddress === undefined ? undefined : { hostAddress },
    );
  });

  options.ipcMain.handle(DESKTOP_MOBILE_IPC.revokeDevice, async (event, value) => {
    assertOwnedMainFrame(options.getWindow(), event, MOBILE_OWNER_ERROR);
    if (typeof value !== "string" || value.trim().length === 0 || value.length > 128) {
      throw new Error("Mobile device ID is invalid");
    }
    return await options.mobileAccess.revokeDevice(value.trim());
  });

  return () => {
    unsubscribe();
    options.ipcMain.removeHandler(DESKTOP_MOBILE_IPC.readState);
    options.ipcMain.removeHandler(DESKTOP_MOBILE_IPC.setEnabled);
    options.ipcMain.removeHandler(DESKTOP_MOBILE_IPC.createPairing);
    options.ipcMain.removeHandler(DESKTOP_MOBILE_IPC.revokeDevice);
  };
}
