import type { AppLocale } from "@wanex/assistant-ui/localization";
import { isOwnedMainFrame, type IpcSenderEvent } from "../ipc-guard.js";
import { createDesktopIpcRegistry } from "../ipc-registry.js";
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
  const registry = createDesktopIpcRegistry(options.ipcMain);
  registry.handleCustom(DESKTOP_LOCALIZATION_IPC.readState, (event, value) => {
    if (!isOwnedMainFrame(options.getWindow(), event) && !options.isReadAuthorized?.(event)) {
      throw new Error(LOCALIZATION_OWNER_ERROR);
    }
    if (value !== undefined) throw new Error("Localization state request is invalid");
    return options.readState();
  });
  registry.handleOwned(
    DESKTOP_LOCALIZATION_IPC.setDisplayLocale,
    options.getWindow,
    LOCALIZATION_OWNER_ERROR,
    (_event, _window, value) => {
      if (!isDesktopDisplayLocale(value)) throw new Error("Desktop display locale is invalid");
      // Presentation only: no preference writes, Assistant requests or authority.
      options.setDisplayLocale(value);
    },
  );
  return () => {
    registry.dispose();
  };
}
