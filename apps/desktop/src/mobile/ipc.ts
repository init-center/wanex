import type { LocalMobileAccessPort } from "@wanex/assistant-host";
import type { IpcSenderEvent } from "../ipc-guard.js";
import { createDesktopIpcRegistry } from "../ipc-registry.js";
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

  const registry = createDesktopIpcRegistry(options.ipcMain);
  registry.handleOwned(
    DESKTOP_MOBILE_IPC.readState,
    options.getWindow,
    MOBILE_OWNER_ERROR,
    async () => await options.mobileAccess.readState(),
  );

  registry.handleOwned(
    DESKTOP_MOBILE_IPC.setEnabled,
    options.getWindow,
    MOBILE_OWNER_ERROR,
    async (_event, _window, value) => {
      if (typeof value !== "boolean") {
        throw new Error("Mobile access enabled flag must be a boolean");
      }
      return await options.mobileAccess.setEnabled(value);
    },
  );

  registry.handleOwned(
    DESKTOP_MOBILE_IPC.createPairing,
    options.getWindow,
    MOBILE_OWNER_ERROR,
    async (_event, _window, value) => {
      if (value !== undefined && value !== null && typeof value !== "string") {
        throw new Error("Mobile access host address must be a string");
      }
      const hostAddress = typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
      return await options.mobileAccess.createPairing(
        hostAddress === undefined ? undefined : { hostAddress },
      );
    },
  );

  registry.handleOwned(
    DESKTOP_MOBILE_IPC.revokeDevice,
    options.getWindow,
    MOBILE_OWNER_ERROR,
    async (_event, _window, value) => {
      if (typeof value !== "string" || value.trim().length === 0 || value.length > 128) {
        throw new Error("Mobile device ID is invalid");
      }
      return await options.mobileAccess.revokeDevice(value.trim());
    },
  );

  return () => {
    unsubscribe();
    registry.dispose();
  };
}
