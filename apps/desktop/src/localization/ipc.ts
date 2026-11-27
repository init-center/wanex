import type { AppLocale } from "@wanex/assistant-ui/localization";
import { assertOwnedMainFrame, isOwnedMainFrame, type IpcSenderEvent } from "../ipc-guard.js";
import { DESKTOP_LOCALIZATION_IPC, isDesktopDisplayLocale, type DesktopLocalizationState } from "./bridge.js";

const LOCALIZATION_OWNER_ERROR =
  "Localization request did not originate from the active Desktop main frame";

interface LocalizationWindow {
  readonly webContents: { readonly mainFrame: unknown };
  isDestroyed(): boolean;
}

export function installDesktopLocalizationIpc(options: {
  readonly ipcMain: {
    handle(channel: string, listener: (event: IpcSenderEvent, value?: unknown) => Promise<unknown>): void;
    removeHandler(channel: string): void;
  };
  readonly getWindow: () => LocalizationWindow | undefined;
  readonly isReadAuthorized?: (event: IpcSenderEvent) => boolean;
  readonly readState: () => DesktopLocalizationState;
  readonly setDisplayLocale: (locale: AppLocale) => void;
}): () => void {
  options.ipcMain.handle(DESKTOP_LOCALIZATION_IPC.readState, async (event, value) => {
    if (!isOwnedMainFrame(options.getWindow(), event) && !options.isReadAuthorized?.(event)) {
      throw new Error(LOCALIZATION_OWNER_ERROR);
    }
    if (value !== undefined) throw new Error("Localization state request is invalid");
    return options.readState();
  });
  options.ipcMain.handle(DESKTOP_LOCALIZATION_IPC.setDisplayLocale, async (event, value) => {
    assertOwnedMainFrame(options.getWindow(), event, LOCALIZATION_OWNER_ERROR);
    if (!isDesktopDisplayLocale(value)) throw new Error("Desktop display locale is invalid");
    // Presentation only: no preference writes, Assistant requests or authority.
    options.setDisplayLocale(value);
  });
  return () => {
    options.ipcMain.removeHandler(DESKTOP_LOCALIZATION_IPC.readState);
    options.ipcMain.removeHandler(DESKTOP_LOCALIZATION_IPC.setDisplayLocale);
  };
}
