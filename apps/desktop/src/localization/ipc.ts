import type { AppLocale } from "@wanex/assistant-ui/localization";
import { DESKTOP_LOCALIZATION_IPC, isDesktopDisplayLocale, type DesktopLocalizationState } from "./bridge.js";

interface LocalizationWindow {
  readonly webContents: { readonly mainFrame: unknown };
  isDestroyed(): boolean;
}

export function installDesktopLocalizationIpc(options: {
  readonly ipcMain: {
    handle(channel: string, listener: (event: { sender: unknown; senderFrame?: unknown }, value?: unknown) => Promise<unknown>): void;
    removeHandler(channel: string): void;
  };
  readonly getWindow: () => LocalizationWindow | undefined;
  readonly isReadAuthorized?: (event: { sender: unknown; senderFrame?: unknown }) => boolean;
  readonly readState: () => DesktopLocalizationState;
  readonly setDisplayLocale: (locale: AppLocale) => void;
}): () => void {
  function isMainOwner(event: { sender: unknown; senderFrame?: unknown }): boolean {
    const owner = options.getWindow();
    return (
      owner !== undefined &&
      !owner.isDestroyed() &&
      event.sender === owner.webContents &&
      event.senderFrame === owner.webContents.mainFrame
    );
  }
  function assertOwner(event: { sender: unknown; senderFrame?: unknown }): void {
    if (!isMainOwner(event)) {
      throw new Error("Localization request did not originate from the active Desktop main frame");
    }
  }
  options.ipcMain.handle(DESKTOP_LOCALIZATION_IPC.readState, async (event, value) => {
    if (!isMainOwner(event) && !options.isReadAuthorized?.(event)) {
      throw new Error("Localization request did not originate from the active Desktop main frame");
    }
    if (value !== undefined) throw new Error("Localization state request is invalid");
    return options.readState();
  });
  options.ipcMain.handle(DESKTOP_LOCALIZATION_IPC.setDisplayLocale, async (event, value) => {
    assertOwner(event);
    if (!isDesktopDisplayLocale(value)) throw new Error("Desktop display locale is invalid");
    // Presentation only: no preference writes, Assistant requests or authority.
    options.setDisplayLocale(value);
  });
  return () => {
    options.ipcMain.removeHandler(DESKTOP_LOCALIZATION_IPC.readState);
    options.ipcMain.removeHandler(DESKTOP_LOCALIZATION_IPC.setDisplayLocale);
  };
}
