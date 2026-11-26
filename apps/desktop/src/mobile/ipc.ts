import type { LocalMobileAccessPort } from "@wanex/assistant-host";
import { DESKTOP_MOBILE_IPC } from "./bridge.js";

export interface DesktopMobileIpcMain {
  handle(
    channel: string,
    listener: (event: { readonly sender: unknown }, value?: unknown) => Promise<unknown>,
  ): void;
  removeHandler(channel: string): void;
}

export interface DesktopMobileIpcWindow {
  readonly webContents: {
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
    assertActiveRenderer(options.getWindow(), event.sender);
    return await options.mobileAccess.readState();
  });

  options.ipcMain.handle(DESKTOP_MOBILE_IPC.setEnabled, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    if (typeof value !== "boolean") {
      throw new Error("Mobile access enabled flag must be a boolean");
    }
    return await options.mobileAccess.setEnabled(value);
  });

  options.ipcMain.handle(DESKTOP_MOBILE_IPC.createPairing, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
    if (value !== undefined && value !== null && typeof value !== "string") {
      throw new Error("Mobile access host address must be a string");
    }
    const hostAddress = typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
    return await options.mobileAccess.createPairing(
      hostAddress === undefined ? undefined : { hostAddress },
    );
  });

  options.ipcMain.handle(DESKTOP_MOBILE_IPC.revokeDevice, async (event, value) => {
    assertActiveRenderer(options.getWindow(), event.sender);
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

function assertActiveRenderer(
  owner: DesktopMobileIpcWindow | undefined,
  sender: unknown,
): asserts owner is DesktopMobileIpcWindow {
  if (owner === undefined || owner.isDestroyed() || sender !== owner.webContents) {
    throw new Error("Mobile access request did not originate from the active Desktop window");
  }
}
