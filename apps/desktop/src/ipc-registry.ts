import { assertOwnedMainFrame, type IpcSenderEvent, type OwnedIpcWindow } from "./ipc-guard.js";

export interface DesktopIpcMainLike {
  handle(
    channel: string,
    listener: (event: IpcSenderEvent, ...args: unknown[]) => Promise<unknown>,
  ): void;
  removeHandler(channel: string): void;
}

export interface DesktopIpcRegistry {
  handleOwned<TWindow extends OwnedIpcWindow>(
    channel: string,
    getWindow: () => TWindow | undefined,
    ownerError: string,
    handler: (
      event: IpcSenderEvent,
      window: TWindow,
      ...args: unknown[]
    ) => Promise<unknown> | unknown,
  ): void;
  handleCustom(
    channel: string,
    handler: (event: IpcSenderEvent, ...args: unknown[]) => Promise<unknown> | unknown,
  ): void;
  dispose(): void;
}

export function createDesktopIpcRegistry(ipcMain: DesktopIpcMainLike): DesktopIpcRegistry {
  const channels: string[] = [];
  let disposed = false;
  return {
    handleOwned(channel, getWindow, ownerError, handler) {
      channels.push(channel);
      ipcMain.handle(channel, async (event, ...args) => {
        const owner = getWindow();
        assertOwnedMainFrame(owner, event, ownerError);
        return await handler(event, owner, ...args);
      });
    },
    handleCustom(channel, handler) {
      channels.push(channel);
      ipcMain.handle(channel, async (event, ...args) => await handler(event, ...args));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const channel of channels) {
        ipcMain.removeHandler(channel);
      }
      channels.length = 0;
    },
  };
}
