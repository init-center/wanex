import type { MenuItemConstructorOptions, OpenDialogOptions } from "electron";
import { createLocalization, resolveLocale, type AppLocale, type LanguagePreference } from "@wanex/assistant-ui/localization";
import type { TrayActivitySummary } from "../notifications/bridge.js";
import {
  DEFAULT_NEW_CONVERSATION_ACCELERATOR,
  DEFAULT_QUICK_ASK_ACCELERATOR,
  DEFAULT_SCREENSHOT_ASK_ACCELERATOR,
  DEFAULT_SETTINGS_ACCELERATOR,
  DEFAULT_SHORTCUTS_ACCELERATOR,
} from "../tray.js";
import { desktopResources } from "./resources.js";

export function createDesktopNativeLocalization(clientLanguages: readonly string[]) {
  const languages = [...clientLanguages];
  const instance = createLocalization(resolveLocale(undefined, languages), desktopResources);
  return {
    get state() {
      return { locale: instance.resolvedLanguage as AppLocale, clientLanguages: [...languages] };
    },
    restorePreference(preference: LanguagePreference | undefined): void {
      void instance.changeLanguage(resolveLocale(preference, languages));
    },
    setDisplayLocale(locale: AppLocale): void {
      void instance.changeLanguage(locale);
    },
    directoryDialog(kind: "extension" | "folder"): OpenDialogOptions {
      const t = instance.getFixedT(null, "desktop");
      return {
        title: t(kind === "extension" ? "extensionTitle" : "folderTitle"),
        buttonLabel: t(kind === "extension" ? "extensionButton" : "folderButton"),
        properties: ["openDirectory", "dontAddToRecent"],
      };
    },
    taskProfileTrustText() {
      const t = instance.getFixedT(null, "desktop");
      return {
        title: t("taskProfileTrustTitle"),
        message: t("taskProfileTrustMessage"),
        trustButton: t("taskProfileTrustButton"),
        cancelButton: t("cancel"),
        detail: {
          project: t("taskProfileTrustProject"),
          commands: t("taskProfileTrustCommands"),
          copy: t("taskProfileTrustCopy"),
          reuse: t("taskProfileTrustReuse"),
          digest: t("taskProfileTrustDigest"),
          invalidation: t("taskProfileTrustInvalidation"),
        },
      };
    },
    trayText() {
      const t = instance.getFixedT(null, "desktop");
      return {
        tooltip: t("trayTooltip"),
        quickAsk: t("trayQuickAsk"),
        screenshotAsk: t("trayScreenshotAsk"),
        newChat: t("trayNewChat"),
        settings: t("traySettings"),
        show: t("trayShow"),
        hide: t("trayHide"),
        quit: t("trayQuit"),
        formatStatus(summary: TrayActivitySummary): string | undefined {
          const parts: string[] = [];
          if (summary.running > 0) parts.push(t("trayStatusRunning", { count: summary.running }));
          if (summary.waiting > 0) parts.push(t("trayStatusWaiting", { count: summary.waiting }));
          if (summary.unread > 0) parts.push(t("trayStatusUnread", { count: summary.unread }));
          return parts.length > 0 ? parts.join(" · ") : undefined;
        },
      };
    },
    badgeUnread(count: number): string {
      const t = instance.getFixedT(null, "desktop");
      return count > 0 ? t("trayStatusUnread", { count }) : "";
    },
    crashText() {
      const t = instance.getFixedT(null, "desktop");
      return {
        title: t("crashTitle"),
        message: t("crashMessage"),
        reload: t("crashReload"),
        quit: t("crashQuit"),
      };
    },
    menuTemplate(
      platform: NodeJS.Platform,
      actions?: {
        readonly onNewConversation?: () => void;
        readonly onQuickAsk?: () => void;
        readonly onScreenshotAsk?: () => void;
        readonly onOpenSettings?: () => void;
        readonly onOpenShortcuts?: () => void;
      },
    ): MenuItemConstructorOptions[] {
      const t = instance.getFixedT(null, "desktop");
      const item = (role: NonNullable<MenuItemConstructorOptions["role"]>, key: keyof typeof desktopResources.en.desktop): MenuItemConstructorOptions => ({
        role,
        label: (t as (k: string) => string)(key),
      });
      const separator: MenuItemConstructorOptions = { type: "separator" };
      const mac = platform === "darwin";
      const settingsItem: MenuItemConstructorOptions = {
        label: t("menuSettings"),
        accelerator: DEFAULT_SETTINGS_ACCELERATOR,
        click: () => { actions?.onOpenSettings?.(); },
      };
      const newChatItem: MenuItemConstructorOptions = {
        label: t("menuNewConversation"),
        accelerator: DEFAULT_NEW_CONVERSATION_ACCELERATOR,
        click: () => { actions?.onNewConversation?.(); },
      };
      const quickAskItem: MenuItemConstructorOptions = {
        label: t("menuQuickAsk"),
        accelerator: DEFAULT_QUICK_ASK_ACCELERATOR,
        click: () => { actions?.onQuickAsk?.(); },
      };
      const screenshotAskItem: MenuItemConstructorOptions = {
        label: t("menuScreenshotAsk"),
        accelerator: DEFAULT_SCREENSHOT_ASK_ACCELERATOR,
        click: () => { actions?.onScreenshotAsk?.(); },
      };
      const shortcutsItem: MenuItemConstructorOptions = {
        label: t("menuShortcuts"),
        accelerator: DEFAULT_SHORTCUTS_ACCELERATOR,
        click: () => { actions?.onOpenShortcuts?.(); },
      };
      return [
        ...(mac ? [{ role: "appMenu" as const, label: t("menuApp"), submenu: [
          item("about", "menuAbout"), separator,
          settingsItem, separator,
          { role: "services" as const, label: t("menuServices"), submenu: [] }, separator,
          item("hide", "menuHide"), item("hideOthers", "menuHideOthers"), item("unhide", "menuShowAll"), separator,
          item("quit", "menuQuit"),
        ] }] : []),
        { role: "fileMenu", label: t("menuFile"), submenu: [newChatItem, quickAskItem, screenshotAskItem, ...(!mac ? [settingsItem] : []), separator, item("close", "menuClose"), ...(mac ? [] : [separator, item("quit", "menuQuit")])] },
        { role: "editMenu", label: t("menuEdit"), submenu: [
          item("undo", "menuUndo"), item("redo", "menuRedo"), separator,
          item("cut", "menuCut"), item("copy", "menuCopy"), item("paste", "menuPaste"),
          ...(mac ? [item("pasteAndMatchStyle", "menuPasteMatchStyle")] : []),
          item("delete", "menuDelete"), item("selectAll", "menuSelectAll"),
          ...(mac ? [separator, { label: t("menuSpeech"), submenu: [item("startSpeaking", "menuStartSpeaking"), item("stopSpeaking", "menuStopSpeaking")] }] : []),
        ] },
        { role: "viewMenu", label: t("menuView"), submenu: [
          item("reload", "menuReload"), item("forceReload", "menuForceReload"), item("toggleDevTools", "menuDevTools"), separator,
          item("resetZoom", "menuActualSize"), item("zoomIn", "menuZoomIn"), item("zoomOut", "menuZoomOut"), separator,
          item("togglefullscreen", "menuFullscreen"),
        ] },
        { role: "windowMenu", label: t("menuWindow"), submenu: [
          item("minimize", "menuMinimize"),
          ...(mac ? [item("zoom", "menuZoom"), separator, item("front", "menuFront")] : [item("close", "menuClose")]),
        ] },
        { role: "help", label: t("menuHelp"), submenu: [
          shortcutsItem,
          ...(mac ? [] : [separator, item("about", "menuAbout")]),
        ] },
      ];
    },
  };
}
